import { useState, useEffect, useCallback } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import {
  Breadcrumb,
  BreadcrumbItem,
  Button,
  Stack,
  Tile,
  InlineNotification,
  Modal,
  InlineLoading,
} from '@carbon/react';
import { Edit, ArrowLeft, TrashCan } from '@carbon/icons-react';
import { examinationService } from '../../services/examinationService';
import PageLoader from '../../components/PageLoader';
import ErrorMessage from '../../components/ErrorMessage';
import { getStatusTag, getSignedTag } from '../../utils/statusHelpers';
import { calcEDD } from '../../utils/calculations';
import PrintButton from '../../reports/PrintButton';
import EmailReportButton from '../../reports/EmailReportButton';
import { usePapReport } from '../../hooks/usePapReport';
import { useAuth } from '../../contexts/AuthContext';
import { useAutoNotification } from '../../utils/useAutoNotification';
import { formatDateTime, formatPlainDate } from '../../utils/formatters';
import { getExamTypeLabel } from '../../constants/examinationTypes';
import type { Examination } from '../../types';
import ExaminationSections from './ExaminationSections';
import PapExaminationDetail from './PapExaminationDetail';
import PapReportActions from './PapReportActions';
import PapRevertModal from './PapRevertModal';
import { canBulkSign, canRevert, homeRouteFor, isPapExpert } from '../../utils/papPermissions';
import PapEmailModal from './PapEmailModal';

// Sub-Task 1: Tile section title style — ALL CAPS, 0.875rem, weight 600, #161616
const tileTitleStyle: React.CSSProperties = {
  fontSize: '0.875rem',
  fontWeight: 600,
  color: '#161616',
  textTransform: 'uppercase',
  marginBottom: '1rem',
};

export default function ExaminationDetailPage() {
// DR1 audit: verified detail-page field parity and unconditional field rendering for patient, biometry,
// doppler, anatomy, ultrasound findings, comments, findings, and notes sections.

  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { user } = useAuth();
  const [examination, setExamination] = useState<Examination | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isDeleteModalOpen, setIsDeleteModalOpen] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [deleteSuccess, setDeleteSuccess] = useState(false);

  const clearDeleteSuccess = useCallback(() => setDeleteSuccess(false), []);
  useAutoNotification(deleteSuccess ? 'done' : null, clearDeleteSuccess);

  const canEdit = user?.role === 'admin' || user?.role === 'doctor';
  const isExpert = isPapExpert(user?.role);
  const isPap = examination?.examinationType === 'pap_test';
  // D10: completed/reviewed PAP tests are read-only; the expert may edit PAP drafts only (D3).
  const showEdit = (canEdit || (isExpert && isPap)) && !(isPap && examination?.status !== 'draft');
  // D1: PAP tests can be deleted by admins only.
  const canDelete = canEdit && (!isPap || user?.role === 'admin');
  // The expert has no "Exams" list; the shared PAP Tests list takes its place (D9).
  const listRoute = isExpert ? '/examinations/pap-drafts' : '/examinations';

  const loadExamination = useCallback(async () => {
    if (!id) {
      setError('Examination ID is required');
      setIsLoading(false);
      return;
    }

    setIsLoading(true);
    setError(null);
    try {
      const examinationData = await examinationService.getExamination(id);
      setExamination(examinationData);
    } catch (err) {
      console.error('[ExaminationDetail] Failed to load examination:', err);
      setError(err instanceof Error ? err.message : 'Failed to load examination');
    } finally {
      setIsLoading(false);
    }
  }, [id]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    loadExamination();
  }, [loadExamination]);

  /** Reload after a report action without replacing the page by the loader. */
  const refreshExamination = useCallback(async () => {
    if (!id) return;
    try {
      setExamination(await examinationService.getExamination(id));
    } catch (err) {
      console.error('[ExaminationDetail] Failed to refresh examination:', err);
    }
  }, [id]);

  const papReport = usePapReport(
    isPap ? examination : null,
    canEdit,
    refreshExamination,
    canRevert(user?.role, examination?.status),
    canBulkSign(user?.role)
  );

  const handleEdit = () => {
    navigate(`/examinations/${id}/edit`);
  };

  const handleDeleteClick = () => {
    setDeleteError(null);
    setIsDeleteModalOpen(true);
  };

  const handleDeleteCancel = () => {
    setIsDeleteModalOpen(false);
    setDeleteError(null);
  };

  const handleDeleteConfirm = async () => {
    if (!id) return;
    setIsDeleting(true);
    setDeleteError(null);
    try {
      await examinationService.deleteExamination(id);
      setIsDeleteModalOpen(false);
      setDeleteSuccess(true);
      setTimeout(() => navigate('/examinations'), 1200);
    } catch (err) {
      setIsDeleteModalOpen(false);
      setDeleteError(err instanceof Error ? err.message : 'Failed to delete examination');
    } finally {
      setIsDeleting(false);
    }
  };

  const handleBackToExaminations = () => {
    navigate(listRoute);
  };

  const handleBackToPatient = () => {
    if (examination) {
      navigate(`/patients/${examination.patientId}`);
    }
  };

  if (isLoading) {
    return <PageLoader description="Loading examination details..." />;
  }

  if (error || !examination) {
    return (
      <div style={{ padding: '2rem' }}>
        <ErrorMessage
          message={error || 'Examination not found'}
          onRetry={error ? loadExamination : undefined}
        />
        <Button
          kind="tertiary"
          renderIcon={ArrowLeft}
          onClick={handleBackToExaminations}
          style={{ marginTop: '1rem' }}
        >
          Back to Examinations
        </Button>
      </div>
    );
  }

  // ST-07: Derive exam type label + fetus count composite
  const fetusCount = examination.data?.fetuses?.length ?? 0;
  const examTypeLabel = getExamTypeLabel(examination.examinationType ?? 'prenatal');
  const fetusCountLabel = fetusCount > 1 ? ` - ${fetusCount} fetuses` : '';
  const compositeTypeLabel = `${examTypeLabel}${fetusCountLabel}`;

  // Derived values — sourced from stored data
  const lmp = examination.data?.pregnancyData?.lastMenstrualPeriod;
  const edd = lmp ? calcEDD(lmp) : undefined;

  // GA from Bio — read from first fetus (or all fetuses if multiple)
  const gaFromBioValues = (examination.data?.fetuses ?? [])
    .map(f => f.gaFromBiometry?.value ?? '')
    .filter(Boolean);
  const gaFromBioDisplay = gaFromBioValues.length > 0
    ? gaFromBioValues.join(' / ')
    : '—';
  const gaFromBioIsManual = (examination.data?.fetuses ?? []).some(
    f => f.gaFromBiometry?.isManual
  );

  const fieldBlock = (label: string, value: React.ReactNode, labelAdornment?: React.ReactNode) => (
    <div>
      <div style={{ fontSize: '0.875rem', color: '#525252', marginBottom: '0.25rem', display: 'flex', alignItems: 'center', gap: '3px' }}>
        <span>{label}</span>
        {labelAdornment}
      </div>
      <div style={{ fontSize: '1rem', fontWeight: 500, textAlign: 'left' }}>{value}</div>
    </div>
  );

  return (
    <div style={{ padding: '2rem', maxWidth: '1200px', margin: '0 auto' }}>
      <Breadcrumb noTrailingSlash style={{ marginBottom: '1rem' }}>
        <BreadcrumbItem href={homeRouteFor(user?.role)}>Home</BreadcrumbItem>
        <BreadcrumbItem href={listRoute}>{isExpert ? 'PAP Tests' : 'Exams'}</BreadcrumbItem>
        <BreadcrumbItem isCurrentPage>
          {examination.patientName} — {compositeTypeLabel} — {formatPlainDate(examination.examDate)}
        </BreadcrumbItem>
      </Breadcrumb>

      <Stack gap={6}>
        {deleteSuccess && (
          <InlineNotification
            kind="success"
            title="Examination deleted"
            subtitle="Redirecting…"
            lowContrast
            hideCloseButton
          />
        )}
        {deleteError && (
          <InlineNotification
            kind="error"
            title="Delete failed"
            subtitle={deleteError}
            lowContrast
            onCloseButtonClick={() => setDeleteError(null)}
          />
        )}

        {isPap && papReport.error && (
          <InlineNotification
            kind="error"
            title="Action failed"
            subtitle={papReport.error}
            lowContrast
            onCloseButtonClick={papReport.dismissError}
          />
        )}
        {isPap && papReport.info && (
          <InlineNotification
            kind="info"
            title="PDF not available"
            subtitle={papReport.info}
            lowContrast
            onCloseButtonClick={papReport.dismissInfo}
          />
        )}

        {/* Header with actions */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '1rem' }}>
          <h1>{compositeTypeLabel} Details</h1>
          <Stack orientation="horizontal" gap={4} style={{ flexWrap: 'wrap' }}>
            <Button
              kind="tertiary"
              renderIcon={ArrowLeft}
              onClick={handleBackToExaminations}
              aria-label="Back to examinations list"
            >
              All Tests
            </Button>
            <Button
              kind="secondary"
              renderIcon={ArrowLeft}
              onClick={handleBackToPatient}
              aria-label={`Back to patient ${examination.patientName}`}
            >
              Back to Patient
            </Button>
            {/* pap_test print/email use the stored signed PDF — not the client-side jspdf flow */}
            {isPap && (
              <PapReportActions report={papReport} canEdit={canEdit} />
            )}
            {!isPap && <PrintButton examination={examination} />}
            {/* TASK-021: Email report — admin/doctor only */}
            {!isPap && canEdit && <EmailReportButton examination={examination} />}
            {/* TASK-010: Edit visible only to admin/doctor */}
            {showEdit && (
              <Button
                kind="primary"
                renderIcon={Edit}
                onClick={handleEdit}
                aria-label="Edit this examination"
              >
                Edit
              </Button>
            )}
            {/* TASK-006: Delete — admin/doctor (pap_test: admin only) */}
            {canDelete && (
              <Button
                kind="danger"
                renderIcon={TrashCan}
                onClick={handleDeleteClick}
                aria-label="Delete this examination"
              >
                Delete
              </Button>
            )}
          </Stack>
        </div>

        {/* Status Bar — three-column grid: Date | MRN | Status */}
        <Tile style={{ backgroundColor: '#f4f4f4', padding: '1.5rem' }}>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(3, 1fr)',
              gap: '1rem',
              alignItems: 'start',
              ...(isPap ? { textAlign: 'left' } : {}),
            }}
          >
            {/* Cell 1: Examination Date + Type */}
            <div>
              <div style={{ fontSize: '0.875rem', color: '#525252', marginBottom: '0.5rem' }}>
                Examination Date
              </div>
              <div style={{ fontSize: '1rem', fontWeight: 600, color: '#161616' }}>
                {formatPlainDate(examination.examDate)}
              </div>
              {examination.examinationType && (
                <div style={{ fontSize: '0.875rem', color: '#525252', marginTop: '0.25rem' }}>
                  Type: {compositeTypeLabel}
                </div>
              )}
            </div>
            {/* Cell 2: MRN */}
            <div>
              <div style={{ fontSize: '0.875rem', color: '#525252', marginBottom: '0.5rem' }}>MRN</div>
              <div style={{ fontSize: '1rem', fontWeight: 600, color: '#161616' }}>
                {examination.mrn || '—'}
              </div>
            </div>
            {/* Cell 3: Status */}
            <div>
              <div style={{ fontSize: '0.875rem', color: '#525252', marginBottom: '0.5rem' }}>Status</div>
              {getStatusTag(examination.status)}
              {isPap && getSignedTag(examination.isSigned, examination.status) && (
                <span style={{ marginLeft: '0.5rem' }}>{getSignedTag(examination.isSigned, examination.status)}</span>
              )}
            </div>
          </div>
        </Tile>

        {isPap ? (
          <PapExaminationDetail examination={examination} />
        ) : (
          <>
        {/* Tile 2 — Patient Information */}
        <Tile>
          <div style={tileTitleStyle}>Patient Information</div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1.5rem' }}>
            {fieldBlock(
              'Patient Name',
              <Link
                to={`/patients/${examination.patientId}`}
                style={{ color: '#0f62fe', textDecoration: 'none' }}
                aria-label={`View patient ${examination.patientName}`}
              >
                {examination.patientName}
              </Link>
            )}
            {fieldBlock('Age at Examination', examination.patientAgeAtExam !== undefined ? `${examination.patientAgeAtExam} years` : '—')}
          </div>
        </Tile>

        {/* Tile 3 — Pregnancy Data */}
        <Tile>
          <div style={tileTitleStyle}>Pregnancy Data</div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1.5rem', textAlign: 'left' }}>
            {/* Row 1: LMP Date | GA from LMP */}
            {fieldBlock('LMP Date', lmp ? formatPlainDate(lmp) : '—')}
            {fieldBlock('GA from LMP',
              <span>
                {examination.gestationalAge || '—'}
                {examination.gestationalAgeIsManual && (
                  <span style={{ color: '#f1c21b', marginLeft: '4px' }}>(manual)</span>
                )}
              </span>
            )}
            {/* Row 2: Expected Delivery Date | GA from Bio */}
            <div style={{ backgroundColor: '#e8f1ff', padding: '0.5rem', borderRadius: '2px', textAlign: 'left' }}>
              <div style={{ fontSize: '0.875rem', color: '#525252', marginBottom: '0.25rem', textAlign: 'left' }}>
                Expected Delivery Date
              </div>
              <div style={{ fontSize: '1rem', fontWeight: 600, color: '#0f62fe', textAlign: 'left' }}>
                {edd || '—'}
              </div>
            </div>
            {fieldBlock(
              'GA from Bio',
              <span>
                {gaFromBioDisplay}
                {gaFromBioIsManual && (
                  <span style={{ color: '#f1c21b', marginLeft: '4px' }}>(manual)</span>
                )}
              </span>
            )}
            {/* Row 3: Obstetric History | Family History */}
            {fieldBlock('Obstetric History', examination.data?.pregnancyData?.obstetricHistory || '—')}
            {fieldBlock('Family History', examination.data?.pregnancyData?.familyHistory || '—')}
          </div>
        </Tile>

        {/* Ultrasound Findings, Biometry, Anatomy, Doppler sections */}
        <ExaminationSections examination={examination} />

        {/* Tile 4 — Findings */}
        <Tile>
          <div style={tileTitleStyle}>Findings</div>
          {examination.findings ? (
            <div style={{ fontSize: '1rem', whiteSpace: 'pre-wrap', lineHeight: '1.6' }}>{examination.findings}</div>
          ) : (
            <div style={{ color: '#525252', fontStyle: 'italic' }}>No findings recorded.</div>
          )}
        </Tile>

        {/* Tile 5 — Comments */}
        <Tile>
          <div style={tileTitleStyle}>Comments</div>
          <div style={{ fontSize: '1rem', whiteSpace: 'pre-wrap', lineHeight: '1.6' }}>
            {examination.data?.comments || '—'}
          </div>
        </Tile>
          </>
        )}

        {/* Tile 7 — Metadata */}
        <Tile>
          <div style={tileTitleStyle}>Metadata</div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1.5rem' }}>
            {fieldBlock('Created By', examination.createdByName || examination.createdBy)}
            {fieldBlock('Created At', formatDateTime(examination.createdAt))}
            {fieldBlock('Last Updated', examination.updatedAt ? formatDateTime(examination.updatedAt) : '—')}
          </div>
        </Tile>

        {/* Bottom action bar */}
        <Stack orientation="horizontal" gap={4}>
          <Button kind="tertiary" renderIcon={ArrowLeft} onClick={handleBackToExaminations}>
            All Tests
          </Button>
          <Button kind="secondary" renderIcon={ArrowLeft} onClick={handleBackToPatient}>
            Back to Patient
          </Button>
          {isPap && (
            <PapReportActions report={papReport} canEdit={canEdit} />
          )}
          {!isPap && <PrintButton examination={examination} />}
          {!isPap && canEdit && <EmailReportButton examination={examination} />}
          {showEdit && (
            <Button kind="primary" renderIcon={Edit} onClick={handleEdit}>
              Edit
            </Button>
          )}
          {canDelete && (
            <Button kind="danger" renderIcon={TrashCan} onClick={handleDeleteClick}>
              Delete
            </Button>
          )}
        </Stack>
      </Stack>

      {isPap && canEdit && (
        <PapEmailModal
          examination={examination}
          open={papReport.emailOpen}
          onClose={papReport.closeEmail}
          onSent={papReport.refresh}
          onPdfGone={papReport.reportPdfGone}
        />
      )}

      {isPap && <PapRevertModal examination={examination} report={papReport} />}

      {/* Delete confirmation modal */}
      <Modal
        open={isDeleteModalOpen}
        danger
        modalHeading="Delete Examination"
        primaryButtonText={isDeleting ? 'Deleting…' : 'Delete'}
        secondaryButtonText="Cancel"
        primaryButtonDisabled={isDeleting}
        onRequestSubmit={handleDeleteConfirm}
        onRequestClose={handleDeleteCancel}
        onSecondarySubmit={handleDeleteCancel}
      >
        <p>
          Are you sure you want to delete the {examTypeLabel.toLowerCase()} for{' '}
          <strong>{examination.patientName}</strong> dated{' '}
          <strong>{formatPlainDate(examination.examDate)}</strong>?
        </p>
        <p style={{ marginTop: '0.75rem' }}>This action cannot be undone.</p>
        {isDeleting && (
          <InlineLoading description="Deleting…" style={{ marginTop: '0.75rem' }} />
        )}
      </Modal>
    </div>
  );
}

// Made with Bob
