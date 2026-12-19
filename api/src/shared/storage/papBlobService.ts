/**
 * PAP PDF Blob Service (T3 / Story 12)
 *
 * Single module that owns all PDF blob access for `pap_test` examinations.
 * Container: `pap-pdfs`  |  Prefix pattern: `pap/{examinationId}/{guid}.pdf`
 *
 * - Blob names are NEVER exposed to clients (T6/T7 callers stream data, not names).
 * - Retention is the lifecycle policy's job (T0); no app-side retention setting.
 * - Missing-blob state is a valid runtime state (HTTP 410 semantics in T6).
 * - `upload` tags the blob `state=pending`; `commit` upgrades to `state=committed`.
 *   The lifecycle policy deletes orphan `pending` blobs after 14 days (see T0).
 * - `commit` retries transient tag failures (2 retries with backoff, 3 attempts in total).
 * - `readPapPdf` heals a referenced blob that is still `pending` (e.g. after a failed
 *   commit) by re-tagging it `committed`, so a signed PDF is never left for the orphan rule.
 */

import { BlobServiceClient, StorageSharedKeyCredential } from '@azure/storage-blob';
import { v4 as uuidv4 } from 'uuid';

// ── Constants ──────────────────────────────────────────────────────────────────

export const PAP_BLOB_CONTAINER = 'pap-pdfs';
const PAP_BLOB_PREFIX = 'pap';

/** Delays between attempts when setting a tag fails (3 attempts in total). */
const DEFAULT_TAG_RETRY_DELAYS_MS = [200, 800];
let tagRetryDelaysMs: number[] = DEFAULT_TAG_RETRY_DELAYS_MS;

/** For testing: override the retry delays (e.g. `[0, 0]`); `null` restores the defaults. */
export function _setTagRetryDelaysForTest(delays: number[] | null): void {
    tagRetryDelaysMs = delays ?? DEFAULT_TAG_RETRY_DELAYS_MS;
}

// ── Client ─────────────────────────────────────────────────────────────────────

let blobServiceClient: BlobServiceClient | null = null;

export function getBlobServiceClient(): BlobServiceClient {
    if (!blobServiceClient) {
        const connectionString = process.env.AZURE_STORAGE_CONNECTION_STRING || 'UseDevelopmentStorage=true';
        blobServiceClient = BlobServiceClient.fromConnectionString(connectionString);
    }
    return blobServiceClient;
}

/** For testing: replace the client singleton. */
export function _setBlobServiceClientForTest(client: BlobServiceClient | null): void {
    blobServiceClient = client;
}

// ── Name builder ───────────────────────────────────────────────────────────────

/**
 * Build a canonical blob name for a PAP PDF.
 * Format: `pap/{examinationId}/{uuid}.pdf`
 * @param examinationId
 * @param guid - optional, defaults to a fresh uuid v4
 */
export function buildBlobName(examinationId: string, guid?: string): string {
    return `${PAP_BLOB_PREFIX}/${examinationId}/${guid ?? uuidv4()}.pdf`;
}

// ── Types ──────────────────────────────────────────────────────────────────────

export interface BlobUploadResult {
    blobName: string;
}

/** Returned by read/exists operations when the blob is not found */
export interface BlobMissingResult {
    missing: true;
}

export type BlobReadResult =
    | { missing: false; buffer: Buffer; contentType: string }
    | BlobMissingResult;

export type BlobExistsResult =
    | { exists: true; blobName: string }
    | { exists: false };

// ── Helpers ────────────────────────────────────────────────────────────────────

function isBlobNotFound(err: unknown): boolean {
    const e = err as any;
    return (
        e?.statusCode === 404 ||
        e?.code === 'BlobNotFound' ||
        e?.errorCode === 'BlobNotFound' ||
        (typeof e?.message === 'string' && (e.message as string).includes('BlobNotFound'))
    );
}

/**
 * Set `state=committed` with bounded retries. A missing blob (404) is permanent and not retried.
 * Throws the last error when all attempts fail.
 */
async function setCommittedWithRetry(blobName: string): Promise<void> {
    const client = getBlobServiceClient().getContainerClient(PAP_BLOB_CONTAINER);
    const blockBlob = client.getBlockBlobClient(blobName);
    for (let attempt = 0; ; attempt++) {
        try {
            await blockBlob.setTags({ state: 'committed' });
            return;
        } catch (err) {
            if (isBlobNotFound(err) || attempt >= tagRetryDelaysMs.length) throw err;
            await new Promise(resolve => setTimeout(resolve, tagRetryDelaysMs[attempt]));
        }
    }
}

async function ensureContainer(): Promise<void> {
    const client = getBlobServiceClient();
    const container = client.getContainerClient(PAP_BLOB_CONTAINER);
    // createIfNotExists is idempotent — no-ops if the container already exists.
    await container.createIfNotExists({ access: undefined });
}

// ── Public API ─────────────────────────────────────────────────────────────────

/**
 * Upload a PDF buffer and tag it `state=pending`.
 * T6: caller calls commit() after successfully writing sign fields to Table Storage.
 * @param examinationId - used to build the blob path
 * @param buffer        - PDF bytes
 * @returns BlobUploadResult with the new blob name
 */
export async function uploadPapPdf(
    examinationId: string,
    buffer: Buffer
): Promise<BlobUploadResult> {
    await ensureContainer();
    const blobName = buildBlobName(examinationId);
    const client = getBlobServiceClient().getContainerClient(PAP_BLOB_CONTAINER);
    const blockBlob = client.getBlockBlobClient(blobName);
    await blockBlob.upload(buffer, buffer.length, {
        blobHTTPHeaders: { blobContentType: 'application/pdf' },
        tags: { state: 'pending' }
    });
    return { blobName };
}

/**
 * Promote a blob from `state=pending` to `state=committed`.
 * Call after the Table Storage sign fields are written successfully (T6).
 * Transient failures are retried (2 retries with backoff); the error is thrown if all attempts fail.
 * Missing blob → thrown error (should never happen in the normal flow).
 * @param blobName - as returned by uploadPapPdf
 */
export async function commitPapPdf(blobName: string): Promise<void> {
    await setCommittedWithRetry(blobName);
}

/**
 * Best-effort heal: if a blob that an examination references is not tagged `committed`,
 * re-tag it. Never throws — the read that triggered it must not fail because of a tag error.
 */
async function healPapPdfTag(blobName: string): Promise<void> {
    try {
        const client = getBlobServiceClient().getContainerClient(PAP_BLOB_CONTAINER);
        const { tags } = await client.getBlockBlobClient(blobName).getTags();
        if (tags?.state !== 'committed') {
            await setCommittedWithRetry(blobName);
        }
    } catch {
        /* non-fatal — a later read or the orphan window gives another chance */
    }
}

/**
 * Read a PDF blob into memory.
 * Returns `{ missing: true }` on 404 — callers emit HTTP 410 and self-heal.
 * A successfully read blob that is not tagged `committed` is re-tagged (best-effort), so it
 * escapes the orphan lifecycle rule.
 * @param blobName - as stored on the Examination entity
 */
export async function readPapPdf(blobName: string): Promise<BlobReadResult> {
    try {
        const client = getBlobServiceClient().getContainerClient(PAP_BLOB_CONTAINER);
        const blockBlob = client.getBlockBlobClient(blobName);
        const download = await blockBlob.download(0);
        const chunks: Buffer[] = [];
        for await (const chunk of (download.readableStreamBody as AsyncIterable<any>)) {
            chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        }
        await healPapPdfTag(blobName);
        return {
            missing: false,
            buffer: Buffer.concat(chunks),
            contentType: download.contentType ?? 'application/pdf'
        };
    } catch (err) {
        if (isBlobNotFound(err)) return { missing: true };
        throw err;
    }
}

/**
 * Check whether a named blob exists without downloading it.
 * @param blobName - as stored on the Examination entity
 */
export async function papPdfExists(blobName: string): Promise<BlobExistsResult> {
    try {
        const client = getBlobServiceClient().getContainerClient(PAP_BLOB_CONTAINER);
        const blockBlob = client.getBlockBlobClient(blobName);
        const props = await blockBlob.getProperties();
        void props; // exists
        return { exists: true, blobName };
    } catch (err) {
        if (isBlobNotFound(err)) return { exists: false };
        throw err;
    }
}

/**
 * Delete a blob if it exists.  Idempotent: 404 is silently ignored.
 * @param blobName - as stored on the Examination entity
 * @returns true if deleted, false if already absent
 */
export async function deletePapPdfIfExists(blobName: string | undefined): Promise<boolean> {
    if (!blobName) return false;
    try {
        const client = getBlobServiceClient().getContainerClient(PAP_BLOB_CONTAINER);
        const blockBlob = client.getBlockBlobClient(blobName);
        await blockBlob.delete();
        return true;
    } catch (err) {
        if (isBlobNotFound(err)) return false;
        throw err;
    }
}

/**
 * Re-tag a blob `state=pending` so the orphan lifecycle rule (14 days) removes it.
 * Used when a revoked PDF could not be deleted directly (CR-2 revert).
 * @param blobName - as stored on the Examination entity
 */
export async function markPapPdfPending(blobName: string): Promise<void> {
    const client = getBlobServiceClient().getContainerClient(PAP_BLOB_CONTAINER);
    await client.getBlockBlobClient(blobName).setTags({ state: 'pending' });
}

// Made with Bob
