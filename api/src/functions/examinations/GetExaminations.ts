import { app, HttpRequest, HttpResponseInit, InvocationContext } from '@azure/functions';
import { odata } from '@azure/data-tables';
import { requireAuth } from '../../shared/auth/authMiddleware';
import { handleError } from '../../shared/http/errorHandler';
import { successResponse, unauthorizedResponse, errorResponse } from '../../shared/http/responseHelpers';
import { getTableClient, ensureTableExists } from '../../shared/storage/tableClient';
import { deserializeExaminationData } from '../../shared/storage/examinationSerializer';
import { Examination } from '../../types';
import { EXAM_TYPE_KEYS } from '../../constants/examinationTypes';

const EXAMINATIONS_TABLE = 'Examinations';

export async function getExaminations(request: HttpRequest, context: InvocationContext): Promise<HttpResponseInit> {
    try {
        const user = await requireAuth(request);
        if (!user) {
            return unauthorizedResponse('Authentication required');
        }

        await ensureTableExists(EXAMINATIONS_TABLE);

        // Get query parameters
        const patientId = request.query.get('patient_id');
        const examinationType = request.query.get('examination_type') || undefined;
        const continuationToken = request.query.get('continuationToken') || undefined;
        const status = request.query.get('status') || undefined;
        const fromDate = request.query.get('from_date') || undefined;
        const toDate = request.query.get('to_date') || undefined;
        const patientNameRaw = request.query.get('patient_name') || undefined;
        const patientName = patientNameRaw ? patientNameRaw.toLowerCase() : undefined;
        const pageSizeParam = request.query.get('pageSize');
        const isSignedParam = request.query.get('is_signed') || undefined;

        // Parse and validate page size (default 50, max 100)
        let pageSize = 50;
        if (pageSizeParam) {
            const parsed = parseInt(pageSizeParam, 10);
            if (isNaN(parsed) || parsed < 1) {
                return errorResponse('Page size must be a positive number', 400);
            }
            pageSize = Math.min(parsed, 100);
        }

        // Allowlist validation for enum parameters
        const VALID_STATUSES = ['draft', 'completed', 'reviewed'];
        if (status && !VALID_STATUSES.includes(status)) {
            return errorResponse(`Invalid status value. Must be one of: ${VALID_STATUSES.join(', ')}`, 400);
        }
        if (examinationType && !EXAM_TYPE_KEYS.includes(examinationType)) {
            return errorResponse(`Invalid examinationType value`, 400);
        }

        // T1: is_signed is only valid when examination_type=pap_test
        let isSignedFilter: boolean | undefined;
        if (isSignedParam !== undefined) {
            if (isSignedParam !== 'true' && isSignedParam !== 'false') {
                return errorResponse('is_signed must be "true" or "false"', 400);
            }
            if (examinationType !== 'pap_test') {
                return errorResponse('is_signed filter is only valid with examination_type=pap_test', 400);
            }
            isSignedFilter = isSignedParam === 'true';
        }

        let filter: string;

        if (patientId) {
            // Query specific patient's examinations
            filter = odata`PartitionKey eq ${'PATIENT_' + patientId} and isDeleted eq false`;
        } else {
            // Query all examinations from EXAM partition
            filter = odata`PartitionKey eq ${'EXAM'} and isDeleted eq false`;
        }

        if (examinationType) {
            filter += odata` and examinationType eq ${examinationType}`;
        }

        // T1: isSigned filter — only valid with pap_test (enforced above)
        if (isSignedFilter !== undefined) {
            filter += odata` and isSigned eq ${isSignedFilter}`;
        }

        if (status) {
            filter += odata` and status eq ${status}`;
        }

        if (fromDate) {
            filter += odata` and examDate ge ${fromDate}`;
        }

        if (toDate) {
            filter += odata` and examDate le ${toDate}`;
        }

        // patient_name range filter only applies to EXAM partition (no patient_id given)
        if (!patientId && patientName) {
            filter += odata` and patientNameLower ge ${patientName} and patientNameLower lt ${patientName + '\uFFFF'}`;
        }

        const tableClient = getTableClient(EXAMINATIONS_TABLE);
        const examinations: Examination[] = [];
        let nextContinuationToken: string | undefined = undefined;

        const entitiesIter = tableClient.listEntities<Examination>({
            queryOptions: { filter }
        }).byPage({
            maxPageSize: pageSize,
            continuationToken: continuationToken
        });

        // Get first page only
        for await (const page of entitiesIter) {
            for (const entity of page) {
                const exam = entity as any;
                // ST-03: Deserialize the data blob using the shared utility
                examinations.push({
                    ...exam,
                    data: deserializeExaminationData(exam.data)
                } as Examination);
            }
            nextContinuationToken = page.continuationToken;
            break; // Only get first page
        }

        context.log('Examinations retrieved:', {
            count: examinations.length,
            patientId: patientId || 'all',
            status: status || undefined,
            examinationType: examinationType || undefined,
            fromDate: fromDate || undefined,
            toDate: toDate || undefined,
            patientName: patientName || undefined,
            hasMore: !!nextContinuationToken
        });

        return successResponse({
            examinations,
            continuationToken: nextContinuationToken,
            pageSize,
            count: examinations.length
        });
    } catch (error) {
        context.error('Error in getExaminations:', error);
        return handleError(error, context);
    }
}

app.http('GetExaminations', {
    methods: ['GET'],
    authLevel: 'anonymous',
    route: 'v1/examinations',
    handler: getExaminations
});

// Made with Bob