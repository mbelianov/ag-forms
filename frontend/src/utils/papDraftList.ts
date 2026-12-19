/**
 * Pure logic for the PAP draft list (T11 / Story 2): paging loop, row cap, sort comparator,
 * date helpers and the older-drafts hint. No React, no I/O of its own (fetching is injected).
 */
import type { Examination, ExaminationsListResponse } from '../types';

export const PAP_PAGE_SIZE = 100;
export const PAP_ROW_CAP = 1000;
export const HINT_LOOKBACK_DAYS = 90;
export const HINT_MAX_PAGES = 10;
export const DEFAULT_RANGE_DAYS = 30;

export type FetchPage = (continuationToken: string | undefined) => Promise<ExaminationsListResponse>;

export interface LoadAllResult {
  rows: Examination[];
  /** True when more than `cap` rows exist. `rows` is then empty: a partial list is never shown as complete. */
  capped: boolean;
}

/**
 * Follow continuation tokens until none is returned. Empty intermediate pages that still carry a token
 * are followed. Any page failure rejects, so a partially loaded list is never returned as complete.
 */
export async function loadAllPages(
  fetchPage: FetchPage,
  opts: { cap?: number; signal?: AbortSignal } = {}
): Promise<LoadAllResult> {
  const cap = opts.cap ?? PAP_ROW_CAP;
  const rows: Examination[] = [];
  let token: string | undefined;
  do {
    if (opts.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    const page = await fetchPage(token);
    rows.push(...page.examinations);
    if (rows.length > cap) return { rows: [], capped: true };
    token = page.continuationToken || undefined;
  } while (token);
  return { rows, capped: false };
}

const collator = new Intl.Collator('bg', { sensitivity: 'base', numeric: true });

/** Patient name (case-insensitive, Bulgarian-aware), then examDate, then MRN. */
export function comparePapDrafts(a: Examination, b: Examination): number {
  return (
    collator.compare(a.patientName ?? '', b.patientName ?? '') ||
    (a.examDate ?? '').localeCompare(b.examDate ?? '') ||
    (a.mrn ?? '').localeCompare(b.mrn ?? '')
  );
}

export function sortPapDrafts(rows: Examination[]): Examination[] {
  return [...rows].sort(comparePapDrafts);
}

// ── Dates (YYYY-MM-DD, same format as the stored examDate) ──────────────────────

export function shiftDate(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function defaultRange(today: string): { from: string; to: string } {
  return { from: shiftDate(today, -(DEFAULT_RANGE_DAYS - 1)), to: today };
}

/** Look-back window before the selected range: [from-90d, from-1d]. Inclusive bounds, so a test dated exactly on `from` stays in the list. */
export function hintRange(fromDate: string): { from: string; to: string } {
  return { from: shiftDate(fromDate, -HINT_LOOKBACK_DAYS), to: shiftDate(fromDate, -1) };
}

/**
 * Older-drafts hint: follows tokens (pageSize=1 is the caller's concern) until a row is found,
 * the end is reached or HINT_MAX_PAGES is hit. Failures are swallowed (hint is non-blocking).
 */
export async function hasOlderDraft(
  fetchPage: FetchPage,
  opts: { maxPages?: number; signal?: AbortSignal } = {}
): Promise<boolean> {
  const maxPages = opts.maxPages ?? HINT_MAX_PAGES;
  try {
    let token: string | undefined;
    for (let i = 0; i < maxPages; i++) {
      if (opts.signal?.aborted) return false;
      const page = await fetchPage(token);
      if (page.examinations.length > 0) return true;
      token = page.continuationToken || undefined;
      if (!token) return false;
    }
    return false;
  } catch {
    return false;
  }
}
