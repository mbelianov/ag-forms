import { describe, it, expect, vi } from 'vitest';
import {
  comparePapDrafts,
  defaultRange,
  hasOlderDraft,
  hintRange,
  loadAllPages,
  shiftDate,
  sortPapDrafts,
} from './papDraftList';
import type { Examination } from '../types';

function exam(over: Partial<Examination>): Examination {
  return {
    examinationId: 'e',
    mrn: 'MRN-1',
    patientId: 'p',
    patientName: 'X',
    examDate: '2026-11-01',
    status: 'draft',
    createdBy: 'u',
    createdAt: '',
    isDeleted: false,
    ...over,
  };
}

describe('loadAllPages', () => {
  it('follows tokens, including empty pages that carry a token', async () => {
    const fetchPage = vi
      .fn()
      .mockResolvedValueOnce({ examinations: [exam({ examinationId: 'a' })], continuationToken: 't1' })
      .mockResolvedValueOnce({ examinations: [], continuationToken: 't2' })
      .mockResolvedValueOnce({ examinations: [exam({ examinationId: 'b' })] });
    const res = await loadAllPages(fetchPage);
    expect(res.capped).toBe(false);
    expect(res.rows.map((r) => r.examinationId)).toEqual(['a', 'b']);
    expect(fetchPage.mock.calls.map((c) => c[0])).toEqual([undefined, 't1', 't2']);
  });

  it('returns an empty, non-capped result when nothing exists', async () => {
    const res = await loadAllPages(vi.fn().mockResolvedValue({ examinations: [] }));
    expect(res).toEqual({ rows: [], capped: false });
  });

  it('stops at the cap and never returns a partial list', async () => {
    const fetchPage = vi.fn().mockResolvedValue({
      examinations: Array.from({ length: 3 }, (_, i) => exam({ examinationId: String(i) })),
      continuationToken: 'more',
    });
    const res = await loadAllPages(fetchPage, { cap: 5 });
    expect(res).toEqual({ rows: [], capped: true });
    expect(fetchPage).toHaveBeenCalledTimes(2); // 3 then 6 > 5
  });

  it('exactly at the cap is not capped', async () => {
    const res = await loadAllPages(
      vi.fn().mockResolvedValue({ examinations: Array.from({ length: 5 }, () => exam({})) }),
      { cap: 5 }
    );
    expect(res.capped).toBe(false);
    expect(res.rows).toHaveLength(5);
  });

  it('rejects when a page fails (no partial result)', async () => {
    const fetchPage = vi
      .fn()
      .mockResolvedValueOnce({ examinations: [exam({})], continuationToken: 't1' })
      .mockRejectedValueOnce(new Error('boom'));
    await expect(loadAllPages(fetchPage)).rejects.toThrow('boom');
  });

  it('rejects when aborted', async () => {
    const ac = new AbortController();
    ac.abort();
    await expect(loadAllPages(vi.fn(), { signal: ac.signal })).rejects.toThrow();
  });
});

describe('sorting', () => {
  it('sorts case-insensitively and Bulgarian-aware, ties by date then MRN', () => {
    const rows = [
      exam({ examinationId: '1', patientName: 'Петрова', examDate: '2026-11-02', mrn: 'B' }),
      exam({ examinationId: '2', patientName: 'иванова', examDate: '2026-11-03', mrn: 'A' }),
      exam({ examinationId: '3', patientName: 'Иванова', examDate: '2026-11-01', mrn: 'C' }),
      exam({ examinationId: '4', patientName: 'Иванова', examDate: '2026-11-01', mrn: 'A' }),
    ];
    expect(sortPapDrafts(rows).map((r) => r.examinationId)).toEqual(['4', '3', '2', '1']);
  });

  it('does not mutate its input', () => {
    const rows = [exam({ patientName: 'B' }), exam({ patientName: 'A' })];
    sortPapDrafts(rows);
    expect(rows[0].patientName).toBe('B');
  });

  it('comparator is 0 for identical keys', () => {
    expect(comparePapDrafts(exam({}), exam({}))).toBe(0);
  });
});

describe('date helpers', () => {
  it('shiftDate crosses month and year boundaries', () => {
    expect(shiftDate('2026-03-01', -1)).toBe('2026-02-28');
    expect(shiftDate('2026-01-01', -1)).toBe('2025-12-31');
    expect(shiftDate('2026-12-31', 1)).toBe('2027-01-01');
  });

  it('default range is the last 30 days including today', () => {
    expect(defaultRange('2026-11-28')).toEqual({ from: '2026-10-30', to: '2026-11-28' });
  });

  it('hint range is [from-90d, from-1d] so the boundary day stays in the list', () => {
    expect(hintRange('2026-11-22')).toEqual({ from: '2026-08-24', to: '2026-11-21' });
  });
});

describe('hasOlderDraft', () => {
  it('true as soon as a row is found, following empty pages with tokens', async () => {
    const fetchPage = vi
      .fn()
      .mockResolvedValueOnce({ examinations: [], continuationToken: 't1' })
      .mockResolvedValueOnce({ examinations: [exam({})] });
    expect(await hasOlderDraft(fetchPage)).toBe(true);
    expect(fetchPage).toHaveBeenCalledTimes(2);
  });

  it('false when the end is reached without rows', async () => {
    expect(await hasOlderDraft(vi.fn().mockResolvedValue({ examinations: [] }))).toBe(false);
  });

  it('gives up after the page cap', async () => {
    const fetchPage = vi.fn().mockResolvedValue({ examinations: [], continuationToken: 'x' });
    expect(await hasOlderDraft(fetchPage, { maxPages: 10 })).toBe(false);
    expect(fetchPage).toHaveBeenCalledTimes(10);
  });

  it('is silent on failure', async () => {
    expect(await hasOlderDraft(vi.fn().mockRejectedValue(new Error('x')))).toBe(false);
  });
});
