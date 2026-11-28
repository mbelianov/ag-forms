/**
 * POST /v1/examinations/{id}/pdf  (T6 / Story 7 AC4–6, Story 9 AC4, Story 12 AC5–6)
 *
 * Recreate PDF for a signed PAP test:
 *   - 404 if exam not found, deleted, or not pap_test
 *   - 400 if exam is not signed
 *   - If blob already present and readable → returns it unchanged (idempotent)
 *   - If blob missing or unreachable → renders a new signed PDF, updates signer fields,
 *     adds "recreated" notice; leaves data/status unchanged
 */

import { app, HttpRequest, InvocationContext } from '@azure/functions';
import { requireAuth, requireRole } from '../../shared/auth/authMiddleware';
import { handleError } from '../../shared/http/errorHandler';
import { errorResponse, unauthorizedResponse, pdfResponse } from '../../shared/http/responseHelpers';
import { getEntity } from '../../shared/storage/tableClient';
import { readPapPdf, papPdfExists } from '../../shared/storage/papBlobService';
import { logPapPdfRecreated } from '../../shared/audit/auditService';
import { signAndStore } from '../../shared/pdf/signAndStore';
import { QesSignError, QesConfigError } from '../../shared/qes/qesProvider';
import type { Examination } from '../../types';

const EXAMINATIONS_TABLE = 'Examinations';

export async function recreatePapPdf(request: HttpRequest, context: InvocationContext) {
    try {
        const user = requireAuth(request);
        if (!user) return unauthorizedResponse();
        if (!requireRole(user, ['doctor', 'admin'])) return errorResponse('Forbidden', 403);

        const examinationId = request.params.id;
        if (!examinationId) return errorResponse('Examination ID is required', 400);

        const exam = await getEntity<Examination>(EXAMINATIONS_TABLE, 'EXAM', examinationId);
        if (!exam) return errorResponse('Examination not found', 404);
        if (exam.isDeleted) return errorResponse('Examination has been deleted', 404);
        if (exam.examinationType !== 'pap_test') return errorResponse('Recreate PDF is only available for PAP test examinations', 404);
        if (!exam.isSigned) return errorResponse('Examination has not been signed', 400);

        // If blob reference exists, check whether the blob is actually present
        if (exam.pdfBlobName) {
            const existsResult = await papPdfExists(exam.pdfBlobName);
            if (existsResult.exists) {
                // Blob is present — return it unchanged
                const blobResult = await readPapPdf(exam.pdfBlobName);
                if (!blobResult.missing) {
                    const filename = `${exam.mrn}_${exam.examDate.slice(0, 10)}.pdf`;
                    const hit = blobResult as { missing: false; buffer: Buffer; contentType: string };
                    return pdfResponse(hit.buffer, filename);
                }
            }
        }

        // Blob missing or no reference — recreate
        const previousSignedBy = exam.signedBy;
        const previousSignedByName = exam.signedByName;
        const now = new Date().toISOString();

        const result = await signAndStore({
            exam: exam as Examination & { etag: string },
            user,
            recreated: true,
            recreatedAt: now,
            recreatedByName: user.fullName || user.username
        });

        logPapPdfRecreated(user.userId, user.username, {
            examinationId,
            patientId: exam.patientId,
            mrn: exam.mrn,
            previousSignedBy,
            previousSignedByName,
            newPdfSha256: result.pdfSha256
        }).catch(() => {});

        context.log('PAP PDF recreated:', { examinationId, by: user.userId });

        // Read back the newly stored blob to stream it
        const freshBlob = await readPapPdf(result.pdfBlobName);
        if (freshBlob.missing) {
            // Should not happen right after upload — log and return 503
            context.error('Blob missing immediately after recreate upload:', result.pdfBlobName);
            return errorResponse('PDF was recreated but could not be retrieved. Try again.', 503);
        }

        const filename = `${exam.mrn}_${exam.examDate.slice(0, 10)}.pdf`;
        const freshHit = freshBlob as { missing: false; buffer: Buffer; contentType: string };
        return pdfResponse(freshHit.buffer, filename);

    } catch (error: any) {
        context.error('Error in recreatePapPdf:', error);

        if (error?.message?.includes('Concurrency conflict')) {
            return errorResponse('PDF recreation conflicted with another operation. Please retry.', 409);
        }
        if (error instanceof QesSignError) {
            return errorResponse('Signing service unavailable', 502);
        }
        if (error instanceof QesConfigError) {
            return errorResponse('Signing service is not configured', 500);
        }
        return handleError(error, context);
    }
}

app.http('RecreatePapPdf', {
    methods: ['POST'],
    authLevel: 'anonymous',
    route: 'v1/examinations/{id}/pdf',
    handler: recreatePapPdf
});

// Made with Bob
