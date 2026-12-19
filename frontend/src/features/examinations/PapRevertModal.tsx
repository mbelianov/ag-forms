import { Modal, InlineLoading } from '@carbon/react';
import type { PapReportController } from '../../hooks/usePapReport';
import type { Examination } from '../../types';

interface PapRevertModalProps {
  examination: Examination;
  report: PapReportController;
}

/** Confirmation for "Revert to Draft" (CR-2, D7/D8). No reason is asked for. */
export default function PapRevertModal({ examination, report }: PapRevertModalProps) {
  const busy = report.busy === 'revert';
  return (
    <Modal
      open={report.revertOpen}
      danger
      modalHeading="Revert to Draft"
      primaryButtonText={busy ? 'Reverting…' : 'Revert'}
      secondaryButtonText="Cancel"
      primaryButtonDisabled={busy}
      onRequestSubmit={report.revert}
      onRequestClose={report.closeRevert}
      onSecondarySubmit={report.closeRevert}
    >
      <p>
        Revert the PAP test for <strong>{examination.patientName}</strong> to Draft?
      </p>
      <p style={{ marginTop: '0.75rem' }}>
        The signature and the stored PDF will be deleted. The test must be completed and signed again.
      </p>
      {examination.status === 'reviewed' && (
        <p style={{ marginTop: '0.75rem' }}>
          This test is marked as reviewed. The report may already have been emailed to the patient.
        </p>
      )}
      {busy && <InlineLoading description="Reverting…" style={{ marginTop: '0.75rem' }} />}
    </Modal>
  );
}
