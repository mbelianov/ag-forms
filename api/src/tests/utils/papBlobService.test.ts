declare const describe: any;
declare const test: any;
declare const expect: any;
declare const beforeEach: any;
declare const jest: any;

/**
 * Unit tests for papBlobService (T3).
 * @azure/storage-blob is fully mocked — no Azurite required.
 */

// ── Mock setup ─────────────────────────────────────────────────────────────────

const mockSetTags = jest.fn();
const mockGetTags = jest.fn();
const mockUpload = jest.fn();
const mockDownload = jest.fn();
const mockGetProperties = jest.fn();
const mockDelete = jest.fn();
const mockCreateIfNotExists = jest.fn().mockResolvedValue(undefined);
const mockGetBlockBlobClient = jest.fn();
const mockGetContainerClient = jest.fn();

jest.mock('@azure/storage-blob', () => ({
    BlobServiceClient: {
        fromConnectionString: jest.fn().mockReturnValue({
            getContainerClient: mockGetContainerClient
        })
    },
    StorageSharedKeyCredential: jest.fn()
}));

function makeBlobNotFoundError() {
    const err: any = new Error('BlobNotFound');
    err.statusCode = 404;
    err.code = 'BlobNotFound';
    return err;
}

function makeAsyncReadStream(chunks: Buffer[]) {
    return (async function* () {
        for (const c of chunks) yield c;
    })();
}

import {
    uploadPapPdf,
    commitPapPdf,
    readPapPdf,
    papPdfExists,
    deletePapPdfIfExists,
    buildBlobName,
    _setBlobServiceClientForTest,
    _setTagRetryDelaysForTest
} from '../../shared/storage/papBlobService';

// Reset singleton before each test so the mock is used
beforeEach(() => {
    jest.clearAllMocks();
    _setBlobServiceClientForTest(null);
    _setTagRetryDelaysForTest([0, 0]);
    mockGetTags.mockResolvedValue({ tags: { state: 'committed' } });

    mockGetContainerClient.mockReturnValue({
        createIfNotExists: mockCreateIfNotExists,
        getBlockBlobClient: mockGetBlockBlobClient
    });

    mockGetBlockBlobClient.mockReturnValue({
        upload: mockUpload,
        setTags: mockSetTags,
        getTags: mockGetTags,
        download: mockDownload,
        getProperties: mockGetProperties,
        delete: mockDelete
    });
});

// ── buildBlobName ──────────────────────────────────────────────────────────────

describe('buildBlobName', () => {
    test('returns pap/{examinationId}/{guid}.pdf with given guid', () => {
        expect(buildBlobName('exam-1', 'aaaa-bbbb')).toBe('pap/exam-1/aaaa-bbbb.pdf');
    });

    test('generates a uuid when no guid provided', () => {
        const name = buildBlobName('exam-2');
        expect(name).toMatch(/^pap\/exam-2\/[0-9a-f-]{36}\.pdf$/);
    });

    test('two calls without guid produce different names', () => {
        expect(buildBlobName('exam-3')).not.toBe(buildBlobName('exam-3'));
    });
});

// ── uploadPapPdf ───────────────────────────────────────────────────────────────

describe('uploadPapPdf', () => {
    test('calls upload and returns a blobName under pap/{examinationId}/', async () => {
        mockUpload.mockResolvedValue(undefined);

        const buf = Buffer.from('%PDF-1.4 test');
        const result = await uploadPapPdf('exam-upload', buf);

        expect(result.blobName).toMatch(/^pap\/exam-upload\/[0-9a-f-]{36}\.pdf$/);
        expect(mockUpload).toHaveBeenCalledWith(buf, buf.length, expect.objectContaining({
            blobHTTPHeaders: { blobContentType: 'application/pdf' },
            tags: { state: 'pending' }
        }));
    });

    test('ensures container exists before uploading', async () => {
        mockUpload.mockResolvedValue(undefined);
        await uploadPapPdf('exam-container', Buffer.from('x'));
        expect(mockCreateIfNotExists).toHaveBeenCalledTimes(1);
    });
});

// ── commitPapPdf ───────────────────────────────────────────────────────────────

describe('commitPapPdf', () => {
    test('sets state=committed tag on the blob', async () => {
        mockSetTags.mockResolvedValue(undefined);
        await commitPapPdf('pap/exam-1/abc.pdf');
        expect(mockSetTags).toHaveBeenCalledWith({ state: 'committed' });
    });

    test('retries a transient failure and succeeds', async () => {
        mockSetTags
            .mockRejectedValueOnce(new Error('Timeout'))
            .mockRejectedValueOnce(new Error('Timeout'))
            .mockResolvedValueOnce(undefined);
        await expect(commitPapPdf('pap/exam-1/abc.pdf')).resolves.toBeUndefined();
        expect(mockSetTags).toHaveBeenCalledTimes(3);
    });

    test('throws the last error after 3 failed attempts', async () => {
        mockSetTags.mockRejectedValue(new Error('StorageError'));
        await expect(commitPapPdf('pap/exam-1/abc.pdf')).rejects.toThrow('StorageError');
        expect(mockSetTags).toHaveBeenCalledTimes(3);
    });

    test('does not retry when the blob is missing (404)', async () => {
        mockSetTags.mockRejectedValue(makeBlobNotFoundError());
        await expect(commitPapPdf('pap/exam-1/gone.pdf')).rejects.toThrow('BlobNotFound');
        expect(mockSetTags).toHaveBeenCalledTimes(1);
    });
});

// ── readPapPdf ─────────────────────────────────────────────────────────────────

describe('readPapPdf', () => {
    test('returns buffer and contentType on success', async () => {
        const pdfBytes = Buffer.from('%PDF-1.4 hello');
        mockDownload.mockResolvedValue({
            contentType: 'application/pdf',
            readableStreamBody: makeAsyncReadStream([pdfBytes])
        });

        const result = await readPapPdf('pap/exam-1/abc.pdf');
        expect(result.missing).toBe(false);
        const hit = result as any;
        expect(hit.buffer).toEqual(pdfBytes);
        expect(hit.contentType).toBe('application/pdf');
    });

    test('returns { missing: true } on 404', async () => {
        mockDownload.mockRejectedValue(makeBlobNotFoundError());
        const result = await readPapPdf('pap/exam-1/gone.pdf');
        expect(result).toEqual({ missing: true });
    });

    test('propagates non-404 storage errors', async () => {
        const err: any = new Error('ServiceUnavailable');
        err.statusCode = 503;
        mockDownload.mockRejectedValue(err);
        await expect(readPapPdf('pap/exam-1/abc.pdf')).rejects.toThrow('ServiceUnavailable');
    });

    test('concatenates multiple chunks from the stream', async () => {
        const chunk1 = Buffer.from('%PDF');
        const chunk2 = Buffer.from('-1.4 hello');
        mockDownload.mockResolvedValue({
            contentType: 'application/pdf',
            readableStreamBody: makeAsyncReadStream([chunk1, chunk2])
        });
        const result = await readPapPdf('pap/exam-1/multi.pdf');
        expect(result.missing).toBe(false);
        expect((result as any).buffer).toEqual(Buffer.concat([chunk1, chunk2]));
    });

    describe('heal-on-read', () => {
        function mockSuccessfulDownload() {
            mockDownload.mockResolvedValue({
                contentType: 'application/pdf',
                readableStreamBody: makeAsyncReadStream([Buffer.from('%PDF')])
            });
        }

        test('re-tags a blob that is still pending as committed', async () => {
            mockSuccessfulDownload();
            mockGetTags.mockResolvedValue({ tags: { state: 'pending' } });
            mockSetTags.mockResolvedValue(undefined);

            const result = await readPapPdf('pap/exam-1/abc.pdf');

            expect(result.missing).toBe(false);
            expect(mockSetTags).toHaveBeenCalledWith({ state: 'committed' });
        });

        test('re-tags a blob that has no state tag', async () => {
            mockSuccessfulDownload();
            mockGetTags.mockResolvedValue({ tags: {} });
            mockSetTags.mockResolvedValue(undefined);

            await readPapPdf('pap/exam-1/abc.pdf');

            expect(mockSetTags).toHaveBeenCalledWith({ state: 'committed' });
        });

        test('does not write tags when the blob is already committed', async () => {
            mockSuccessfulDownload();
            mockGetTags.mockResolvedValue({ tags: { state: 'committed' } });

            await readPapPdf('pap/exam-1/abc.pdf');

            expect(mockSetTags).not.toHaveBeenCalled();
        });

        test('still returns the PDF when reading or setting tags fails', async () => {
            mockSuccessfulDownload();
            mockGetTags.mockRejectedValue(new Error('TagsUnavailable'));

            const result = await readPapPdf('pap/exam-1/abc.pdf');

            expect(result.missing).toBe(false);
            expect((result as any).buffer).toEqual(Buffer.from('%PDF'));
        });

        test('does not touch tags for a missing blob', async () => {
            mockDownload.mockRejectedValue(makeBlobNotFoundError());

            await readPapPdf('pap/exam-1/gone.pdf');

            expect(mockGetTags).not.toHaveBeenCalled();
        });
    });
});

// ── papPdfExists ───────────────────────────────────────────────────────────────

describe('papPdfExists', () => {
    test('returns { exists: true, blobName } when blob found', async () => {
        mockGetProperties.mockResolvedValue({ contentLength: 1234 });
        const result = await papPdfExists('pap/exam-1/abc.pdf');
        expect(result).toEqual({ exists: true, blobName: 'pap/exam-1/abc.pdf' });
    });

    test('returns { exists: false } on 404', async () => {
        mockGetProperties.mockRejectedValue(makeBlobNotFoundError());
        const result = await papPdfExists('pap/exam-1/gone.pdf');
        expect(result).toEqual({ exists: false });
    });

    test('propagates non-404 errors', async () => {
        const err: any = new Error('Throttled');
        err.statusCode = 429;
        mockGetProperties.mockRejectedValue(err);
        await expect(papPdfExists('pap/exam-1/abc.pdf')).rejects.toThrow('Throttled');
    });
});

// ── deletePapPdfIfExists ───────────────────────────────────────────────────────

describe('deletePapPdfIfExists', () => {
    test('returns true when blob deleted', async () => {
        mockDelete.mockResolvedValue(undefined);
        const result = await deletePapPdfIfExists('pap/exam-1/abc.pdf');
        expect(result).toBe(true);
        expect(mockDelete).toHaveBeenCalledTimes(1);
    });

    test('returns false when blob already absent (404)', async () => {
        mockDelete.mockRejectedValue(makeBlobNotFoundError());
        const result = await deletePapPdfIfExists('pap/exam-1/gone.pdf');
        expect(result).toBe(false);
    });

    test('idempotent second delete returns false', async () => {
        mockDelete.mockResolvedValueOnce(undefined).mockRejectedValueOnce(makeBlobNotFoundError());
        expect(await deletePapPdfIfExists('pap/exam-1/abc.pdf')).toBe(true);
        expect(await deletePapPdfIfExists('pap/exam-1/abc.pdf')).toBe(false);
    });

    test('returns false immediately for undefined blobName', async () => {
        const result = await deletePapPdfIfExists(undefined);
        expect(result).toBe(false);
        expect(mockDelete).not.toHaveBeenCalled();
    });

    test('propagates non-404 errors', async () => {
        const err: any = new Error('AuthorizationFailure');
        err.statusCode = 403;
        mockDelete.mockRejectedValue(err);
        await expect(deletePapPdfIfExists('pap/exam-1/abc.pdf')).rejects.toThrow('AuthorizationFailure');
    });
});

// Made with Bob
