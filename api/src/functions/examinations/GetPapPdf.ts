/**
 * GET /v1/examinations/{id}/pdf  (T6 / Story 7 AC1–3, Story 9 AC4, Story 12 AC6)
 *
 * Streams the signed PAP PDF to the caller:
 *   - 404 if exam not found, deleted, not pap_test, or never signed
 *   - 410 if blob reference present but blob missing (self-heal: clear pdfBlobName/pdfSha256)
 *   - 200 with binary PDF otherwise
 *
 * ETag conflicts during the self-heal dereference are ignored (non-fatal).
 */

import { app, HttpRequest, InvocationContext } from '@azure/functions';
import { requireAuth, requireRole } from '../../shared/auth/authMiddleware';
import { handleError } from '../../shared/http/errorHandler';
import { errorResponse, unauthorizedResponse, pdfResponse } from '../../shared/http/responseHelpers';
import { getEntity } from '../../shared/storage/tableClient';
import { readPapPdf } from '../../shared/storage/papBlobService';
import { dereferencePapBlob } from '../../shared/pdf/dereferencePapBlob';
import { logPapPdfDownloaded, logPapBlobMissingDetected } from '../../shared/audit/auditService';
import type { Examination } from '../../types';

const EXAMINATIONS_TABLE = 'Examinations';

export async function getPapPdf(request: HttpRequest, context: InvocationContext) {
    try {
        const user = requireAuth(request);
        if (!user) return unauthorizedResponse();
        if (!requireRole(user, ['doctor', 'admin', 'viewer', 'pap_expert'])) return errorResponse('Forbidden', 403);

        const examinationId = request.params.id;
        if (!examinationId) return errorResponse('Examination ID is required', 400);

        const exam = await getEntity<Examination>(EXAMINATIONS_TABLE, 'EXAM', examinationId);
        if (!exam) return errorResponse('Examination not found', 404);
        if (exam.isDeleted) return errorResponse('Examination has been deleted', 404);
        if (exam.examinationType !== 'pap_test') return errorResponse('PDF is only available for PAP test examinations', 404);
        if (!exam.isSigned || !exam.pdfBlobName) return errorResponse('Examination has not been signed', 404);

        // Try to read the blob
        const blobResult = await readPapPdf(exam.pdfBlobName);

        if (blobResult.missing) {
            // Self-heal: dereference the stale blob reference
            await dereferencePapBlob(exam);

            logPapBlobMissingDetected(user.userId, user.username, {
                examinationId,
                patientId: exam.patientId,
                mrn: exam.mrn,
                dereferenced: true
            }).catch(() => {});

            return errorResponse('PDF is no longer available. Use "Recreate PDF" to generate a new one.', 410);
        }

        // Audit download
        logPapPdfDownloaded(user.userId, user.username, {
            examinationId,
            patientId: exam.patientId,
            mrn: exam.mrn
        }).catch(() => {});

        const filename = `${exam.mrn}_${exam.examDate.slice(0, 10)}.pdf`;
        const hit = blobResult as { missing: false; buffer: Buffer; contentType: string };
        return pdfResponse(hit.buffer, filename);

    } catch (error: any) {
        context.error('Error in getPapPdf:', error);
        return handleError(error, context);
    }
}

app.http('GetPapPdf', {
    methods: ['GET'],
    authLevel: 'anonymous',
    route: 'v1/examinations/{id}/pdf',
    handler: getPapPdf
});

// Made with Bob
