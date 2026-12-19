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
import { useAuth } from '../../contexts/AuthContext';
import { canEditCollectionFields, canMarkCompleted } from '../../utils/papPermissions';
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

// Look and feel mirrors ExaminationForm (header row, 3-column grids, section titles).
const styleHeaderRow: React.CSSProperties = { display: 'grid', gridTemplateColumns: '2fr 2fr 1fr 1fr', gap: '0.75rem' };
const styleCytologyGrid: React.CSSProperties = { display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '0.75rem' };
const styleSectionTitle: React.CSSProperties = { marginBottom: '0.5rem', fontWeight: 600 };

const STATUS_LABELS: Record<PapStatus, string> = {
  draft: 'Draft',
  completed: 'Completed',
  reviewed: 'Reviewed',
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

  const { user } = useAuth();
  const role = user?.role;
  const currentStatus: PapStatus = examination?.status ?? 'draft';
  const [status, setStatus] = useState<PapStatus>(currentStatus);
  // UI-only lock (KI-024, D10): a completed/reviewed test is read-only for everyone; revert it to Draft to change it.
  const lockAll = isEdit && currentStatus !== 'draft';
  // D3: the expert edits only cytology and notes of a Draft; collection fields stay read-only.
  const lockCollection = isEdit && !canEditCollectionFields(role);
  const offerCompleted = canMarkCompleted(role);
  const selectedPatient = patients.find((p) => p.patientId === state.patientId);
  const patientAge = useMemo(
    () => calculateAgeAtDate(selectedPatient?.birthDate ?? '', state.examDate),
    [selectedPatient?.birthDate, state.examDate]
  );
  const satisfactory = state.specimenAdequacy === 'Satisfactory';

  const setField = (field: keyof PapFormState, value: string) => {
    setState((prev) => ({ ...prev, [field]: value }));
    setErrors((prev) => {
      // Adequacy drives the completion rules for the two dependent selects and notes; clear their stale errors
      // too, because the submit button stays disabled while any error is shown.
      const cleared =
        field === 'specimenAdequacy' ? [field, 'generalCategorization', 'bethesdaInterpretation', 'notes'] : [field];
      if (!cleared.some((f) => prev[f])) return prev;
      const next = { ...prev };
      cleared.forEach((f) => delete next[f]);
      return next;
    });
  };

  const handleStatusChange = (value: string) => {
    setStatus(value as PapStatus);
    // Completion errors only apply to the "completed" target; re-validated on the next submit.
    setErrors({});
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (lockAll) return;
    setSubmitError(null);
    setIsConflict(false);
    const found = validatePapForm(state, status, { isEdit });
    setErrors(found);
    if (Object.keys(found).length > 0) return;

    setIsSubmitting(true);
    try {
      const payload = buildPapPayload(state, status, patientAge);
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

  const textArea = (
    field: 'clinicalDiagnosis' | 'recommendation' | 'microscopicDescription' | 'notes',
    id: string,
    label: string,
    rows = 3,
    locked = false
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
      disabled={isSubmitting || lockAll || locked}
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
      disabled={isSubmitting || lockAll || disabled}
    >
      <SelectItem value="" text="Select..." />
      {options.map((o) => (
        <SelectItem key={o} value={o} text={o} />
      ))}
    </Select>
  );

  return (
    <Form onSubmit={handleSave} autoComplete="off" aria-label="PAP test form">
      <Stack gap={4}>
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
            subtitle={submitError.includes('\n') ? '' : submitError}
            onCloseButtonClick={() => setSubmitError(null)}
            lowContrast
          >
            {submitError.includes('\n') && (
              <ul style={{ margin: 0, paddingLeft: '1.25rem' }}>
                {submitError.split('\n').map((line, i) => (
                  <li key={i}>{line.startsWith('• ') ? line.slice(2) : line}</li>
                ))}
              </ul>
            )}
          </InlineNotification>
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
        {/* Exam type | Collection date | Status | Patient age */}
        <div style={styleHeaderRow}>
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
              disabled={isSubmitting || lockAll || lockCollection}
            />
          </DatePicker>

          {lockAll ? (
            <TextInput id="status" labelText="Status" value={STATUS_LABELS[currentStatus]} readOnly disabled />
          ) : (
            <Select
              id="status"
              labelText="Status"
              value={status}
              onChange={(e) => handleStatusChange(e.target.value)}
              disabled={isSubmitting}
            >
              <SelectItem value="draft" text={STATUS_LABELS.draft} />
              {offerCompleted && <SelectItem value="completed" text={STATUS_LABELS.completed} />}
            </Select>
          )}

          <TextInput
            id="patientAgeAtExam"
            labelText="Patient Age"
            value={patientAge !== undefined ? `${patientAge} yrs` : '—'}
            readOnly
            disabled
          />
        </div>

        {/* Specimen Collection */}
        <div>
          <h4 style={styleSectionTitle}>Specimen Collection</h4>
          <Stack gap={3}>
            {optionSelect('materialSource', 'materialSource', 'Material Source', PAP_MATERIAL_SOURCE, lockCollection)}
            {textArea('clinicalDiagnosis', 'clinicalDiagnosis', 'Clinical Diagnosis & Symptoms', 3, lockCollection)}
            {textArea('notes', 'notes', 'Notes')}
          </Stack>
        </div>

        {/* Cytology */}
        <div>
          <h4 style={styleSectionTitle}>Cytology</h4>
          <Stack gap={3}>
            <div style={styleCytologyGrid}>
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
            {textArea('microscopicDescription', 'microscopicDescription', 'Microscopic Description')}
          </Stack>
        </div>

        <ButtonSet>
          <Button kind="secondary" onClick={onCancel} disabled={isSubmitting}>
            Cancel
          </Button>
          <Button type="submit" disabled={isSubmitting || lockAll || Object.keys(errors).length > 0}>
            {isSubmitting ? 'Saving…' : isEdit ? 'Save Changes' : 'Create Examination'}
          </Button>
        </ButtonSet>
      </Stack>
    </Form>
  );
}
