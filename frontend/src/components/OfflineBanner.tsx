import { InlineNotification } from '@carbon/react';
import { useOnlineStatus } from '../hooks/useOnlineStatus';

/**
 * Offline indicator (Story 11 AC4). The app shell is served from the service worker cache; data
 * (which is PHI) is never cached, so while offline every data call fails with a friendly message.
 */
export default function OfflineBanner() {
  const online = useOnlineStatus();
  if (online) return null;
  return (
    <div style={{ padding: '0.5rem 1rem 0' }} role="status" aria-live="polite">
      <InlineNotification
        kind="warning"
        title="You are offline"
        subtitle="Patient data is not available offline. Completing and signing tests needs a connection."
        lowContrast
        hideCloseButton
        style={{ maxWidth: '100%' }}
      />
    </div>
  );
}
