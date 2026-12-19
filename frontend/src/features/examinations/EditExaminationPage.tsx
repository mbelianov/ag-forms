import { useState, useEffect, useCallback } from 'react';
import { useParams, useNavigate, useLocation } from 'react-router-dom';
import { Breadcrumb, BreadcrumbItem, InlineNotification, Button } from '@carbon/react';
import { ArrowLeft } from '@carbon/icons-react';
import ExaminationForm from './ExaminationForm';
import PapExaminationForm from './PapExaminationForm';
import { examinationService } from '../../services/examinationService';
import { patientService } from '../../services/patientService';
import PageLoader from '../../components/PageLoader';
import ErrorMessage from '../../components/ErrorMessage';
import { useAutoNotification } from '../../utils/useAutoNotification';
import { useAuth } from '../../contexts/AuthContext';
import { homeRouteFor, isPapExpert } from '../../utils/papPermissions';
import type { Examination, UpdateExaminationRequest, Patient } from '../../types';

export default function EditExaminationPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const location = useLocation();
  const { user } = useAuth();
  const isExpert = isPapExpert(user?.role);
  // The expert has no "Exams" list; the shared PAP Tests list takes its place.
  const listRoute = isExpert ? '/examinations/pap-drafts' : '/examinations';
  // Set by the PAP drafts list; only an app-internal path is honoured (no open redirect).
  const requestedReturn = (location.state as { returnTo?: unknown } | null)?.returnTo;
  const returnTo =
    typeof requestedReturn === 'string' && requestedReturn.startsWith('/') && !requestedReturn.startsWith('//')
      ? requestedReturn
      : null;
  const afterEditPath = returnTo ?? `/examinations/${id}`;
  const [examination, setExamination] = useState<Examination | null>(null);
  const [patients, setPatients] = useState<Patient[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const clearSuccess = useCallback(() => setSuccessMessage(null), []);
  useAutoNotification(successMessage, clearSuccess);

  const loadData = useCallback(async () => {
    if (!id) {
      setError('Examination ID is required');
      setIsLoading(false);
      return;
    }

    setIsLoading(true);
    setError(null);
    try {
      const [examinationData, patientsResponse] = await Promise.all([
        examinationService.getExamination(id),
        patientService.getPatients(),
      ]);
      setExamination(examinationData);
      setPatients(patientsResponse.patients);
    } catch (err) {
      console.error('[EditExamination] Failed to load data:', err);
      setError(err instanceof Error ? err.message : 'Failed to load examination');
    } finally {
      setIsLoading(false);
    }
  }, [id]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    loadData();
  }, [loadData]);

  const handleSubmit = async (data: UpdateExaminationRequest) => {
    if (!examination || !id) {
      throw new Error('Examination data not available');
    }

    if (!examination.etag) {
      throw new Error('ETag not available for optimistic concurrency');
    }

    // examinationService.updateExamination already converts 409 conflicts into a
    // decorated Error (isConcurrencyConflict=true) — no need to inspect .response here.
    const updatedExamination = await examinationService.updateExamination(
      id,
      data,
      examination.etag
    );
    setSuccessMessage(
      `Examination for ${updatedExamination.patientName} updated successfully.`
    );
    setTimeout(() => {
      navigate(afterEditPath);
    }, 1200);
  };

  const handleCancel = () => {
    navigate(afterEditPath);
  };

  const handleBack = () => {
    navigate(listRoute);
  };

  if (isLoading) {
    return <PageLoader description="Loading examination details..." />;
  }

  if (error || !examination) {
    return (
      <div style={{ padding: '2rem' }}>
        <ErrorMessage
          message={error || 'Examination not found'}
          onRetry={error ? loadData : undefined}
        />
        <Button
          kind="tertiary"
          renderIcon={ArrowLeft}
          onClick={handleBack}
          style={{ marginTop: '1rem' }}
        >
          Back to Examinations
        </Button>
      </div>
    );
  }

  return (
    <div style={{ padding: '2rem', maxWidth: '1200px', margin: '0 auto' }}>
      <Breadcrumb noTrailingSlash style={{ marginBottom: '1rem' }}>
        <BreadcrumbItem href={homeRouteFor(user?.role)}>Home</BreadcrumbItem>
        <BreadcrumbItem href={listRoute}>{isExpert ? 'PAP Tests' : 'Examinations'}</BreadcrumbItem>
        <BreadcrumbItem href={`/examinations/${id}`}>
          {examination.patientName}
        </BreadcrumbItem>
        <BreadcrumbItem isCurrentPage>Edit</BreadcrumbItem>
      </Breadcrumb>

      <h1 style={{ marginBottom: '2rem' }}>Edit Examination</h1>

      {successMessage && (
        <InlineNotification
          kind="success"
          title="Examination Updated"
          subtitle={successMessage}
          lowContrast
          style={{ marginBottom: '1.5rem' }}
        />
      )}

      {examination.examinationType === 'pap_test' ? (
        <PapExaminationForm
          examination={examination}
          patients={patients}
          onSubmit={handleSubmit}
          onCancel={handleCancel}
          onReload={loadData}
          isEdit={true}
        />
      ) : (
        <ExaminationForm
          examination={examination}
          patients={patients}
          onSubmit={handleSubmit}
          onCancel={handleCancel}
          isEdit={true}
        />
      )}
    </div>
  );
}

// Made with Bob
