/**
 * Integration tests for T8 — Delete cascades for PDF blobs (Story 12 AC8–10)
 *
 * Tests that:
 *  - DeleteExamination deletes the PAP PDF blob after soft-delete
 *  - DeleteExamination still succeeds when blob is missing (404 ignored)
 *  - DeleteExamination still succeeds when blob delete throws (non-fatal)
 *  - DeletePatient cascade deletes PAP PDF blobs for all pap_test exams
 *  - DeletePatient still succeeds when a blob is missing or throws
 *  - Non-pap_test examinations are not affected (no blob call)
 */

declare const describe: any;
declare const test: any;
declare const expect: any;
declare const jest: any;
declare const beforeEach: any;
declare const afterEach: any;

import { deleteExamination } from '../../functions/examinations/DeleteExamination';
import { deletePatient } from '../../functions/patients/DeletePatient';
import {
    createTestUser,
    createTestPatient,
    createTestExamination,
    cleanupTestData,
    seedCounter,
    mockHttpRequest,
    mockInvocationContext
} from '../testUtils';
import { getTableClient } from '../../shared/storage/tableClient';
import { _setBlobServiceClientForTest } from '../../shared/storage/papBlobService';

const parseBody = (response: any) => JSON.parse(response.body);

// ── Helpers ──────────────────────────────────────────────────────────────────

function withAuth(token: string) {
    return { cookie: `session_token=${token}` };
}

/**
 * Build a mock BlobServiceClient that counts delete calls and can optionally throw.
 */
function buildMockBlobClient(opts: { throwOnDelete?: boolean; missingOnDelete?: boolean } = {}) {
    const mockDelete = opts.throwOnDelete
        ? jest.fn().mockRejectedValue(Object.assign(new Error('Storage error'), { code: 'InternalError', statusCode: 500 }))
        : opts.missingOnDelete
            ? jest.fn().mockRejectedValue(Object.assign(new Error('BlobNotFound'), { code: 'BlobNotFound', statusCode: 404 }))
            : jest.fn().mockResolvedValue({});

    const mockBlockBlob = { delete: mockDelete };
    const mockContainer = {
        createIfNotExists: jest.fn().mockResolvedValue({}),
        getBlockBlobClient: jest.fn().mockReturnValue(mockBlockBlob)
    };

    const blobClient = { getContainerClient: jest.fn().mockReturnValue(mockContainer) } as any;
    return { blobClient, mockDelete, mockContainer };
}

/**
 * Create a signed pap_test examination entity directly in Table Storage.
 */
async function createSignedPapExam(patientId: string, pdfBlobName = 'pap/exam-id/test.pdf'): Promise<any> {
    const { v4: uuidv4 } = require('uuid');
    const { generateMRN } = require('../../shared/mrn/mrnGenerator');
    const examinationsTable = getTableClient('Examinations');
    const patientsTable = getTableClient('Patients');

    const examinationId = uuidv4();
    const now = new Date().toISOString();
    const reverseTicks = 9999999999999 - Date.now();
    const rowKey = `${reverseTicks}_${examinationId}`;
    const patient = await patientsTable.getEntity<any>('PATIENT', patientId);
    const mrn = await generateMRN(patient?.name || 'test');

    const baseFields: any = {
        examinationId, mrn, patientId, patientName: patient?.name || 'test',
        examDate: now, examinationType: 'pap_test', status: 'completed',
        data: JSON.stringify({ fetuses: [{ index: 0 }] }),
        primaryRowKey: rowKey, createdAt: now, updatedAt: now, isDeleted: false,
        isSigned: true, signedBy: 'uid', signedByName: 'Dr. X', signedAt: now,
        signatureProvider: 'mock', signatureEnvelope: 'mock',
        pdfBlobName, pdfSha256: 'abc'
    };

    await examinationsTable.createEntity({ ...baseFields, partitionKey: `PATIENT_${patientId}`, rowKey });
    await examinationsTable.createEntity({ ...baseFields, partitionKey: 'EXAM', rowKey: examinationId });
    const mrnEntity = { partitionKey: 'MRN', rowKey: mrn, mrn, examinationId, patientId, examDate: now, isDeleted: false };
    await examinationsTable.createEntity(mrnEntity);

    return { ...baseFields, partitionKey: 'EXAM', rowKey: examinationId };
}

// ── Test suite ────────────────────────────────────────────────────────────────

describe('T8 — Delete blob cascades', () => {
    beforeEach(async () => {
        await cleanupTestData();
        await seedCounter(0);
        _setBlobServiceClientForTest(null);
    });

    afterEach(async () => {
        _setBlobServiceClientForTest(null);
        await cleanupTestData();
    });

    // ── DeleteExamination ────────────────────────────────────────────────────

    describe('DeleteExamination — blob cascade', () => {
        test('pap_test with pdfBlobName — blob deleted after soft-delete', async () => {
            const { token } = await createTestUser('admin');
            const patient = await createTestPatient();
            const exam = await createSignedPapExam(patient.patientId);

            const { blobClient, mockDelete } = buildMockBlobClient();
            _setBlobServiceClientForTest(blobClient);

            const req = mockHttpRequest('DELETE', undefined, withAuth(token));
            (req as any).params = { id: exam.examinationId };
            const res = await deleteExamination(req, mockInvocationContext());

            expect(res.status).toBe(200);
            expect(mockDelete).toHaveBeenCalledTimes(1);

            // Soft delete still happened
            const row = await getTableClient('Examinations').getEntity<any>('EXAM', exam.examinationId);
            expect(row.isDeleted).toBe(true);

            // Audit: PAP_BLOB_DELETED
            const events: any[] = [];
            for await (const e of getTableClient('AuditLogs').listEntities({
                queryOptions: { filter: `action eq 'PAP_BLOB_DELETED'` }
            })) { events.push(e); }
            expect(events).toHaveLength(1);
            const details = JSON.parse(events[0].details);
            expect(details.trigger).toBe('exam_delete');
        });

        test('pap_test with missing blob — still 200 (404 is idempotent)', async () => {
            const { token } = await createTestUser('admin');
            const patient = await createTestPatient();
            const exam = await createSignedPapExam(patient.patientId, 'pap/id/gone.pdf');

            const { blobClient, mockDelete } = buildMockBlobClient({ missingOnDelete: true });
            _setBlobServiceClientForTest(blobClient);

            const req = mockHttpRequest('DELETE', undefined, withAuth(token));
            (req as any).params = { id: exam.examinationId };
            const res = await deleteExamination(req, mockInvocationContext());

            // 404 is idempotent in deletePapPdfIfExists — still succeeds
            expect(res.status).toBe(200);
            const row = await getTableClient('Examinations').getEntity<any>('EXAM', exam.examinationId);
            expect(row.isDeleted).toBe(true);
        });

        test('pap_test blob delete throws storage error — still 200 (non-fatal), PAP_BLOB_DELETE_FAILED audited', async () => {
            const { token } = await createTestUser('admin');
            const patient = await createTestPatient();
            const exam = await createSignedPapExam(patient.patientId);

            const { blobClient, mockDelete } = buildMockBlobClient({ throwOnDelete: true });
            _setBlobServiceClientForTest(blobClient);

            const req = mockHttpRequest('DELETE', undefined, withAuth(token));
            (req as any).params = { id: exam.examinationId };
            const ctx = mockInvocationContext();
            const res = await deleteExamination(req, ctx);

            // Soft delete must still succeed
            expect(res.status).toBe(200);
            const row = await getTableClient('Examinations').getEntity<any>('EXAM', exam.examinationId);
            expect(row.isDeleted).toBe(true);

            // The error was logged
            expect((ctx.error as any).mock.calls.length).toBeGreaterThan(0);

            // Wait briefly for fire-and-forget audit
            await new Promise(r => setTimeout(r, 50));
            const failEvents: any[] = [];
            for await (const e of getTableClient('AuditLogs').listEntities({
                queryOptions: { filter: `action eq 'PAP_BLOB_DELETE_FAILED'` }
            })) { failEvents.push(e); }
            expect(failEvents).toHaveLength(1);
            const details = JSON.parse(failEvents[0].details);
            expect(details.trigger).toBe('exam_delete');
        });

        test('non-pap_test examination — no blob call', async () => {
            const { token } = await createTestUser('admin');
            const patient = await createTestPatient();
            const exam = await createTestExamination(patient.patientId); // prenatal

            const { blobClient, mockDelete } = buildMockBlobClient();
            _setBlobServiceClientForTest(blobClient);

            const req = mockHttpRequest('DELETE', undefined, withAuth(token));
            (req as any).params = { id: exam.examinationId };
            const res = await deleteExamination(req, mockInvocationContext());

            expect(res.status).toBe(200);
            expect(mockDelete).not.toHaveBeenCalled();
        });

        test('pap_test with no pdfBlobName — no blob call', async () => {
            const { token } = await createTestUser('admin');
            const patient = await createTestPatient();

            // Create signed pap exam without a pdfBlobName
            const { v4: uuidv4 } = require('uuid');
            const { generateMRN } = require('../../shared/mrn/mrnGenerator');
            const examinationsTable = getTableClient('Examinations');
            const exId = uuidv4();
            const now = new Date().toISOString();
            const reverseTicks = 9999999999999 - Date.now();
            const rk = `${reverseTicks}_${exId}`;
            const mrn = await generateMRN(patient.name);
            const baseFields: any = {
                examinationId: exId, mrn, patientId: patient.patientId, patientName: patient.name,
                examDate: now, examinationType: 'pap_test', status: 'completed',
                data: JSON.stringify({ fetuses: [{ index: 0 }] }),
                primaryRowKey: rk, createdAt: now, updatedAt: now, isDeleted: false,
                isSigned: false
                // pdfBlobName intentionally absent
            };
            await examinationsTable.createEntity({ ...baseFields, partitionKey: `PATIENT_${patient.patientId}`, rowKey: rk });
            await examinationsTable.createEntity({ ...baseFields, partitionKey: 'EXAM', rowKey: exId });
            await examinationsTable.createEntity({ partitionKey: 'MRN', rowKey: mrn, mrn, examinationId: exId, patientId: patient.patientId, examDate: now, isDeleted: false });

            const { blobClient, mockDelete } = buildMockBlobClient();
            _setBlobServiceClientForTest(blobClient);

            const req = mockHttpRequest('DELETE', undefined, withAuth(token));
            (req as any).params = { id: exId };
            const res = await deleteExamination(req, mockInvocationContext());

            expect(res.status).toBe(200);
            expect(mockDelete).not.toHaveBeenCalled();
        });
    });

    // ── DeletePatient cascade ────────────────────────────────────────────────

    describe('DeletePatient — cascade blob deletion', () => {
        test('patient with one signed pap_test exam — blob deleted, patient deleted', async () => {
            const { token } = await createTestUser('admin');
            const patient = await createTestPatient();
            const exam = await createSignedPapExam(patient.patientId);

            const { blobClient, mockDelete } = buildMockBlobClient();
            _setBlobServiceClientForTest(blobClient);

            const req = mockHttpRequest('DELETE', undefined, withAuth(token));
            (req as any).params = { id: patient.patientId };
            const res = await deletePatient(req, mockInvocationContext());

            expect(res.status).toBe(200);
            expect(mockDelete).toHaveBeenCalledTimes(1);

            // Patient soft-deleted
            const patientRow = await getTableClient('Patients').getEntity<any>('PATIENT', patient.patientId);
            expect(patientRow.isDeleted).toBe(true);

            // Exam soft-deleted
            const examRow = await getTableClient('Examinations').getEntity<any>('EXAM', exam.examinationId);
            expect(examRow.isDeleted).toBe(true);

            // Audit PAP_BLOB_DELETED
            const events: any[] = [];
            for await (const e of getTableClient('AuditLogs').listEntities({
                queryOptions: { filter: `action eq 'PAP_BLOB_DELETED'` }
            })) { events.push(e); }
            expect(events).toHaveLength(1);
            const details = JSON.parse(events[0].details);
            expect(details.trigger).toBe('patient_delete');
        });

        test('patient with pap_test exam — blob missing — still 200', async () => {
            const { token } = await createTestUser('admin');
            const patient = await createTestPatient();
            await createSignedPapExam(patient.patientId, 'pap/id/gone.pdf');

            const { blobClient, mockDelete } = buildMockBlobClient({ missingOnDelete: true });
            _setBlobServiceClientForTest(blobClient);

            const req = mockHttpRequest('DELETE', undefined, withAuth(token));
            (req as any).params = { id: patient.patientId };
            const res = await deletePatient(req, mockInvocationContext());

            expect(res.status).toBe(200);
        });

        test('patient with pap_test exam — blob delete throws — still 200 (non-fatal)', async () => {
            const { token } = await createTestUser('admin');
            const patient = await createTestPatient();
            await createSignedPapExam(patient.patientId);

            const { blobClient } = buildMockBlobClient({ throwOnDelete: true });
            _setBlobServiceClientForTest(blobClient);

            const req = mockHttpRequest('DELETE', undefined, withAuth(token));
            (req as any).params = { id: patient.patientId };
            const ctx = mockInvocationContext();
            const res = await deletePatient(req, ctx);

            // Patient and exam still soft-deleted even though blob delete failed
            expect(res.status).toBe(200);
            const patientRow = await getTableClient('Patients').getEntity<any>('PATIENT', patient.patientId);
            expect(patientRow.isDeleted).toBe(true);
        });

        test('patient with prenatal exam and pap_test exam — only pap blob deleted', async () => {
            const { token } = await createTestUser('admin');
            const patient = await createTestPatient();

            // Create one prenatal exam (no blob)
            await createTestExamination(patient.patientId);
            // Create one signed pap_test exam
            await createSignedPapExam(patient.patientId);

            const { blobClient, mockDelete } = buildMockBlobClient();
            _setBlobServiceClientForTest(blobClient);

            const req = mockHttpRequest('DELETE', undefined, withAuth(token));
            (req as any).params = { id: patient.patientId };
            const res = await deletePatient(req, mockInvocationContext());

            expect(res.status).toBe(200);
            // delete called only once — for the pap_test exam
            expect(mockDelete).toHaveBeenCalledTimes(1);
        });
    });
});
