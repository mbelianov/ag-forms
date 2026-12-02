/**
 * BulkSignReviewModal.tsx — review step of "Sign completed" (CR-1 / Story 5 AC2).
 *
 * Lists the PAP tests that would be signed. Each row has an include/exclude checkbox (all included
 * by default) and a clickable MRN that shows the unsigned preview PDF. The PDF is shown in the same
 * modal (list view ⇄ PDF view): Carbon modals must not be nested. Selection is local to the dialog
 * and is not persisted; excluded tests stay `completed` and unsigned.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Button,
  Checkbox,
  InlineLoading,
  InlineNotification,
  Modal,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@carbon/react';
import { examinationService } from '../../services/examinationService';
import { formatDateShort } from '../../utils/formatters';
import type { Examination } from '../../types';

interface BulkSignReviewModalProps {
  open: boolean;
  /** Pending (completed, unsigned) tests, already sorted. */
  exams: Examination[];
  /** examinationIds the specialist has excluded from signing. */
  excluded: ReadonlySet<string>;
  signerName: string;
  /** The final list is being re-read before the run starts. */
  isPreparing: boolean;
  onToggle: (examinationId: string) => void;
  onToggleAll: (include: boolean) => void;
  onSign: () => void;
  onClose: () => void;
}

interface PdfView {
  exam: Examination;
  status: 'loading' | 'ready' | 'error';
  url?: string;
  error?: string;
}

const dateLabel = (examDate: string) =>
  formatDateShort(examDate.includes('T') ? examDate : `${examDate}T00:00:00`);

export default function BulkSignReviewModal({
  open,
  exams,
  excluded,
  signerName,
  isPreparing,
  onToggle,
  onToggleAll,
  onSign,
  onClose,
}: BulkSignReviewModalProps) {
  const [pdf, setPdf] = useState<PdfView | null>(null);
  const urlRef = useRef<string | null>(null);
  const requestRef = useRef(0);

  const releaseUrl = useCallback(() => {
    if (urlRef.current) {
      URL.revokeObjectURL(urlRef.current);
      urlRef.current = null;
    }
  }, []);

  const backToList = useCallback(() => {
    requestRef.current += 1; // ignore a response that is still on its way
    releaseUrl();
    setPdf(null);
  }, [releaseUrl]);

  const close = useCallback(() => {
    backToList();
    onClose();
  }, [backToList, onClose]);

  // Never leak a blob URL, whatever closes the dialog (including unmount).
  useEffect(() => releaseUrl, [releaseUrl]);
  useEffect(() => {
    if (!open) {
      requestRef.current += 1;
      releaseUrl();
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setPdf(null);
    }
  }, [open, releaseUrl]);

  const viewPdf = useCallback(
    async (exam: Examination) => {
      const requestId = ++requestRef.current;
      releaseUrl();
      setPdf({ exam, status: 'loading' });
      try {
        const blob = await examinationService.getPapPdfPreview(exam.examinationId);
        if (requestId !== requestRef.current) return;
        const url = URL.createObjectURL(new Blob([blob], { type: 'application/pdf' }));
        urlRef.current = url;
        setPdf({ exam, status: 'ready', url });
      } catch (err) {
        if (requestId !== requestRef.current) return;
        setPdf({
          exam,
          status: 'error',
          error: err instanceof Error ? err.message : 'Failed to load the PDF preview',
        });
      }
    },
    [releaseUrl]
  );

  const openInNewTab = () => {
    if (pdf?.url) window.open(pdf.url, '_blank', 'noopener');
  };

  const selectedCount = exams.filter((e) => !excluded.has(e.examinationId)).length;
  const allIncluded = exams.length > 0 && selectedCount === exams.length;
  const someIncluded = selectedCount > 0 && !allIncluded;

  if (pdf) {
    return (
      <Modal
        open={open}
        size="lg"
        modalHeading={`PAP test ${pdf.exam.mrn} — preliminary PDF`}
        primaryButtonText="Back to list"
        secondaryButtonText="Open in new tab"
        // Carbon cannot disable only the secondary button; with no URL the click is a no-op.
        onRequestSubmit={backToList}
        onSecondarySubmit={openInNewTab}
        onRequestClose={close}
      >
        {pdf.status === 'loading' && <InlineLoading description="Loading PDF…" />}
        {pdf.status === 'error' && (
          <InlineNotification
            kind="error"
            title="Could not load the PDF"
            subtitle={pdf.error}
            hideCloseButton
            lowContrast
          />
        )}
        {pdf.status === 'ready' && pdf.url && (
          <iframe
            title={`Preliminary PDF of PAP test ${pdf.exam.mrn}`}
            src={pdf.url}
            style={{ width: '100%', height: '65vh', border: '1px solid #e0e0e0' }}
          />
        )}
      </Modal>
    );
  }

  return (
    <Modal
      open={open}
      size="lg"
      modalHeading="Sign completed PAP tests"
      primaryButtonText={isPreparing ? 'Preparing…' : `Sign (${selectedCount})`}
      secondaryButtonText="Cancel"
      primaryButtonDisabled={isPreparing || selectedCount === 0}
      onRequestSubmit={onSign}
      onRequestClose={close}
      onSecondarySubmit={close}
    >
      <p style={{ marginBottom: '1rem', textAlign: 'left' }}>
        <strong>{selectedCount}</strong> of <strong>{exams.length}</strong> completed PAP{' '}
        {exams.length === 1 ? 'report' : 'reports'} will be signed in the name of{' '}
        <strong>{signerName}</strong>. Untick a test to leave it unsigned, or select its MRN to
        review the preliminary PDF. You can keep working while signing runs.
      </p>
      <div style={{ maxHeight: '50vh', overflowY: 'auto' }}>
        <Table size="md" aria-label="PAP tests to sign">
          <TableHead>
            <TableRow>
              <TableHeader style={{ width: '3rem' }}>
                <Checkbox
                  id="bulk-sign-select-all"
                  labelText="Include all tests"
                  hideLabel
                  checked={allIncluded}
                  indeterminate={someIncluded}
                  onChange={(_, { checked }) => onToggleAll(checked)}
                />
              </TableHeader>
              <TableHeader>MRN</TableHeader>
              <TableHeader>Patient</TableHeader>
              <TableHeader>Collection date</TableHeader>
            </TableRow>
          </TableHead>
          <TableBody>
            {exams.map((exam) => (
              <TableRow key={exam.examinationId}>
                <TableCell>
                  <Checkbox
                    id={`bulk-sign-include-${exam.examinationId}`}
                    labelText={`Include ${exam.mrn}`}
                    hideLabel
                    checked={!excluded.has(exam.examinationId)}
                    onChange={() => onToggle(exam.examinationId)}
                  />
                </TableCell>
                <TableCell>
                  <Button
                    kind="ghost"
                    size="sm"
                    onClick={() => void viewPdf(exam)}
                    aria-label={`View PDF ${exam.mrn}`}
                  >
                    {exam.mrn}
                  </Button>
                </TableCell>
                <TableCell>{exam.patientName}</TableCell>
                <TableCell>{dateLabel(exam.examDate)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      {isPreparing && <InlineLoading description="Loading pending tests…" style={{ marginTop: '0.75rem' }} />}
    </Modal>
  );
}
