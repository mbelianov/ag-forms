// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import type { Examination, Patient } from '../../types';

import PapExaminationForm from './PapExaminationForm';
import PapExaminationDetail from './PapExaminationDetail';

// jsdom has no ResizeObserver, which Carbon's TextArea (character counter) uses.
vi.stubGlobal(
  'ResizeObserver',
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
);

const patients: Patient[] = [
  { patientId: 'p1', name: 'Ivana Petrova', birthDate: '1990-05-01' } as Patient,
];

function makeExam(overrides: Partial<Examination> = {}): Examination {
  return {
    examinationId: 'e1',
    mrn: 'MRN-IVAN-2026-000001',
    patientId: 'p1',
    patientName: 'Ivana Petrova',
    examDate: '2026-11-07',
    status: 'draft',
    examinationType: 'pap_test',
    patientAgeAtExam: 36,
    data: { fetuses: [{ index: 0, pap: { materialSource: 'Liquid-based cytology' } }] },
    createdBy: 'u1',
    createdAt: '2026-11-07T10:00:00Z',
    isDeleted: false,
    etag: 'W/"1"',
    ...overrides,
  };
}

afterEach(cleanup);

describe('PapExaminationForm', () => {
  it('shows only PAP sections (no fetus count, biometry, doppler or GA)', () => {
    render(<PapExaminationForm patients={patients} onSubmit={vi.fn()} onCancel={vi.fn()} />);
    expect(screen.getByLabelText('Material Source')).toBeTruthy();
    expect(screen.getByLabelText('Specimen Adequacy')).toBeTruthy();
    expect(screen.queryByLabelText(/Number of Fetuses/i)).toBeNull();
    expect(screen.queryByText(/Biometry/i)).toBeNull();
    expect(screen.queryByText(/Gestational/i)).toBeNull();
  });

  it('create: offers Save and Mark as completed', () => {
    render(<PapExaminationForm patients={patients} onSubmit={vi.fn()} onCancel={vi.fn()} />);
    expect(screen.getByRole('button', { name: 'Save' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Mark as completed' })).toBeTruthy();
  });

  it('saves a partial draft with one fetus carrying pap data and no etag on create', async () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    render(
      <PapExaminationForm
        patients={patients}
        preselectedPatientId="p1"
        onSubmit={onSubmit}
        onCancel={vi.fn()}
      />
    );
    fireEvent.change(screen.getByLabelText('Material Source'), { target: { value: 'Conventional smear' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    const payload = onSubmit.mock.calls[0][0];
    expect(payload.patientId).toBe('p1');
    expect(payload.status).toBe('draft');
    expect(payload.examinationType).toBe('pap_test');
    expect(payload.etag).toBeUndefined();
    expect(payload.data.fetuses).toHaveLength(1);
    expect(payload.data.fetuses[0].pap).toEqual({ materialSource: 'Conventional smear' });
  });

  it('Mark as completed is blocked without specimen adequacy', async () => {
    const onSubmit = vi.fn();
    render(
      <PapExaminationForm patients={patients} preselectedPatientId="p1" onSubmit={onSubmit} onCancel={vi.fn()} />
    );
    fireEvent.click(screen.getByRole('button', { name: 'Mark as completed' }));
    await screen.findByText('Specimen adequacy is required to complete the test');
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('Mark as completed submits status completed with etag on edit', async () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    const exam = makeExam({
      data: {
        fetuses: [{ index: 0, pap: { specimenAdequacy: 'Satisfactory', generalCategorization: 'Other', bethesdaInterpretation: 'NILM' } }],
      },
    });
    render(<PapExaminationForm examination={exam} patients={patients} onSubmit={onSubmit} onCancel={vi.fn()} isEdit />);
    fireEvent.click(screen.getByRole('button', { name: 'Mark as completed' }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0][0]).toMatchObject({ status: 'completed', etag: 'W/"1"' });
  });

  it('Save on an already completed test keeps its status and hides Mark as completed', async () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    render(
      <PapExaminationForm
        examination={makeExam({
          status: 'completed',
          data: {
            fetuses: [{ index: 0, pap: { specimenAdequacy: 'Satisfactory', generalCategorization: 'Other', bethesdaInterpretation: 'NILM' } }],
          },
        })}
        patients={patients}
        onSubmit={onSubmit}
        onCancel={vi.fn()}
        isEdit
      />
    );
    expect(screen.queryByRole('button', { name: 'Mark as completed' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0][0].status).toBe('completed');
  });

  it('shows the conflict message with a reload action on a concurrency conflict', async () => {
    const conflict = Object.assign(new Error('modified by another user'), { isConcurrencyConflict: true });
    const onSubmit = vi.fn().mockRejectedValue(conflict);
    const onReload = vi.fn();
    render(
      <PapExaminationForm examination={makeExam()} patients={patients} onSubmit={onSubmit} onCancel={vi.fn()} onReload={onReload} isEdit />
    );
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await screen.findByText('modified by another user');
    fireEvent.click(screen.getByRole('button', { name: 'Reload latest version' }));
    expect(onReload).toHaveBeenCalled();
  });

  it('switches away from PAP via the type selector', () => {
    const onExamTypeChange = vi.fn();
    render(
      <PapExaminationForm patients={patients} onSubmit={vi.fn()} onCancel={vi.fn()} onExamTypeChange={onExamTypeChange} />
    );
    fireEvent.change(screen.getByLabelText('Examination Type'), { target: { value: 'prenatal' } });
    expect(onExamTypeChange).toHaveBeenCalledWith('prenatal');
  });
});

describe('PapExaminationDetail', () => {
  it('renders collection data, cytology and Awaiting signature without prenatal content', () => {
    render(<PapExaminationDetail examination={makeExam()} />);
    expect(screen.getByText('MRN-IVAN-2026-000001')).toBeTruthy();
    expect(screen.getByText('Liquid-based cytology')).toBeTruthy();
    expect(screen.getByText('Awaiting signature')).toBeTruthy();
    expect(screen.queryByText(/Pregnancy/i)).toBeNull();
  });

  it('shows Signed with signer details when signed', () => {
    render(
      <PapExaminationDetail
        examination={makeExam({ isSigned: true, signedByName: 'Dr. Ivanova', signedAt: '2026-11-08T09:00:00Z' })}
      />
    );
    expect(screen.getByText('Signed')).toBeTruthy();
    expect(screen.getByText('Dr. Ivanova')).toBeTruthy();
  });
});
