// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { EmailProviderSettings, Examination } from '../../types';

const patientServiceMock = vi.hoisted(() => ({ getPatient: vi.fn() }));
const providerServiceMock = vi.hoisted(() => ({ getProvider: vi.fn() }));
const examinationServiceMock = vi.hoisted(() => ({
  emailReportZip: vi.fn(),
  getPapPdf: vi.fn(),
  getPapPdfPreview: vi.fn(),
  recreatePapPdf: vi.fn(),
  markPapReviewed: vi.fn(),
  signExamination: vi.fn(),
  revertPapToDraft: vi.fn(),
}));

vi.mock('../../services/patientService', () => ({ patientService: patientServiceMock }));
vi.mock('../../services/emailProviderService', () => ({ emailProviderService: providerServiceMock }));
vi.mock('../../services/examinationService', () => ({ examinationService: examinationServiceMock }));

import PapEmailModal from './PapEmailModal';
import PapReportActions from './PapReportActions';
import PapRevertModal from './PapRevertModal';
import { usePapReport } from '../../hooks/usePapReport';

// jsdom has no ResizeObserver, which Carbon's Modal/TextArea use.
vi.stubGlobal(
  'ResizeObserver',
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
);

const configuredProvider: EmailProviderSettings = {
  configured: true,
  provider: 'google',
  from_email: 'dr.ivanova@gmail.com',
  from_name: 'Dr. Maria Ivanova',
};

function makeExam(overrides: Partial<Examination> = {}): Examination {
  return {
    examinationId: 'exam-1',
    mrn: 'MRN-IVAN-2026-000001',
    patientId: 'patient-1',
    patientName: 'Ivana Petrova',
    examDate: '2026-11-07',
    status: 'completed',
    examinationType: 'pap_test',
    isSigned: true,
    pdfBlobName: 'pap/exam-1.pdf',
    createdBy: 'u1',
    createdAt: '2026-11-07T10:00:00Z',
    isDeleted: false,
    etag: 'etag-1',
    ...overrides,
  };
}

const gone = () => new Error('PDF no longer available', { cause: { response: { status: 410 } } });

// ── Email modal ────────────────────────────────────────────────────────────

function renderModal(props: Partial<Parameters<typeof PapEmailModal>[0]> = {}) {
  const onClose = vi.fn();
  const onSent = vi.fn();
  const onPdfGone = vi.fn();
  render(
    <MemoryRouter>
      <PapEmailModal
        examination={makeExam()}
        open
        onClose={onClose}
        onSent={onSent}
        onPdfGone={onPdfGone}
        {...props}
      />
    </MemoryRouter>
  );
  return { onClose, onSent, onPdfGone };
}

const send = () => screen.getByRole('button', { name: 'Confirm and send' }) as HTMLButtonElement;
const passwordInput = () => screen.getByLabelText('ZIP password') as HTMLInputElement;

async function ready() {
  await waitFor(() => expect(screen.getByLabelText('Recipient Email')).toBeTruthy());
}

describe('PapEmailModal', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    patientServiceMock.getPatient.mockResolvedValue({
      patientId: 'patient-1',
      email: 'patient@example.com',
      birthDate: '1985-03-07',
    });
    providerServiceMock.getProvider.mockResolvedValue(configuredProvider);
    examinationServiceMock.emailReportZip.mockResolvedValue({
      message: 'accepted',
      recipient_email: 'patient@example.com',
      delivery_status: 'accepted',
      recipient_overridden: false,
      zip_encrypted: true,
    });
  });

  afterEach(() => cleanup());

  it('prefills recipient, subject, and the DDMMYYYY password with protection on', async () => {
    renderModal();
    await ready();
    expect((screen.getByLabelText('Recipient Email') as HTMLInputElement).value).toBe('patient@example.com');
    expect((screen.getByLabelText('Subject') as HTMLInputElement).value).toBe(
      'Laboratory Results \u2013 PAP Test'
    );
    expect(passwordInput().value).toBe('07031985');
    expect(send().disabled).toBe(false);
  });

  it('sends real booleans and the password, without a recipient override', async () => {
    renderModal();
    await ready();
    fireEvent.change(screen.getByLabelText(/Treatment plan/), { target: { value: 'Repeat in 12 months' } });
    fireEvent.click(send());
    await waitFor(() => expect(examinationServiceMock.emailReportZip).toHaveBeenCalledTimes(1));
    const [id, body] = examinationServiceMock.emailReportZip.mock.calls[0];
    expect(id).toBe('exam-1');
    expect(body.encrypt_zip).toBe(true);
    expect(body.zip_password).toBe('07031985');
    expect(body.message).toBe('Repeat in 12 months');
    expect('recipient_email' in body).toBe(false);
  });

  it('blocks sending while the password is shorter than 8 characters', async () => {
    renderModal();
    await ready();
    fireEvent.change(passwordInput(), { target: { value: '1234567' } });
    expect(send().disabled).toBe(true);
    fireEvent.change(passwordInput(), { target: { value: '12345678' } });
    expect(send().disabled).toBe(false);
  });

  it('turning protection off hides the password and requires explicit confirmation', async () => {
    renderModal();
    await ready();
    fireEvent.click(screen.getByRole('switch'));
    expect(screen.queryByLabelText('ZIP password')).toBeNull();
    expect(send().disabled).toBe(true);

    fireEvent.click(screen.getByLabelText('I confirm the report will be sent unprotected'));
    expect(send().disabled).toBe(false);
    fireEvent.click(send());

    await waitFor(() => expect(examinationServiceMock.emailReportZip).toHaveBeenCalledTimes(1));
    const body = examinationServiceMock.emailReportZip.mock.calls[0][1];
    expect(body.encrypt_zip).toBe(false);
    expect('zip_password' in body).toBe(false);
  });

  it('warns about a missing patient email and requires a recipient', async () => {
    patientServiceMock.getPatient.mockResolvedValue({ patientId: 'patient-1', birthDate: '1985-03-07' });
    renderModal();
    await ready();
    expect(screen.getByText('No patient email')).toBeTruthy();
    expect(send().disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Recipient Email'), { target: { value: 'x@example.com' } });
    expect(send().disabled).toBe(false);
    fireEvent.click(send());
    await waitFor(() => expect(examinationServiceMock.emailReportZip).toHaveBeenCalled());
    expect(examinationServiceMock.emailReportZip.mock.calls[0][1].recipient_email).toBe('x@example.com');
  });

  it('shows the settings link when the provider is not configured', async () => {
    providerServiceMock.getProvider.mockResolvedValue({ configured: false });
    renderModal();
    await waitFor(() => expect(screen.getByText('Go to Email Settings')).toBeTruthy());
    expect(send().disabled).toBe(true);
  });

  it('reports a 410 to the parent instead of showing a generic error', async () => {
    examinationServiceMock.emailReportZip.mockRejectedValue(gone());
    const { onPdfGone } = renderModal();
    await ready();
    fireEvent.click(send());
    await waitFor(() => expect(onPdfGone).toHaveBeenCalledTimes(1));
  });

  it('shows a preliminary-report note and no extra confirmation for an unsigned test (CR-1)', async () => {
    renderModal({ examination: makeExam({ isSigned: false, pdfBlobName: undefined, status: 'completed' }) });
    await ready();
    expect(screen.getByText('Preliminary report')).toBeTruthy();
    expect(screen.queryByLabelText(/unsigned|preliminary/i)).toBeNull();
    expect(send().disabled).toBe(false);
    fireEvent.click(send());
    await waitFor(() => expect(examinationServiceMock.emailReportZip).toHaveBeenCalledTimes(1));
    expect(examinationServiceMock.emailReportZip.mock.calls[0][0]).toBe('exam-1');
  });

  it('does not show the preliminary-report note for a signed test', async () => {
    renderModal();
    await ready();
    expect(screen.queryByText('Preliminary report')).toBeNull();
  });

  it('notifies the parent after the user closes a successful send', async () => {
    const { onSent, onClose } = renderModal();
    await ready();
    fireEvent.click(send());
    await waitFor(() => expect(screen.getByText('Report accepted')).toBeTruthy());
    fireEvent.click(screen.getByText('Close', { selector: 'button.cds--btn--secondary' }));
    expect(onClose).toHaveBeenCalled();
    expect(onSent).toHaveBeenCalledTimes(1);
  });
});

// ── Report actions + hook ──────────────────────────────────────────────────

function Harness({
  exam,
  canEdit = true,
  canRevert = false,
  canSign = false,
  onChanged = vi.fn(),
}: {
  exam: Examination;
  canEdit?: boolean;
  canRevert?: boolean;
  canSign?: boolean;
  onChanged?: () => void;
}) {
  const report = usePapReport(exam, canEdit, onChanged, canRevert, canSign);
  return (
    <>
      <PapReportActions report={report} canEdit={canEdit} />
      <PapRevertModal examination={exam} report={report} />
      {report.error && <div role="alert">{report.error}</div>}
      {report.info && <div data-testid="info">{report.info}</div>}
    </>
  );
}

describe('PapReportActions', () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => cleanup());

  it.each(['draft', 'completed'] as const)(
    'enables Print and Email for an unsigned %s test and hides signed-only actions (CR-1)',
    (status) => {
      render(<Harness exam={makeExam({ isSigned: false, pdfBlobName: undefined, status })} />);
      const print = screen.getByRole('button', { name: 'Print preliminary unsigned report' }) as HTMLButtonElement;
      const email = screen.getByRole('button', {
        name: 'Email preliminary unsigned report as ZIP',
      }) as HTMLButtonElement;
      expect(print.disabled).toBe(false);
      expect(email.disabled).toBe(false);
      expect(screen.queryByText('Awaiting signature')).toBeNull();
      expect(screen.queryByText('Mark as reviewed')).toBeNull();
      expect(screen.queryByRole('button', { name: 'Recreate PDF' })).toBeNull();
    }
  );

  it('lets viewers print (not email) an unsigned test', () => {
    render(<Harness exam={makeExam({ isSigned: false, pdfBlobName: undefined })} canEdit={false} />);
    expect(screen.getByRole('button', { name: 'Print preliminary unsigned report' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Email/ })).toBeNull();
  });

  it('prints an unsigned test through the preview endpoint, not the stored PDF', async () => {
    examinationServiceMock.getPapPdfPreview.mockResolvedValue(new Blob(['%PDF-1.4'], { type: 'application/pdf' }));
    const fakeWin = { addEventListener: vi.fn(), print: vi.fn() };
    const open = vi.spyOn(window, 'open').mockReturnValue(fakeWin as unknown as Window);
    URL.createObjectURL = vi.fn(() => 'blob:preview');
    URL.revokeObjectURL = vi.fn();
    render(<Harness exam={makeExam({ isSigned: false, pdfBlobName: undefined })} />);
    fireEvent.click(screen.getByRole('button', { name: 'Print preliminary unsigned report' }));
    await waitFor(() => expect(open).toHaveBeenCalledWith('blob:preview', '_blank'));
    expect(examinationServiceMock.getPapPdfPreview).toHaveBeenCalledWith('exam-1');
    expect(examinationServiceMock.getPapPdf).not.toHaveBeenCalled();
    open.mockRestore();
  });

  it('prints a signed test through the stored PDF, not the preview', async () => {
    examinationServiceMock.getPapPdf.mockResolvedValue(new Blob(['%PDF-1.4'], { type: 'application/pdf' }));
    const fakeWin = { addEventListener: vi.fn(), print: vi.fn() };
    const open = vi.spyOn(window, 'open').mockReturnValue(fakeWin as unknown as Window);
    URL.createObjectURL = vi.fn(() => 'blob:signed');
    URL.revokeObjectURL = vi.fn();
    render(<Harness exam={makeExam()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Print signed report' }));
    await waitFor(() => expect(open).toHaveBeenCalledWith('blob:signed', '_blank'));
    expect(examinationServiceMock.getPapPdf).toHaveBeenCalledWith('exam-1');
    expect(examinationServiceMock.getPapPdfPreview).not.toHaveBeenCalled();
    open.mockRestore();
  });

  it('offers Print, Email and Mark as reviewed for a signed test with a stored PDF', () => {
    render(<Harness exam={makeExam()} />);
    expect(screen.getByRole('button', { name: 'Print signed report' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Email signed report as ZIP' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Mark as reviewed' })).toBeTruthy();
  });

  it('does not offer Mark as reviewed for an already reviewed test', () => {
    render(<Harness exam={makeExam({ status: 'reviewed' })} />);
    expect(screen.queryByRole('button', { name: 'Mark as reviewed' })).toBeNull();
  });

  it('lets viewers print only', () => {
    render(<Harness exam={makeExam()} canEdit={false} />);
    expect(screen.getByRole('button', { name: 'Print signed report' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Email signed report as ZIP' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Mark as reviewed' })).toBeNull();
  });

  it('offers Recreate PDF instead when the server already cleared the blob reference', () => {
    render(<Harness exam={makeExam({ pdfBlobName: undefined })} />);
    expect(screen.getByRole('button', { name: 'Recreate PDF' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Print signed report' })).toBeNull();
  });

  it('switches to Recreate PDF with an info message when printing hits a 410', async () => {
    examinationServiceMock.getPapPdf.mockRejectedValue(gone());
    render(<Harness exam={makeExam()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Print signed report' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Recreate PDF' })).toBeTruthy());
    expect(screen.getByTestId('info').textContent).toContain('no longer available');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('recreates the PDF through the service', async () => {
    examinationServiceMock.recreatePapPdf.mockResolvedValue(undefined);
    render(<Harness exam={makeExam({ pdfBlobName: undefined })} />);
    fireEvent.click(screen.getByRole('button', { name: 'Recreate PDF' }));
    await waitFor(() => expect(examinationServiceMock.recreatePapPdf).toHaveBeenCalledWith('exam-1'));
  });

  describe('Sign', () => {
    const unsignedCompleted = () => makeExam({ isSigned: false, pdfBlobName: undefined, status: 'completed' });

    it('is offered for an unsigned completed test when the role may sign, even without email rights', () => {
      render(<Harness exam={unsignedCompleted()} canEdit={false} canSign />);
      expect(screen.getByRole('button', { name: 'Sign' })).toBeTruthy();
    });

    it('is not offered when the role may not sign', () => {
      render(<Harness exam={unsignedCompleted()} />);
      expect(screen.queryByRole('button', { name: 'Sign' })).toBeNull();
    });

    it.each(['draft', 'reviewed'] as const)('is not offered for a %s test', (status) => {
      render(<Harness exam={makeExam({ isSigned: false, pdfBlobName: undefined, status })} canSign />);
      expect(screen.queryByRole('button', { name: 'Sign' })).toBeNull();
    });

    it('is not offered for an already signed test', () => {
      render(<Harness exam={makeExam()} canSign />);
      expect(screen.queryByRole('button', { name: 'Sign' })).toBeNull();
    });

    it('signs through the service and reloads the test', async () => {
      examinationServiceMock.signExamination.mockResolvedValue({ isSigned: true, examinationId: 'exam-1' });
      const onChanged = vi.fn();
      render(<Harness exam={unsignedCompleted()} canSign onChanged={onChanged} />);
      fireEvent.click(screen.getByRole('button', { name: 'Sign' }));
      await waitFor(() => expect(examinationServiceMock.signExamination).toHaveBeenCalledWith('exam-1'));
      await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(1));
    });

    it('shows a failure as an error without reloading', async () => {
      examinationServiceMock.signExamination.mockRejectedValue(
        new Error('Signing service unavailable', { cause: { response: { status: 502 } } })
      );
      const onChanged = vi.fn();
      render(<Harness exam={unsignedCompleted()} canSign onChanged={onChanged} />);
      fireEvent.click(screen.getByRole('button', { name: 'Sign' }));
      await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('Signing service unavailable'));
      expect(onChanged).not.toHaveBeenCalled();
    });

    it('shows a concurrent-sign conflict as an error and reloads the latest version', async () => {
      examinationServiceMock.signExamination.mockRejectedValue(
        new Error('signed concurrently', { cause: { response: { status: 409 } } })
      );
      const onChanged = vi.fn();
      render(<Harness exam={unsignedCompleted()} canSign onChanged={onChanged} />);
      fireEvent.click(screen.getByRole('button', { name: 'Sign' }));
      await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('signed concurrently'));
      expect(onChanged).toHaveBeenCalledTimes(1);
    });
  });

  describe('Revert to Draft (CR-2)', () => {
    it('is not offered unless the role allows it', () => {
      render(<Harness exam={makeExam()} />);
      expect(screen.queryByRole('button', { name: 'Revert to Draft' })).toBeNull();
    });

    it('is not offered for a draft even if the role allows it', () => {
      render(<Harness exam={makeExam({ status: 'draft', isSigned: false, pdfBlobName: undefined })} canRevert />);
      expect(screen.queryByRole('button', { name: 'Revert to Draft' })).toBeNull();
    });

    it('is offered without Email/Recreate for a role that may only print and revert', () => {
      render(<Harness exam={makeExam()} canEdit={false} canRevert />);
      expect(screen.getByRole('button', { name: 'Revert to Draft' })).toBeTruthy();
      expect(screen.queryByRole('button', { name: /Email/ })).toBeNull();
      expect(screen.queryByRole('button', { name: 'Mark as reviewed' })).toBeNull();
    });

    it('is also offered when the stored PDF is missing', () => {
      render(<Harness exam={makeExam({ pdfBlobName: undefined })} canEdit={false} canRevert />);
      expect(screen.getByRole('button', { name: 'Revert to Draft' })).toBeTruthy();
      expect(screen.queryByRole('button', { name: 'Recreate PDF' })).toBeNull();
    });

    it('asks for confirmation, warns about the PDF and reverts through the service', async () => {
      examinationServiceMock.revertPapToDraft.mockResolvedValue(undefined);
      const exam = makeExam();
      const onChanged = vi.fn();
      render(<Harness exam={exam} canRevert onChanged={onChanged} />);
      fireEvent.click(screen.getByRole('button', { name: 'Revert to Draft' }));
      expect(screen.getByText(/signature and the stored PDF will be deleted/)).toBeTruthy();
      expect(screen.queryByText(/may already have been emailed/)).toBeNull();
      expect(examinationServiceMock.revertPapToDraft).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole('button', { name: 'Revert' }));
      await waitFor(() => expect(examinationServiceMock.revertPapToDraft).toHaveBeenCalledWith(exam));
      await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(1));
    });

    it('warns that a reviewed test may already have been emailed', () => {
      render(<Harness exam={makeExam({ status: 'reviewed' })} canRevert />);
      fireEvent.click(screen.getByRole('button', { name: 'Revert to Draft' }));
      expect(screen.getByText(/may already have been emailed/)).toBeTruthy();
    });

    it('shows a conflict as an error and reloads the latest version', async () => {
      examinationServiceMock.revertPapToDraft.mockRejectedValue(
        Object.assign(new Error('modified by another user'), { isConcurrencyConflict: true })
      );
      const onChanged = vi.fn();
      render(<Harness exam={makeExam()} canRevert onChanged={onChanged} />);
      fireEvent.click(screen.getByRole('button', { name: 'Revert to Draft' }));
      fireEvent.click(screen.getByRole('button', { name: 'Revert' }));
      await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('modified by another user'));
      expect(onChanged).toHaveBeenCalledTimes(1);
    });
  });

  it('marks the test as reviewed and shows conflicts as errors', async () => {
    const exam = makeExam();
    examinationServiceMock.markPapReviewed.mockRejectedValue(
      Object.assign(new Error('modified by another user'), { isConcurrencyConflict: true })
    );
    render(<Harness exam={exam} />);
    fireEvent.click(screen.getByRole('button', { name: 'Mark as reviewed' }));
    await waitFor(() => expect(examinationServiceMock.markPapReviewed).toHaveBeenCalledWith(exam));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('modified by another user'));
  });
});
