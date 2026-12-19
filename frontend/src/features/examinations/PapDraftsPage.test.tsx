// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import type { Examination, Patient } from '../../types';

const examServiceMock = vi.hoisted(() => ({ getExaminations: vi.fn() }));
const authMock = vi.hoisted(() => ({ useAuth: vi.fn() }));
vi.mock('../../contexts/AuthContext', () => authMock);
// The bulk sign control is covered in BulkSign.test.tsx; stub it here.
vi.mock('./BulkSignControl', () => ({ default: () => null }));
const patientServiceMock = vi.hoisted(() => ({ searchPatients: vi.fn() }));
vi.mock('../../services/examinationService', () => ({ examinationService: examServiceMock }));
vi.mock('../../services/patientService', () => ({ patientService: patientServiceMock }));

import PapDraftsPage from './PapDraftsPage';

function exam(id: string, name: string, over: Partial<Examination> = {}): Examination {
  return {
    examinationId: id,
    mrn: `MRN-${id}`,
    patientId: `p-${id}`,
    patientName: name,
    examDate: '2026-11-20',
    status: 'draft',
    examinationType: 'pap_test',
    data: { fetuses: [{ index: 0, pap: { materialSource: 'Conventional smear' } }] },
    createdBy: 'u',
    createdAt: '',
    isDeleted: false,
    ...over,
  };
}

/** Main-list calls use pageSize 100; hint calls use pageSize 1. */
function route(opts: { main?: Examination[]; hint?: Examination[]; mainError?: boolean }) {
  examServiceMock.getExaminations.mockImplementation(async (o: { pageSize?: number }) => {
    if (o.pageSize === 1) return { examinations: opts.hint ?? [] };
    if (opts.mainError) throw new Error('network down');
    return { examinations: opts.main ?? [] };
  });
}

function renderPage() {
  return render(
    <MemoryRouter>
      <PapDraftsPage />
    </MemoryRouter>
  );
}

/** Shows the path and router state of whatever route the page navigated to. */
function LocationProbe() {
  const location = useLocation();
  return (
    <div data-testid="location">
      {location.pathname}|{(location.state as { returnTo?: string } | null)?.returnTo ?? ''}
    </div>
  );
}

function renderPageWithRoutes() {
  return render(
    <MemoryRouter initialEntries={['/examinations/pap-drafts']}>
      <Routes>
        <Route path="/examinations/pap-drafts" element={<PapDraftsPage />} />
        <Route path="*" element={<LocationProbe />} />
      </Routes>
    </MemoryRouter>
  );
}

beforeEach(() => {
  // The expert's default status is Draft, which the pre-existing draft-list tests rely on.
  authMock.useAuth.mockReturnValue({ user: { id: 'u', username: 'u', full_name: 'U', email: '', role: 'pap_expert' } });
  examServiceMock.getExaminations.mockReset();
  patientServiceMock.searchPatients.mockReset();
  sessionStorage.clear();
});
afterEach(cleanup);

describe('PapDraftsPage', () => {
  it('loads the default range filtered to pap_test drafts and sorts by patient name', async () => {
    route({ main: [exam('2', 'Петрова'), exam('1', 'Иванова')] });
    renderPage();
    await screen.findByText('Иванова');
    const names = screen.getAllByRole('row').slice(1).map((r) => r.textContent ?? '');
    expect(names[0]).toContain('Иванова');
    expect(names[1]).toContain('Петрова');
    const call = examServiceMock.getExaminations.mock.calls.find((c) => c[0].pageSize === 100)![0];
    expect(call).toMatchObject({ examinationType: 'pap_test', status: 'draft', pageSize: 100 });
    expect(call.from_date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(call.to_date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('opens a draft in edit mode (with a way back to the list) when the row is clicked', async () => {
    route({ main: [exam('1', 'Иванова')] });
    renderPageWithRoutes();
    fireEvent.click(await screen.findByText('Иванова'));
    expect((await screen.findByTestId('location')).textContent).toBe('/examinations/1/edit|/examinations/pap-drafts');
  });

  it('opens a draft in edit mode through the row Edit button', async () => {
    route({ main: [exam('7', 'Петрова')] });
    renderPageWithRoutes();
    fireEvent.click(await screen.findByRole('button', { name: 'Edit PAP test MRN-7' }));
    expect((await screen.findByTestId('location')).textContent).toBe('/examinations/7/edit|/examinations/pap-drafts');
  });

  it('shows an empty message when there are no drafts', async () => {
    route({});
    renderPage();
    await screen.findByText('No draft PAP tests in this range.');
  });

  it('shows the older-drafts hint and hides it when none exist', async () => {
    route({ main: [exam('1', 'A')], hint: [exam('9', 'Old')] });
    renderPage();
    await screen.findByText(/Older draft PAP tests exist before/);
    cleanup();
    route({ main: [exam('1', 'A')], hint: [] });
    renderPage();
    await screen.findByText('A');
    await waitFor(() => expect(screen.queryByText(/Older draft PAP tests exist/)).toBeNull());
  });

  it('silently ignores a failing hint check', async () => {
    examServiceMock.getExaminations.mockImplementation(async (o: { pageSize?: number }) => {
      if (o.pageSize === 1) throw new Error('hint failed');
      return { examinations: [exam('1', 'A')] };
    });
    renderPage();
    await screen.findByText('A');
    expect(screen.queryByText(/Older draft/)).toBeNull();
    expect(screen.queryByText('Could not load the list')).toBeNull();
  });

  it('Extend range reloads with the 90-day look-back start', async () => {
    route({ main: [exam('1', 'A')], hint: [exam('9', 'Old')] });
    renderPage();
    const first = examServiceMock.getExaminations.mock.calls.find((c) => c[0].pageSize === 100)![0];
    await screen.findByRole('button', { name: 'Extend range' });
    examServiceMock.getExaminations.mockClear();
    route({ main: [exam('1', 'A')], hint: [] });
    fireEvent.click(screen.getByRole('button', { name: 'Extend range' }));
    await waitFor(() => expect(examServiceMock.getExaminations).toHaveBeenCalled());
    const reload = examServiceMock.getExaminations.mock.calls.find((c) => c[0].pageSize === 100)![0];
    expect(reload.from_date < first.from_date).toBe(true);
    expect(reload.to_date).toBe(first.to_date);
  });

  it('shows an error with retry and never a partial list when a page fails', async () => {
    route({ mainError: true });
    renderPage();
    await screen.findByText('network down');
    expect(screen.queryByRole('table')).toBeNull();
    route({ main: [exam('1', 'Recovered')] });
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await screen.findByText('Recovered');
  });

  it('shows the "too many results" message when the cap is exceeded', async () => {
    examServiceMock.getExaminations.mockImplementation(async (o: { pageSize?: number }) => {
      if (o.pageSize === 1) return { examinations: [] };
      return {
        examinations: Array.from({ length: 100 }, (_, i) => exam(String(i), `N${i}`)),
        continuationToken: 'more',
      };
    });
    renderPage();
    await screen.findByText('Too many results');
    expect(screen.queryByRole('table')).toBeNull();
  });

  describe('status dropdown (CR-2)', () => {
    it('defaults to Draft for the expert and to Completed for doctor and admin', async () => {
      route({ main: [exam('1', 'A')] });
      renderPage();
      await screen.findByText('A');
      expect((screen.getByLabelText('Status') as HTMLSelectElement).value).toBe('draft');
      cleanup();

      for (const role of ['doctor', 'admin']) {
        authMock.useAuth.mockReturnValue({ user: { id: 'u', username: 'u', full_name: 'U', email: '', role } });
        examServiceMock.getExaminations.mockClear();
        route({ main: [exam('1', 'A', { status: 'completed' })] });
        renderPage();
        await screen.findByText('A');
        expect((screen.getByLabelText('Status') as HTMLSelectElement).value).toBe('completed');
        const call = examServiceMock.getExaminations.mock.calls.find((c) => c[0].pageSize === 100)![0];
        expect(call).toMatchObject({ examinationType: 'pap_test', status: 'completed' });
        cleanup();
      }
    });

    it('offers Reviewed to doctor and admin but not to the expert', async () => {
      const optionValues = () =>
        Array.from((screen.getByLabelText('Status') as HTMLSelectElement).options).map((o) => o.value);

      route({ main: [exam('1', 'A')] });
      renderPage();
      await screen.findByText('A');
      expect(optionValues()).toEqual(['draft', 'completed']);
      cleanup();

      for (const role of ['doctor', 'admin']) {
        authMock.useAuth.mockReturnValue({ user: { id: 'u', username: 'u', full_name: 'U', email: '', role } });
        route({ main: [exam('1', 'A', { status: 'completed' })] });
        renderPage();
        await screen.findByText('A');
        expect(optionValues()).toEqual(['draft', 'completed', 'reviewed']);
        cleanup();
      }
    });

    it('loads the last 30 days by default', async () => {
      route({ main: [exam('1', 'A')] });
      renderPage();
      await screen.findByText('A');
      const call = examServiceMock.getExaminations.mock.calls.find((c) => c[0].pageSize === 100)![0];
      const days = (new Date(`${call.to_date}T00:00:00Z`).getTime() - new Date(`${call.from_date}T00:00:00Z`).getTime()) / 86_400_000;
      expect(days).toBe(29);
    });

    it('switching the status reloads with the new status and shows the signature tag', async () => {
      route({ main: [exam('1', 'A')] });
      renderPage();
      await screen.findByText('A');
      examServiceMock.getExaminations.mockClear();
      route({ main: [exam('2', 'Signed One', { status: 'completed', isSigned: true })] });
      fireEvent.change(screen.getByLabelText('Status'), { target: { value: 'completed' } });
      await screen.findByText('Signed One');
      expect(screen.getByText('Signed')).toBeTruthy();
      const call = examServiceMock.getExaminations.mock.calls.find((c) => c[0].pageSize === 100)![0];
      expect(call).toMatchObject({ examinationType: 'pap_test', status: 'completed' });
      // The older-drafts hint is for Draft only.
      expect(examServiceMock.getExaminations.mock.calls.some((c) => c[0].pageSize === 1)).toBe(false);
    });

    it('opens a Completed row in the read-only details view without returnTo', async () => {
      authMock.useAuth.mockReturnValue({ user: { id: 'u', username: 'u', full_name: 'U', email: '', role: 'doctor' } });
      route({ main: [exam('5', 'Done', { status: 'completed', isSigned: false })] });
      renderPageWithRoutes();
      fireEvent.click(await screen.findByText('Done'));
      expect((await screen.findByTestId('location')).textContent).toBe('/examinations/5|');
    });
  });

  describe('name search', () => {
    it('does not search while typing — only on submit', async () => {
      route({ main: [exam('1', 'A')] });
      renderPage();
      await screen.findByText('A');
      const callsBefore = examServiceMock.getExaminations.mock.calls.length;
      fireEvent.change(screen.getByLabelText('Patient name'), { target: { value: 'Ivan' } });
      await new Promise((r) => setTimeout(r, 400));
      expect(patientServiceMock.searchPatients).not.toHaveBeenCalled();
      expect(examServiceMock.getExaminations.mock.calls.length).toBe(callsBefore);
    });

    it('mode A: resolves the patient, then lists drafts by patient_id', async () => {
      route({ main: [exam('1', 'Ivana Petrova')] });
      renderPage();
      await screen.findByText('Ivana Petrova');
      patientServiceMock.searchPatients.mockResolvedValue([{ patientId: 'p-1', name: 'Ivana Petrova' } as Patient]);
      examServiceMock.getExaminations.mockClear();
      route({ main: [exam('1', 'Ivana Petrova')] });
      fireEvent.change(screen.getByLabelText('Patient name'), { target: { value: 'Ivana' } });
      fireEvent.click(screen.getByRole('button', { name: 'Search' }));
      await waitFor(() => expect(patientServiceMock.searchPatients).toHaveBeenCalledWith('Ivana', expect.anything()));
      await waitFor(() =>
        expect(examServiceMock.getExaminations).toHaveBeenCalledWith(
          expect.objectContaining({ patientId: 'p-1', examinationType: 'pap_test', status: 'draft' })
        )
      );
    });

    it('mode A: unknown patient gives a clear message and no list call', async () => {
      route({});
      renderPage();
      await screen.findByText('No draft PAP tests in this range.');
      patientServiceMock.searchPatients.mockResolvedValue([]);
      examServiceMock.getExaminations.mockClear();
      fireEvent.change(screen.getByLabelText('Patient name'), { target: { value: 'Nobody' } });
      fireEvent.click(screen.getByRole('button', { name: 'Search' }));
      await screen.findByText('No patient found for "Nobody".');
      expect(examServiceMock.getExaminations).not.toHaveBeenCalled();
    });

    it('mode A: patient without PAP drafts gives a clear message', async () => {
      route({});
      renderPage();
      await screen.findByText('No draft PAP tests in this range.');
      patientServiceMock.searchPatients.mockResolvedValue([{ patientId: 'p-9', name: 'Ana Ivanova' } as Patient]);
      fireEvent.change(screen.getByLabelText('Patient name'), { target: { value: 'Ana' } });
      fireEvent.click(screen.getByRole('button', { name: 'Search' }));
      await screen.findByText('No draft PAP test found for Ana Ivanova.');
    });

    it('mode A: several matches let the user pick one', async () => {
      route({});
      renderPage();
      await screen.findByText('No draft PAP tests in this range.');
      patientServiceMock.searchPatients.mockResolvedValue([
        { patientId: 'p-1', name: 'Ana Ivanova' } as Patient,
        { patientId: 'p-2', name: 'Ana Ivanova-Petrova' } as Patient,
      ]);
      fireEvent.change(screen.getByLabelText('Patient name'), { target: { value: 'Ana' } });
      fireEvent.click(screen.getByRole('button', { name: 'Search' }));
      await screen.findByRole('button', { name: 'Ana Ivanova-Petrova' });
      route({ main: [exam('5', 'Ana Ivanova-Petrova')] });
      fireEvent.click(screen.getByRole('button', { name: 'Ana Ivanova-Petrova' }));
      await waitFor(() =>
        expect(examServiceMock.getExaminations).toHaveBeenCalledWith(expect.objectContaining({ patientId: 'p-2' }))
      );
    });

    it('mode B: a single examinations call with patient_name and no patient search', async () => {
      route({});
      renderPage();
      await screen.findByText('No draft PAP tests in this range.');
      fireEvent.click(screen.getByLabelText('Direct name match'));
      expect(sessionStorage.getItem('papDraftSearchMode')).toBe('B');
      route({ main: [exam('3', 'Ivana Petrova')] });
      fireEvent.change(screen.getByLabelText('Patient name'), { target: { value: 'Iva' } });
      fireEvent.click(screen.getByRole('button', { name: 'Search' }));
      await screen.findByText('Ivana Petrova');
      expect(patientServiceMock.searchPatients).not.toHaveBeenCalled();
      expect(examServiceMock.getExaminations).toHaveBeenCalledWith(
        expect.objectContaining({ patientName: 'Iva', examinationType: 'pap_test', status: 'draft' })
      );
    });

    it('rejects names shorter than 2 characters without any request', async () => {
      route({});
      renderPage();
      await screen.findByText('No draft PAP tests in this range.');
      examServiceMock.getExaminations.mockClear();
      fireEvent.change(screen.getByLabelText('Patient name'), { target: { value: 'A' } });
      fireEvent.click(screen.getByRole('button', { name: 'Search' }));
      await screen.findByText('Enter at least 2 characters of the patient name.');
      expect(patientServiceMock.searchPatients).not.toHaveBeenCalled();
      expect(examServiceMock.getExaminations).not.toHaveBeenCalled();
    });

    it('Clear search returns to the full range list', async () => {
      route({ main: [exam('1', 'Full list row')] });
      renderPage();
      await screen.findByText('Full list row');
      fireEvent.click(screen.getByLabelText('Direct name match'));
      route({ main: [exam('3', 'Search hit')] });
      fireEvent.change(screen.getByLabelText('Patient name'), { target: { value: 'Search' } });
      fireEvent.click(screen.getByRole('button', { name: 'Search' }));
      await screen.findByText('Search hit');
      route({ main: [exam('1', 'Full list row')] });
      fireEvent.click(screen.getByRole('button', { name: 'Clear search' }));
      await screen.findByText('Full list row');
    });
  });
});
