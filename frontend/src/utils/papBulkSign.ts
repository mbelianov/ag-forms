/**
 * Pure logic for the bulk "Sign completed" process (T12 / Story 5): error classification and a
 * concurrency-limited worker loop with a cancel check. No React, no I/O of its own (sign is injected).
 */

export const BULK_SIGN_CONCURRENCY = 3;

export interface SignItem {
  examinationId: string;
  mrn: string;
}

export interface SignFailure extends SignItem {
  /** Generic, PHI-free reason shown in the summary. */
  reason: string;
}

export type SignClassification =
  | { kind: 'already' } // 409: another request signed it first → counts as signed
  | { kind: 'auth' } // 401: session is gone → stop the whole run
  | { kind: 'failed'; reason: string };

function statusOf(err: unknown): number | undefined {
  const e = err as {
    response?: { status?: number };
    cause?: { response?: { status?: number } };
  } | null;
  return e?.response?.status ?? e?.cause?.response?.status;
}

function hasResponse(err: unknown): boolean {
  const e = err as { response?: unknown; cause?: { response?: unknown } } | null;
  return !!(e?.response ?? e?.cause?.response);
}

/** Map a failed sign request to an outcome with a generic reason (never raw provider/server text). */
export function classifySignError(err: unknown): SignClassification {
  const status = statusOf(err);
  if (status === 401) return { kind: 'auth' };
  if (status === 409) return { kind: 'already' };
  if (!hasResponse(err)) return { kind: 'failed', reason: 'Connection problem' };
  if (status === 403) return { kind: 'failed', reason: 'Not permitted' };
  if (status === 404 || status === 410) return { kind: 'failed', reason: 'Test no longer available' };
  if (status === 400) return { kind: 'failed', reason: 'Test is not in a signable state' };
  return { kind: 'failed', reason: 'Signing service unavailable' };
}

export type ItemResult =
  | { item: SignItem; outcome: 'signed' }
  | { item: SignItem; outcome: 'failed'; reason: string }
  | { item: SignItem; outcome: 'auth' };

export interface RunOptions {
  concurrency?: number;
  /** Checked before each item is started; in-flight requests are always allowed to finish. */
  shouldStop: () => boolean;
  onResult: (result: ItemResult) => void;
}

/**
 * Work through `items` with at most `concurrency` parallel sign requests.
 * A failed item never stops the run; a 401 stops dispatching further items.
 */
export async function runSignBatch(
  items: ReadonlyArray<SignItem>,
  sign: (examinationId: string) => Promise<unknown>,
  opts: RunOptions
): Promise<void> {
  const concurrency = Math.max(1, opts.concurrency ?? BULK_SIGN_CONCURRENCY);
  let next = 0;
  let authLost = false;

  const worker = async () => {
    while (!authLost && !opts.shouldStop() && next < items.length) {
      const item = items[next++];
      try {
        await sign(item.examinationId);
        opts.onResult({ item, outcome: 'signed' });
      } catch (err) {
        const c = classifySignError(err);
        if (c.kind === 'already') {
          opts.onResult({ item, outcome: 'signed' });
        } else if (c.kind === 'auth') {
          authLost = true;
          opts.onResult({ item, outcome: 'auth' });
        } else {
          opts.onResult({ item, outcome: 'failed', reason: c.reason });
        }
      }
    }
  };

  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, worker));
}
