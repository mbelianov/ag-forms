/**
 * GET /v1/examinations/{id}/pdf-preview  (CR-1 / T18)
 *
 * Renders an unsigned preview of a PAP test on demand (watermarked, no signature data).
 *   - 404 if the exam is not found, deleted or not a pap_test
 *   - 409 if the exam is already signed (the signed PDF is served by GET .../pdf)
 *   - 200 with the binary PDF otherwise
 *
 * Nothing is written: no blob, no Table update, no signature.
 */

import { app, HttpRequest, InvocationContext } from '@azure/functions';
import { requireAuth, requireRole } from '../../shared/auth/authMiddleware';
import { handleError } from '../../shared/http/errorHandler';
import { errorResponse, unauthorizedResponse, pdfResponse } from '../../shared/http/responseHelpers';
import { getEntity } from '../../shared/storage/tableClient';
import { renderUnsignedPapPreview, unsignedPdfFileName } from '../../shared/pdf/renderUnsignedPapPreview';
import { logPapPdfDownloaded } from '../../shared/audit/auditService';
import type { Examination } from '../../types';

const EXAMINATIONS_TABLE = 'Examinations';

export async function getPapPdfPreview(request: HttpRequest, context: InvocationContext) {
    try {
        const user = requireAuth(request);
        if (!user) return unauthorizedResponse();
        if (!requireRole(user, ['doctor', 'admin', 'viewer', 'pap_expert'])) return errorResponse('Forbidden', 403);

        const examinationId = request.params.id;
        if (!examinationId) return errorResponse('Examination ID is required', 400);

        const exam = await getEntity<Examination>(EXAMINATIONS_TABLE, 'EXAM', examinationId);
        if (!exam) return errorResponse('Examination not found', 404);
        if (exam.isDeleted) return errorResponse('Examination has been deleted', 404);
        if (exam.examinationType !== 'pap_test') {
            return errorResponse('Preview is only available for PAP test examinations', 404);
        }
        if (exam.isSigned) {
            return errorResponse('Examination is already signed. Use the signed PDF instead.', 409);
        }

        const buffer = await renderUnsignedPapPreview(exam);

        logPapPdfDownloaded(user.userId, user.username, {
            examinationId,
            patientId: exam.patientId,
            mrn: exam.mrn,
            unsigned: true
        }).catch(() => {});

        return pdfResponse(buffer, unsignedPdfFileName(exam.mrn, exam.examDate));

    } catch (error: any) {
        context.error('Error in getPapPdfPreview:', error);
        return handleError(error, context);
    }
}

app.http('GetPapPdfPreview', {
    methods: ['GET'],
    authLevel: 'anonymous',
    route: 'v1/examinations/{id}/pdf-preview',
    handler: getPapPdfPreview
});

// Made with Bob
