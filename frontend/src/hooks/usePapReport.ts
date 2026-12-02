import { useCallback, useState } from 'react';
import type { Examination } from '../types';
import { examinationService } from '../services/examinationService';
import { isPdfGoneError } from '../utils/papReport';

type PapBusy = 'print' | 'recreate' | 'review' | null;

const PDF_GONE_INFO =
  'The stored PDF is no longer available. Use "Recreate PDF" to generate a new signed copy.';

/** Revoke the temporary blob URL after the print/preview tab has had time to load it. */
const REVOKE_DELAY_MS = 15_000;

export interface PapReportController {
  isSigned: boolean;
  /** Signed, but the stored PDF is gone (410 seen, or the server already cleared the blob reference). */
  pdfMissing: boolean;
  /** Signed with a stored PDF: print / email are possible. */
  pdfReady: boolean;
  canReview: boolean;
  busy: PapBusy;
  error: string | null;
  info: string | null;
  emailOpen: boolean;
  print: () => Promise<void>;
  recreate: () => Promise<void>;
  markReviewed: () => Promise<void>;
  openEmail: () => void;
  closeEmail: () => void;
  /** The email modal saw a 410 from the server. */
  reportPdfGone: () => void;
  dismissError: () => void;
  dismissInfo: () => void;
  /** Reload the examination after the server changed it (e.g. emailing sets status 'reviewed'). */
  refresh: () => void;
}

/**
 * State and actions of the PAP report buttons (Story 6). Lives in the page so that the top and the
 * bottom action bars share one state, one notification area and one email modal.
 */
export function usePapReport(
  examination: Examination | null,
  canEdit: boolean,
  onChanged: () => void
): PapReportController {
  const [busy, setBusy] = useState<PapBusy>(null);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [pdfGone, setPdfGone] = useState(false);
  const [emailOpen, setEmailOpen] = useState(false);

  const examinationId = examination?.examinationId;
  const isSigned = examination?.isSigned === true;
  const pdfMissing = isSigned && (pdfGone || !examination?.pdfBlobName);
  const pdfReady = isSigned && !pdfMissing;
  const canReview = canEdit && pdfReady && examination?.status !== 'reviewed';

  const markGone = useCallback(() => {
    setPdfGone(true);
    setError(null);
    setInfo(PDF_GONE_INFO);
  }, []);

  const print = useCallback(async () => {
    if (!examinationId) return;
    setBusy('print');
    setError(null);
    setInfo(null);
    try {
      // Unsigned tests print a watermarked preview rendered on demand; signed ones the stored PDF.
      const blob = isSigned
        ? await examinationService.getPapPdf(examinationId)
        : await examinationService.getPapPdfPreview(examinationId);
      const url = URL.createObjectURL(new Blob([blob], { type: 'application/pdf' }));
      const win = window.open(url, '_blank');
      if (!win) {
        URL.revokeObjectURL(url);
        setError('The browser blocked the PDF window. Allow pop-ups for this site and try again.');
        return;
      }
      win.addEventListener('load', () => {
        try {
          win.print();
        } catch {
          /* the viewer's own print button still works */
        }
      });
      setTimeout(() => URL.revokeObjectURL(url), REVOKE_DELAY_MS);
    } catch (err) {
      if (isPdfGoneError(err)) markGone();
      else setError(err instanceof Error ? err.message : 'Failed to load the PDF');
    } finally {
      setBusy(null);
    }
  }, [examinationId, isSigned, markGone]);

  const recreate = useCallback(async () => {
    if (!examinationId) return;
    setBusy('recreate');
    setError(null);
    setInfo(null);
    try {
      await examinationService.recreatePapPdf(examinationId);
      setPdfGone(false);
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to recreate the PDF');
    } finally {
      setBusy(null);
    }
  }, [examinationId, onChanged]);

  const markReviewed = useCallback(async () => {
    if (!examination) return;
    setBusy('review');
    setError(null);
    setInfo(null);
    try {
      await examinationService.markPapReviewed(examination);
      onChanged();
    } catch (err) {
      const conflict = (err as { isConcurrencyConflict?: boolean }).isConcurrencyConflict === true;
      setError(
        err instanceof Error ? err.message : 'Failed to mark the test as reviewed'
      );
      if (conflict) onChanged();
    } finally {
      setBusy(null);
    }
  }, [examination, onChanged]);

  const openEmail = useCallback(() => {
    setError(null);
    setInfo(null);
    setEmailOpen(true);
  }, []);
  const closeEmail = useCallback(() => setEmailOpen(false), []);
  const reportPdfGone = useCallback(() => {
    setEmailOpen(false);
    markGone();
  }, [markGone]);
  const dismissError = useCallback(() => setError(null), []);
  const dismissInfo = useCallback(() => setInfo(null), []);

  return {
    isSigned,
    pdfMissing,
    pdfReady,
    canReview,
    busy,
    error,
    info,
    emailOpen,
    print,
    recreate,
    markReviewed,
    openEmail,
    closeEmail,
    reportPdfGone,
    dismissError,
    dismissInfo,
    refresh: onChanged,
  };
}
