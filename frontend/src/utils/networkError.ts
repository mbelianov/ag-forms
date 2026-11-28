/** Friendly text shown whenever an API call fails because the network is unreachable. */
export const NETWORK_ERROR_MESSAGE =
  'You appear to be offline or the server cannot be reached. Check your connection and try again.';

/**
 * True for an axios request that never received an HTTP response (offline, DNS, connection reset).
 * Cancelled requests and plain Errors are not network errors.
 */
export function isNetworkError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { isAxiosError?: boolean; response?: unknown; code?: string; cause?: unknown };
  if (e.isAxiosError === true) {
    return !e.response && e.code !== 'ERR_CANCELED';
  }
  return e.cause ? isNetworkError(e.cause) : false;
}
