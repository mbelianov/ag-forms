/**
 * Sign-and-store helper (T6 / Story 5, 7, 9, 12)
 *
 * Shared by SignExamination and RecreatePapPdf. Encapsulates:
 *   1. Render PDF via papPdfRenderer
 *   2. QES sign via getQesProvider
 *   3. Upload blob tagged `state=pending`
 *   4. Write sign fields to both EXAM and PATIENT_ rows
 *   5. Commit blob to `state=committed`
 *   6. If Table write fails → delete the orphan blob before re-throwing
 *
 * Returns the new sign fields for use by callers.
 */

import { v4 as uuidv4 } from 'uuid';
import type { Examination, Patient, TokenPayload } from '../../types';
import { renderPapPdf } from '../pdf/papPdfRenderer';
import { uploadPapPdf, commitPapPdf, deletePapPdfIfExists } from '../storage/papBlobService';
import { getQesProvider, QesSignError, QesConfigError } from '../qes/qesProvider';
import { getEntity, updateEntity } from '../storage/tableClient';
import { logPapSignAttempt } from '../audit/auditService';

const EXAMINATIONS_TABLE = 'Examinations';
const PATIENTS_TABLE = 'Patients';

// ── Types ──────────────────────────────────────────────────────────────────────

export interface SignAndStoreOptions {
    /** The current EXAM-row entity with its etag */
    exam: Examination & { etag: string; primaryRowKey?: string };
    /** The signer */
    user: TokenPayload;
    /** If true, adds a "recreated" notice to the PDF */
    recreated?: boolean;
    recreatedAt?: string;
    recreatedByName?: string;
}

export interface SignAndStoreResult {
    isSigned: true;
    signedBy: string;
    signedByName: string;
    signedAt: string;
    signatureProvider: string;
    signatureEnvelope: string;
    pdfBlobName: string;
    pdfSha256: string;
    providerDurationMs: number;
}

// ── Implementation ─────────────────────────────────────────────────────────────

export async function signAndStore(opts: SignAndStoreOptions): Promise<SignAndStoreResult> {
    const { exam, user, recreated, recreatedAt, recreatedByName } = opts;
    const totalStart = Date.now();

    // 1. Fetch patient for birth date (non-fatal if unavailable)
    const patient = await getEntity<Patient>(PATIENTS_TABLE, 'PATIENT', exam.patientId)
        .catch(() => null);

    // 2. Render PDF
    const { buffer, sha256 } = await renderPapPdf({
        examination: exam,
        patientName: exam.patientName,
        patientBirthDate: patient?.birthDate,
        signerName: user.fullName || user.username,
        signedAt: new Date().toISOString(),   // placeholder — updated after QES
        signatureProvider: (process.env.QES_PROVIDER || 'mock').toLowerCase(),
        recreated: recreated ?? false,
        recreatedAt,
        recreatedByName
    });

    // 3. QES sign
    const provider = getQesProvider();
    const signerInfo = { userId: user.userId, signerName: user.fullName || user.username };
    const qesResult = await provider.sign(sha256, signerInfo);

    // Re-render with actual signedAt from QES
    const { buffer: finalBuffer, sha256: finalSha256 } = await renderPapPdf({
        examination: exam,
        patientName: exam.patientName,
        patientBirthDate: patient?.birthDate,
        signerName: qesResult.signerName,
        signedAt: qesResult.signedAt,
        signatureProvider: qesResult.provider,
        recreated: recreated ?? false,
        recreatedAt,
        recreatedByName
    });

    // 4. Upload blob (pending)
    const { blobName } = await uploadPapPdf(exam.examinationId, finalBuffer);

    // 5. Write sign fields to both EXAM and PATIENT_ rows
    const signFields = {
        isSigned: true as const,
        signedBy: user.userId,
        signedByName: qesResult.signerName,
        signedAt: qesResult.signedAt,
        signatureProvider: qesResult.provider,
        signatureEnvelope: qesResult.signatureEnvelope,
        pdfBlobName: blobName,
        pdfSha256: finalSha256
    };

    try {
        // Update EXAM row (use incoming etag for concurrency)
        const updatedExam: Examination & { etag: string } = {
            ...exam,
            ...signFields,
            etag: exam.etag
        };
        await updateEntity(EXAMINATIONS_TABLE, updatedExam);

        // Update PATIENT_ row (force etag="*" — sign fields are additive and low-conflict)
        if (exam.primaryRowKey) {
            const primaryExam = await getEntity<Examination>(
                EXAMINATIONS_TABLE,
                `PATIENT_${exam.patientId}`,
                exam.primaryRowKey
            );
            if (primaryExam) {
                await updateEntity(EXAMINATIONS_TABLE, {
                    ...primaryExam,
                    ...signFields,
                    etag: '*'
                });
            }
        }
    } catch (err: any) {
        // Table write failed — delete the orphan blob before re-throwing
        await deletePapPdfIfExists(blobName).catch(() => { /* best-effort */ });
        throw err;
    }

    // 6. Commit blob
    await commitPapPdf(blobName).catch(() => { /* non-fatal — lifecycle policy is the backstop */ });

    const totalDurationMs = Date.now() - totalStart;

    // Audit (non-fatal)
    logPapSignAttempt(user.userId, user.username, {
        examinationId: exam.examinationId,
        patientId: exam.patientId,
        mrn: exam.mrn,
        success: true,
        providerDurationMs: qesResult.providerDurationMs,
        totalDurationMs,
        signatureProvider: qesResult.provider
    }).catch(() => { /* audit failures never break the flow */ });

    return { ...signFields, providerDurationMs: qesResult.providerDurationMs };
}

// Made with Bob
