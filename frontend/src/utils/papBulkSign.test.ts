import { describe, it, expect, vi } from 'vitest';
import { classifySignError, runSignBatch } from './papBulkSign';
import type { ItemResult, SignItem } from './papBulkSign';

const httpError = (status: number) => ({ response: { status } });
const items = (n: number): SignItem[] =>
  Array.from({ length: n }, (_, i) => ({ examinationId: `e${i}`, mrn: `MRN-${i}` }));

describe('classifySignError', () => {
  it('maps statuses to generic outcomes', () => {
    expect(classifySignError(httpError(401))).toEqual({ kind: 'auth' });
    expect(classifySignError(httpError(409))).toEqual({ kind: 'already' });
    expect(classifySignError(httpError(502))).toEqual({ kind: 'failed', reason: 'Signing service unavailable' });
    expect(classifySignError(httpError(503))).toEqual({ kind: 'failed', reason: 'Signing service unavailable' });
    expect(classifySignError(httpError(400))).toEqual({ kind: 'failed', reason: 'Test is not in a signable state' });
    expect(classifySignError(httpError(404))).toEqual({ kind: 'failed', reason: 'Test no longer available' });
    expect(classifySignError(httpError(410))).toEqual({ kind: 'failed', reason: 'Test no longer available' });
    expect(classifySignError(httpError(403))).toEqual({ kind: 'failed', reason: 'Not permitted' });
  });

  it('reads the status from a wrapped error cause', () => {
    expect(classifySignError(new Error('x', { cause: httpError(409) }))).toEqual({ kind: 'already' });
  });

  it('treats a missing response as a connection problem', () => {
    expect(classifySignError(new Error('Network Error'))).toEqual({ kind: 'failed', reason: 'Connection problem' });
  });

  it('never leaks the raw server/provider message', () => {
    const err = Object.assign(new Error('QES provider secret detail'), { response: { status: 502, data: { error: 'secret' } } });
    expect(JSON.stringify(classifySignError(err))).not.toContain('secret');
  });
});

describe('runSignBatch', () => {
  it('signs every item and reports each result', async () => {
    const sign = vi.fn().mockResolvedValue({});
    const results: ItemResult[] = [];
    await runSignBatch(items(5), sign, { shouldStop: () => false, onResult: (r) => results.push(r) });
    expect(sign).toHaveBeenCalledTimes(5);
    expect(results.every((r) => r.outcome === 'signed')).toBe(true);
  });

  it('continues after individual failures and records the generic reason', async () => {
    const sign = vi.fn(async (id: string) => {
      if (id === 'e1') throw httpError(502);
      return {};
    });
    const results: ItemResult[] = [];
    await runSignBatch(items(4), sign, { shouldStop: () => false, onResult: (r) => results.push(r) });
    expect(results.filter((r) => r.outcome === 'signed')).toHaveLength(3);
    const failed = results.find((r) => r.outcome === 'failed');
    expect(failed).toMatchObject({ item: { mrn: 'MRN-1' }, reason: 'Signing service unavailable' });
  });

  it('counts a 409 (signed concurrently) as signed', async () => {
    const results: ItemResult[] = [];
    await runSignBatch(items(1), vi.fn().mockRejectedValue(httpError(409)), {
      shouldStop: () => false,
      onResult: (r) => results.push(r),
    });
    expect(results[0].outcome).toBe('signed');
  });

  it('never exceeds the concurrency limit', async () => {
    let active = 0;
    let peak = 0;
    const sign = async () => {
      active++;
      peak = Math.max(peak, active);
      await new Promise((r) => setTimeout(r, 5));
      active--;
    };
    await runSignBatch(items(10), sign, { concurrency: 3, shouldStop: () => false, onResult: () => {} });
    expect(peak).toBe(3);
  });

  it('cancel stops dispatching but lets in-flight requests finish', async () => {
    let stop = false;
    const sign = vi.fn(async () => {
      await new Promise((r) => setTimeout(r, 5));
    });
    const results: ItemResult[] = [];
    await runSignBatch(items(10), sign, {
      concurrency: 2,
      shouldStop: () => stop,
      onResult: (r) => {
        results.push(r);
        if (results.length === 2) stop = true;
      },
    });
    expect(results.length).toBeGreaterThanOrEqual(2);
    expect(results.length).toBeLessThan(10);
    expect(sign).toHaveBeenCalledTimes(results.length);
  });

  it('a 401 stops the whole run', async () => {
    const sign = vi.fn().mockRejectedValue(httpError(401));
    const results: ItemResult[] = [];
    await runSignBatch(items(10), sign, {
      concurrency: 1,
      shouldStop: () => false,
      onResult: (r) => results.push(r),
    });
    expect(results).toHaveLength(1);
    expect(results[0].outcome).toBe('auth');
    expect(sign).toHaveBeenCalledTimes(1);
  });

  it('handles an empty list', async () => {
    const sign = vi.fn();
    await runSignBatch([], sign, { shouldStop: () => false, onResult: () => {} });
    expect(sign).not.toHaveBeenCalled();
  });
});
