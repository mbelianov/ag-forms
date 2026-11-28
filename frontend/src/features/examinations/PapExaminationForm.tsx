/**
 * PapExaminationForm.tsx — lightweight form for pap_test (Bethesda cytology) examinations (T10).
 *
 * Deliberately separate from ExaminationForm / useExaminationForm: a PAP test has no fetus count,
 * biometry, doppler or gestational age. Per D3 it submits exactly one fetus with the cytology
 * fields in fetuses[0].pap (see utils/papForm.ts). The ETag travels in the request body.
 */
import React, { useMemo, useState } from 'react';
import {
  Form,
  Stack,
  TextInput,
  TextArea,
  Button,
  ButtonSet,
  InlineNotification,
  ActionableNotification,
  Select,
  SelectItem,
  DatePicker,
  DatePickerInput,
} from '@carbon/react';
import { EXAM_TYPES, getExamTypeLabel } from '../../constants/examinationTypes';
import {
  PAP_BETHESDA_INTERPRETATION,
  PAP_GENERAL_CATEGORIZATION,
  PAP_MATERIAL_SOURCE,
  PAP_SPECIMEN_ADEQUACY,
} from '../../constants/papTestOptions';
import { calculateAgeAtDate } from '../../utils/calculations';
import {
  PAP_LIMITS,
  buildPapPayload,
  emptyPapFormState,
  papFormStateFromExamination,
  toISODate,
  validatePapForm,
} from '../../utils/papForm';
import type { PapFormState, PapStatus } from '../../utils/papForm';
import type { CreateExaminationRequest, Examination, Patient, UpdateExaminationRequest } from '../../types';

export interface PapExaminationFormProps {
  examination?: Examination;
  patients: Patient[];
  preselectedPatientId?: string;
  onSubmit: (data: CreateExaminationRequest | UpdateExaminationRequest) => Promise<void>;
  onCancel: () => void;
  isEdit?: boolean;
  /** Create only: called when the user picks another examination type in the type selector. */
  onExamTypeChange?: (type: string) => void;
  /** Called from the conflict notification so the page can reload the latest version. */
  onReload?: () => void;
}

function toDisplayDate(iso: string): string {
  const [yyyy, mm, dd] = iso.split('-');
  return `${dd}/${mm}/${yyyy}`;
}

const styleRow: React.CSSProperties = {
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
  gap: '1rem',
};

export default function PapExaminationForm({
  examination,
  patients,
  preselectedPatientId,
  onSubmit,
  onCancel,
  isEdit = false,
  onExamTypeChange,
  onReload,
}: PapExaminationFormProps) {
  const [state, setState] = useState<PapFormState>(() =>
    examination ? papFormStateFromExamination(examination) : emptyPapFormState(preselectedPatientId ?? '')
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [isConflict, setIsConflict] = useState(false);

  const currentStatus: PapStatus = examination?.status ?? 'draft';
  const selectedPatient = patients.find((p) => p.patientId === state.patientId);
  const patientAge = useMemo(
    () => calculateAgeAtDate(selectedPatient?.birthDate ?? '', state.examDate),
    [selectedPatient?.birthDate, state.examDate]
  );
  const satisfactory = state.specimenAdequacy === 'Satisfactory';

  const setField = (field: keyof PapFormState, value: string) => {
    setState((prev) => ({ ...prev, [field]: value }));
    setErrors((prev) => {
      if (!prev[field]) return prev;
      const next = { ...prev };
      delete next[field];
      return next;
    });
  };

  const submit = async (targetStatus: PapStatus) => {
    setSubmitError(null);
    setIsConflict(false);
    const found = validatePapForm(state, targetStatus, { isEdit });
    setErrors(found);
    if (Object.keys(found).length > 0) return;

    setIsSubmitting(true);
    try {
      const payload = buildPapPayload(state, targetStatus, patientAge);
      if (isEdit && examination?.etag) {
        await onSubmit({ ...payload, etag: examination.etag } as UpdateExaminationRequest);
      } else {
        await onSubmit({ ...payload, patientId: state.patientId } as CreateExaminationRequest);
      }
    } catch (err) {
      setIsConflict(!!(err as { isConcurrencyConflict?: boolean }).isConcurrencyConflict);
      setSubmitError(err instanceof Error ? err.message : 'Submission failed');
    } finally {
      setIsSubmitting(false);
    }
  };

  // "Save" keeps the existing status on edit (never regresses completed/reviewed); new tests start as draft.
  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    void submit(isEdit ? currentStatus : 'draft');
  };

  const textArea = (
    field: 'clinicalDiagnosis' | 'recommendation' | 'microscopicDescription' | 'notes',
    id: string,
    label: string,
    rows = 3
  ) => (
    <TextArea
      id={id}
      labelText={label}
      value={state[field]}
      onChange={(e) => setField(field, e.target.value)}
      rows={rows}
      maxCount={PAP_LIMITS[field]}
      enableCounter
      invalid={!!errors[field]}
      invalidText={errors[field]}
      disabled={isSubmitting}
    />
  );

  const optionSelect = (
    field: 'materialSource' | 'specimenAdequacy' | 'generalCategorization' | 'bethesdaInterpretation',
    id: string,
    label: string,
    options: ReadonlyArray<string>,
    disabled = false
  ) => (
    <Select
      id={id}
      labelText={label}
      value={state[field]}
      onChange={(e) => setField(field, e.target.value)}
      invalid={!!errors[field]}
      invalidText={errors[field]}
      disabled={isSubmitting || disabled}
    >
      <SelectItem value="" text="Select..." />
      {options.map((o) => (
        <SelectItem key={o} value={o} text={o} />
      ))}
    </Select>
  );

  return (
    <Form onSubmit={handleSave} autoComplete="off" aria-label="PAP test form">
      <Stack gap={5}>
        {submitError && isConflict && onReload && (
          <ActionableNotification
            kind="error"
            title="Record modified"
            subtitle={submitError}
            actionButtonLabel="Reload latest version"
            onActionButtonClick={onReload}
            onCloseButtonClick={() => setSubmitError(null)}
            lowContrast
            inline
          />
        )}
        {submitError && !(isConflict && onReload) && (
          <InlineNotification
            kind="error"
            title={isConflict ? 'Record modified' : 'Error'}
            subtitle={submitError}
            onCloseButtonClick={() => setSubmitError(null)}
            lowContrast
          />
        )}

        {/* Patient */}
        {!isEdit ? (
          <Select
            id="patientId"
            labelText="Patient"
            value={state.patientId}
            onChange={(e) => setField('patientId', e.target.value)}
            invalid={!!errors.patientId}
            invalidText={errors.patientId}
            disabled={isSubmitting || !!preselectedPatientId}
          >
            <SelectItem value="" text="Select a patient" />
            {patients.map((p) => (
              <SelectItem key={p.patientId} value={p.patientId} text={p.name} />
            ))}
          </Select>
        ) : (
          <TextInput id="patientName" labelText="Patient" value={examination?.patientName ?? ''} readOnly disabled />
        )}

        <h3>Collection</h3>
        <div style={styleRow}>
          {isEdit ? (
            <TextInput
              id="examinationType"
              labelText="Examination Type"
              value={getExamTypeLabel('pap_test')}
              readOnly
              disabled
            />
          ) : (
            <Select
              id="examinationType"
              labelText="Examination Type"
              value="pap_test"
              onChange={(e) => onExamTypeChange?.(e.target.value)}
              disabled={isSubmitting}
            >
              {EXAM_TYPES.map((t) => (
                <SelectItem key={t.key} value={t.key} text={t.label} />
              ))}
            </Select>
          )}

          <DatePicker
            datePickerType="single"
            dateFormat="d/m/Y"
            value={state.examDate ? toDisplayDate(state.examDate) : ''}
            onChange={(dates: Date[]) => {
              if (dates[0]) setField('examDate', toISODate(dates[0]));
            }}
            onClose={(dates: Date[]) => {
              if (dates[0]) setField('examDate', toISODate(dates[0]));
            }}
            maxDate={toDisplayDate(toISODate(new Date()))}
          >
            <DatePickerInput
              id="examDate"
              labelText="Collection Date"
              placeholder="dd/mm/yyyy"
              invalid={!!errors.examDate}
              invalidText={errors.examDate}
              disabled={isSubmitting}
            />
          </DatePicker>

          <TextInput
            id="patientAgeAtExam"
            labelText="Patient Age"
            value={patientAge !== undefined ? `${patientAge} yrs` : '—'}
            readOnly
            disabled
          />

          {optionSelect('materialSource', 'materialSource', 'Material Source', PAP_MATERIAL_SOURCE)}
        </div>

        {textArea('clinicalDiagnosis', 'clinicalDiagnosis', 'Clinical Diagnosis & Symptoms')}
        {textArea('notes', 'notes', 'Notes')}

        <h3>Cytology</h3>
        <div style={styleRow}>
          {optionSelect('specimenAdequacy', 'specimenAdequacy', 'Specimen Adequacy', PAP_SPECIMEN_ADEQUACY)}
          {optionSelect(
            'generalCategorization',
            'generalCategorization',
            'General Categorization',
            PAP_GENERAL_CATEGORIZATION,
            !!state.specimenAdequacy && !satisfactory
          )}
          {optionSelect(
            'bethesdaInterpretation',
            'bethesdaInterpretation',
            'Interpretation (Bethesda)',
            PAP_BETHESDA_INTERPRETATION,
            !!state.specimenAdequacy && !satisfactory
          )}
        </div>
        {textArea('recommendation', 'recommendation', 'Recommendation')}
        {textArea('microscopicDescription', 'microscopicDescription', 'Microscopic Description', 5)}

        <ButtonSet>
          <Button kind="secondary" onClick={onCancel} disabled={isSubmitting}>
            Cancel
          </Button>
          <Button kind="tertiary" type="submit" disabled={isSubmitting}>
            {isSubmitting ? 'Saving...' : 'Save'}
          </Button>
          {currentStatus === 'draft' && (
            <Button kind="primary" onClick={() => void submit('completed')} disabled={isSubmitting}>
              Mark as completed
            </Button>
          )}
        </ButtonSet>
      </Stack>
    </Form>
  );
}
