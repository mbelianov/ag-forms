import { app, HttpRequest, HttpResponseInit, InvocationContext } from '@azure/functions';
import { requireAuth, requireRole } from '../../shared/auth/authMiddleware';
import { handleError } from '../../shared/http/errorHandler';
import { successResponse, unauthorizedResponse, forbiddenResponse, errorResponse } from '../../shared/http/responseHelpers';
import { getEntity, updateEntity, ensureTableExists, getTableClient } from '../../shared/storage/tableClient';
import { validateExamination } from '../../shared/validation/validation';
import { logExaminationUpdated, logPapRevertedToDraft, logPapBlobDeleted, logPapBlobDeleteFailed } from '../../shared/audit/auditService';
import { deletePapPdfIfExists, markPapPdfPending } from '../../shared/storage/papBlobService';
import { serializeExaminationData, deserializeExaminationData } from '../../shared/storage/examinationSerializer';
import { Examination, Patient, ExaminationUpdateRequest } from '../../types';

const EXAMINATIONS_TABLE = 'Examinations';
const PATIENTS_TABLE = 'Patients';

/** Signature and PDF fields that are removed from storage when a PAP test is reverted to draft. */
const REVERT_CLEARED_FIELDS = [
    'signedBy', 'signedByName', 'signedAt', 'signatureProvider',
    'signatureEnvelope', 'pdfBlobName', 'pdfSha256'
] as const;

/**
 * Replace-mode write (Merge mode cannot remove properties). Maps 412 to the
 * "Concurrency conflict" message the handler turns into HTTP 409.
 */
async function replaceEntity(entity: any, etag: string): Promise<void> {
    try {
        await getTableClient(EXAMINATIONS_TABLE).updateEntity(entity, 'Replace', { etag });
    } catch (error: any) {
        if (error.statusCode === 412) {
            throw new Error('Concurrency conflict: Entity was modified by another process');
        }
        throw new Error(`Failed to update entity in ${EXAMINATIONS_TABLE}: ${error.message}`);
    }
}

function withoutSignatureFields<T extends Record<string, any>>(entity: T): T {
    const copy: any = { ...entity, isSigned: false };
    for (const field of REVERT_CLEARED_FIELDS) delete copy[field];
    return copy;
}

export async function updateExamination(request: HttpRequest, context: InvocationContext): Promise<HttpResponseInit> {
    try {
        const user = await requireAuth(request);
        if (!user) {
            return unauthorizedResponse('Authentication required');
        }

        const hasRole = requireRole(user, ['doctor', 'admin', 'pap_expert']);
        if (!hasRole) {
            return forbiddenResponse('Doctor or admin role required');
        }

        await ensureTableExists(EXAMINATIONS_TABLE);

        // Get examination ID from route parameter
        const examinationId = request.params.id;
        if (!examinationId) {
            return errorResponse('Examination ID is required', 400);
        }

        const body = await request.json() as ExaminationUpdateRequest;
        // Strip any client-supplied mrn — MRN is immutable once assigned.
        // T2: sign/PDF fields (isSigned, signedBy, signedByName, signedAt,
        //     signatureProvider, signatureEnvelope, pdfBlobName, pdfSha256)
        //     are NOT destructured here — they are server-controlled (T6).
        const {
            mrn: _discardedMrn, examDate, gestationalAge, gestationalAgeIsManual,
            findings, notes, status, data, etag, examinationType, patientAgeAtExam
        } = body;

        // Require ETag for optimistic concurrency
        if (!etag) {
            return errorResponse('ETag is required for updates', 400);
        }

        // Fetch the lookup entity (EXAM partition) — always available via direct key lookup
        const existingExam = await getEntity<Examination>(
            EXAMINATIONS_TABLE,
            'EXAM',
            examinationId
        );

        if (!existingExam) {
            return errorResponse('Examination not found', 404);
        }

        if (existingExam.isDeleted) {
            return errorResponse('Cannot update deleted examination', 400);
        }

        // Compute patientAgeAtExam server-side if not supplied by client (FLAG-08)
        let resolvedPatientAge: number | undefined = patientAgeAtExam !== undefined
            ? patientAgeAtExam
            : existingExam.patientAgeAtExam;

        if (patientAgeAtExam === undefined && !existingExam.patientAgeAtExam) {
            const resolvedExamDate = examDate || existingExam.examDate;
            try {
                const patient = await getEntity<Patient>(PATIENTS_TABLE, 'PATIENT', existingExam.patientId);
                if (patient?.birthDate && resolvedExamDate) {
                    resolvedPatientAge = Math.floor(
                        (new Date(resolvedExamDate).getTime() - new Date(patient.birthDate).getTime()) / (365.25 * 24 * 3600 * 1000)
                    );
                }
            } catch {
                // patient fetch failure is non-fatal for update
            }
        }

        // Validate with merged data.
        // T2: for pap_test completion rules, the validator needs the full merged data blob
        // (stored pap fields + any updates from the request). Deserialize the stored blob
        // only when the request doesn't supply new data, so the completion check sees the
        // full current state.
        const resolvedData = data !== undefined
            ? data
            : deserializeExaminationData(existingExam.data as any);
        const validationData = {
            patientId: existingExam.patientId,
            examDate: examDate || existingExam.examDate,
            status: status || existingExam.status,
            gestationalAge: gestationalAge !== undefined ? gestationalAge : existingExam.gestationalAge,
            gestationalAgeIsManual: gestationalAgeIsManual !== undefined ? gestationalAgeIsManual : existingExam.gestationalAgeIsManual,
            findings: findings !== undefined ? findings : existingExam.findings,
            notes: notes !== undefined ? notes : existingExam.notes,
            data: resolvedData,
            examinationType: examinationType !== undefined ? examinationType : existingExam.examinationType,
            patientAgeAtExam: resolvedPatientAge
        };

        const validation = validateExamination(validationData);
        if (!validation.valid) {
            return errorResponse(validation.errors.join(', '), 400);
        }

        const now = new Date().toISOString();
        const changedFields: string[] = [];

        // Update lookup entity (EXAM partition)
        const updatedLookupEntity: Examination & { updatedBy: string } = {
            ...existingExam,
            etag: etag,
            updatedBy: user.userId,
            updatedAt: now
        };

        if (examDate !== undefined && examDate !== existingExam.examDate) {
            updatedLookupEntity.examDate = examDate;
            changedFields.push('examDate');
        }
        if (gestationalAge !== undefined && gestationalAge !== existingExam.gestationalAge) {
            updatedLookupEntity.gestationalAge = gestationalAge;
            changedFields.push('gestationalAge');
        }
        if (gestationalAgeIsManual !== undefined && gestationalAgeIsManual !== existingExam.gestationalAgeIsManual) {
            updatedLookupEntity.gestationalAgeIsManual = gestationalAgeIsManual;
            changedFields.push('gestationalAgeIsManual');
        }
        if (findings !== undefined && findings !== existingExam.findings) {
            updatedLookupEntity.findings = findings;
            changedFields.push('findings');
        }
        if (notes !== undefined && notes !== existingExam.notes) {
            updatedLookupEntity.notes = notes;
            changedFields.push('notes');
        }
        if (status !== undefined && status !== existingExam.status) {
            updatedLookupEntity.status = status as 'completed' | 'draft' | 'reviewed';
            changedFields.push('status');
        }
        if (data !== undefined) {
            // ST-03: Serialize using the shared utility
            updatedLookupEntity.data = serializeExaminationData(data) as any;
            changedFields.push('data');
        }
        if (examinationType !== undefined && examinationType !== existingExam.examinationType) {
            updatedLookupEntity.examinationType = examinationType;
            changedFields.push('examinationType');
        }
        if (resolvedPatientAge !== undefined && resolvedPatientAge !== existingExam.patientAgeAtExam) {
            updatedLookupEntity.patientAgeAtExam = resolvedPatientAge;
            changedFields.push('patientAgeAtExam');
        }

        updatedLookupEntity.updatedAt = now;
        updatedLookupEntity.updatedBy = user.userId;

        // CR-2 (D8, D13): a pap_test moving from completed/reviewed back to draft is a revert —
        // the signature and PDF are invalidated on both rows and the blob is deleted.
        const isPapRevert = existingExam.examinationType === 'pap_test'
            && (existingExam.status === 'completed' || existingExam.status === 'reviewed')
            && updatedLookupEntity.status === 'draft';

        // Update lookup entity
        if (isPapRevert) {
            await replaceEntity(withoutSignatureFields(updatedLookupEntity), etag);
        } else {
            await updateEntity(EXAMINATIONS_TABLE, updatedLookupEntity);
        }

        // ST-02: Use primaryRowKey for O(1) direct lookup of the primary entity —
        //        replaces the old for-await partition scan.
        if (existingExam.primaryRowKey) {
            const primaryEntity = await getEntity<Examination>(
                EXAMINATIONS_TABLE,
                `PATIENT_${existingExam.patientId}`,
                existingExam.primaryRowKey
            );

            if (primaryEntity) {
                const updatedPrimaryEntity: Examination & { updatedBy: string } = {
                    ...primaryEntity,
                    examDate: updatedLookupEntity.examDate,
                    gestationalAge: updatedLookupEntity.gestationalAge,
                    findings: updatedLookupEntity.findings,
                    notes: updatedLookupEntity.notes,
                    status: updatedLookupEntity.status,
                    examinationType: updatedLookupEntity.examinationType,
                    data: updatedLookupEntity.data,
                    patientAgeAtExam: updatedLookupEntity.patientAgeAtExam,
                    // T2: preserve isSigned on primary row (T6 writes it; we must not reset it)
                    isSigned: updatedLookupEntity.isSigned,
                    updatedAt: now,
                    updatedBy: user.userId
                };
                if (isPapRevert) {
                    await replaceEntity({ ...withoutSignatureFields(updatedPrimaryEntity), etag: '*' }, '*');
                } else {
                    await updateEntity(EXAMINATIONS_TABLE, updatedPrimaryEntity);
                }
            }
        }

        if (isPapRevert) {
            await finishPapRevert(existingExam, user, context);
        }

        await logExaminationUpdated(user.userId, examinationId, changedFields);

        context.log('Examination updated:', { examinationId, changedFields, updatedBy: user.userId });

        // Return updated entity without etag in response
        const responseEntity = isPapRevert
            ? withoutSignatureFields(updatedLookupEntity)
            : { ...updatedLookupEntity };
        delete responseEntity.etag;

        return successResponse({
            message: 'Examination updated successfully',
            examination: responseEntity
        });
    } catch (error: any) {
        context.error('Error in updateExamination:', error);
        
        // Handle concurrency conflicts
        if (error.message && error.message.includes('Concurrency conflict')) {
            return errorResponse('Examination was modified by another user. Please refresh and try again.', 409);
        }
        
        return handleError(error, context);
    }
}

/** Delete the revoked PDF blob (failure never blocks the update) and write the audit record. */
async function finishPapRevert(
    existingExam: Examination,
    user: { userId: string; username: string },
    context: InvocationContext
): Promise<void> {
    const auditBase = {
        examinationId: existingExam.examinationId,
        patientId: existingExam.patientId,
        mrn: existingExam.mrn
    };

    if (existingExam.pdfBlobName) {
        try {
            await deletePapPdfIfExists(existingExam.pdfBlobName);
            logPapBlobDeleted(user.userId, user.username, { ...auditBase, trigger: 'revert_to_draft' })
                .catch(() => { /* non-fatal */ });
        } catch (blobErr: any) {
            context.error('PAP PDF blob delete failed on revert:', existingExam.examinationId, blobErr?.message);
            // A revoked report must not survive: let the 14-day orphan rule remove it.
            await markPapPdfPending(existingExam.pdfBlobName).catch(() => { /* best-effort */ });
            logPapBlobDeleteFailed(user.userId, user.username, {
                ...auditBase,
                trigger: 'revert_to_draft',
                errorCode: blobErr?.code || blobErr?.errorCode || 'UNKNOWN'
            }).catch(() => { /* non-fatal */ });
        }
    }

    await logPapRevertedToDraft(user.userId, user.username, {
        ...auditBase,
        previousStatus: existingExam.status,
        previousIsSigned: existingExam.isSigned === true,
        previousSignedBy: existingExam.signedBy
    });
}

app.http('UpdateExamination', {
    methods: ['PUT'],
    authLevel: 'anonymous',
    route: 'v1/examinations/{id}',
    handler: updateExamination
});

// Made with Bob
