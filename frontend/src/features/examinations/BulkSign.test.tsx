// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup, act } from '@testing-library/react';
import { useState } from 'react';
import type { Examination } from '../../types';

const authMock = vi.hoisted(() => ({ useAuth: vi.fn() }));
const examServiceMock = vi.hoisted(() => ({ getExaminations: vi.fn(), signExamination: vi.fn() }));
vi.mock('../../contexts/AuthContext', () => authMock);
vi.mock('../../services/examinationService', () => ({ examinationService: examServiceMock }));

import { BulkSignProvider } from '../../contexts/BulkSignContext';
import BulkSignControl from './BulkSignControl';
import BulkSignProgress from './BulkSignProgress';

// jsdom has no ResizeObserver, which Carbon's ProgressBar/Modal use.
vi.stubGlobal(
  'ResizeObserver',
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
);

const doctor = { id: 'u1', username: 'dr', full_name: 'Dr. Ivanova', email: '', role: 'doctor' as const };

function pending(n: number): Examination[] {
  return Array.from({ length: n }, (_, i) => ({
    examinationId: `e${i}`,
    mrn: `MRN-${i}`,
    patientId: 'p',
    patientName: 'X',
    examDate: '2026-11-20',
    status: 'completed' as const,
    examinationType: 'pap_test',
    createdBy: 'u',
    createdAt: '',
    isDeleted: false,
  }));
}

function deferred() {
  let resolve!: () => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<void>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/** Lets a test log the user out and swap routes to prove state survives navigation. */
function Harness() {
  const [page, setPage] = useState<'a' | 'b'>('a');
  return (
    <BulkSignProvider>
      <BulkSignProgress />
      <button onClick={() => setPage(page === 'a' ? 'b' : 'a')}>navigate</button>
      {page === 'a' ? <BulkSignControl /> : <p>other page</p>}
    </BulkSignProvider>
  );
}

beforeEach(() => {
  examServiceMock.getExaminations.mockReset();
  examServiceMock.signExamination.mockReset();
  authMock.useAuth.mockReturnValue({ user: doctor });
});
afterEach(cleanup);

async function openConfirmAndSign() {
  fireEvent.click(await screen.findByRole('button', { name: /Sign completed \(\d+\)/ }));
  fireEvent.click(await screen.findByRole('button', { name: 'Sign' }));
}

describe('BulkSignControl', () => {
  it('shows the pending count from is_signed=false and is disabled at 0', async () => {
    examServiceMock.getExaminations.mockResolvedValue({ examinations: [] });
    render(<Harness />);
    const btn = await screen.findByRole('button', { name: 'Sign completed (0)' });
    expect((btn as HTMLButtonElement).disabled).toBe(true);
    expect(examServiceMock.getExaminations).toHaveBeenCalledWith(
      expect.objectContaining({ examinationType: 'pap_test', status: 'completed', isSigned: false })
    );
  });

  it('counts across continuation tokens', async () => {
    examServiceMock.getExaminations
      .mockResolvedValueOnce({ examinations: pending(100), continuationToken: 't' })
      .mockResolvedValueOnce({ examinations: pending(20).map((e, i) => ({ ...e, examinationId: `z${i}` })) })
      .mockResolvedValue({ examinations: [] });
    render(<Harness />);
    await screen.findByRole('button', { name: 'Sign completed (120)' });
  });

  it('confirmation names the current user and the number of reports', async () => {
    examServiceMock.getExaminations.mockResolvedValue({ examinations: pending(3) });
    render(<Harness />);
    fireEvent.click(await screen.findByRole('button', { name: 'Sign completed (3)' }));
    await screen.findByText(/in the name of/);
    expect(screen.getByText('Dr. Ivanova')).toBeTruthy();
    expect(screen.getByText('3')).toBeTruthy();
  });

  it('signs all pending tests and shows the summary, then refreshes the count', async () => {
    examServiceMock.getExaminations
      .mockResolvedValueOnce({ examinations: pending(3) }) // count
      .mockResolvedValueOnce({ examinations: pending(3) }) // prepare
      .mockResolvedValue({ examinations: [] }); // after run
    examServiceMock.signExamination.mockResolvedValue({ isSigned: true });
    render(<Harness />);
    await openConfirmAndSign();
    await screen.findByText('Signing finished');
    expect(screen.getByText(/3 signed · 0 failed/)).toBeTruthy();
    expect(examServiceMock.signExamination).toHaveBeenCalledTimes(3);
    await screen.findByRole('button', { name: 'Sign completed (0)' });
  });

  it('lists MRN + generic reason for failures and Retry failed re-runs only those', async () => {
    examServiceMock.getExaminations.mockResolvedValue({ examinations: pending(3) });
    examServiceMock.signExamination.mockImplementation(async (id: string) => {
      if (id === 'e1') throw new Error('provider secret', { cause: { response: { status: 502 } } });
      return { isSigned: true };
    });
    render(<Harness />);
    await openConfirmAndSign();
    await screen.findByText('Signing finished with errors');
    const list = screen.getByRole('list', { name: 'Failed signings' });
    expect(list.textContent).toContain('MRN-1 — Signing service unavailable');
    expect(list.textContent).not.toContain('secret');

    examServiceMock.signExamination.mockClear();
    examServiceMock.signExamination.mockResolvedValue({ isSigned: true });
    fireEvent.click(screen.getByRole('button', { name: 'Retry failed' }));
    await screen.findByText('Signing finished');
    expect(examServiceMock.signExamination).toHaveBeenCalledTimes(1);
    expect(examServiceMock.signExamination).toHaveBeenCalledWith('e1');
  });

  it('progress survives navigation and cancel keeps already-signed tests signed', async () => {
    examServiceMock.getExaminations.mockResolvedValue({ examinations: pending(8) });
    const gates = Array.from({ length: 8 }, () => deferred());
    let call = 0;
    examServiceMock.signExamination.mockImplementation(() => gates[call++].promise);
    render(<Harness />);
    await openConfirmAndSign();
    await screen.findByText('Signing completed PAP tests…');

    // navigate away: the control unmounts, the progress stays
    fireEvent.click(screen.getByRole('button', { name: 'navigate' }));
    await screen.findByText('other page');
    expect(screen.getByText('Signing completed PAP tests…')).toBeTruthy();

    // concurrency limit: at most 3 in flight
    expect(examServiceMock.signExamination).toHaveBeenCalledTimes(3);

    await act(async () => {
      gates[0].resolve();
      await Promise.resolve();
    });
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await act(async () => {
      gates.slice(1, 4).forEach((g) => g.resolve());
    });
    await screen.findByText('Signing cancelled');
    expect(screen.getByText(/4 signed · 0 failed · 4 not processed/)).toBeTruthy();
    expect(examServiceMock.signExamination.mock.calls.length).toBeLessThan(8);
  });

  it('a 401 stops the run with a session-expired message and leaves the rest pending', async () => {
    examServiceMock.getExaminations.mockResolvedValue({ examinations: pending(5) });
    examServiceMock.signExamination.mockRejectedValue(new Error('x', { cause: { response: { status: 401 } } }));
    render(<Harness />);
    await openConfirmAndSign();
    await screen.findByText('Session expired');
    expect(screen.getByText(/0 signed · 0 failed/)).toBeTruthy();
    expect(examServiceMock.signExamination.mock.calls.length).toBeLessThanOrEqual(3);
  });

  it('clears the state on logout', async () => {
    examServiceMock.getExaminations.mockResolvedValue({ examinations: pending(2) });
    const gate = deferred();
    examServiceMock.signExamination.mockImplementation(() => gate.promise);
    const { rerender } = render(<Harness />);
    await openConfirmAndSign();
    await screen.findByText('Signing completed PAP tests…');

    authMock.useAuth.mockReturnValue({ user: null });
    rerender(<Harness />);
    await waitFor(() => expect(screen.queryByText('Signing completed PAP tests…')).toBeNull());
    await act(async () => gate.resolve());
    expect(screen.queryByText('Signing finished')).toBeNull();
  });
});
