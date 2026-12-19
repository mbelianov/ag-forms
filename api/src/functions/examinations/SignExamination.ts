/**
 * POST /v1/examinations/{id}/sign  (T6 / Story 5 AC4, Story 9 AC4, Story 12 AC5)
 *
 * Signs a completed PAP test examination:
 *   - requires status=completed, not deleted, pap_test type
 *   - idempotent: if already signed returns current sign fields (no re-sign)
 *   - ETag conflict on the Table write → 409 (someone else signed concurrently)
 *   - QES failure → 502 (exam stays in completed/unsigned state)
 *   - Blob upload failure → 503
 */

import { app, HttpRequest, InvocationContext } from '@azure/functions';
import { requireAuth, requireRole } from '../../shared/auth/authMiddleware';
import { handleError } from '../../shared/http/errorHandler';
import { successResponse, errorResponse, unauthorizedResponse } from '../../shared/http/responseHelpers';
import { getEntity } from '../../shared/storage/tableClient';
import { logPapSignAttempt } from '../../shared/audit/auditService';
import { signAndStore } from '../../shared/pdf/signAndStore';
import { QesSignError, QesConfigError } from '../../shared/qes/qesProvider';
import type { Examination } from '../../types';

const EXAMINATIONS_TABLE = 'Examinations';

export async function signExamination(request: HttpRequest, context: InvocationContext) {
    try {
        const user = requireAuth(request);
        if (!user) return unauthorizedResponse();
        if (!requireRole(user, ['doctor', 'admin', 'pap_expert'])) return errorResponse('Forbidden', 403);

        const examinationId = request.params.id;
        if (!examinationId) return errorResponse('Examination ID is required', 400);

        // Fetch EXAM row
        const exam = await getEntity<Examination>(EXAMINATIONS_TABLE, 'EXAM', examinationId);
        if (!exam) return errorResponse('Examination not found', 404);
        if (exam.isDeleted) return errorResponse('Examination has been deleted', 410);
        if (exam.examinationType !== 'pap_test') return errorResponse('Sign is only available for PAP test examinations', 400);
        if (exam.status !== 'completed') return errorResponse('Examination must be completed before signing', 400);

        // Idempotency: already signed → return current sign fields
        if (exam.isSigned) {
            return successResponse({
                message: 'Examination already signed',
                isSigned: true,
                signedBy: exam.signedBy,
                signedByName: exam.signedByName,
                signedAt: exam.signedAt,
                signatureProvider: exam.signatureProvider,
                pdfBlobName: undefined,   // never expose blob paths
                pdfSha256: exam.pdfSha256,
                examinationId
            });
        }

        // Sign
        const result = await signAndStore({
            exam: exam as Examination & { etag: string },
            user
        });

        context.log('PAP sign completed:', {
            examinationId,
            signedBy: user.userId,
            providerDurationMs: result.providerDurationMs
        });

        return successResponse({
            message: 'Examination signed successfully',
            isSigned: true,
            signedBy: result.signedBy,
            signedByName: result.signedByName,
            signedAt: result.signedAt,
            signatureProvider: result.signatureProvider,
            pdfSha256: result.pdfSha256,
            examinationId
        });

    } catch (error: any) {
        context.error('Error in signExamination:', error);

        // ETag conflict → concurrent sign
        if (error?.message?.includes('Concurrency conflict')) {
            return errorResponse('Examination was signed concurrently — it is now signed', 409);
        }
        if (error instanceof QesSignError) {
            logPapSignAttempt(
                (requireAuth(request) as any)?.userId ?? 'unknown',
                (requireAuth(request) as any)?.username ?? 'unknown',
                {
                    examinationId: request.params.id,
                    patientId: '',
                    mrn: '',
                    success: false,
                    failureReason: error.code,
                    signatureProvider: (process.env.QES_PROVIDER || 'mock')
                }
            ).catch(() => {});
            return errorResponse('Signing service unavailable', 502);
        }
        if (error instanceof QesConfigError) {
            return errorResponse('Signing service is not configured', 500);
        }
        return handleError(error, context);
    }
}

app.http('SignExamination', {
    methods: ['POST'],
    authLevel: 'anonymous',
    route: 'v1/examinations/{id}/sign',
    handler: signExamination
});

// Made with Bob
