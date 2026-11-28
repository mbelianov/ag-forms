// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, act, cleanup } from '@testing-library/react';
import { isNetworkError, NETWORK_ERROR_MESSAGE } from './networkError';
import OfflineBanner from '../components/OfflineBanner';

describe('isNetworkError', () => {
  it('is true for an axios error without a response', () => {
    expect(isNetworkError({ isAxiosError: true, code: 'ERR_NETWORK' })).toBe(true);
  });
  it('is false once the server answered', () => {
    expect(isNetworkError({ isAxiosError: true, response: { status: 500 } })).toBe(false);
  });
  it('is false for cancelled requests and plain errors', () => {
    expect(isNetworkError({ isAxiosError: true, code: 'ERR_CANCELED' })).toBe(false);
    expect(isNetworkError(new Error('boom'))).toBe(false);
    expect(isNetworkError(undefined)).toBe(false);
  });
  it('looks through a service-wrapped error (cause)', () => {
    expect(isNetworkError(new Error('x', { cause: { isAxiosError: true, code: 'ERR_NETWORK' } }))).toBe(true);
  });
  it('has a friendly message without technical jargon', () => {
    expect(NETWORK_ERROR_MESSAGE).toMatch(/offline/i);
  });
});

describe('OfflineBanner', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('is hidden while online and shown after the offline event', () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
    render(<OfflineBanner />);
    expect(screen.queryByText('You are offline')).toBeNull();

    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    act(() => {
      window.dispatchEvent(new Event('offline'));
    });
    expect(screen.getByText('You are offline')).toBeTruthy();

    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
    act(() => {
      window.dispatchEvent(new Event('online'));
    });
    expect(screen.queryByText('You are offline')).toBeNull();
  });
});
