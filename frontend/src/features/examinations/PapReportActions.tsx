import { Button, InlineLoading } from '@carbon/react';
import { Printer, Email, Checkmark, Renew, Undo, Pen } from '@carbon/icons-react';
import type { PapReportController } from '../../hooks/usePapReport';

interface PapReportActionsProps {
  report: PapReportController;
  /** Admin or doctor: may email, recreate and mark as reviewed. Viewers may only print. */
  canEdit: boolean;
}

/**
 * Report buttons of a PAP test (Story 6). Rendered in both action bars of the detail page;
 * the shared state lives in `usePapReport`.
 *
 * Print and Email are available in every state: an unsigned test (draft / completed) prints and
 * emails a preliminary, watermarked report; a signed test uses the stored signed PDF.
 */
export default function PapReportActions({ report, canEdit }: PapReportActionsProps) {
  const revertButton = report.canRevert ? (
    report.busy === 'revert' ? (
      <InlineLoading description="Reverting…" status="active" />
    ) : (
      <Button kind="danger--tertiary" renderIcon={Undo} onClick={report.openRevert} disabled={report.busy !== null}>
        Revert to Draft
      </Button>
    )
  ) : null;

  if (report.pdfMissing) {
    return (
      <>
        {canEdit &&
          (report.busy === 'recreate' ? (
            <InlineLoading description="Recreating PDF…" status="active" />
          ) : (
            <Button kind="primary" renderIcon={Renew} onClick={report.recreate}>
              Recreate PDF
            </Button>
          ))}
        {revertButton}
      </>
    );
  }

  const kindLabel = report.isSigned ? 'signed report' : 'preliminary unsigned report';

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
          aria-label={`Print ${kindLabel}`}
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
          aria-label={`Email ${kindLabel} as ZIP`}
        >
          Email Report
        </Button>
      )}
      {report.canSign &&
        (report.busy === 'sign' ? (
          <InlineLoading description="Signing…" status="active" />
        ) : (
          <Button kind="primary" renderIcon={Pen} onClick={report.sign} disabled={report.busy !== null}>
            Sign
          </Button>
        ))}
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
      {revertButton}
    </>
  );
}
