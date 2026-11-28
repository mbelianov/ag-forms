import { describe, it, expect } from 'vitest';
import {
  emptyPapFormState,
  papFormStateFromExamination,
  validatePapForm,
  buildPapData,
  buildPapExaminationData,
  buildPapPayload,
} from './papForm';
import type { Examination } from '../types';

const TODAY = new Date(2026, 10, 28); // 28 Nov 2026

const filled = (overrides = {}) => ({
  ...emptyPapFormState('p1', TODAY),
  ...overrides,
});

describe('validatePapForm — drafts', () => {
  it('accepts a completely empty draft for an existing patient (partial data allowed)', () => {
    expect(validatePapForm(filled(), 'draft', { isEdit: false, today: TODAY })).toEqual({});
  });

  it('requires a patient on create but not on edit', () => {
    const noPatient = filled({ patientId: '' });
    expect(validatePapForm(noPatient, 'draft', { isEdit: false, today: TODAY }).patientId).toBeDefined();
    expect(validatePapForm(noPatient, 'draft', { isEdit: true, today: TODAY }).patientId).toBeUndefined();
  });

  it('rejects a collection date in the future and an empty one', () => {
    expect(validatePapForm(filled({ examDate: '2026-11-29' }), 'draft', { isEdit: false, today: TODAY }).examDate).toBeDefined();
    expect(validatePapForm(filled({ examDate: '' }), 'draft', { isEdit: false, today: TODAY }).examDate).toBeDefined();
    expect(validatePapForm(filled({ examDate: '2026-11-28' }), 'draft', { isEdit: false, today: TODAY }).examDate).toBeUndefined();
  });

  it('enforces the server length limits', () => {
    const errors = validatePapForm(
      filled({
        clinicalDiagnosis: 'x'.repeat(1001),
        recommendation: 'x'.repeat(1001),
        microscopicDescription: 'x'.repeat(5001),
        notes: 'x'.repeat(5001),
      }),
      'draft',
      { isEdit: false, today: TODAY }
    );
    expect(Object.keys(errors).sort()).toEqual(['clinicalDiagnosis', 'microscopicDescription', 'notes', 'recommendation']);
  });

  it('does not apply completion rules to drafts', () => {
    const errors = validatePapForm(filled({ specimenAdequacy: 'Satisfactory' }), 'draft', { isEdit: false, today: TODAY });
    expect(errors).toEqual({});
  });
});

describe('validatePapForm — completion (Story 4 AC2)', () => {
  const opts = { isEdit: true, today: TODAY };

  it('requires specimenAdequacy', () => {
    expect(validatePapForm(filled(), 'completed', opts).specimenAdequacy).toBeDefined();
  });

  it('Satisfactory requires general categorization and interpretation', () => {
    const errors = validatePapForm(filled({ specimenAdequacy: 'Satisfactory' }), 'completed', opts);
    expect(errors.generalCategorization).toBeDefined();
    expect(errors.bethesdaInterpretation).toBeDefined();
    expect(errors.notes).toBeUndefined();
  });

  it('Satisfactory with all fields passes', () => {
    const errors = validatePapForm(
      filled({
        specimenAdequacy: 'Satisfactory',
        generalCategorization: 'Negative for Intraepithelial Lesion or Malignancy',
        bethesdaInterpretation: 'NILM',
      }),
      'completed',
      opts
    );
    expect(errors).toEqual({});
  });

  it('Unsatisfactory requires non-empty notes (whitespace does not count) but no interpretation', () => {
    expect(validatePapForm(filled({ specimenAdequacy: 'Unsatisfactory' }), 'completed', opts).notes).toBeDefined();
    expect(validatePapForm(filled({ specimenAdequacy: 'Unsatisfactory', notes: '   ' }), 'completed', opts).notes).toBeDefined();
    expect(validatePapForm(filled({ specimenAdequacy: 'Unsatisfactory', notes: 'Too few cells' }), 'completed', opts)).toEqual({});
  });
});

describe('payload building (D3)', () => {
  it('omits empty cytology fields and always submits exactly one fetus at index 0', () => {
    const state = filled({ materialSource: 'Liquid-based cytology', clinicalDiagnosis: 'Routine screening' });
    expect(buildPapData(state)).toEqual({
      materialSource: 'Liquid-based cytology',
      clinicalDiagnosis: 'Routine screening',
    });
    const data = buildPapExaminationData(state);
    expect(data.fetuses).toHaveLength(1);
    expect(data.fetuses[0].index).toBe(0);
    expect(data.fetuses[0].pap?.materialSource).toBe('Liquid-based cytology');
  });

  it('builds a pap_test payload without gestational age, biometry, doppler or server-controlled fields', () => {
    const payload = buildPapPayload(filled({ notes: 'n' }), 'draft', 34) as Record<string, unknown>;
    expect(payload.examinationType).toBe('pap_test');
    expect(payload.status).toBe('draft');
    expect(payload.patientAgeAtExam).toBe(34);
    expect(payload.notes).toBe('n');
    for (const key of ['gestationalAge', 'gestationalAgeIsManual', 'findings', 'isSigned', 'signedBy', 'pdfBlobName', 'etag']) {
      expect(payload).not.toHaveProperty(key);
    }
    const fetus = (payload.data as { fetuses: Array<Record<string, unknown>> }).fetuses[0];
    expect(fetus).not.toHaveProperty('biometry');
    expect(fetus).not.toHaveProperty('doppler');
  });

  it('omits notes when empty', () => {
    const payload = buildPapPayload(filled(), 'draft') as Record<string, unknown>;
    expect(payload.notes).toBeUndefined();
  });
});

describe('papFormStateFromExamination', () => {
  const exam: Examination = {
    examinationId: 'e1',
    mrn: 'MRN-X-2026-000001',
    patientId: 'p1',
    patientName: 'Ivana',
    examDate: '2026-11-20T00:00:00.000Z',
    status: 'draft',
    examinationType: 'pap_test',
    notes: 'some notes',
    data: { fetuses: [{ index: 0, pap: { materialSource: 'Conventional smear', specimenAdequacy: 'Satisfactory' } }] },
    createdBy: 'u',
    createdAt: '2026-11-20T00:00:00.000Z',
    isDeleted: false,
  };

  it('loads stored PAP fields and notes; missing fields become empty strings', () => {
    const state = papFormStateFromExamination(exam);
    expect(state.patientId).toBe('p1');
    expect(state.materialSource).toBe('Conventional smear');
    expect(state.specimenAdequacy).toBe('Satisfactory');
    expect(state.bethesdaInterpretation).toBe('');
    expect(state.notes).toBe('some notes');
    expect(state.examDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('keeps a plain YYYY-MM-DD collection date unchanged and tolerates missing data', () => {
    const state = papFormStateFromExamination({ ...exam, examDate: '2026-11-20', data: undefined, notes: undefined });
    expect(state.examDate).toBe('2026-11-20');
    expect(state.materialSource).toBe('');
    expect(state.notes).toBe('');
  });
});
