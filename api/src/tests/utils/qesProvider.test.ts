declare const describe: any;
declare const test: any;
declare const expect: any;
declare const beforeEach: any;
declare const afterEach: any;
declare const jest: any;

/**
 * Unit tests for QES provider interface and mock (T4 / Story 10 AC1–5).
 */

import { MockQesProvider, MOCK_SIGNATURE_MARKER } from '../../shared/qes/mockQesProvider';
import {
    getQesProvider,
    QesSignError,
    QesConfigError
} from '../../shared/qes/qesProvider';

const SIGNER = { userId: 'user-1', signerName: 'Dr. Alice' };
const HASH   = 'abc123def456';

// ── MockQesProvider happy path ─────────────────────────────────────────────────

describe('MockQesProvider', () => {
    let provider: MockQesProvider;

    beforeEach(() => {
        provider = new MockQesProvider();
        // Clear failure-injection env vars before each test
        delete process.env.QES_MOCK_OFFLINE;
        delete process.env.QES_MOCK_REJECTED;
        delete process.env.QES_MOCK_TIMEOUT;
        delete process.env.QES_MOCK_LATENCY_MS;
    });

    test('key is "mock"', () => {
        expect(provider.key).toBe('mock');
    });

    test('returns a QesSignResult with all required fields', async () => {
        const result = await provider.sign(HASH, SIGNER);
        expect(result.signerName).toBe('Dr. Alice');
        expect(result.provider).toBe('mock');
        expect(result.signedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
        expect(typeof result.signatureEnvelope).toBe('string');
        expect(result.signatureEnvelope.length).toBeGreaterThan(0);
        expect(typeof result.providerDurationMs).toBe('number');
        expect(result.providerDurationMs).toBeGreaterThanOrEqual(0);
    });

    test('signatureEnvelope encodes the document hash', async () => {
        const result = await provider.sign(HASH, SIGNER);
        expect(result.signatureEnvelope).toContain(HASH);
    });

    test('signatureEnvelope encodes the userId', async () => {
        const result = await provider.sign(HASH, SIGNER);
        expect(result.signatureEnvelope).toContain(SIGNER.userId);
    });

    test('two sequential calls produce different signedAt timestamps (time passes)', async () => {
        const r1 = await provider.sign(HASH, SIGNER);
        // small delay so the ISO timestamps differ
        await new Promise(r => setTimeout(r, 2));
        const r2 = await provider.sign(HASH, SIGNER);
        // Not strictly guaranteed, but highly likely with 2ms gap
        expect(r1.signatureEnvelope).not.toBe(r2.signatureEnvelope);
    });

    // ── Failure injection ──────────────────────────────────────────────────────

    test('throws QesSignError(PROVIDER_OFFLINE) when QES_MOCK_OFFLINE=1', async () => {
        process.env.QES_MOCK_OFFLINE = '1';
        await expect(provider.sign(HASH, SIGNER)).rejects.toMatchObject({
            name: 'QesSignError',
            code: 'PROVIDER_OFFLINE'
        });
    });

    test('throws QesSignError(SIGN_REJECTED) when QES_MOCK_REJECTED=1', async () => {
        process.env.QES_MOCK_REJECTED = '1';
        await expect(provider.sign(HASH, SIGNER)).rejects.toMatchObject({
            name: 'QesSignError',
            code: 'SIGN_REJECTED'
        });
    });

    test('throws QesSignError(SIGN_TIMEOUT) when QES_MOCK_TIMEOUT=1', async () => {
        process.env.QES_MOCK_TIMEOUT = '1';
        await expect(provider.sign(HASH, SIGNER)).rejects.toMatchObject({
            name: 'QesSignError',
            code: 'SIGN_TIMEOUT'
        });
    });

    test('OFFLINE takes priority over REJECTED when both set', async () => {
        process.env.QES_MOCK_OFFLINE = '1';
        process.env.QES_MOCK_REJECTED = '1';
        await expect(provider.sign(HASH, SIGNER)).rejects.toMatchObject({ code: 'PROVIDER_OFFLINE' });
    });

    test('QesSignError is an instance of Error', async () => {
        process.env.QES_MOCK_OFFLINE = '1';
        try {
            await provider.sign(HASH, SIGNER);
        } catch (e: any) {
            expect(e instanceof Error).toBe(true);
            expect(e instanceof QesSignError).toBe(true);
        }
    });

    test('signatureEnvelope never logged — string does not contain signerName raw', async () => {
        // The envelope should not contain the signerName (which could be PHI)
        // — it contains userId and hash only.
        const result = await provider.sign(HASH, { userId: 'u', signerName: 'Dr. Иванова' });
        // The envelope encodes userId, not the full display name
        expect(result.signatureEnvelope).not.toContain('Иванова');
    });

    test('MOCK_SIGNATURE_MARKER constant is non-empty', () => {
        expect(MOCK_SIGNATURE_MARKER.length).toBeGreaterThan(0);
    });
});

// ── getQesProvider factory ─────────────────────────────────────────────────────

describe('getQesProvider', () => {
    afterEach(() => {
        delete process.env.QES_PROVIDER;
    });

    test('returns MockQesProvider when QES_PROVIDER is not set', () => {
        delete process.env.QES_PROVIDER;
        const p = getQesProvider();
        expect(p.key).toBe('mock');
    });

    test('returns MockQesProvider when QES_PROVIDER=mock', () => {
        process.env.QES_PROVIDER = 'mock';
        const p = getQesProvider();
        expect(p.key).toBe('mock');
    });

    test('returns MockQesProvider when QES_PROVIDER=MOCK (case-insensitive)', () => {
        process.env.QES_PROVIDER = 'MOCK';
        const p = getQesProvider();
        expect(p.key).toBe('mock');
    });

    test('throws QesConfigError for unknown provider', () => {
        process.env.QES_PROVIDER = 'unknown-provider';
        expect(() => getQesProvider()).toThrow(QesConfigError);
    });

    test('QesConfigError message does not contain the provider value', () => {
        process.env.QES_PROVIDER = 'secret-provider-name';
        try {
            getQesProvider();
        } catch (e: any) {
            // The user-visible message must not reveal the env value
            expect(e.message).not.toContain('secret-provider-name');
        }
    });
});

// Made with Bob
