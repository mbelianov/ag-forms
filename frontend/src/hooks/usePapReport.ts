import { useCallback, useState } from 'react';
import type { Examination } from '../types';
import { examinationService } from '../services/examinationService';
import { isPdfGoneError } from '../utils/papReport';

type PapBusy = 'print' | 'recreate' | 'review' | 'revert' | 'sign' | null;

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
  /** Sign is offered: role allows it and the test is completed and not yet signed. */
  canSign: boolean;
  /** Revert to Draft is offered (role and status allow it, CR-2 D7). */
  canRevert: boolean;
  revertOpen: boolean;
  openRevert: () => void;
  closeRevert: () => void;
  revert: () => Promise<void>;
  busy: PapBusy;
  error: string | null;
  info: string | null;
  emailOpen: boolean;
  print: () => Promise<void>;
  recreate: () => Promise<void>;
  markReviewed: () => Promise<void>;
  sign: () => Promise<void>;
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
  onChanged: () => void,
  canRevert = false,
  canSignRole = false
): PapReportController {
  const [busy, setBusy] = useState<PapBusy>(null);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [pdfGone, setPdfGone] = useState(false);
  const [emailOpen, setEmailOpen] = useState(false);
  const [revertOpen, setRevertOpen] = useState(false);

  const examinationId = examination?.examinationId;
  const isSigned = examination?.isSigned === true;
  const pdfMissing = isSigned && (pdfGone || !examination?.pdfBlobName);
  const pdfReady = isSigned && !pdfMissing;
  const canReview = canEdit && pdfReady && examination?.status !== 'reviewed';
  const canSign = canSignRole && !isSigned && examination?.status === 'completed';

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

  const sign = useCallback(async () => {
    if (!examinationId) return;
    setBusy('sign');
    setError(null);
    setInfo(null);
    try {
      await examinationService.signExamination(examinationId);
      onChanged();
    } catch (err) {
      const status = (err as { cause?: { response?: { status?: number } } }).cause?.response?.status;
      setError(err instanceof Error ? err.message : 'Failed to sign the test');
      // 409: someone else signed or changed it meanwhile — show the latest version.
      if (status === 409) onChanged();
    } finally {
      setBusy(null);
    }
  }, [examinationId, onChanged]);

  const openRevert = useCallback(() => {
    setError(null);
    setInfo(null);
    setRevertOpen(true);
  }, []);
  const closeRevert = useCallback(() => setRevertOpen(false), []);

  const revert = useCallback(async () => {
    if (!examination) return;
    setBusy('revert');
    setError(null);
    setInfo(null);
    try {
      await examinationService.revertPapToDraft(examination);
      setPdfGone(false);
      setRevertOpen(false);
      onChanged();
    } catch (err) {
      const conflict = (err as { isConcurrencyConflict?: boolean }).isConcurrencyConflict === true;
      setRevertOpen(false);
      setError(err instanceof Error ? err.message : 'Failed to revert the test to draft');
      // A conflict means the test changed meanwhile: show the latest version.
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
    canSign,
    canRevert: canRevert && (examination?.status === 'completed' || examination?.status === 'reviewed'),
    revertOpen,
    openRevert,
    closeRevert,
    revert,
    busy,
    error,
    info,
    emailOpen,
    print,
    recreate,
    markReviewed,
    sign,
    openEmail,
    closeEmail,
    reportPdfGone,
    dismissError,
    dismissInfo,
    refresh: onChanged,
  };
}
