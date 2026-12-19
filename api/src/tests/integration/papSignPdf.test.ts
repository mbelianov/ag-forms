declare const describe: any;
declare const test: any;
declare const expect: any;
declare const beforeEach: any;
declare const afterEach: any;
declare const jest: any;

/**
 * Integration tests for T6: SignExamination, GetPapPdf, RecreatePapPdf.
 *
 * Table Storage runs against Azurite.
 * papBlobService, papPdfRenderer, and qesProvider are mocked — no real blobs or PDFs.
 */

// ── Mocks ──────────────────────────────────────────────────────────────────────

const FAKE_PDF = Buffer.from('%PDF-1.4 integration-test');
const FAKE_SHA256 = 'aaabbbccc111222333444555666777888999000aaabbbccc111222333444555666';
const FAKE_BLOB_NAME = 'pap/exam-sign-test/00000000-0000-0000-0000-000000000001.pdf';

jest.mock('../../shared/storage/papBlobService', () => ({
    uploadPapPdf: jest.fn().mockResolvedValue({ blobName: FAKE_BLOB_NAME }),
    commitPapPdf: jest.fn().mockResolvedValue(undefined),
    readPapPdf: jest.fn().mockResolvedValue({ missing: false, buffer: FAKE_PDF, contentType: 'application/pdf' }),
    papPdfExists: jest.fn().mockResolvedValue({ exists: true, blobName: FAKE_BLOB_NAME }),
    deletePapPdfIfExists: jest.fn().mockResolvedValue(true),
    buildBlobName: jest.fn().mockReturnValue(FAKE_BLOB_NAME)
}));

jest.mock('../../shared/pdf/papPdfRenderer', () => ({
    renderPapPdf: jest.fn().mockResolvedValue({ buffer: FAKE_PDF, sha256: FAKE_SHA256 })
}));

jest.mock('../../shared/qes/qesProvider', () => {
    const original = jest.requireActual('../../shared/qes/qesProvider');
    return {
        ...original,
        getQesProvider: jest.fn().mockReturnValue({
            key: 'mock',
            sign: jest.fn().mockResolvedValue({
                signatureEnvelope: 'MOCK_SIG_v1:' + FAKE_SHA256,
                signerName: 'Dr. Test',
                signedAt: new Date().toISOString(),
                provider: 'mock',
                providerDurationMs: 50
            })
        })
    };
});

// ── Imports (after mocks) ──────────────────────────────────────────────────────

import { signExamination } from '../../functions/examinations/SignExamination';
import { getPapPdf } from '../../functions/examinations/GetPapPdf';
import { getPapPdfPreview } from '../../functions/examinations/GetPapPdfPreview';
import { recreatePapPdf } from '../../functions/examinations/RecreatePapPdf';
import { createTestUser, createTestPatient, cleanupTestData, seedCounter, mockHttpRequest, mockInvocationContext } from '../testUtils';
import { createExamination } from '../../functions/examinations/CreateExamination';
import { getTableClient } from '../../shared/storage/tableClient';

const parseBody = (r: any) => JSON.parse(r.body);

// ── Helpers ────────────────────────────────────────────────────────────────────

async function createSignedPapExam(doctor: any, patient: any): Promise<{ examinationId: string }> {
    // Create a completed pap_test
    const createResp = await createExamination(mockHttpRequest('POST', {
        patientId: patient.patientId,
        examDate: new Date().toISOString(),
        status: 'completed',
        examinationType: 'pap_test',
        data: { fetuses: [{ index: 0, pap: {
            specimenAdequacy: 'Satisfactory',
            generalCategorization: 'Negative for Intraepithelial Lesion or Malignancy',
            bethesdaInterpretation: 'NILM'
        } }] }
    }, { cookie: `session_token=${doctor.token}` }), mockInvocationContext());
    expect(createResp.status).toBe(201);
    const examinationId = parseBody(createResp).data.examination.examinationId;

    // Sign it
    const signReq = mockHttpRequest('POST', {}, { cookie: `session_token=${doctor.token}` });
    (signReq as any).params = { id: examinationId };
    const signResp = await signExamination(signReq, mockInvocationContext());
    expect(signResp.status).toBe(200);

    return { examinationId };
}

// ── Setup ──────────────────────────────────────────────────────────────────────

describe('PAP Sign / GetPdf / RecreatePdf (T6)', () => {
    beforeEach(async () => {
        await cleanupTestData();
        await seedCounter(0);
        jest.clearAllMocks();
        // Re-apply defaults after clearAllMocks
        const blobMod = require('../../shared/storage/papBlobService');
        blobMod.uploadPapPdf.mockResolvedValue({ blobName: FAKE_BLOB_NAME });
        blobMod.commitPapPdf.mockResolvedValue(undefined);
        blobMod.readPapPdf.mockResolvedValue({ missing: false, buffer: FAKE_PDF, contentType: 'application/pdf' });
        blobMod.papPdfExists.mockResolvedValue({ exists: true, blobName: FAKE_BLOB_NAME });
        blobMod.deletePapPdfIfExists.mockResolvedValue(true);

        const pdfMod = require('../../shared/pdf/papPdfRenderer');
        pdfMod.renderPapPdf.mockResolvedValue({ buffer: FAKE_PDF, sha256: FAKE_SHA256 });

        const qesMod = require('../../shared/qes/qesProvider');
        qesMod.getQesProvider.mockReturnValue({
            key: 'mock',
            sign: jest.fn().mockResolvedValue({
                signatureEnvelope: 'MOCK_SIG_v1:' + FAKE_SHA256,
                signerName: 'Dr. Test',
                signedAt: new Date().toISOString(),
                provider: 'mock',
                providerDurationMs: 50
            })
        });
    });

    afterEach(async () => { await cleanupTestData(); });

    // ── SignExamination ────────────────────────────────────────────────────────

    describe('POST /v1/examinations/{id}/sign', () => {

        test('happy path: signs a completed pap_test and returns sign fields', async () => {
            const doctor = await createTestUser('doctor');
            const patient = await createTestPatient();
            const createResp = await createExamination(mockHttpRequest('POST', {
                patientId: patient.patientId,
                examDate: new Date().toISOString(),
                status: 'completed',
                examinationType: 'pap_test',
                data: { fetuses: [{ index: 0, pap: {
                    specimenAdequacy: 'Satisfactory',
                    generalCategorization: 'Negative for Intraepithelial Lesion or Malignancy',
                    bethesdaInterpretation: 'NILM'
                } }] }
            }, { cookie: `session_token=${doctor.token}` }), mockInvocationContext());
            expect(createResp.status).toBe(201);
            const examinationId = parseBody(createResp).data.examination.examinationId;

            const signReq = mockHttpRequest('POST', {}, { cookie: `session_token=${doctor.token}` });
            (signReq as any).params = { id: examinationId };
            const resp = await signExamination(signReq, mockInvocationContext());
            const body = parseBody(resp);

            expect(resp.status).toBe(200);
            expect(body.data.isSigned).toBe(true);
            expect(body.data.signedBy).toBe(doctor.user.userId);
            expect(body.data.pdfSha256).toBe(FAKE_SHA256);
            // blob name must NOT be exposed to client
            expect(JSON.stringify(body)).not.toContain(FAKE_BLOB_NAME);
        });

        test('sign fields are written to both EXAM and PATIENT_ rows', async () => {
            const doctor = await createTestUser('doctor');
            const patient = await createTestPatient();
            const { examinationId } = await createSignedPapExam(doctor, patient);

            const table = getTableClient('Examinations');
            const examRow = await table.getEntity<any>('EXAM', examinationId);
            expect(examRow.isSigned).toBe(true);
            expect(examRow.pdfBlobName).toBe(FAKE_BLOB_NAME);

            // Verify PATIENT_ row also has isSigned
            const primaryRowKey = examRow.primaryRowKey;
            if (primaryRowKey) {
                const patientRow = await table.getEntity<any>(`PATIENT_${patient.patientId}`, primaryRowKey);
                expect(patientRow.isSigned).toBe(true);
            }
        });

        test('idempotent: re-signing returns 200 without calling the QES provider again', async () => {
            const doctor = await createTestUser('doctor');
            const patient = await createTestPatient();
            const { examinationId } = await createSignedPapExam(doctor, patient);

            const qesMod = require('../../shared/qes/qesProvider');
            const signCallsBefore = qesMod.getQesProvider.mock.calls.length;

            // Second sign call
            const signReq = mockHttpRequest('POST', {}, { cookie: `session_token=${doctor.token}` });
            (signReq as any).params = { id: examinationId };
            const resp = await signExamination(signReq, mockInvocationContext());

            expect(resp.status).toBe(200);
            expect(parseBody(resp).data.isSigned).toBe(true);
            // QES must not have been called again
            expect(qesMod.getQesProvider.mock.calls.length).toBe(signCallsBefore);
        });

        test('rejects sign of a draft examination with 400', async () => {
            const doctor = await createTestUser('doctor');
            const patient = await createTestPatient();
            const createResp = await createExamination(mockHttpRequest('POST', {
                patientId: patient.patientId,
                examDate: new Date().toISOString(),
                status: 'draft',
                examinationType: 'pap_test',
                data: { fetuses: [{ index: 0 }] }
            }, { cookie: `session_token=${doctor.token}` }), mockInvocationContext());
            const examinationId = parseBody(createResp).data.examination.examinationId;

            const signReq = mockHttpRequest('POST', {}, { cookie: `session_token=${doctor.token}` });
            (signReq as any).params = { id: examinationId };
            const resp = await signExamination(signReq, mockInvocationContext());
            expect(resp.status).toBe(400);
        });

        test('rejects sign of a prenatal examination with 400', async () => {
            const doctor = await createTestUser('doctor');
            const patient = await createTestPatient();
            const createResp = await createExamination(mockHttpRequest('POST', {
                patientId: patient.patientId,
                examDate: new Date().toISOString(),
                status: 'completed',
                examinationType: 'prenatal',
                data: { fetuses: [{ index: 0 }] }
            }, { cookie: `session_token=${doctor.token}` }), mockInvocationContext());
            const examinationId = parseBody(createResp).data.examination.examinationId;

            const signReq = mockHttpRequest('POST', {}, { cookie: `session_token=${doctor.token}` });
            (signReq as any).params = { id: examinationId };
            const resp = await signExamination(signReq, mockInvocationContext());
            expect(resp.status).toBe(400);
        });

        test('QES provider offline → 502; exam stays in completed/unsigned state', async () => {
            const doctor = await createTestUser('doctor');
            const patient = await createTestPatient();
            const createResp = await createExamination(mockHttpRequest('POST', {
                patientId: patient.patientId,
                examDate: new Date().toISOString(),
                status: 'completed',
                examinationType: 'pap_test',
                data: { fetuses: [{ index: 0, pap: {
                    specimenAdequacy: 'Satisfactory',
                    generalCategorization: 'Negative for Intraepithelial Lesion or Malignancy',
                    bethesdaInterpretation: 'NILM'
                } }] }
            }, { cookie: `session_token=${doctor.token}` }), mockInvocationContext());
            const examinationId = parseBody(createResp).data.examination.examinationId;

            // Make QES fail
            const { QesSignError } = require('../../shared/qes/qesProvider');
            const qesMod = require('../../shared/qes/qesProvider');
            qesMod.getQesProvider.mockReturnValue({
                key: 'mock',
                sign: jest.fn().mockRejectedValue(new QesSignError('PROVIDER_OFFLINE', 'offline'))
            });

            const signReq = mockHttpRequest('POST', {}, { cookie: `session_token=${doctor.token}` });
            (signReq as any).params = { id: examinationId };
            const resp = await signExamination(signReq, mockInvocationContext());
            expect(resp.status).toBe(502);

            // Exam must remain unsigned
            const table = getTableClient('Examinations');
            const examRow = await table.getEntity<any>('EXAM', examinationId);
            expect(examRow.isSigned).toBe(false);
        });

        test('Table write failure → blob is deleted; exam stays unsigned', async () => {
            const doctor = await createTestUser('doctor');
            const patient = await createTestPatient();
            const createResp = await createExamination(mockHttpRequest('POST', {
                patientId: patient.patientId,
                examDate: new Date().toISOString(),
                status: 'completed',
                examinationType: 'pap_test',
                data: { fetuses: [{ index: 0, pap: {
                    specimenAdequacy: 'Satisfactory',
                    generalCategorization: 'Negative for Intraepithelial Lesion or Malignancy',
                    bethesdaInterpretation: 'NILM'
                } }] }
            }, { cookie: `session_token=${doctor.token}` }), mockInvocationContext());
            const examinationId = parseBody(createResp).data.examination.examinationId;

            const blobMod = require('../../shared/storage/papBlobService');
            blobMod.uploadPapPdf.mockResolvedValue({ blobName: FAKE_BLOB_NAME });

            // Make the Table updateEntity throw after the blob is uploaded
            // by giving signAndStore a bad etag on the EXAM entity.
            // We do this by directly patching the exam entity's etag in Azurite
            // and then having a concurrent writer consume it.
            const table = getTableClient('Examinations');
            const examRow = await table.getEntity<any>('EXAM', examinationId);
            // Consume the etag: a concurrent write makes the stored etag different
            await table.updateEntity({ ...examRow, notes: 'concurrent change' }, 'Merge');
            // examRow.etag is now stale; signAndStore will fetch a fresh copy from storage
            // which now has a fresh etag — so we can't stale it this way.
            // Instead: mock uploadPapPdf to succeed then mock the Table client's updateEntity
            // to simulate a 412 concurrency conflict mid-flight.
            const tableClientMod = require('../../shared/storage/tableClient');
            const originalUpdateEntity = tableClientMod.updateEntity;
            let callCount = 0;
            tableClientMod.updateEntity = jest.fn().mockImplementation(async (...args: any[]) => {
                callCount++;
                // First updateEntity call in signAndStore is the EXAM row write
                if (callCount === 1) {
                    throw new Error('Concurrency conflict: Entity was modified by another process');
                }
                return originalUpdateEntity(...args);
            });

            try {
                const signReq = mockHttpRequest('POST', {}, { cookie: `session_token=${doctor.token}` });
                (signReq as any).params = { id: examinationId };
                const resp = await signExamination(signReq, mockInvocationContext());
                // Concurrency conflict → 409; blob should have been deleted
                expect([409, 500].includes(resp.status)).toBe(true);
                expect(blobMod.deletePapPdfIfExists).toHaveBeenCalledWith(FAKE_BLOB_NAME);
            } finally {
                // Restore the original updateEntity
                tableClientMod.updateEntity = originalUpdateEntity;
            }
        });

        test('unauthenticated request returns 401', async () => {
            const signReq = mockHttpRequest('POST', {});
            (signReq as any).params = { id: 'exam-1' };
            const resp = await signExamination(signReq, mockInvocationContext());
            expect(resp.status).toBe(401);
        });

        test('viewer role cannot sign — returns 403', async () => {
            const viewer = await createTestUser('viewer');
            const signReq = mockHttpRequest('POST', {}, { cookie: `session_token=${viewer.token}` });
            (signReq as any).params = { id: 'exam-1' };
            const resp = await signExamination(signReq, mockInvocationContext());
            expect(resp.status).toBe(403);
        });

        test('pap_expert role can sign a completed pap_test (CR-2)', async () => {
            const doctor = await createTestUser('doctor');
            const expert = await createTestUser('pap_expert');
            const patient = await createTestPatient();
            const createResp = await createExamination(mockHttpRequest('POST', {
                patientId: patient.patientId,
                examDate: new Date().toISOString(),
                status: 'completed',
                examinationType: 'pap_test',
                data: { fetuses: [{ index: 0, pap: {
                    specimenAdequacy: 'Satisfactory',
                    generalCategorization: 'Negative for Intraepithelial Lesion or Malignancy',
                    bethesdaInterpretation: 'NILM'
                } }] }
            }, { cookie: `session_token=${doctor.token}` }), mockInvocationContext());
            const examinationId = parseBody(createResp).data.examination.examinationId;

            const signReq = mockHttpRequest('POST', {}, { cookie: `session_token=${expert.token}` });
            (signReq as any).params = { id: examinationId };
            const resp = await signExamination(signReq, mockInvocationContext());
            expect(resp.status).toBe(200);
        });
    });

    // ── GetPapPdf ──────────────────────────────────────────────────────────────

    describe('GET /v1/examinations/{id}/pdf', () => {

        test('returns 200 binary PDF for a signed exam', async () => {
            const doctor = await createTestUser('doctor');
            const patient = await createTestPatient();
            const { examinationId } = await createSignedPapExam(doctor, patient);

            const pdfReq = mockHttpRequest('GET', null, { cookie: `session_token=${doctor.token}` });
            (pdfReq as any).params = { id: examinationId };
            const resp = await getPapPdf(pdfReq, mockInvocationContext());

            expect(resp.status).toBe(200);
            expect(resp.headers!['Content-Type']).toBe('application/pdf');
            expect(resp.body).toEqual(FAKE_PDF);
        });

        test('returns 404 for unsigned exam', async () => {
            const doctor = await createTestUser('doctor');
            const patient = await createTestPatient();
            const createResp = await createExamination(mockHttpRequest('POST', {
                patientId: patient.patientId,
                examDate: new Date().toISOString(),
                status: 'completed',
                examinationType: 'pap_test',
                data: { fetuses: [{ index: 0, pap: {
                    specimenAdequacy: 'Satisfactory',
                    generalCategorization: 'Negative for Intraepithelial Lesion or Malignancy',
                    bethesdaInterpretation: 'NILM'
                } }] }
            }, { cookie: `session_token=${doctor.token}` }), mockInvocationContext());
            const examinationId = parseBody(createResp).data.examination.examinationId;

            const pdfReq = mockHttpRequest('GET', null, { cookie: `session_token=${doctor.token}` });
            (pdfReq as any).params = { id: examinationId };
            const resp = await getPapPdf(pdfReq, mockInvocationContext());
            expect(resp.status).toBe(404);
        });

        test('returns 410 when blob is missing; self-heals by clearing pdfBlobName', async () => {
            const doctor = await createTestUser('doctor');
            const patient = await createTestPatient();
            const { examinationId } = await createSignedPapExam(doctor, patient);

            // Make blob read return missing
            const blobMod = require('../../shared/storage/papBlobService');
            blobMod.readPapPdf.mockResolvedValue({ missing: true });

            const pdfReq = mockHttpRequest('GET', null, { cookie: `session_token=${doctor.token}` });
            (pdfReq as any).params = { id: examinationId };
            const resp = await getPapPdf(pdfReq, mockInvocationContext());

            expect(resp.status).toBe(410);

            // After self-heal, pdfBlobName should be cleared on EXAM row
            const table = getTableClient('Examinations');
            const examRow = await table.getEntity<any>('EXAM', examinationId);
            expect(examRow.pdfBlobName).toBeUndefined();
            // But isSigned and signer info must remain
            expect(examRow.isSigned).toBe(true);
            expect(examRow.signedBy).toBeTruthy();
        });

        test('returns 404 for non-pap_test exam', async () => {
            const doctor = await createTestUser('doctor');
            const patient = await createTestPatient();
            const createResp = await createExamination(mockHttpRequest('POST', {
                patientId: patient.patientId,
                examDate: new Date().toISOString(),
                status: 'completed',
                examinationType: 'prenatal',
                data: { fetuses: [{ index: 0 }] }
            }, { cookie: `session_token=${doctor.token}` }), mockInvocationContext());
            const examinationId = parseBody(createResp).data.examination.examinationId;

            const pdfReq = mockHttpRequest('GET', null, { cookie: `session_token=${doctor.token}` });
            (pdfReq as any).params = { id: examinationId };
            const resp = await getPapPdf(pdfReq, mockInvocationContext());
            expect(resp.status).toBe(404);
        });

        test('viewer role can download PDF', async () => {
            const doctor = await createTestUser('doctor');
            const viewer = await createTestUser('viewer');
            const patient = await createTestPatient();
            const { examinationId } = await createSignedPapExam(doctor, patient);

            const pdfReq = mockHttpRequest('GET', null, { cookie: `session_token=${viewer.token}` });
            (pdfReq as any).params = { id: examinationId };
            const resp = await getPapPdf(pdfReq, mockInvocationContext());
            expect(resp.status).toBe(200);
        });

        test('pap_expert role can download PDF (CR-2)', async () => {
            const doctor = await createTestUser('doctor');
            const expert = await createTestUser('pap_expert');
            const patient = await createTestPatient();
            const { examinationId } = await createSignedPapExam(doctor, patient);

            const pdfReq = mockHttpRequest('GET', null, { cookie: `session_token=${expert.token}` });
            (pdfReq as any).params = { id: examinationId };
            const resp = await getPapPdf(pdfReq, mockInvocationContext());
            expect(resp.status).toBe(200);
        });

    });

    // ── GetPapPdfPreview (CR-1) ────────────────────────────────────────────────

    describe('GET /v1/examinations/{id}/pdf-preview', () => {
        async function createUnsigned(doctor: any, patient: any, status: 'draft' | 'completed', type = 'pap_test') {
            const createResp = await createExamination(mockHttpRequest('POST', {
                patientId: patient.patientId,
                examDate: new Date().toISOString(),
                status,
                examinationType: type,
                data: type === 'pap_test'
                    ? {
                        fetuses: [{ index: 0, pap: {
                            specimenAdequacy: 'Satisfactory',
                            generalCategorization: 'Negative for Intraepithelial Lesion or Malignancy',
                            bethesdaInterpretation: 'NILM'
                        } }]
                    }
                    : { fetuses: [{ index: 0 }] }
            }, { cookie: `session_token=${doctor.token}` }), mockInvocationContext());
            expect(createResp.status).toBe(201);
            return parseBody(createResp).data.examination.examinationId as string;
        }

        const preview = (token: string | undefined, id: string) => {
            const req = mockHttpRequest('GET', null, token ? { cookie: `session_token=${token}` } : {});
            (req as any).params = { id };
            return getPapPdfPreview(req, mockInvocationContext());
        };

        test.each(['draft', 'completed'] as const)('returns 200 binary _UNSIGNED PDF for a %s exam', async (status: 'draft' | 'completed') => {
            const doctor = await createTestUser('doctor');
            const patient = await createTestPatient();
            const id = await createUnsigned(doctor, patient, status);

            const resp = await preview(doctor.token, id);

            expect(resp.status).toBe(200);
            expect(resp.headers!['Content-Type']).toBe('application/pdf');
            expect(resp.headers!['Content-Disposition']).toMatch(/_UNSIGNED\.pdf"$/);
            expect(resp.body).toEqual(FAKE_PDF);
            const pdfMod = require('../../shared/pdf/papPdfRenderer');
            expect(pdfMod.renderPapPdf).toHaveBeenCalledWith(expect.objectContaining({ unsigned: true }));
        });

        test('stores nothing: no blob upload, no sign fields, status unchanged', async () => {
            const doctor = await createTestUser('doctor');
            const patient = await createTestPatient();
            const id = await createUnsigned(doctor, patient, 'completed');

            await preview(doctor.token, id);

            const blobMod = require('../../shared/storage/papBlobService');
            expect(blobMod.uploadPapPdf).not.toHaveBeenCalled();
            expect(blobMod.readPapPdf).not.toHaveBeenCalled();
            const row = await getTableClient('Examinations').getEntity<any>('EXAM', id);
            expect(row.isSigned).toBeFalsy();
            expect(row.pdfBlobName).toBeUndefined();
            expect(row.status).toBe('completed');
        });

        test('viewer role can preview', async () => {
            const doctor = await createTestUser('doctor');
            const viewer = await createTestUser('viewer');
            const patient = await createTestPatient();
            const id = await createUnsigned(doctor, patient, 'draft');

            expect((await preview(viewer.token, id)).status).toBe(200);
        });

        test('pap_expert role can preview (CR-2)', async () => {
            const doctor = await createTestUser('doctor');
            const expert = await createTestUser('pap_expert');
            const patient = await createTestPatient();
            const id = await createUnsigned(doctor, patient, 'draft');

            expect((await preview(expert.token, id)).status).toBe(200);
        });

        test('returns 409 for a signed exam (the signed PDF is served by /pdf)', async () => {
            const doctor = await createTestUser('doctor');
            const patient = await createTestPatient();
            const { examinationId } = await createSignedPapExam(doctor, patient);

            expect((await preview(doctor.token, examinationId)).status).toBe(409);
        });

        test('returns 404 for a non-pap_test exam', async () => {
            const doctor = await createTestUser('doctor');
            const patient = await createTestPatient();
            const id = await createUnsigned(doctor, patient, 'completed', 'prenatal');

            expect((await preview(doctor.token, id)).status).toBe(404);
        });

        test('returns 404 for an unknown exam', async () => {
            const doctor = await createTestUser('doctor');
            expect((await preview(doctor.token, 'does-not-exist')).status).toBe(404);
        });

        test('returns 401 without a session', async () => {
            expect((await preview(undefined, 'any-id')).status).toBe(401);
        });

        test('writes a PAP_PDF_DOWNLOADED audit entry flagged as unsigned', async () => {
            const doctor = await createTestUser('doctor');
            const patient = await createTestPatient();
            const id = await createUnsigned(doctor, patient, 'draft');

            await preview(doctor.token, id);
            await new Promise(r => setTimeout(r, 50)); // fire-and-forget audit

            const rows: any[] = [];
            for await (const e of getTableClient('AuditLogs').listEntities({
                queryOptions: { filter: `action eq 'PAP_PDF_DOWNLOADED'` }
            })) rows.push(e);
            expect(rows).toHaveLength(1);
            expect(JSON.parse(rows[0].details).unsigned).toBe(true);
        });
    });

    // ── RecreatePapPdf ─────────────────────────────────────────────────────────

    describe('POST /v1/examinations/{id}/pdf (recreate)', () => {

        test('returns existing PDF when blob is present (idempotent)', async () => {
            const doctor = await createTestUser('doctor');
            const patient = await createTestPatient();
            const { examinationId } = await createSignedPapExam(doctor, patient);

            const req = mockHttpRequest('POST', {}, { cookie: `session_token=${doctor.token}` });
            (req as any).params = { id: examinationId };
            const resp = await recreatePapPdf(req, mockInvocationContext());

            expect(resp.status).toBe(200);
            expect(resp.headers!['Content-Type']).toBe('application/pdf');
            // Blob existence check should have been called
            const blobMod = require('../../shared/storage/papBlobService');
            expect(blobMod.papPdfExists).toHaveBeenCalled();
        });

        test('recreates PDF when blob is missing', async () => {
            const doctor = await createTestUser('doctor');
            const patient = await createTestPatient();
            const { examinationId } = await createSignedPapExam(doctor, patient);

            const blobMod = require('../../shared/storage/papBlobService');
            blobMod.papPdfExists.mockResolvedValue({ exists: false });
            blobMod.readPapPdf.mockResolvedValue({ missing: false, buffer: FAKE_PDF, contentType: 'application/pdf' });

            const req = mockHttpRequest('POST', {}, { cookie: `session_token=${doctor.token}` });
            (req as any).params = { id: examinationId };
            const resp = await recreatePapPdf(req, mockInvocationContext());

            expect(resp.status).toBe(200);
            // A new sign call must have happened
            const qesMod = require('../../shared/qes/qesProvider');
            expect(qesMod.getQesProvider).toHaveBeenCalled();
        });

        test('returns 400 for unsigned exam', async () => {
            const doctor = await createTestUser('doctor');
            const patient = await createTestPatient();
            const createResp = await createExamination(mockHttpRequest('POST', {
                patientId: patient.patientId,
                examDate: new Date().toISOString(),
                status: 'completed',
                examinationType: 'pap_test',
                data: { fetuses: [{ index: 0, pap: {
                    specimenAdequacy: 'Satisfactory',
                    generalCategorization: 'Negative for Intraepithelial Lesion or Malignancy',
                    bethesdaInterpretation: 'NILM'
                } }] }
            }, { cookie: `session_token=${doctor.token}` }), mockInvocationContext());
            const examinationId = parseBody(createResp).data.examination.examinationId;

            const req = mockHttpRequest('POST', {}, { cookie: `session_token=${doctor.token}` });
            (req as any).params = { id: examinationId };
            const resp = await recreatePapPdf(req, mockInvocationContext());
            expect(resp.status).toBe(400);
        });

        test('signer is updated to the recreating user', async () => {
            const doctor = await createTestUser('doctor');
            const doctor2 = await createTestUser('doctor');
            const patient = await createTestPatient();
            const { examinationId } = await createSignedPapExam(doctor, patient);

            const blobMod = require('../../shared/storage/papBlobService');
            blobMod.papPdfExists.mockResolvedValue({ exists: false });
            blobMod.readPapPdf.mockResolvedValue({ missing: false, buffer: FAKE_PDF, contentType: 'application/pdf' });

            const req = mockHttpRequest('POST', {}, { cookie: `session_token=${doctor2.token}` });
            (req as any).params = { id: examinationId };
            const resp = await recreatePapPdf(req, mockInvocationContext());

            expect(resp.status).toBe(200);
            const table = getTableClient('Examinations');
            const examRow = await table.getEntity<any>('EXAM', examinationId);
            // signedBy should now be doctor2
            expect(examRow.signedBy).toBe(doctor2.user.userId);
        });

        test('unauthenticated request returns 401', async () => {
            const req = mockHttpRequest('POST', {});
            (req as any).params = { id: 'exam-1' };
            const resp = await recreatePapPdf(req, mockInvocationContext());
            expect(resp.status).toBe(401);
        });
    });
});

// Made with Bob
