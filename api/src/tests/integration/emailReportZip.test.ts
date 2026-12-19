/**
 * Integration tests for POST /v1/examinations/{id}/email-report-zip (T7)
 *
 * Uses an injected fake transport so no real network connections are opened.
 * Covers: auth, pap_test type guard, unsigned (CR-1) report, blob missing (410),
 * encrypted ZIP happy path, plain ZIP happy path, password too short,
 * missing password when encrypt_zip=true, oversize ZIP, no recipient, 
 * SMTP failure, status→reviewed after success, audit event.
 */

declare const describe: any;
declare const test: any;
declare const expect: any;
declare const jest: any;
declare const beforeAll: any;
declare const afterAll: any;
declare const beforeEach: any;
declare const afterEach: any;

// pdfmake (via fontkit) is ESM and cannot be loaded by Jest — the unsigned
// preview path renders through the mocked renderer instead.
jest.mock('../../shared/pdf/papPdfRenderer', () => ({
    renderPapPdf: jest.fn().mockResolvedValue({
        buffer: Buffer.from('%PDF-1.4\n%unsigned-preview\n'),
        sha256: 'a'.repeat(64)
    })
}));

import { emailReportZip } from '../../functions/examinations/EmailReportZip';
import { saveEmailProvider } from '../../functions/profile/SaveEmailProvider';
import {
    createTestUser,
    createTestPatient,
    cleanupTestData,
    seedCounter,
    mockHttpRequest,
    mockInvocationContext
} from '../testUtils';
import { getTableClient } from '../../shared/storage/tableClient';
import {
    setEmailTransportTestHooks,
    resetEmailTransportTestHooks
} from '../../shared/email';
import {
    _setBlobServiceClientForTest
} from '../../shared/storage/papBlobService';

const parseBody = (response: any) => JSON.parse(response.body);

// ── Constants ────────────────────────────────────────────────────────────────

const MASTER_KEY = 'b2c3d4e5f6071829a3b4c5d6e7f80912b2c3d4e5f6071829a3b4c5d6e7f80912';
const MINIMAL_PDF = Buffer.from('%PDF-1.4\n');

const withAuth = (token: string) => ({ cookie: `session_token=${token}` });

const googleProviderBody = (overrides: Record<string, any> = {}) => ({
    provider: 'google',
    username: 'dr.test@gmail.com',
    password: 'apppassword1234',
    from_email: 'dr.test@gmail.com',
    from_name: 'Dr. Test',
    footer: 'Test clinic footer',
    ...overrides
});

const save = (token: string, body: any) =>
    saveEmailProvider(mockHttpRequest('PUT', body, withAuth(token)), mockInvocationContext());

const send = (token: string, examinationId: string, body: any, ctx = mockInvocationContext()) => {
    const req = mockHttpRequest('POST', body, withAuth(token));
    (req as any).params = { id: examinationId };
    return emailReportZip(req, ctx);
};

const publicLookup = async () => ['93.184.216.34'];

const installFakeTransport = (sendMail: any, lookup: any = publicLookup) => {
    const close = jest.fn();
    const factory = jest.fn(() => ({ sendMail, close }));
    setEmailTransportTestHooks({ transportFactory: factory as any, lookup });
    return { factory, close, sendMail };
};

const listAudit = async (action: string): Promise<any[]> => {
    const rows: any[] = [];
    for await (const entity of getTableClient('AuditLogs').listEntities({
        queryOptions: { filter: `action eq '${action}'` }
    })) {
        rows.push(entity);
    }
    return rows;
};

/**
 * Create a signed pap_test examination entity directly in Table Storage
 * (bypasses the full HTTP flow — we only test T7 logic here).
 */
async function createSignedPapExamination(
    patientId: string,
    pdfBlobName: string | undefined
): Promise<any> {
    const { v4: uuidv4 } = require('uuid');
    const { generateMRN } = require('../../shared/mrn/mrnGenerator');
    const examinationsTable = getTableClient('Examinations');
    const patientsTable = getTableClient('Patients');

    const examinationId = uuidv4();
    const now = new Date().toISOString();
    const reverseTicks = 9999999999999 - Date.now();
    const rowKey = `${reverseTicks}_${examinationId}`;
    const patient = await patientsTable.getEntity<any>('PATIENT', patientId);
    const patientName = patient?.name || 'test-patient';
    const mrn = await generateMRN(patientName);

    const baseFields: any = {
        examinationId,
        mrn,
        patientId,
        patientName,
        examDate: new Date().toISOString(),
        examinationType: 'pap_test',
        status: 'completed',
        data: JSON.stringify({ fetuses: [{ index: 0, pap: { specimenAdequacy: 'Satisfactory', generalCategorization: 'Negative for intraepithelial lesion or malignancy' } }] }),
        primaryRowKey: rowKey,
        createdAt: now,
        updatedAt: now,
        isDeleted: false,
        isSigned: true,
        signedBy: 'test-user-id',
        signedByName: 'Dr. Tester',
        signedAt: now,
        signatureProvider: 'mock',
        signatureEnvelope: 'mock-envelope',
        pdfBlobName: pdfBlobName ?? undefined,
        pdfSha256: pdfBlobName ? 'abc123' : undefined
    };

    await examinationsTable.createEntity({ ...baseFields, partitionKey: `PATIENT_${patientId}`, rowKey });
    await examinationsTable.createEntity({ ...baseFields, partitionKey: 'EXAM', rowKey: examinationId });
    const mrnEntity = { partitionKey: 'MRN', rowKey: mrn, mrn, examinationId, patientId, examDate: baseFields.examDate, isDeleted: false };
    await examinationsTable.createEntity(mrnEntity);

    return { ...baseFields, partitionKey: 'EXAM', rowKey: examinationId };
}

/** Build a minimal mock BlobServiceClient that serves pdfBuffer on download. */
function buildMockBlobClient(pdfBuffer: Buffer | null) {
    const readable = pdfBuffer
        ? (async function* () { yield pdfBuffer; })()
        : null;

    const mockBlockBlob = {
        download: jest.fn().mockResolvedValue({
            readableStreamBody: pdfBuffer ? readable : null,
            contentType: 'application/pdf'
        }),
        upload: jest.fn().mockResolvedValue({}),
        setTags: jest.fn().mockResolvedValue({}),
        getProperties: jest.fn().mockResolvedValue({}),
        delete: jest.fn().mockResolvedValue({})
    };

    if (!pdfBuffer) {
        const notFoundErr: any = new Error('BlobNotFound');
        notFoundErr.statusCode = 404;
        notFoundErr.code = 'BlobNotFound';
        mockBlockBlob.download = jest.fn().mockRejectedValue(notFoundErr);
    }

    const mockContainer = {
        createIfNotExists: jest.fn().mockResolvedValue({}),
        getBlockBlobClient: jest.fn().mockReturnValue(mockBlockBlob)
    };

    return {
        blobClient: { getContainerClient: jest.fn().mockReturnValue(mockContainer) } as any,
        mockBlockBlob,
        mockContainer
    };
}

// ── Test suite ────────────────────────────────────────────────────────────────

describe('POST /v1/examinations/{id}/email-report-zip (T7)', () => {
    let originalKey: string | undefined;

    beforeAll(() => {
        originalKey = process.env.EMAIL_CREDENTIALS_ENCRYPTION_KEY;
    });

    afterAll(() => {
        if (originalKey === undefined) delete process.env.EMAIL_CREDENTIALS_ENCRYPTION_KEY;
        else process.env.EMAIL_CREDENTIALS_ENCRYPTION_KEY = originalKey;
    });

    beforeEach(async () => {
        process.env.EMAIL_CREDENTIALS_ENCRYPTION_KEY = MASTER_KEY;
        delete process.env.EMAIL_CREDENTIALS_ENCRYPTION_KEY_PREVIOUS;
        await cleanupTestData();
        await seedCounter(0);
        // Reset blob client singleton
        _setBlobServiceClientForTest(null);
    });

    afterEach(async () => {
        resetEmailTransportTestHooks();
        _setBlobServiceClientForTest(null);
        await cleanupTestData();
    });

    // ── Auth & role ──────────────────────────────────────────────────────────

    describe('authentication and authorization', () => {
        test('unauthenticated — 401', async () => {
            const req = mockHttpRequest('POST', { encrypt_zip: false });
            (req as any).params = { id: 'any-id' };
            const res = await emailReportZip(req, mockInvocationContext());
            expect(res.status).toBe(401);
        });

        test('viewer — 403', async () => {
            const { token } = await createTestUser('viewer');
            const patient = await createTestPatient();
            const exam = await createSignedPapExamination(patient.patientId, 'pap/id/file.pdf');
            const { factory } = installFakeTransport(jest.fn());

            const res = await send(token, exam.examinationId, { encrypt_zip: false });

            expect(res.status).toBe(403);
            expect(factory).not.toHaveBeenCalled();
        });

        test('pap_expert — 403 (CR-2: no email for the expert)', async () => {
            const { token } = await createTestUser('pap_expert');
            const patient = await createTestPatient();
            const exam = await createSignedPapExamination(patient.patientId, 'pap/id/file.pdf');
            const { factory } = installFakeTransport(jest.fn());

            const res = await send(token, exam.examinationId, { encrypt_zip: false });

            expect(res.status).toBe(403);
            expect(factory).not.toHaveBeenCalled();
        });

    });

    // ── Examination guards (before SMTP) ─────────────────────────────────────

    describe('examination guards', () => {
        test('missing examination — 404', async () => {
            const { token } = await createTestUser('doctor');
            const req = mockHttpRequest('POST', { encrypt_zip: false }, withAuth(token));
            (req as any).params = { id: 'non-existent' };
            const res = await emailReportZip(req, mockInvocationContext());
            expect(res.status).toBe(404);
        });

        test('non-pap_test examination — 422 before SMTP', async () => {
            const { token } = await createTestUser('doctor');
            const { factory } = installFakeTransport(jest.fn());
            const patient = await createTestPatient();

            // Create a prenatal-type examination
            const { examinationId } = await (async () => {
                const { v4: uuidv4 } = require('uuid');
                const exId = uuidv4();
                const now = new Date().toISOString();
                const reverseTicks = 9999999999999 - Date.now();
                const rk = `${reverseTicks}_${exId}`;
                const { generateMRN } = require('../../shared/mrn/mrnGenerator');
                const mrn = await generateMRN(patient.name);
                const baseFields = {
                    examinationId: exId, mrn, patientId: patient.patientId, patientName: patient.name,
                    examDate: now, examinationType: 'prenatal', status: 'completed',
                    data: JSON.stringify({ fetuses: [] }), primaryRowKey: rk,
                    createdAt: now, updatedAt: now, isDeleted: false
                };
                await getTableClient('Examinations').createEntity({ ...baseFields, partitionKey: `PATIENT_${patient.patientId}`, rowKey: rk });
                await getTableClient('Examinations').createEntity({ ...baseFields, partitionKey: 'EXAM', rowKey: exId });
                return { examinationId: exId };
            })();

            const res = await send(token, examinationId, { encrypt_zip: false });

            expect(res.status).toBe(422);
            expect(parseBody(res).error.message).toContain('PAP test');
            expect(factory).not.toHaveBeenCalled();
        });

        test('blob missing (410) — before SMTP', async () => {
            const { token } = await createTestUser('doctor');
            const { factory } = installFakeTransport(jest.fn());
            const patient = await createTestPatient();
            const exam = await createSignedPapExamination(patient.patientId, 'pap/id/missing.pdf');

            // Mock blob: returns missing
            const { blobClient } = buildMockBlobClient(null);
            _setBlobServiceClientForTest(blobClient);

            const res = await send(token, exam.examinationId, { encrypt_zip: false });

            expect(res.status).toBe(410);
            expect(factory).not.toHaveBeenCalled();
        });

        test('blob missing (410) — self-heals: clears pdfBlobName/pdfSha256 on both rows, keeps signature history, audits once', async () => {
            const { token } = await createTestUser('doctor');
            installFakeTransport(jest.fn());
            const patient = await createTestPatient();
            const exam = await createSignedPapExamination(patient.patientId, 'pap/id/missing.pdf');

            const { blobClient } = buildMockBlobClient(null);
            _setBlobServiceClientForTest(blobClient);

            const res = await send(token, exam.examinationId, { encrypt_zip: false });
            expect(res.status).toBe(410);

            const examRow = await getTableClient('Examinations').getEntity<any>('EXAM', exam.examinationId);
            expect(examRow.pdfBlobName).toBeUndefined();
            expect(examRow.pdfSha256).toBeUndefined();
            expect(examRow.isSigned).toBe(true);
            expect(examRow.signedBy).toBe('test-user-id');

            const primaryRow = await getTableClient('Examinations').getEntity<any>(
                `PATIENT_${patient.patientId}`, exam.primaryRowKey
            );
            expect(primaryRow.pdfBlobName).toBeUndefined();
            expect(primaryRow.pdfSha256).toBeUndefined();
            expect(primaryRow.isSigned).toBe(true);

            await new Promise(r => setTimeout(r, 50)); // fire-and-forget audit
            const events = await listAudit('PAP_BLOB_MISSING_DETECTED');
            expect(events).toHaveLength(1);
            expect(JSON.parse(events[0].details).dereferenced).toBe(true);
        });

        test('no pdfBlobName — 410 before SMTP', async () => {
            const { token } = await createTestUser('doctor');
            const { factory } = installFakeTransport(jest.fn());
            const patient = await createTestPatient();
            const exam = await createSignedPapExamination(patient.patientId, undefined);

            const res = await send(token, exam.examinationId, { encrypt_zip: false });

            expect(res.status).toBe(410);
            expect(factory).not.toHaveBeenCalled();
        });
    });

    // ── CR-1: unsigned (draft / completed) tests ─────────────────────────────

    describe('unsigned test (CR-1)', () => {
        async function createUnsignedPapExamination(patient: any, status: 'draft' | 'completed'): Promise<any> {
            const { v4: uuidv4 } = require('uuid');
            const { generateMRN } = require('../../shared/mrn/mrnGenerator');
            const exId = uuidv4();
            const now = new Date().toISOString();
            const rk = `${9999999999999 - Date.now()}_${exId}`;
            const mrn = await generateMRN(patient.name);
            const baseFields = {
                examinationId: exId, mrn, patientId: patient.patientId, patientName: patient.name,
                examDate: now, examinationType: 'pap_test', status,
                data: JSON.stringify({ fetuses: [{ index: 0, pap: { specimenAdequacy: 'Satisfactory' } }] }),
                primaryRowKey: rk, createdAt: now, updatedAt: now, isDeleted: false, isSigned: false
            };
            await getTableClient('Examinations').createEntity({ ...baseFields, partitionKey: `PATIENT_${patient.patientId}`, rowKey: rk });
            await getTableClient('Examinations').createEntity({ ...baseFields, partitionKey: 'EXAM', rowKey: exId });
            return { ...baseFields };
        }

        test.each(['draft', 'completed'] as const)(
            '%s: 202, _UNSIGNED zip, unsigned note in the body, status unchanged, no blob access',
            async (status: 'draft' | 'completed') => {
                const { token } = await createTestUser('doctor');
                await save(token, googleProviderBody());
                const { sendMail } = installFakeTransport(jest.fn().mockResolvedValue({}));
                const patient = await createTestPatient();
                const exam = await createUnsignedPapExamination(patient, status);
                const { blobClient, mockBlockBlob } = buildMockBlobClient(MINIMAL_PDF);
                _setBlobServiceClientForTest(blobClient);

                const res = await send(token, exam.examinationId, { encrypt_zip: true, zip_password: 'SecurePass1' });

                expect(res.status).toBe(202);
                expect(sendMail).toHaveBeenCalledTimes(1);
                const message: any = (sendMail.mock.calls[0] as any[])[0];
                expect(message.attachments[0].filename).toMatch(/_UNSIGNED\.zip$/);
                expect(message.attachments[0].content.slice(0, 2).toString('hex')).toBe('504b'); // PK
                expect(message.text).toContain('NOT been signed');
                expect(message.text).toContain('preliminary, UNSIGNED report');
                expect(message.text).not.toContain('SecurePass1');
                expect(mockBlockBlob.download).not.toHaveBeenCalled();

                // the status is never advanced by an unsigned email
                const examRow = await getTableClient('Examinations').getEntity<any>('EXAM', exam.examinationId);
                expect(examRow.status).toBe(status);
                expect(examRow.isSigned).toBe(false);
                const primaryRow = await getTableClient('Examinations').getEntity<any>(
                    `PATIENT_${patient.patientId}`, exam.primaryRowKey
                );
                expect(primaryRow.status).toBe(status);
                expect(await listAudit('PAP_STATUS_REVIEWED')).toHaveLength(0);

                // audit flags the unsigned report
                const events = await listAudit('PAP_ZIP_EMAIL_SENT');
                expect(events).toHaveLength(1);
                expect(JSON.parse(events[0].details).unsigned).toBe(true);
            }
        );

        test('a signed test keeps the signed wording and no unsigned flag', async () => {
            const { token } = await createTestUser('doctor');
            await save(token, googleProviderBody());
            const { sendMail } = installFakeTransport(jest.fn().mockResolvedValue({}));
            const patient = await createTestPatient();
            const exam = await createSignedPapExamination(patient.patientId, 'pap/id/file.pdf');
            const { blobClient } = buildMockBlobClient(MINIMAL_PDF);
            _setBlobServiceClientForTest(blobClient);

            const res = await send(token, exam.examinationId, { encrypt_zip: false });

            expect(res.status).toBe(202);
            const message: any = (sendMail.mock.calls[0] as any[])[0];
            expect(message.attachments[0].filename).not.toContain('UNSIGNED');
            expect(message.text).toContain('containing the signed report');
            expect(message.text).not.toContain('NOT been signed');
            const events = await listAudit('PAP_ZIP_EMAIL_SENT');
            expect(JSON.parse(events[0].details).unsigned).toBeUndefined();
        });
    });

    // ── Validation — password rules ──────────────────────────────────────────

    describe('password validation', () => {
        test('encrypt_zip=true with no password — 400 before SMTP', async () => {
            const { token } = await createTestUser('doctor');
            const { factory } = installFakeTransport(jest.fn());
            const patient = await createTestPatient();
            const exam = await createSignedPapExamination(patient.patientId, 'pap/id/file.pdf');

            const res = await send(token, exam.examinationId, { encrypt_zip: true });

            expect(res.status).toBe(400);
            expect(factory).not.toHaveBeenCalled();
        });

        test('encrypt_zip=true with password too short — 400 before SMTP', async () => {
            const { token } = await createTestUser('doctor');
            const { factory } = installFakeTransport(jest.fn());
            const patient = await createTestPatient();
            const exam = await createSignedPapExamination(patient.patientId, 'pap/id/file.pdf');

            const res = await send(token, exam.examinationId, { encrypt_zip: true, zip_password: 'short' });

            expect(res.status).toBe(400);
            expect(factory).not.toHaveBeenCalled();
        });

        test('encrypt_zip as string "false" — 400 (no silent coercion), nothing sent', async () => {
            const { token } = await createTestUser('doctor');
            const { factory } = installFakeTransport(jest.fn());
            const patient = await createTestPatient();
            const exam = await createSignedPapExamination(patient.patientId, 'pap/id/file.pdf');

            const res = await send(token, exam.examinationId, { encrypt_zip: 'false' });

            expect(res.status).toBe(400);
            expect(factory).not.toHaveBeenCalled();
            expect(await listAudit('PAP_ZIP_EMAIL_SENT')).toHaveLength(0);
        });

        test('encrypt_zip=false with no password — 202 (plain ZIP)', async () => {
            const { token } = await createTestUser('doctor');
            await save(token, googleProviderBody());
            const { sendMail } = installFakeTransport(jest.fn().mockResolvedValue({}));
            const patient = await createTestPatient();
            const exam = await createSignedPapExamination(patient.patientId, 'pap/id/file.pdf');

            const { blobClient } = buildMockBlobClient(MINIMAL_PDF);
            _setBlobServiceClientForTest(blobClient);

            const res = await send(token, exam.examinationId, { encrypt_zip: false });

            expect(res.status).toBe(202);
            expect(sendMail).toHaveBeenCalledTimes(1);
        });
    });

    // ── Success — encrypted ZIP ──────────────────────────────────────────────

    describe('encrypted ZIP success', () => {
        test('202, ZIP attachment, audit PAP_ZIP_EMAIL_SENT', async () => {
            const { token } = await createTestUser('doctor');
            await save(token, googleProviderBody());
            const { sendMail } = installFakeTransport(jest.fn().mockResolvedValue({}));
            const patient = await createTestPatient();
            const exam = await createSignedPapExamination(patient.patientId, 'pap/id/file.pdf');

            const { blobClient } = buildMockBlobClient(MINIMAL_PDF);
            _setBlobServiceClientForTest(blobClient);

            const res = await send(token, exam.examinationId, {
                encrypt_zip: true,
                zip_password: 'SecurePass1',
                subject: 'PAP result',
                message: 'Please find the report attached.'
            });

            const body = parseBody(res);
            expect(res.status).toBe(202);
            expect(body.data.delivery_status).toBe('accepted');
            expect(body.data.zip_encrypted).toBe(true);
            expect(body.data.recipient_email).toBe(patient.email);

            expect(sendMail).toHaveBeenCalledTimes(1);
            const message: any = (sendMail.mock.calls[0] as any[])[0];
            expect(message.subject).toBe('PAP result');
            // Message text should contain the ZIP protection note
            expect(message.text).toContain('password-protected');
            expect(message.text).toContain('ZIP archive');
            expect(message.text).toContain('7-Zip');
            expect(message.text).toContain('WinRAR');
            expect(message.text).toContain('Windows Explorer cannot open');
            expect(message.text).not.toContain('SecurePass1');
            expect(message.text).toContain('Please find the report attached.');
            // Attachment is a ZIP
            expect(message.attachments).toHaveLength(1);
            expect(message.attachments[0].contentType).toBe('application/zip');
            expect(message.attachments[0].filename).toMatch(/\.zip$/);

            // ZIP attachment bytes must start with PK header
            const zipBytes: Buffer = message.attachments[0].content;
            expect(zipBytes.slice(0, 2).toString('hex')).toBe('504b'); // PK

            // Audit
            const events = await listAudit('PAP_ZIP_EMAIL_SENT');
            expect(events).toHaveLength(1);
            const details = JSON.parse(events[0].details);
            expect(details.zipEncrypted).toBe(true);
            expect(details.recipientEmail).toBe(patient.email);
        });

        test('status set to reviewed after successful send', async () => {
            const { token } = await createTestUser('doctor');
            await save(token, googleProviderBody());
            installFakeTransport(jest.fn().mockResolvedValue({}));
            const patient = await createTestPatient();
            const exam = await createSignedPapExamination(patient.patientId, 'pap/id/file.pdf');

            const { blobClient } = buildMockBlobClient(MINIMAL_PDF);
            _setBlobServiceClientForTest(blobClient);

            await send(token, exam.examinationId, { encrypt_zip: true, zip_password: 'SecurePass1' });

            const updated = await getTableClient('Examinations').getEntity<any>('EXAM', exam.examinationId);
            expect(updated.status).toBe('reviewed');

            const statusEvents = await listAudit('PAP_STATUS_REVIEWED');
            expect(statusEvents).toHaveLength(1);
            const statusDetails = JSON.parse(statusEvents[0].details);
            expect(statusDetails.trigger).toBe('automatic_email');
        });

        test('recipient override — sends to override address', async () => {
            const { token } = await createTestUser('doctor');
            await save(token, googleProviderBody());
            const { sendMail } = installFakeTransport(jest.fn().mockResolvedValue({}));
            const patient = await createTestPatient();
            const exam = await createSignedPapExamination(patient.patientId, 'pap/id/file.pdf');

            const { blobClient } = buildMockBlobClient(MINIMAL_PDF);
            _setBlobServiceClientForTest(blobClient);

            const res = await send(token, exam.examinationId, {
                encrypt_zip: true,
                zip_password: 'SecurePass1',
                recipient_email: 'override@example.com'
            });

            expect(res.status).toBe(202);
            const message: any = (sendMail.mock.calls[0] as any[])[0];
            expect(message.to).toBe('override@example.com');
            const body = parseBody(res);
            expect(body.data.recipient_overridden).toBe(true);
        });
    });

    // ── Success — plain ZIP ──────────────────────────────────────────────────

    describe('plain (unencrypted) ZIP success', () => {
        test('202, plain ZIP, no password note in body', async () => {
            const { token } = await createTestUser('doctor');
            await save(token, googleProviderBody());
            const { sendMail } = installFakeTransport(jest.fn().mockResolvedValue({}));
            const patient = await createTestPatient();
            const exam = await createSignedPapExamination(patient.patientId, 'pap/id/file.pdf');

            const { blobClient } = buildMockBlobClient(MINIMAL_PDF);
            _setBlobServiceClientForTest(blobClient);

            const res = await send(token, exam.examinationId, {
                encrypt_zip: false,
                message: 'Here is the unencrypted report.'
            });

            const body = parseBody(res);
            expect(res.status).toBe(202);
            expect(body.data.zip_encrypted).toBe(false);

            const message: any = (sendMail.mock.calls[0] as any[])[0];
            expect(message.text).not.toContain('password-protected');
            expect(message.text).toContain('ZIP archive');
            expect(message.text).not.toContain('AES');
            expect(message.text).toContain('Here is the unencrypted report.');

            // ZIP bytes still start with PK
            const zipBytes: Buffer = message.attachments[0].content;
            expect(zipBytes.slice(0, 2).toString('hex')).toBe('504b');

            // Audit shows zipEncrypted=false
            const events = await listAudit('PAP_ZIP_EMAIL_SENT');
            const details = JSON.parse(events[0].details);
            expect(details.zipEncrypted).toBe(false);
        });
    });

    // ── SMTP failure ─────────────────────────────────────────────────────────

    describe('SMTP failure', () => {
        test('SMTP error — 502, status not set to reviewed', async () => {
            const { token } = await createTestUser('doctor');
            await save(token, googleProviderBody());
            const smtpErr: any = new Error('connection failed');
            smtpErr.code = 'ECONNECTION';
            installFakeTransport(jest.fn().mockRejectedValue(smtpErr));
            const patient = await createTestPatient();
            const exam = await createSignedPapExamination(patient.patientId, 'pap/id/file.pdf');

            const { blobClient } = buildMockBlobClient(MINIMAL_PDF);
            _setBlobServiceClientForTest(blobClient);

            const res = await send(token, exam.examinationId, {
                encrypt_zip: true,
                zip_password: 'SecurePass1'
            });

            expect(res.status).toBe(502);

            // Status must NOT be set to reviewed on SMTP failure
            const exam2 = await getTableClient('Examinations').getEntity<any>('EXAM', exam.examinationId);
            expect(exam2.status).toBe('completed');

            // No PAP_ZIP_EMAIL_SENT audit
            const events = await listAudit('PAP_ZIP_EMAIL_SENT');
            expect(events).toHaveLength(0);
        });
    });

    // ── Provider not configured ───────────────────────────────────────────────

    describe('provider not configured', () => {
        test('no saved provider — 409 EMAIL_PROVIDER_NOT_CONFIGURED before SMTP', async () => {
            const { token } = await createTestUser('doctor');
            const { factory } = installFakeTransport(jest.fn());
            const patient = await createTestPatient();
            const exam = await createSignedPapExamination(patient.patientId, 'pap/id/file.pdf');

            const { blobClient } = buildMockBlobClient(MINIMAL_PDF);
            _setBlobServiceClientForTest(blobClient);

            const res = await send(token, exam.examinationId, { encrypt_zip: false });

            expect(res.status).toBe(409);
            expect(parseBody(res).error.code).toBe('EMAIL_PROVIDER_NOT_CONFIGURED');
            expect(factory).not.toHaveBeenCalled();
        });
    });
});
