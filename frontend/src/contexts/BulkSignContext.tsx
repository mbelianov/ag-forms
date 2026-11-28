/**
 * BulkSignContext.tsx — application-level state for the bulk "Sign completed" process (T12 / Story 5).
 *
 * Lives above the router outlet so the run survives in-app navigation. The state is in memory only
 * (nothing persisted): closing the app leaves the unsigned tests pending, and clicking
 * "Sign completed" again resumes (the sign endpoint is idempotent). The run is cancelled and cleared
 * on logout/session loss.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { useAuth } from './AuthContext';
import { examinationService } from '../services/examinationService';
import { runSignBatch } from '../utils/papBulkSign';
import type { SignFailure, SignItem } from '../utils/papBulkSign';

export type BulkSignPhase = 'idle' | 'running' | 'cancelling' | 'finished';

export interface BulkSignState {
  phase: BulkSignPhase;
  total: number;
  signed: number;
  failed: SignFailure[];
  /** True when the run was cancelled before every item was processed. */
  cancelled: boolean;
  /** True when the run stopped because the session expired. */
  authLost: boolean;
}

export interface BulkSignContextType {
  state: BulkSignState;
  /** Increments each time a run ends; lets screens refresh their pending count. */
  runVersion: number;
  start: (items: ReadonlyArray<SignItem>) => void;
  retryFailed: () => void;
  cancel: () => void;
  dismiss: () => void;
}

const IDLE: BulkSignState = { phase: 'idle', total: 0, signed: 0, failed: [], cancelled: false, authLost: false };

const BulkSignContext = createContext<BulkSignContextType | undefined>(undefined);

export function BulkSignProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const [state, setState] = useState<BulkSignState>(IDLE);
  const [runVersion, setRunVersion] = useState(0);

  // Guards against stale updates: bumped whenever a run is cancelled/cleared/replaced.
  const runToken = useRef(0);
  const stopRequested = useRef(false);
  const running = useRef(false);
  const failedRef = useRef<SignFailure[]>([]);

  const execute = useCallback(async (items: ReadonlyArray<SignItem>) => {
    if (running.current || items.length === 0) return;
    running.current = true;
    stopRequested.current = false;
    const token = ++runToken.current;
    failedRef.current = [];
    let signed = 0;
    let processed = 0;
    let authLost = false;

    setState({ phase: 'running', total: items.length, signed: 0, failed: [], cancelled: false, authLost: false });

    try {
      await runSignBatch(items, (id) => examinationService.signExamination(id), {
        shouldStop: () => stopRequested.current || token !== runToken.current,
        onResult: (r) => {
          if (token !== runToken.current) return;
          if (r.outcome === 'signed') {
            signed++;
            processed++;
          } else if (r.outcome === 'failed') {
            processed++;
            failedRef.current = [...failedRef.current, { ...r.item, reason: r.reason }];
          } else {
            authLost = true; // 401 — the item stays pending, not counted as failed
          }
          setState((prev) => ({ ...prev, signed, failed: failedRef.current }));
        },
      });
    } finally {
      running.current = false;
      if (token === runToken.current) {
        setState((prev) => ({
          ...prev,
          phase: 'finished',
          signed,
          failed: failedRef.current,
          cancelled: (stopRequested.current && processed < items.length) || authLost,
          authLost,
        }));
        setRunVersion((v) => v + 1);
      }
    }
  }, []);

  const start = useCallback(
    (items: ReadonlyArray<SignItem>) => {
      void execute(items);
    },
    [execute]
  );

  const retryFailed = useCallback(() => {
    const items: SignItem[] = failedRef.current.map(({ examinationId, mrn }) => ({ examinationId, mrn }));
    void execute(items);
  }, [execute]);

  const cancel = useCallback(() => {
    if (!running.current) return;
    stopRequested.current = true;
    setState((prev) => (prev.phase === 'running' ? { ...prev, phase: 'cancelling' } : prev));
  }, []);

  const dismiss = useCallback(() => {
    if (running.current) return;
    failedRef.current = [];
    setState(IDLE);
  }, []);

  // Logout / session loss: stop and clear everything (no signing in a stale session).
  useEffect(() => {
    if (user) return;
    runToken.current++;
    stopRequested.current = true;
    failedRef.current = [];
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setState(IDLE);
  }, [user]);

  const value = useMemo<BulkSignContextType>(
    () => ({ state, runVersion, start, retryFailed, cancel, dismiss }),
    [state, runVersion, start, retryFailed, cancel, dismiss]
  );

  return <BulkSignContext.Provider value={value}>{children}</BulkSignContext.Provider>;
}

/** Hook to use the bulk sign context. @throws Error if used outside BulkSignProvider */
// eslint-disable-next-line react-refresh/only-export-components
export function useBulkSign(): BulkSignContextType {
  const ctx = useContext(BulkSignContext);
  if (ctx === undefined) {
    throw new Error('useBulkSign must be used within a BulkSignProvider');
  }
  return ctx;
}
