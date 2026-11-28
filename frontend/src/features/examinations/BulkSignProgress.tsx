/**
 * BulkSignProgress.tsx — application-level progress/summary for the bulk sign run (T12 / Story 5 AC3, 5).
 * Rendered once in the app shell so it stays visible while the user navigates.
 */
import { Button, InlineNotification, ProgressBar } from '@carbon/react';
import { useBulkSign } from '../../contexts/BulkSignContext';

export default function BulkSignProgress() {
  const { state, cancel, retryFailed, dismiss } = useBulkSign();
  const { phase, total, signed, failed } = state;

  if (phase === 'idle') return null;

  const done = signed + failed.length;
  const remaining = Math.max(0, total - done);
  const wrap: React.CSSProperties = { padding: '0.75rem 2rem 0', maxWidth: '1200px', margin: '0 auto' };

  if (phase === 'running' || phase === 'cancelling') {
    return (
      <div style={wrap} role="status" aria-live="polite">
        <ProgressBar
          label={phase === 'cancelling' ? 'Cancelling bulk signing…' : 'Signing completed PAP tests…'}
          helperText={`${signed} signed · ${failed.length} failed · ${remaining} remaining`}
          value={done}
          max={total}
        />
        <Button
          kind="ghost"
          size="sm"
          onClick={cancel}
          disabled={phase === 'cancelling'}
          style={{ marginTop: '0.25rem' }}
        >
          Cancel
        </Button>
      </div>
    );
  }

  // finished
  const kind = state.authLost ? 'error' : failed.length > 0 ? 'warning' : 'success';
  const title = state.authLost
    ? 'Session expired'
    : state.cancelled
      ? 'Signing cancelled'
      : failed.length > 0
        ? 'Signing finished with errors'
        : 'Signing finished';

  return (
    <div style={wrap}>
      <InlineNotification
        kind={kind}
        title={title}
        subtitle={`${signed} signed · ${failed.length} failed${remaining > 0 ? ` · ${remaining} not processed` : ''}`}
        lowContrast
        onCloseButtonClick={dismiss}
        style={{ maxWidth: '100%' }}
      />
      {failed.length > 0 && (
        <div style={{ marginBottom: '0.5rem' }}>
          <ul aria-label="Failed signings" style={{ margin: '0 0 0.5rem 1.25rem' }}>
            {failed.map((f) => (
              <li key={f.examinationId}>
                {f.mrn} — {f.reason}
              </li>
            ))}
          </ul>
          <Button kind="tertiary" size="sm" onClick={retryFailed}>
            Retry failed
          </Button>
        </div>
      )}
    </div>
  );
}
