/**
 * Mock QES Provider (T4 / Story 10 AC1–5)
 *
 * Deterministic, no PIN/OTP. Supports test-only failure injection via
 * environment variables — these switches are NEVER reachable from client input.
 *
 * Env switches (test/dev only — must not be set in production):
 *   QES_MOCK_OFFLINE=1       → throws QesSignError('PROVIDER_OFFLINE')
 *   QES_MOCK_REJECTED=1      → throws QesSignError('SIGN_REJECTED')
 *   QES_MOCK_LATENCY_MS=N    → adds N ms artificial delay (default 0)
 *   QES_MOCK_TIMEOUT=1       → throws QesSignError('SIGN_TIMEOUT')
 */

import type { QesProvider, QesSignerInfo, QesSignResult } from './qesProvider';
import { QesSignError } from './qesProvider';

/** Constant prefix prepended to every mock signature envelope */
const MOCK_ENVELOPE_PREFIX = 'MOCK_SIG_v1:';

/** Marker text written into the PDF to flag this as a test signature */
export const MOCK_SIGNATURE_MARKER = 'TEST SIGNATURE – NOT LEGALLY VALID';

export class MockQesProvider implements QesProvider {
    readonly key = 'mock';

    async sign(documentHash: string, signer: QesSignerInfo): Promise<QesSignResult> {
        const start = Date.now();

        // Failure injection — test/dev only; env keys are not user-controllable
        if (process.env.QES_MOCK_OFFLINE === '1') {
            throw new QesSignError('PROVIDER_OFFLINE', '[mock] Provider is offline (injected)');
        }
        if (process.env.QES_MOCK_TIMEOUT === '1') {
            throw new QesSignError('SIGN_TIMEOUT', '[mock] Sign timed out (injected)');
        }
        if (process.env.QES_MOCK_REJECTED === '1') {
            throw new QesSignError('SIGN_REJECTED', '[mock] Signature rejected (injected)');
        }

        // Optional artificial latency (integration-test friendly)
        const latencyMs = parseInt(process.env.QES_MOCK_LATENCY_MS ?? '0', 10);
        if (latencyMs > 0) {
            await new Promise(resolve => setTimeout(resolve, latencyMs));
        }

        const signedAt = new Date().toISOString();
        // Envelope: deterministic from hash + userId + timestamp
        const envelope = `${MOCK_ENVELOPE_PREFIX}${documentHash}:${signer.userId}:${signedAt}`;

        return {
            signatureEnvelope: envelope,
            signerName: signer.signerName,
            signedAt,
            provider: this.key,
            providerDurationMs: Date.now() - start
        };
    }
}

// Made with Bob
