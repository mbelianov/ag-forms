// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, cleanup } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

const authMock = vi.hoisted(() => ({ useAuth: vi.fn() }));
const patientServiceMock = vi.hoisted(() => ({ getPatient: vi.fn(), deletePatient: vi.fn() }));
const examinationServiceMock = vi.hoisted(() => ({ getExaminations: vi.fn() }));

vi.mock('../../contexts/AuthContext', () => authMock);
vi.mock('../../services/patientService', () => ({ patientService: patientServiceMock }));
vi.mock('../../services/examinationService', () => ({ examinationService: examinationServiceMock }));

import PatientDetailPage from './PatientDetailPage';

vi.stubGlobal(
  'ResizeObserver',
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
);

vi.stubGlobal('matchMedia', (query: string) => ({
  matches: false,
  media: query,
  addEventListener: vi.fn(),
  removeEventListener: vi.fn(),
  addListener: vi.fn(),
  removeListener: vi.fn(),
  onchange: null,
  dispatchEvent: vi.fn(),
}));

function renderPage(role: string) {
  authMock.useAuth.mockReturnValue({ user: { id: 'u', username: 'u', full_name: 'U', email: '', role } });
  return render(
    <MemoryRouter initialEntries={['/patients/p1']}>
      <Routes>
        <Route path="/patients/:id" element={<PatientDetailPage />} />
      </Routes>
    </MemoryRouter>
  );
}

describe('PatientDetailPage role rules (CR-2)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    patientServiceMock.getPatient.mockResolvedValue({
      patientId: 'p1',
      name: 'Ivana Petrova',
      phone: '123',
      birthDate: '1990-05-01',
      createdAt: '2026-01-01T00:00:00Z',
    });
    examinationServiceMock.getExaminations.mockResolvedValue({ examinations: [] });
  });
  afterEach(cleanup);

  it('expert: read-only patient, no type filter, examinations requested as pap_test only', async () => {
    renderPage('pap_expert');
    await screen.findByText('Patient Details');
    await waitFor(() => expect(examinationServiceMock.getExaminations).toHaveBeenCalled());
    expect(examinationServiceMock.getExaminations.mock.calls[0][0]).toMatchObject({
      patientId: 'p1',
      examinationType: 'pap_test',
    });
    expect(screen.queryByRole('button', { name: 'Edit Patient' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Delete Patient' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Create Exam/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Add Exam' })).toBeNull();
    expect(screen.queryByLabelText('Filter by Type')).toBeNull();
  });

  it('doctor: full controls and the type filter; no forced examination type', async () => {
    renderPage('doctor');
    await screen.findByText('Patient Details');
    await waitFor(() => expect(examinationServiceMock.getExaminations).toHaveBeenCalled());
    expect(examinationServiceMock.getExaminations.mock.calls[0][0].examinationType).toBeUndefined();
    expect(screen.getByRole('button', { name: 'Edit Patient' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Delete Patient' })).toBeTruthy();
    expect(screen.getByLabelText('Filter by Type')).toBeTruthy();
  });
});
