/**
 * POST /v1/examinations/{id}/email-report-zip (T7 / Story 6, Story 9 AC4–6)
 *
 * Sends the signed PAP PDF inside a password-protected (or plain) ZIP using the
 * caller's saved SMTP provider.  The existing `email-report` endpoint is unchanged.
 *
 * Flow:
 *   auth → role → validate body → load examination (pap_test, isSigned, not deleted)
 *   → load patient → resolve recipient → check blob readable (410 if missing)
 *   → check master key → load provider → decrypt secret
 *   → build ZIP in memory (@zip.js/zip.js, AES-256 or plain)
 *   → check attachment size (≤ 10 MB)
 *   → send email → (re-encrypt if key rotated) → audit
 *   → set status=reviewed (best-effort, ETag fail non-fatal)
 *   → 202
 */

import { app, HttpRequest, HttpResponseInit, InvocationContext } from '@azure/functions';
import { requireAuth, requireRole } from '../../shared/auth/authMiddleware';
import { handleError } from '../../shared/http/errorHandler';
import {
    successResponse,
    errorResponse,
    unauthorizedResponse,
    forbiddenResponse,
    validationErrorResponse
} from '../../shared/http/responseHelpers';
import { ensureTableExists, getEntity, updateEntity } from '../../shared/storage/tableClient';
import { validateEmailReportZip } from '../../shared/validation/validation';
import { readPapPdf } from '../../shared/storage/papBlobService';
import { dereferencePapBlob } from '../../shared/pdf/dereferencePapBlob';
import { renderUnsignedPapPreview, unsignedPdfFileName } from '../../shared/pdf/renderUnsignedPapPreview';
import {
    EMAIL_PROVIDER_PARTITION,
    USERS_TABLE,
    loadMasterKey,
    decryptSecret,
    encryptSecret,
    sendEmail,
    EmailSendError,
    EmailCryptoAad,
    EncryptedEmailSecret,
    EMAIL_FAILURE_MESSAGES,
    DEFAULT_EMAIL_FOOTER
} from '../../shared/email';
import {
    logPapZipEmailSent,
    logPapStatusReviewed,
    logPapBlobMissingDetected
} from '../../shared/audit/auditService';
import { EXAM_TYPES } from '../../constants/examinationTypes';
import { Examination, Patient, EmailProviderSettings } from '../../types';

// @zip.js/zip.js is a CommonJS-compatible ESM package — require() works under ts-node/CommonJS
// eslint-disable-next-line @typescript-eslint/no-var-requires
const zipjs = require('@zip.js/zip.js');

const EXAMINATIONS_TABLE = 'Examinations';
const PATIENTS_TABLE = 'Patients';

/** Maximum uncompressed attachment size (bytes) checked before SMTP is opened. */
const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024; // 10 MB

/** Returns the label for an examination type key, or falls back to the raw key. */
function getExamTypeLabel(key: string | undefined): string {
    if (!key) return 'Examination';
    const found = EXAM_TYPES.find(t => t.key === key);
    return found ? found.label : key;
}

/** Formats the attachment file name: {mrn}_{examDate}.pdf */
function defaultFileName(mrn: string, examDate: string): string {
    const datePart = (examDate || '').slice(0, 10).replace(/[^0-9-]/g, '') || 'date';
    const mrnPart = (mrn || 'report').replace(/[^A-Za-z0-9_-]/g, '_');
    return `${mrnPart}_${datePart}.pdf`;
}

/** Formats the default subject: PAP report — {YYYY-MM-DD} */
function defaultSubject(examDate: string): string {
    const label = getExamTypeLabel('pap_test');
    const datePart = (examDate || '').slice(0, 10) || 'unknown date';
    return `${label} report \u2014 ${datePart}`;
}

/**
 * Build a ZIP buffer in memory containing a single PDF entry.
 * Uses @zip.js/zip.js with useWebWorkers:false (Node environment).
 * AES-256 (encryptionStrength:3, zipCrypto:false) when password supplied.
 */
async function buildZipBuffer(pdfBuffer: Buffer, fileName: string, password?: string): Promise<Buffer> {
    const { BlobWriter, BlobReader, ZipWriter } = zipjs;

    const zipWriterOptions: Record<string, any> = { useWebWorkers: false };
    if (password) {
        zipWriterOptions.password = password;
        zipWriterOptions.encryptionStrength = 3;  // AES-256
        zipWriterOptions.zipCrypto = false;        // WinZip AES, not legacy ZipCrypto
    }

    const zipBlobWriter = new BlobWriter('application/zip');
    const zipWriter = new ZipWriter(zipBlobWriter, zipWriterOptions);

    const pdfBlob = new Blob([new Uint8Array(pdfBuffer)], { type: 'application/pdf' });
    const pdfBlobReader = new BlobReader(pdfBlob);
    await zipWriter.add(fileName, pdfBlobReader);
    await zipWriter.close();

    const zipBlob: Blob = await zipBlobWriter.getData();
    const arrayBuffer = await zipBlob.arrayBuffer();
    return Buffer.from(arrayBuffer);
}

export async function emailReportZip(request: HttpRequest, context: InvocationContext): Promise<HttpResponseInit> {
    try {
        // ── 1. Auth & role ────────────────────────────────────────────────────
        const user = requireAuth(request);
        if (!user) {
            return unauthorizedResponse('Authentication required');
        }
        if (!requireRole(user, ['doctor', 'admin'])) {
            return forbiddenResponse('Doctor or admin role required');
        }

        // ── 2. Parse & validate body ──────────────────────────────────────────
        const body = await request.json() as any;
        const validation = validateEmailReportZip(body);
        if (!validation.valid) {
            return validationErrorResponse(validation.errors);
        }

        const encryptZip: boolean = body.encrypt_zip !== false; // default true
        const zipPassword: string | undefined = encryptZip ? body.zip_password : undefined;
        const { recipient_email, subject, message } = body;

        // ── 3. Load examination ───────────────────────────────────────────────
        const examinationId = request.params.id;
        if (!examinationId) {
            return errorResponse('Examination ID is required', 400);
        }

        await ensureTableExists(EXAMINATIONS_TABLE);
        await ensureTableExists(PATIENTS_TABLE);

        const examination = await getEntity<Examination>(EXAMINATIONS_TABLE, 'EXAM', examinationId);
        if (!examination || examination.isDeleted) {
            return errorResponse('Examination not found', 404);
        }

        if (examination.examinationType !== 'pap_test') {
            return errorResponse('This endpoint is only available for PAP test examinations', 422);
        }

        // CR-1: an unsigned test is emailed as a preliminary, watermarked report rendered on demand.
        const isUnsigned = !examination.isSigned;

        if (!isUnsigned && !examination.pdfBlobName) {
            return errorResponse('No PDF available for this examination', 410);
        }

        // ── 4. Load patient ───────────────────────────────────────────────────
        const patient = await getEntity<Patient>(PATIENTS_TABLE, 'PATIENT', examination.patientId);
        if (!patient || patient.isDeleted) {
            return errorResponse('Patient not found', 404);
        }

        // ── 5. Resolve recipient ──────────────────────────────────────────────
        const overrideEmail = recipient_email?.trim() || '';
        const profileEmail = patient.email?.trim() || '';
        const recipientOverridden = overrideEmail.length > 0;
        const resolvedRecipient = recipientOverridden ? overrideEmail : profileEmail;

        if (!resolvedRecipient) {
            return errorResponse('No recipient email available', 422);
        }

        // ── 6. Get the PDF — must succeed before SMTP is opened ───────────────
        let pdfBuffer: Buffer;
        if (isUnsigned) {
            pdfBuffer = await renderUnsignedPapPreview(examination);
        } else {
            const blobResult = await readPapPdf(examination.pdfBlobName!);
            if (blobResult.missing) {
                // Self-heal (Story 12 AC6/AC7): clear the stale reference and audit once
                await dereferencePapBlob(examination);
                logPapBlobMissingDetected(user.userId, user.username, {
                    examinationId,
                    patientId: examination.patientId,
                    mrn: examination.mrn,
                    dereferenced: true
                }).catch(() => { /* non-fatal */ });
                return errorResponse('PDF is no longer available. Please recreate the PDF first.', 410);
            }
            pdfBuffer = (blobResult as { missing: false; buffer: Buffer; contentType: string }).buffer;
        }
        const pdfSizeKB = Math.round(pdfBuffer.length / 1024);

        if (pdfBuffer.length > MAX_ATTACHMENT_BYTES) {
            return errorResponse('PDF exceeds the maximum attachment size of 10 MB', 422);
        }

        // ── 7. Check master key ───────────────────────────────────────────────
        try {
            loadMasterKey('current');
        } catch {
            return errorResponse('Email settings are temporarily unavailable', 500);
        }

        // ── 8. Load provider ──────────────────────────────────────────────────
        await ensureTableExists(USERS_TABLE);
        const row = await getEntity<EmailProviderSettings>(USERS_TABLE, EMAIL_PROVIDER_PARTITION, user.userId);
        if (!row) {
            return errorResponse(
                'Configure your email provider in Email Settings',
                409,
                undefined,
                'EMAIL_PROVIDER_NOT_CONFIGURED'
            );
        }

        // ── 9. Decrypt provider secret ────────────────────────────────────────
        const aad: EmailCryptoAad = {
            userId: user.userId,
            provider: row.provider,
            host: row.host,
            port: Number(row.port),
            security: row.security,
            username: row.username
        };

        let smtpPassword: string;
        let keyRotated: boolean;
        try {
            const decrypted = decryptSecret(row, aad);
            smtpPassword = decrypted.plaintext;
            keyRotated = decrypted.keyRotated;
        } catch {
            context.error('Email provider secret could not be decrypted for user:', user.userId);
            return errorResponse('Email settings are temporarily unavailable', 500);
        }

        // ── 10. Build ZIP in memory ───────────────────────────────────────────
        const pdfFileName = isUnsigned
            ? unsignedPdfFileName(examination.mrn, examination.examDate)
            : defaultFileName(examination.mrn, examination.examDate);
        const zipBuffer = await buildZipBuffer(pdfBuffer, pdfFileName, zipPassword);
        const zipSizeKB = Math.round(zipBuffer.length / 1024);

        if (zipBuffer.length > MAX_ATTACHMENT_BYTES) {
            return errorResponse('ZIP attachment exceeds the maximum size of 10 MB', 422);
        }

        // ── 11. Compose email ─────────────────────────────────────────────────
        const resolvedSubject = subject?.trim() || defaultSubject(examination.examDate);
        const footer = row.footer?.trim() || DEFAULT_EMAIL_FOOTER;

        // Story 6 AC5: the body states that the attachment is a ZIP and, when encrypted,
        // that the password was provided separately and an AES-capable tool is required.
        const reportKind = isUnsigned ? 'preliminary, UNSIGNED report' : 'signed report';
        const zipNote = encryptZip && zipPassword
            ? `The attached file is a ZIP archive containing the ${reportKind} (PDF). `
                + 'The ZIP is password-protected with AES-256 encryption; the password has been provided to you separately. '
                + 'To open it, use an AES-capable tool such as 7-Zip or WinRAR (Windows Explorer cannot open AES-encrypted ZIP files).'
            : `The attached file is a ZIP archive containing the ${reportKind} (PDF).`;
        const unsignedNote = isUnsigned
            ? 'This report has NOT been signed yet. It is preliminary and may change before the final, signed report is issued.\n\n'
            : '';
        const baseMessage = message?.trim() ? `${message.trim()}\n\n` : '';
        const emailBody = `${baseMessage}${unsignedNote}${zipNote}\n\n${footer}`;

        const zipFileName = pdfFileName.replace(/\.pdf$/i, '.zip');

        // ── 12. Send email ────────────────────────────────────────────────────
        let failureCode: string | null = null;
        try {
            await sendEmail(
                {
                    host: row.host,
                    port: Number(row.port),
                    security: row.security,
                    username: row.username,
                    password: smtpPassword
                },
                {
                    fromEmail: row.fromEmail,
                    fromName: row.fromName,
                    to: resolvedRecipient,
                    subject: resolvedSubject,
                    text: emailBody,
                    attachments: [{ filename: zipFileName, content: zipBuffer, contentType: 'application/zip' }]
                },
                { logger: context }
            );
        } catch (error: any) {
            failureCode = error instanceof EmailSendError ? error.code : 'EMAIL_CONNECTION_FAILED';
        }

        // ── 13. Re-encrypt if key rotated on success ──────────────────────────
        if (!failureCode && keyRotated) {
            try {
                const rotated: Partial<EncryptedEmailSecret> = encryptSecret(smtpPassword, aad);
                await updateEntity(USERS_TABLE, {
                    partitionKey: EMAIL_PROVIDER_PARTITION,
                    rowKey: user.userId,
                    ...rotated,
                    etag: row.etag
                } as any);
            } catch (err: any) {
                context.warn('Could not re-encrypt rotated key for user:', user.userId, err?.message);
            }
        }

        // ── 14. Handle SMTP failure ───────────────────────────────────────────
        if (failureCode) {
            return errorResponse(
                EMAIL_FAILURE_MESSAGES[failureCode as keyof typeof EMAIL_FAILURE_MESSAGES] || EMAIL_FAILURE_MESSAGES.EMAIL_CONNECTION_FAILED,
                502,
                undefined,
                failureCode
            );
        }

        // ── 15. Set status → reviewed (best-effort, non-fatal) ────────────────
        // CR-1: only a signed test moves to reviewed; an unsigned preview never changes the status.
        try {
            const freshExam = isUnsigned
                ? null
                : await getEntity<Examination & { etag: string }>(EXAMINATIONS_TABLE, 'EXAM', examinationId);
            if (freshExam && !freshExam.isDeleted && freshExam.status !== 'reviewed') {
                await updateEntity(EXAMINATIONS_TABLE, { ...freshExam, status: 'reviewed' } as any);

                // Mirror on PATIENT_ row (force etag *)
                if (freshExam.primaryRowKey) {
                    const primaryExam = await getEntity<Examination>(
                        EXAMINATIONS_TABLE,
                        `PATIENT_${freshExam.patientId}`,
                        freshExam.primaryRowKey
                    );
                    if (primaryExam) {
                        await updateEntity(EXAMINATIONS_TABLE, { ...primaryExam, status: 'reviewed', etag: '*' } as any);
                    }
                }

                logPapStatusReviewed(user.userId, user.username, {
                    examinationId,
                    patientId: freshExam.patientId,
                    mrn: freshExam.mrn,
                    trigger: 'automatic_email'
                }).catch(() => { /* non-fatal */ });
            }
        } catch (err: any) {
            context.warn('Could not set status=reviewed after ZIP email:', err?.message);
        }

        // ── 16. Audit ─────────────────────────────────────────────────────────
        await logPapZipEmailSent(user.userId, user.username, {
            examinationId,
            patientId: patient.patientId,
            mrn: examination.mrn,
            recipientEmail: resolvedRecipient,
            recipientOverridden,
            zipEncrypted: encryptZip,
            pdfSizeKB,
            deliveryStatus: 'accepted',
            unsigned: isUnsigned
        });

        context.log('PAP ZIP email accepted:', {
            examinationId,
            zipSizeKB,
            pdfSizeKB,
            sentBy: user.userId,
            recipientOverridden,
            zipEncrypted: encryptZip
        });

        return successResponse({
            message: 'Report ZIP accepted for delivery',
            recipient_email: resolvedRecipient,
            delivery_status: 'accepted',
            recipient_overridden: recipientOverridden,
            zip_encrypted: encryptZip
        }, 202);

    } catch (error) {
        context.error('Error in emailReportZip:', error);
        return handleError(error, context);
    }
}

app.http('EmailReportZip', {
    methods: ['POST'],
    authLevel: 'anonymous',
    route: 'v1/examinations/{id}/email-report-zip',
    handler: emailReportZip
});

// Made with Bob
