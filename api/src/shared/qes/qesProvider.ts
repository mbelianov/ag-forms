/**
 * QES Provider Interface (T4 / Story 10)
 *
 * All callers depend only on this interface. The concrete provider is selected
 * via `QES_PROVIDER` env var and obtained through `getQesProvider()`.
 *
 * Supported providers:
 *   - `mock` (default)  — deterministic, no PIN/OTP, test-only failure injection
 *
 * Unknown provider value → server log + generic client-visible error (never leaks the value).
 */

// ── Types ──────────────────────────────────────────────────────────────────────

export interface QesSignerInfo {
    /** Internal userId of the signing user */
    userId: string;
    /** Display name of the signing user (written to the PDF signature block) */
    signerName: string;
}

export interface QesSignResult {
    /** Opaque provider-specific signature envelope (stored server-side only, never sent to clients) */
    signatureEnvelope: string;
    /** Canonical display name of the signer (may be normalised by the provider) */
    signerName: string;
    /** ISO 8601 timestamp of the signing operation */
    signedAt: string;
    /** Provider key (e.g. "mock") — stored for audit purposes */
    provider: string;
    /** Duration of the provider call in milliseconds (for auditing / O-16) */
    providerDurationMs: number;
}

export interface QesProvider {
    /** Provider key (e.g. "mock") */
    readonly key: string;

    /**
     * Sign the document identified by its SHA-256 hash.
     * @param documentHash - hex-encoded SHA-256 of the PDF buffer
     * @param signer       - information about the signing user
     * @throws QesSignError on provider failure
     */
    sign(documentHash: string, signer: QesSignerInfo): Promise<QesSignResult>;
}

// ── Errors ─────────────────────────────────────────────────────────────────────

export type QesFailureCode =
    | 'PROVIDER_OFFLINE'
    | 'SIGN_REJECTED'
    | 'SIGN_TIMEOUT'
    | 'UNKNOWN_ERROR';

export class QesSignError extends Error {
    constructor(
        public readonly code: QesFailureCode,
        /** Internal message — not surfaced to clients */
        message: string
    ) {
        super(message);
        this.name = 'QesSignError';
    }
}

// ── Factory ────────────────────────────────────────────────────────────────────

/**
 * Return the QES provider for the current environment.
 * Reads `QES_PROVIDER`; defaults to `mock`.
 * Unknown values → `QesConfigError` (translated to 500 by callers).
 */
export function getQesProvider(): QesProvider {
    const key = (process.env.QES_PROVIDER ?? 'mock').toLowerCase().trim();
    if (key === 'mock') {
        const { MockQesProvider } = require('./mockQesProvider');
        return new MockQesProvider();
    }
    // Unknown provider — log internally, never surface the value
    console.error(`[QES] Unknown QES_PROVIDER value; refusing to start signing.`);
    throw new QesConfigError(`QES provider is not configured correctly`);
}

export class QesConfigError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'QesConfigError';
    }
}

// Made with Bob
