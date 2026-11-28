/**
 * Pure helpers for the PAP test (pap_test) examination form (T10).
 *
 * D3: a pap_test is stored with exactly one fetus; cytology fields live in `fetuses[0].pap`.
 * Completion rules mirror the server (api validatePapTestRules) — the server stays authoritative.
 */
import type { CreateExaminationRequest, Examination, ExaminationData, PapTestData } from '../types';

export type PapStatus = 'draft' | 'completed' | 'reviewed';

/** String-only form state (controlled inputs). */
export interface PapFormState {
  patientId: string;
  examDate: string; // YYYY-MM-DD
  materialSource: string;
  clinicalDiagnosis: string;
  specimenAdequacy: string;
  generalCategorization: string;
  bethesdaInterpretation: string;
  recommendation: string;
  microscopicDescription: string;
  notes: string;
}

/** Length limits — identical to api/src/shared/validation/validation.ts. */
export const PAP_LIMITS = {
  clinicalDiagnosis: 1000,
  recommendation: 1000,
  microscopicDescription: 5000,
  notes: 5000,
} as const;

export function toISODate(d: Date): string {
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

function examDateToYMD(examDate: string): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(examDate)) return examDate;
  return toISODate(new Date(examDate));
}

export function emptyPapFormState(patientId = '', today: Date = new Date()): PapFormState {
  return {
    patientId,
    examDate: toISODate(today),
    materialSource: '',
    clinicalDiagnosis: '',
    specimenAdequacy: '',
    generalCategorization: '',
    bethesdaInterpretation: '',
    recommendation: '',
    microscopicDescription: '',
    notes: '',
  };
}

export function papFormStateFromExamination(exam: Examination): PapFormState {
  const pap: PapTestData = exam.data?.fetuses?.[0]?.pap ?? {};
  return {
    patientId: exam.patientId,
    examDate: examDateToYMD(exam.examDate),
    materialSource: pap.materialSource ?? '',
    clinicalDiagnosis: pap.clinicalDiagnosis ?? '',
    specimenAdequacy: pap.specimenAdequacy ?? '',
    generalCategorization: pap.generalCategorization ?? '',
    bethesdaInterpretation: pap.bethesdaInterpretation ?? '',
    recommendation: pap.recommendation ?? '',
    microscopicDescription: pap.microscopicDescription ?? '',
    notes: exam.notes ?? '',
  };
}

/**
 * Validate the form for the status it is being saved with.
 * Drafts: only structural/length checks (partial data allowed).
 * Completed: Story 4 AC2 completion rules.
 */
export function validatePapForm(
  state: PapFormState,
  targetStatus: PapStatus,
  opts: { isEdit: boolean; today?: Date } = { isEdit: false }
): Record<string, string> {
  const errors: Record<string, string> = {};

  if (!opts.isEdit && !state.patientId) errors.patientId = 'Patient is required';

  if (!state.examDate) {
    errors.examDate = 'Collection date is required';
  } else {
    const [y, m, d] = state.examDate.split('-').map(Number);
    const today = new Date(opts.today ?? new Date());
    today.setHours(0, 0, 0, 0);
    if (new Date(y, m - 1, d) > today) errors.examDate = 'Collection date cannot be in the future';
  }

  (Object.keys(PAP_LIMITS) as Array<keyof typeof PAP_LIMITS>).forEach((key) => {
    if (state[key].length > PAP_LIMITS[key]) {
      errors[key] = `Must not exceed ${PAP_LIMITS[key]} characters`;
    }
  });

  if (targetStatus === 'completed') {
    if (!state.specimenAdequacy) {
      errors.specimenAdequacy = 'Specimen adequacy is required to complete the test';
    } else if (state.specimenAdequacy === 'Satisfactory') {
      if (!state.generalCategorization) {
        errors.generalCategorization = 'General categorization is required for a satisfactory specimen';
      }
      if (!state.bethesdaInterpretation) {
        errors.bethesdaInterpretation = 'Interpretation is required for a satisfactory specimen';
      }
    } else if (state.specimenAdequacy === 'Unsatisfactory' && !state.notes.trim()) {
      errors.notes = 'Notes must explain why the specimen is unsatisfactory';
    }
  }

  return errors;
}

/** Cytology object with empty fields omitted (drafts are partial). */
export function buildPapData(state: PapFormState): PapTestData {
  const pap: PapTestData = {};
  const fields = [
    'materialSource',
    'clinicalDiagnosis',
    'specimenAdequacy',
    'generalCategorization',
    'bethesdaInterpretation',
    'recommendation',
    'microscopicDescription',
  ] as const;
  for (const f of fields) {
    if (state[f] !== '') pap[f] = state[f];
  }
  return pap;
}

/** Exactly one fetus carrying the PAP fields (D3). No gestational age, biometry or doppler. */
export function buildPapExaminationData(state: PapFormState): ExaminationData {
  return { fetuses: [{ index: 0, pap: buildPapData(state) }] };
}

/** Request body common to create and update. The ETag is added by the caller (body, not header). */
export function buildPapPayload(
  state: PapFormState,
  status: PapStatus,
  patientAgeAtExam?: number
): Omit<CreateExaminationRequest, 'patientId'> {
  return {
    examDate: state.examDate,
    status,
    examinationType: 'pap_test',
    notes: state.notes || undefined,
    patientAgeAtExam,
    data: buildPapExaminationData(state),
  };
}
