/**
 * BulkSignControl.tsx — "Sign completed (N)" button + review dialog (T12 / Story 5, CR-1).
 * N = PAP tests with status=completed and isSigned=false (`is_signed=false` list filter).
 * The dialog lists those tests; the specialist can exclude any of them and view their preliminary PDF
 * before the run starts. Only the tests still ticked are signed.
 */
import { useCallback, useEffect, useState } from 'react';
import { Button } from '@carbon/react';
import { examinationService } from '../../services/examinationService';
import { useAuth } from '../../contexts/AuthContext';
import { useBulkSign } from '../../contexts/BulkSignContext';
import { loadAllPages, PAP_PAGE_SIZE, sortPapDrafts } from '../../utils/papDraftList';
import type { Examination } from '../../types';
import BulkSignReviewModal from './BulkSignReviewModal';

/** Load every pending (completed, unsigned) PAP test; the count is not limited by one page. */
async function loadPending(signal?: AbortSignal): Promise<Examination[]> {
  const { rows } = await loadAllPages(
    (token) =>
      examinationService.getExaminations({
        examinationType: 'pap_test',
        status: 'completed',
        isSigned: false,
        pageSize: PAP_PAGE_SIZE,
        continuationToken: token,
        signal,
      }),
    { cap: Number.MAX_SAFE_INTEGER, signal }
  );
  return sortPapDrafts(rows);
}

export default function BulkSignControl() {
  const { user } = useAuth();
  const { state, runVersion, start } = useBulkSign();
  const [pending, setPending] = useState<Examination[] | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [excluded, setExcluded] = useState<ReadonlySet<string>>(new Set());
  const [isPreparing, setIsPreparing] = useState(false);

  const busy = state.phase === 'running' || state.phase === 'cancelling';

  const refresh = useCallback(async (signal?: AbortSignal) => {
    setLoadError(false);
    try {
      setPending(await loadPending(signal));
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError' || (err as { code?: string })?.code === 'ERR_CANCELED') return;
      setLoadError(true);
    }
  }, []);

  // On mount and whenever a bulk run ends (runVersion changes).
  useEffect(() => {
    const ac = new AbortController();
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void refresh(ac.signal);
    return () => ac.abort();
  }, [refresh, runVersion]);

  const exams = pending ?? [];
  const count = exams.length;
  const signerName = user?.full_name || user?.username || 'the current user';

  const openReview = () => {
    setExcluded(new Set()); // every test is included by default; the selection is never persisted
    setReviewOpen(true);
  };

  const toggle = (examinationId: string) =>
    setExcluded((prev) => {
      const next = new Set(prev);
      if (!next.delete(examinationId)) next.add(examinationId);
      return next;
    });

  const toggleAll = (include: boolean) =>
    setExcluded(include ? new Set() : new Set(exams.map((e) => e.examinationId)));

  // Re-read the pending list right before starting so the run uses current data, but sign only tests
  // that were shown in the dialog and are still ticked (a test that appeared meanwhile was not reviewed).
  const handleSign = async () => {
    const reviewedIds = new Set(exams.filter((e) => !excluded.has(e.examinationId)).map((e) => e.examinationId));
    setIsPreparing(true);
    try {
      const fresh = await loadPending();
      setPending(fresh);
      setReviewOpen(false);
      const items = fresh
        .filter((e) => reviewedIds.has(e.examinationId))
        .map((e) => ({ examinationId: e.examinationId, mrn: e.mrn }));
      if (items.length > 0) start(items);
    } catch {
      setLoadError(true);
      setReviewOpen(false);
    } finally {
      setIsPreparing(false);
    }
  };

  return (
    <>
      <Button
        kind="primary"
        onClick={openReview}
        disabled={busy || pending === null || count === 0}
        aria-label={`Sign completed (${count})`}
      >
        {pending === null && !loadError ? 'Sign completed…' : `Sign completed (${count})`}
      </Button>
      {loadError && (
        <Button kind="ghost" size="sm" onClick={() => void refresh()}>
          Retry count
        </Button>
      )}

      <BulkSignReviewModal
        open={reviewOpen}
        exams={exams}
        excluded={excluded}
        signerName={signerName}
        isPreparing={isPreparing}
        onToggle={toggle}
        onToggleAll={toggleAll}
        onSign={handleSign}
        onClose={() => setReviewOpen(false)}
      />
    </>
  );
}
