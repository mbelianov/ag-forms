/**
 * BulkSignControl.tsx — "Sign completed (N)" button with confirmation (T12 / Story 5 AC1–2).
 * N = PAP tests with status=completed and isSigned=false (`is_signed=false` list filter).
 */
import { useCallback, useEffect, useState } from 'react';
import { Button, InlineLoading, Modal } from '@carbon/react';
import { examinationService } from '../../services/examinationService';
import { useAuth } from '../../contexts/AuthContext';
import { useBulkSign } from '../../contexts/BulkSignContext';
import { loadAllPages, PAP_PAGE_SIZE } from '../../utils/papDraftList';
import type { SignItem } from '../../utils/papBulkSign';

/** Load every pending (completed, unsigned) PAP test; the count is not limited by one page. */
async function loadPending(signal?: AbortSignal): Promise<SignItem[]> {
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
  return rows.map((e) => ({ examinationId: e.examinationId, mrn: e.mrn }));
}

export default function BulkSignControl() {
  const { user } = useAuth();
  const { state, runVersion, start } = useBulkSign();
  const [pending, setPending] = useState<SignItem[] | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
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

  const count = pending?.length ?? 0;
  const signerName = user?.full_name || user?.username || 'the current user';

  // Re-read the pending list right before starting so the run uses current data (resume = same click).
  const handleConfirm = async () => {
    setIsPreparing(true);
    try {
      const items = await loadPending();
      setPending(items);
      setConfirmOpen(false);
      start(items);
    } catch {
      setLoadError(true);
      setConfirmOpen(false);
    } finally {
      setIsPreparing(false);
    }
  };

  return (
    <>
      <Button
        kind="primary"
        onClick={() => setConfirmOpen(true)}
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

      <Modal
        open={confirmOpen}
        modalHeading="Sign completed PAP tests"
        primaryButtonText={isPreparing ? 'Preparing…' : 'Sign'}
        secondaryButtonText="Cancel"
        primaryButtonDisabled={isPreparing}
        onRequestSubmit={handleConfirm}
        onRequestClose={() => setConfirmOpen(false)}
        onSecondarySubmit={() => setConfirmOpen(false)}
      >
        <p>
          <strong>{count}</strong> completed PAP {count === 1 ? 'report' : 'reports'} will be signed in the name of{' '}
          <strong>{signerName}</strong>. You can keep working while this runs.
        </p>
        {isPreparing && <InlineLoading description="Loading pending tests…" style={{ marginTop: '0.75rem' }} />}
      </Modal>
    </>
  );
}
