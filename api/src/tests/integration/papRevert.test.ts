/**
 * Integration tests for CR-2 / T23 — revert of a pap_test to draft via PUT /v1/examinations/{id}.
 *
 * A status change completed|reviewed -> draft on a pap_test clears the signature and PDF
 * fields on both rows, deletes the PDF blob and writes a PAP_REVERTED_TO_DRAFT audit record.
 */

declare const describe: any;
declare const test: any;
declare const expect: any;
declare const jest: any;
declare const beforeEach: any;
declare const afterEach: any;

import { updateExamination } from '../../functions/examinations/UpdateExamination';
import {
    createTestUser,
    createTestPatient,
    cleanupTestData,
    seedCounter,
    mockHttpRequest,
    mockInvocationContext
} from '../testUtils';
import { getTableClient } from '../../shared/storage/tableClient';
import { _setBlobServiceClientForTest } from '../../shared/storage/papBlobService';

const parseBody = (response: any) => JSON.parse(response.body);
const BLOB_NAME = 'pap/exam-id/revert-test.pdf';

function buildMockBlobClient(opts: { throwOnDelete?: boolean } = {}) {
    const mockDelete = opts.throwOnDelete
        ? jest.fn().mockRejectedValue(Object.assign(new Error('Storage error'), { code: 'InternalError', statusCode: 500 }))
        : jest.fn().mockResolvedValue({});
    const mockSetTags = jest.fn().mockResolvedValue({});
    const mockContainer = {
        createIfNotExists: jest.fn().mockResolvedValue({}),
        getBlockBlobClient: jest.fn().mockReturnValue({ delete: mockDelete, setTags: mockSetTags })
    };
    const blobClient = { getContainerClient: jest.fn().mockReturnValue(mockContainer) } as any;
    return { blobClient, mockDelete, mockSetTags };
}

async function createPapExam(
    patientId: string,
    opts: { status: 'draft' | 'completed' | 'reviewed'; signed: boolean; type?: string }
): Promise<string> {
    const { v4: uuidv4 } = require('uuid');
    const { generateMRN } = require('../../shared/mrn/mrnGenerator');
    const examinationsTable = getTableClient('Examinations');
    const patient = await getTableClient('Patients').getEntity<any>('PATIENT', patientId);

    const examinationId = uuidv4();
    const now = new Date().toISOString();
    const rowKey = `${9999999999999 - Date.now()}_${examinationId}`;
    const mrn = await generateMRN(patient?.name || 'test');

    const baseFields: any = {
        examinationId, mrn, patientId, patientName: patient?.name || 'test',
        examDate: now, examinationType: opts.type ?? 'pap_test', status: opts.status,
        data: JSON.stringify({ fetuses: [{ index: 0 }] }),
        primaryRowKey: rowKey, createdAt: now, updatedAt: now, isDeleted: false,
        isSigned: opts.signed,
        ...(opts.signed ? {
            signedBy: 'signer-id', signedByName: 'Dr. X', signedAt: now,
            signatureProvider: 'mock', signatureEnvelope: 'env',
            pdfBlobName: BLOB_NAME, pdfSha256: 'abc'
        } : {})
    };

    await examinationsTable.createEntity({ ...baseFields, partitionKey: `PATIENT_${patientId}`, rowKey });
    await examinationsTable.createEntity({ ...baseFields, partitionKey: 'EXAM', rowKey: examinationId });
    await examinationsTable.createEntity({
        partitionKey: 'MRN', rowKey: mrn, mrn, examinationId, patientId, examDate: now, isDeleted: false
    });
    return examinationId;
}

async function putStatus(token: string, examinationId: string, body: Record<string, any>) {
    const row = await getTableClient('Examinations').getEntity<any>('EXAM', examinationId);
    const req = mockHttpRequest('PUT', { status: 'draft', etag: row.etag, ...body }, { cookie: `session_token=${token}` });
    (req as any).params = { id: examinationId };
    return updateExamination(req, mockInvocationContext());
}

async function readRows(examinationId: string) {
    const table = getTableClient('Examinations');
    const exam = await table.getEntity<any>('EXAM', examinationId);
    const primary = await table.getEntity<any>(`PATIENT_${exam.patientId}`, exam.primaryRowKey);
    return { exam, primary };
}

async function listAudit(action: string): Promise<any[]> {
    const events: any[] = [];
    for await (const e of getTableClient('AuditLogs').listEntities({
        queryOptions: { filter: `action eq '${action}'` }
    })) { events.push(e); }
    return events;
}

const SIGNATURE_FIELDS = [
    'signedBy', 'signedByName', 'signedAt', 'signatureProvider',
    'signatureEnvelope', 'pdfBlobName', 'pdfSha256'
];

describe('CR-2 T23 — revert pap_test to draft', () => {
    beforeEach(async () => {
        await cleanupTestData();
        await seedCounter(0);
        _setBlobServiceClientForTest(null);
    });

    afterEach(async () => {
        _setBlobServiceClientForTest(null);
        await cleanupTestData();
    });

    test('completed + unsigned (no blob): status becomes draft, audit written, no blob call', async () => {
        const { token } = await createTestUser('pap_expert');
        const patient = await createTestPatient();
        const id = await createPapExam(patient.patientId, { status: 'completed', signed: false });
        const { blobClient, mockDelete } = buildMockBlobClient();
        _setBlobServiceClientForTest(blobClient);

        const res = await putStatus(token, id, {});

        expect(res.status).toBe(200);
        const { exam, primary } = await readRows(id);
        expect(exam.status).toBe('draft');
        expect(primary.status).toBe('draft');
        expect(exam.isSigned).toBe(false);
        expect(mockDelete).not.toHaveBeenCalled();

        const audit = await listAudit('PAP_REVERTED_TO_DRAFT');
        expect(audit).toHaveLength(1);
        const details = JSON.parse(audit[0].details);
        expect(details.previousStatus).toBe('completed');
        expect(details.previousIsSigned).toBe(false);
    });

    test('completed + signed: fields cleared on both rows, blob deleted, audit written', async () => {
        const { token, user } = await createTestUser('doctor');
        const patient = await createTestPatient();
        const id = await createPapExam(patient.patientId, { status: 'completed', signed: true });
        const { blobClient, mockDelete } = buildMockBlobClient();
        _setBlobServiceClientForTest(blobClient);

        const res = await putStatus(token, id, {});

        expect(res.status).toBe(200);
        const body = parseBody(res);
        expect(body.data.examination.status).toBe('draft');
        expect(body.data.examination.isSigned).toBe(false);
        expect(body.data.examination.pdfBlobName).toBeUndefined();

        const { exam, primary } = await readRows(id);
        for (const row of [exam, primary]) {
            expect(row.status).toBe('draft');
            expect(row.isSigned).toBe(false);
            for (const f of SIGNATURE_FIELDS) expect(row[f]).toBeUndefined();
        }
        expect(mockDelete).toHaveBeenCalledTimes(1);

        const audit = await listAudit('PAP_REVERTED_TO_DRAFT');
        expect(audit).toHaveLength(1);
        expect(audit[0].userId).toBe(user.userId);
        const details = JSON.parse(audit[0].details);
        expect(details.previousIsSigned).toBe(true);
        expect(details.previousSignedBy).toBe('signer-id');
        expect(await listAudit('PAP_BLOB_DELETED')).toHaveLength(1);
    });

    test('reviewed + signed: reverts to draft', async () => {
        const { token } = await createTestUser('admin');
        const patient = await createTestPatient();
        const id = await createPapExam(patient.patientId, { status: 'reviewed', signed: true });
        const { blobClient, mockDelete } = buildMockBlobClient();
        _setBlobServiceClientForTest(blobClient);

        const res = await putStatus(token, id, {});

        expect(res.status).toBe(200);
        const { exam } = await readRows(id);
        expect(exam.status).toBe('draft');
        expect(exam.isSigned).toBe(false);
        expect(mockDelete).toHaveBeenCalledTimes(1);
        const details = JSON.parse((await listAudit('PAP_REVERTED_TO_DRAFT'))[0].details);
        expect(details.previousStatus).toBe('reviewed');
    });

    test('normal draft save is unchanged: no revert side effect', async () => {
        const { token } = await createTestUser('doctor');
        const patient = await createTestPatient();
        const id = await createPapExam(patient.patientId, { status: 'draft', signed: false });
        const { blobClient, mockDelete } = buildMockBlobClient();
        _setBlobServiceClientForTest(blobClient);

        const res = await putStatus(token, id, { notes: 'edited' });

        expect(res.status).toBe(200);
        expect(mockDelete).not.toHaveBeenCalled();
        expect(await listAudit('PAP_REVERTED_TO_DRAFT')).toHaveLength(0);
    });

    test('completed -> completed (not a revert) keeps the signature', async () => {
        const { token } = await createTestUser('doctor');
        const patient = await createTestPatient();
        const id = await createPapExam(patient.patientId, { status: 'completed', signed: true });
        const { blobClient, mockDelete } = buildMockBlobClient();
        _setBlobServiceClientForTest(blobClient);

        const res = await putStatus(token, id, { status: 'reviewed' });

        expect(res.status).toBe(200);
        const { exam } = await readRows(id);
        expect(exam.isSigned).toBe(true);
        expect(exam.pdfBlobName).toBe(BLOB_NAME);
        expect(mockDelete).not.toHaveBeenCalled();
    });

    test('non-pap_test completed -> draft is not treated as a revert', async () => {
        const { token } = await createTestUser('doctor');
        const patient = await createTestPatient();
        const id = await createPapExam(patient.patientId, { status: 'completed', signed: false, type: 'prenatal' });
        const { blobClient } = buildMockBlobClient();
        _setBlobServiceClientForTest(blobClient);

        const res = await putStatus(token, id, {});

        expect(res.status).toBe(200);
        expect(await listAudit('PAP_REVERTED_TO_DRAFT')).toHaveLength(0);
    });

    test('blob delete failure still returns success; blob re-tagged pending and failure audited', async () => {
        const { token } = await createTestUser('doctor');
        const patient = await createTestPatient();
        const id = await createPapExam(patient.patientId, { status: 'completed', signed: true });
        const { blobClient, mockSetTags } = buildMockBlobClient({ throwOnDelete: true });
        _setBlobServiceClientForTest(blobClient);

        const res = await putStatus(token, id, {});

        expect(res.status).toBe(200);
        const { exam } = await readRows(id);
        expect(exam.status).toBe('draft');
        expect(exam.pdfBlobName).toBeUndefined();
        expect(mockSetTags).toHaveBeenCalledWith({ state: 'pending' });
        expect(await listAudit('PAP_BLOB_DELETE_FAILED')).toHaveLength(1);
        expect(await listAudit('PAP_REVERTED_TO_DRAFT')).toHaveLength(1);
    });

    test('stale ETag on revert — 409', async () => {
        const { token } = await createTestUser('doctor');
        const patient = await createTestPatient();
        const id = await createPapExam(patient.patientId, { status: 'completed', signed: true });
        const { blobClient, mockDelete } = buildMockBlobClient();
        _setBlobServiceClientForTest(blobClient);

        const res = await putStatus(token, id, { etag: 'W/"datetime\'2000-01-01T00%3A00%3A00.0000000Z\'"' });

        expect(res.status).toBe(409);
        expect(mockDelete).not.toHaveBeenCalled();
    });
});
