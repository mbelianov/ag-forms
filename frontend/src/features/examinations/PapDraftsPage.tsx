/**
 * PapDraftsPage.tsx — "PAP Tests" list and patient-name lookup (T11 / Story 2, CR-2 T25).
 *
 * - Status dropdown (Draft / Completed / Reviewed; the expert is not offered Reviewed); the initial value depends
 *   on the role (expert: Draft, doctor/admin: Completed). Draft rows open in edit mode, other rows open the
 *   read-only details view.
 * - Range list: `GET /v1/examinations?examination_type=pap_test&status=<status>&from_date&to_date`, all pages are
 *   followed (page size 100) and only then sorted by patient name on the client.
 * - Name lookup (D2), submitted only by Enter / button — never on keystroke or debounce:
 *     mode A (default): /v1/patients-search → pick patient → drafts by patient_id
 *     mode B: single examinations call with patient_name (prefix match)
 * - Older-drafts hint with "Extend range".
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Breadcrumb,
  BreadcrumbItem,
  Button,
  DatePicker,
  DatePickerInput,
  InlineLoading,
  InlineNotification,
  ActionableNotification,
  RadioButton,
  RadioButtonGroup,
  Select,
  SelectItem,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableHeader,
  TableRow,
  TextInput,
  Tile,
} from '@carbon/react';
import { Edit, Renew, Search, View } from '@carbon/icons-react';
import BulkSignControl from './BulkSignControl';
import { useAuth } from '../../contexts/AuthContext';
import { examinationService } from '../../services/examinationService';
import { patientService } from '../../services/patientService';
import { formatDateShort } from '../../utils/formatters';
import { getSignedTag } from '../../utils/statusHelpers';
import { canBulkSign, canFilterByStatus, defaultPapListStatus, homeRouteFor } from '../../utils/papPermissions';
import type { PapStatus } from '../../utils/papPermissions';
import {
  PAP_PAGE_SIZE,
  PAP_ROW_CAP,
  defaultRange,
  hasOlderDraft,
  hintRange,
  loadAllPages,
  sortPapDrafts,
} from '../../utils/papDraftList';
import { toISODate } from '../../utils/papForm';
import type { Examination, Patient } from '../../types';

type SearchMode = 'A' | 'B';
const MODE_KEY = 'papDraftSearchMode'; // session-only, not PHI

type ListView =
  | { kind: 'range' }
  | { kind: 'search'; label: string };

function readMode(): SearchMode {
  try {
    return sessionStorage.getItem(MODE_KEY) === 'B' ? 'B' : 'A';
  } catch {
    return 'A';
  }
}

function toDisplayDate(iso: string): string {
  const [yyyy, mm, dd] = iso.split('-');
  return `${dd}/${mm}/${yyyy}`;
}

function isAbort(err: unknown): boolean {
  const e = err as { name?: string; code?: string } | null;
  return e?.name === 'AbortError' || e?.name === 'CanceledError' || e?.code === 'ERR_CANCELED';
}

const STATUS_OPTIONS: Array<{ value: PapStatus; label: string }> = [
  { value: 'draft', label: 'Draft' },
  { value: 'completed', label: 'Completed' },
  { value: 'reviewed', label: 'Reviewed' },
];

export default function PapDraftsPage() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const [status, setStatus] = useState<PapStatus>(() => defaultPapListStatus(user?.role));
  // A draft opens straight in edit mode (Cancel / save returns to this list); other statuses open the read-only details.
  const openRow = (exam: Examination) =>
    exam.status === 'draft'
      ? navigate(`/examinations/${exam.examinationId}/edit`, { state: { returnTo: '/examinations/pap-drafts' } })
      : navigate(`/examinations/${exam.examinationId}`);
  const initial = defaultRange(toISODate(new Date()));

  const [fromDate, setFromDate] = useState(initial.from);
  const [toDate, setToDate] = useState(initial.to);
  const [datePickerKey, setDatePickerKey] = useState(0);
  const [view, setView] = useState<ListView>({ kind: 'range' });

  const [rows, setRows] = useState<Examination[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [capped, setCapped] = useState(false);
  const [infoMessage, setInfoMessage] = useState<string | null>(null);
  const [olderExists, setOlderExists] = useState(false);

  const [mode, setMode] = useState<SearchMode>(readMode);
  const [query, setQuery] = useState('');
  const [candidates, setCandidates] = useState<Patient[]>([]);

  const requestId = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  // What to repeat on "Retry" / "Refresh".
  const lastLoad = useRef<() => Promise<void>>(async () => {});

  const begin = () => {
    abortRef.current?.abort();
    const ac = new AbortController();
    abortRef.current = ac;
    const id = ++requestId.current;
    setIsLoading(true);
    setError(null);
    setCapped(false);
    setInfoMessage(null);
    setCandidates([]);
    return { ac, id };
  };

  const runLoad = useCallback(
    async (
      st: PapStatus,
      fetchFor: (token: string | undefined, signal: AbortSignal) => ReturnType<typeof examinationService.getExaminations>,
      opts: { hintFrom?: string; emptyMessage?: string }
    ) => {
      const { ac, id } = begin();
      setOlderExists(false);
      try {
        const result = await loadAllPages((token) => fetchFor(token, ac.signal), { signal: ac.signal });
        if (id !== requestId.current) return;
        if (result.capped) {
          setRows([]);
          setCapped(true);
        } else {
          setRows(sortPapDrafts(result.rows));
          if (result.rows.length === 0 && opts.emptyMessage) setInfoMessage(opts.emptyMessage);
        }
        setIsLoading(false);

        // Older-drafts hint (Draft only): non-blocking, silent on failure, once per range change / refresh.
        if (opts.hintFrom && st === 'draft' && !result.capped) {
          const range = hintRange(opts.hintFrom);
          const exists = await hasOlderDraft(
            (token) =>
              examinationService.getExaminations({
                examinationType: 'pap_test',
                status: 'draft',
                from_date: range.from,
                to_date: range.to,
                pageSize: 1,
                continuationToken: token,
                signal: ac.signal,
              }),
            { signal: ac.signal }
          );
          if (id === requestId.current) setOlderExists(exists);
        }
      } catch (err) {
        if (isAbort(err) || id !== requestId.current) return;
        // Never present a partial list as complete.
        setRows([]);
        setError(err instanceof Error ? err.message : 'Failed to load PAP tests');
        setIsLoading(false);
      }
    },
    []
  );

  const loadRange = useCallback(
    (from: string, to: string, st: PapStatus) => {
      setView({ kind: 'range' });
      const run = () =>
        runLoad(
          st,
          (token, signal) =>
            examinationService.getExaminations({
              examinationType: 'pap_test',
              status: st,
              from_date: from,
              to_date: to,
              pageSize: PAP_PAGE_SIZE,
              continuationToken: token,
              signal,
            }),
          { hintFrom: from }
        );
      lastLoad.current = run;
      return run();
    },
    [runLoad]
  );

  const loadForPatient = useCallback(
    (patient: Patient, st: PapStatus) => {
      setView({ kind: 'search', label: patient.name });
      const run = () =>
        runLoad(
          st,
          (token, signal) =>
            examinationService.getExaminations({
              patientId: patient.patientId,
              examinationType: 'pap_test',
              status: st,
              pageSize: PAP_PAGE_SIZE,
              continuationToken: token,
              signal,
            }),
          { emptyMessage: `No ${st} PAP test found for ${patient.name}.` }
        );
      lastLoad.current = run;
      return run();
    },
    [runLoad]
  );

  const loadByName = useCallback(
    (name: string, st: PapStatus) => {
      setView({ kind: 'search', label: name });
      const run = () =>
        runLoad(
          st,
          (token, signal) =>
            examinationService.getExaminations({
              patientName: name,
              examinationType: 'pap_test',
              status: st,
              pageSize: PAP_PAGE_SIZE,
              continuationToken: token,
              signal,
            }),
          { emptyMessage: `No ${st} PAP test found for "${name}".` }
        );
      lastLoad.current = run;
      return run();
    },
    [runLoad]
  );

  // Initial load (default range). Subsequent loads are explicit user actions.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadRange(initial.from, initial.to, status);
    return () => abortRef.current?.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleModeChange = (value: string | number | undefined) => {
    const next: SearchMode = value === 'B' ? 'B' : 'A';
    setMode(next);
    try {
      sessionStorage.setItem(MODE_KEY, next);
    } catch {
      /* storage unavailable — keep in memory only */
    }
  };

  // Explicit submission only (Enter / button) — never onChange/debounce.
  const handleSearchSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = query.trim();
    if (name.length < 2) {
      setInfoMessage('Enter at least 2 characters of the patient name.');
      return;
    }
    if (mode === 'B') {
      await loadByName(name, status);
      return;
    }
    const { ac, id } = begin();
    setOlderExists(false);
    setView({ kind: 'search', label: name });
    try {
      const found = await patientService.searchPatients(name, ac.signal);
      if (id !== requestId.current) return;
      setRows([]);
      setIsLoading(false);
      if (found.length === 0) {
        setInfoMessage(`No patient found for "${name}".`);
      } else if (found.length === 1) {
        await loadForPatient(found[0], status);
      } else {
        setCandidates(found);
        setInfoMessage(`${found.length} patients match "${name}". Select one:`);
      }
    } catch (err) {
      if (isAbort(err) || id !== requestId.current) return;
      setRows([]);
      setError(err instanceof Error ? err.message : 'Patient search failed');
      setIsLoading(false);
      lastLoad.current = async () => {
        await handleSearchSubmit(e);
      };
    }
  };

  const handleClear = () => {
    setQuery('');
    void loadRange(fromDate, toDate, status);
  };

  // Switching the status returns to the range list for the new status (the choice is not persisted).
  const handleStatusChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const next = e.target.value as PapStatus;
    setStatus(next);
    setQuery('');
    void loadRange(fromDate, toDate, next);
  };

  const handleRangeChange = (dates: Date[]) => {
    if (!dates[0] || !dates[1]) return;
    const from = toISODate(dates[0]);
    const to = toISODate(dates[1]);
    setFromDate(from);
    setToDate(to);
    void loadRange(from, to, status);
  };

  const handleExtendRange = () => {
    const { from } = hintRange(fromDate);
    setFromDate(from);
    setDatePickerKey((k) => k + 1);
    void loadRange(from, toDate, status);
  };

  const handleRefresh = () => {
    void lastLoad.current();
  };

  const showRangeControls = view.kind === 'range';
  const isDraftList = status === 'draft';

  return (
    <div style={{ padding: '2rem', maxWidth: '1200px', margin: '0 auto' }}>
      <Breadcrumb noTrailingSlash style={{ marginBottom: '1rem' }}>
        <BreadcrumbItem href={homeRouteFor(user?.role)}>Home</BreadcrumbItem>
        <BreadcrumbItem isCurrentPage>PAP Tests</BreadcrumbItem>
      </Breadcrumb>

      <h1 style={{ marginBottom: '1.5rem' }}>PAP Tests</h1>

      <Tile style={{ marginBottom: '1.5rem' }}>
        <form onSubmit={handleSearchSubmit} role="search" aria-label="Find a PAP test by patient name">
          <div style={{ display: 'flex', gap: '1rem', alignItems: 'flex-end', flexWrap: 'wrap' }}>
            <div style={{ flex: '1 1 260px' }}>
              <TextInput
                id="papDraftSearch"
                labelText="Patient name"
                placeholder="Type a name and press Enter"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </div>
            <Button type="submit" renderIcon={Search} disabled={isLoading}>
              Search
            </Button>
            {view.kind === 'search' && (
              <Button kind="tertiary" onClick={handleClear}>
                Clear search
              </Button>
            )}
          </div>
          <RadioButtonGroup
            legendText="Search mode"
            name="papSearchMode"
            valueSelected={mode}
            onChange={handleModeChange}
            orientation="horizontal"
            style={{ marginTop: '1rem' }}
          >
            <RadioButton id="papModeA" labelText="Find patient first" value="A" />
            <RadioButton id="papModeB" labelText="Direct name match" value="B" />
          </RadioButtonGroup>
        </form>
      </Tile>

      <div style={{ display: 'flex', gap: '1rem', alignItems: 'flex-end', flexWrap: 'wrap', marginBottom: '1rem' }}>
        <div style={{ minWidth: '180px' }}>
          <Select id="papStatus" labelText="Status" value={status} onChange={handleStatusChange} disabled={isLoading}>
            {STATUS_OPTIONS.filter((o) => canFilterByStatus(user?.role, o.value)).map((o) => (
              <SelectItem key={o.value} value={o.value} text={o.label} />
            ))}
          </Select>
        </div>
        {showRangeControls && (
          <DatePicker
            key={datePickerKey}
            datePickerType="range"
            dateFormat="d/m/Y"
            value={[new Date(`${fromDate}T00:00:00`), new Date(`${toDate}T00:00:00`)]}
            maxDate={toDisplayDate(toISODate(new Date()))}
            onChange={handleRangeChange}
          >
            <DatePickerInput id="papFromDate" labelText="From Date" placeholder="dd/mm/yyyy" />
            <DatePickerInput id="papToDate" labelText="To Date" placeholder="dd/mm/yyyy" />
          </DatePicker>
        )}
        <Button kind="tertiary" renderIcon={Renew} onClick={handleRefresh} disabled={isLoading}>
          Refresh
        </Button>
        {canBulkSign(user?.role) && <BulkSignControl />}
      </div>

      {view.kind === 'search' && (
        <p style={{ marginBottom: '1rem', color: '#525252' }}>
          Showing {status} PAP tests matching <strong>{view.label}</strong>
        </p>
      )}

      {olderExists && isDraftList && showRangeControls && !isLoading && (
        <ActionableNotification
          kind="info"
          title="Older drafts"
          subtitle={`Older draft PAP tests exist before ${toDisplayDate(fromDate)}`}
          actionButtonLabel="Extend range"
          onActionButtonClick={handleExtendRange}
          onCloseButtonClick={() => setOlderExists(false)}
          lowContrast
          inline
          style={{ marginBottom: '1rem' }}
        />
      )}

      {isLoading && <InlineLoading description="Loading PAP tests..." style={{ marginBottom: '1rem' }} />}

      {error && (
        <ActionableNotification
          kind="error"
          title="Could not load the list"
          subtitle={error}
          actionButtonLabel="Retry"
          onActionButtonClick={handleRefresh}
          onCloseButtonClick={() => setError(null)}
          lowContrast
          inline
          style={{ marginBottom: '1rem' }}
        />
      )}

      {capped && (
        <InlineNotification
          kind="warning"
          title="Too many results"
          subtitle={`More than ${PAP_ROW_CAP} PAP tests found – narrow the date range.`}
          lowContrast
          hideCloseButton
          style={{ marginBottom: '1rem' }}
        />
      )}

      {infoMessage && (
        <InlineNotification
          kind="info"
          title=""
          subtitle={infoMessage}
          lowContrast
          hideCloseButton
          style={{ marginBottom: '1rem' }}
        />
      )}

      {candidates.length > 0 && (
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: '0.25rem', marginBottom: '1rem' }}>
          {candidates.map((p) => (
            <Button key={p.patientId} kind="ghost" onClick={() => void loadForPatient(p, status)}>
              {p.name}
            </Button>
          ))}
        </div>
      )}

      {!isLoading && !error && !capped && candidates.length === 0 && rows.length === 0 && !infoMessage && (
        <p style={{ color: '#525252' }}>No {status} PAP tests in this range.</p>
      )}

      {rows.length > 0 && (
        <TableContainer title={`${rows.length} ${status} PAP test${rows.length === 1 ? '' : 's'}`}>
          <Table size="md" aria-label={`${status} PAP tests`}>
            <TableHead>
              <TableRow>
                <TableHeader>MRN</TableHeader>
                <TableHeader>Patient Name</TableHeader>
                <TableHeader>Collection Date</TableHeader>
                <TableHeader className="pap-hide-sm">Material Source</TableHeader>
                {!isDraftList && <TableHeader>Signature</TableHeader>}
                <TableHeader>Actions</TableHeader>
              </TableRow>
            </TableHead>
            <TableBody>
              {rows.map((exam) => (
                <TableRow
                  key={exam.examinationId}
                  onClick={() => openRow(exam)}
                  style={{ cursor: 'pointer' }}
                >
                  <TableCell>{exam.mrn}</TableCell>
                  <TableCell>{exam.patientName}</TableCell>
                  <TableCell>
                    {formatDateShort(exam.examDate.includes('T') ? exam.examDate : `${exam.examDate}T00:00:00`)}
                  </TableCell>
                  <TableCell className="pap-hide-sm">{exam.data?.fetuses?.[0]?.pap?.materialSource || '—'}</TableCell>
                  {!isDraftList && <TableCell>{getSignedTag(exam.isSigned, exam.status)}</TableCell>}
                  <TableCell>
                    <Button
                      kind="ghost"
                      size="sm"
                      renderIcon={exam.status === 'draft' ? Edit : View}
                      onClick={(e: React.MouseEvent) => {
                        e.stopPropagation();
                        openRow(exam);
                      }}
                      aria-label={`${exam.status === 'draft' ? 'Edit' : 'View'} PAP test ${exam.mrn}`}
                    >
                      {exam.status === 'draft' ? 'Edit' : 'View'}
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      )}
    </div>
  );
}
