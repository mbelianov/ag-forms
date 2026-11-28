import { Button, InlineLoading } from '@carbon/react';
import { Printer, Email, Checkmark, Renew } from '@carbon/icons-react';
import type { PapReportController } from '../../hooks/usePapReport';

interface PapReportActionsProps {
  report: PapReportController;
  /** Admin or doctor: may email, recreate and mark as reviewed. Viewers may only print. */
  canEdit: boolean;
  status: 'draft' | 'completed' | 'reviewed';
}

/**
 * Report buttons of a PAP test (Story 6). Rendered in both action bars of the detail page;
 * the shared state lives in `usePapReport`.
 */
export default function PapReportActions({ report, canEdit, status }: PapReportActionsProps) {
  if (!report.isSigned) {
    const hint = status === 'draft' ? 'Complete and sign the test first' : 'Awaiting signature';
    return (
      <>
        <Button kind="ghost" renderIcon={Printer} disabled aria-label={`Print report — ${hint}`}>
          Print
        </Button>
        {canEdit && (
          <Button kind="ghost" renderIcon={Email} disabled aria-label={`Email report — ${hint}`}>
            Email Report
          </Button>
        )}
        <span style={{ alignSelf: 'center', color: '#525252', fontSize: '0.875rem' }}>{hint}</span>
      </>
    );
  }

  if (report.pdfMissing) {
    return canEdit ? (
      report.busy === 'recreate' ? (
        <InlineLoading description="Recreating PDF…" status="active" />
      ) : (
        <Button kind="primary" renderIcon={Renew} onClick={report.recreate}>
          Recreate PDF
        </Button>
      )
    ) : null;
  }

  return (
    <>
      {report.busy === 'print' ? (
        <InlineLoading description="Loading PDF…" status="active" />
      ) : (
        <Button
          kind="ghost"
          renderIcon={Printer}
          onClick={report.print}
          disabled={report.busy !== null}
          aria-label="Print signed report"
        >
          Print
        </Button>
      )}
      {canEdit && (
        <Button
          kind="ghost"
          renderIcon={Email}
          onClick={report.openEmail}
          disabled={report.busy !== null}
          aria-label="Email signed report as ZIP"
        >
          Email Report
        </Button>
      )}
      {report.canReview &&
        (report.busy === 'review' ? (
          <InlineLoading description="Saving…" status="active" />
        ) : (
          <Button
            kind="secondary"
            renderIcon={Checkmark}
            onClick={report.markReviewed}
            disabled={report.busy !== null}
          >
            Mark as reviewed
          </Button>
        ))}
    </>
  );
}
