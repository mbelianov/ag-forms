/**
 * PapExaminationDetail.tsx — read-only tiles for a pap_test examination (T10).
 * Collection data, cytology results and signature state. No pregnancy/biometry/doppler content.
 */
import { Tile } from '@carbon/react';
import { getSignedTag } from '../../utils/statusHelpers';
import { formatDateTime, formatPlainDate } from '../../utils/formatters';
import type { Examination } from '../../types';

const tileTitleStyle: React.CSSProperties = {
  fontSize: '0.875rem',
  fontWeight: 600,
  color: '#161616',
  textTransform: 'uppercase',
  marginBottom: '1rem',
};

const gridStyle: React.CSSProperties = {
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))',
  gap: '1.5rem',
};

const textBlockStyle: React.CSSProperties = { fontSize: '1rem', whiteSpace: 'pre-wrap', lineHeight: '1.6' };

function field(label: string, value: React.ReactNode) {
  return (
    <div>
      <div style={{ fontSize: '0.875rem', color: '#525252', marginBottom: '0.25rem' }}>{label}</div>
      <div style={{ fontSize: '1rem', fontWeight: 500, textAlign: 'left' }}>{value}</div>
    </div>
  );
}

function textBlock(label: string, value?: string) {
  return (
    <div>
      <div style={{ fontSize: '0.875rem', color: '#525252', marginBottom: '0.25rem' }}>{label}</div>
      <div style={textBlockStyle}>{value || '—'}</div>
    </div>
  );
}

export default function PapExaminationDetail({ examination }: { examination: Examination }) {
  const pap = examination.data?.fetuses?.[0]?.pap ?? {};
  // `#root` centres text and the tiles inherit it: keep labels and values left-aligned.
  const tileStyle: React.CSSProperties = { textAlign: 'left' };

  return (
    <>
      <Tile style={tileStyle}>
        <div style={tileTitleStyle}>Collection</div>
        <div style={gridStyle}>
          {field('Patient Name', examination.patientName)}
          {field('Age at Collection', examination.patientAgeAtExam !== undefined ? `${examination.patientAgeAtExam} years` : '—')}
          {field('MRN', examination.mrn || '—')}
          {field('Collection Date', formatPlainDate(examination.examDate))}
          {field('Material Source', pap.materialSource || '—')}
        </div>
        <div style={{ marginTop: '1.5rem' }}>
          {textBlock('Clinical Diagnosis & Symptoms', pap.clinicalDiagnosis)}
        </div>
      </Tile>

      <Tile style={tileStyle}>
        <div style={tileTitleStyle}>Cytology</div>
        <div style={gridStyle}>
          {field('Specimen Adequacy', pap.specimenAdequacy || '—')}
          {field('General Categorization', pap.generalCategorization || '—')}
          {field('Interpretation (Bethesda)', pap.bethesdaInterpretation || '—')}
        </div>
        <div style={{ display: 'grid', gap: '1.5rem', marginTop: '1.5rem' }}>
          {textBlock('Recommendation', pap.recommendation)}
          {textBlock('Microscopic Description', pap.microscopicDescription)}
          {textBlock('Notes', examination.notes)}
        </div>
      </Tile>

      <Tile style={tileStyle}>
        <div style={tileTitleStyle}>Signature</div>
        <div style={gridStyle}>
          {field('Signature', getSignedTag(examination.isSigned, examination.status) ?? '—')}
          {examination.isSigned && field('Signed By', examination.signedByName || examination.signedBy || '—')}
          {examination.isSigned && field('Signed At', examination.signedAt ? formatDateTime(examination.signedAt) : '—')}
        </div>
      </Tile>
    </>
  );
}
