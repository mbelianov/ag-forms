import { useCallback, useEffect, useRef, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import {
  Checkbox,
  InlineLoading,
  InlineNotification,
  Modal,
  Stack,
  TextArea,
  TextInput,
  Toggle,
} from '@carbon/react';
import type { EmailProviderSettings, Examination } from '../../types';
import { examinationService } from '../../services/examinationService';
import { patientService } from '../../services/patientService';
import { emailProviderService } from '../../services/emailProviderService';
import { EMAIL_ERROR_MESSAGES, getEmailErrorCode, getEmailErrorMessage } from '../../utils/emailErrors';
import { useAutoNotification } from '../../utils/useAutoNotification';
import {
  MAX_MESSAGE_LENGTH,
  MAX_SUBJECT_LENGTH,
  PAP_DEFAULT_SUBJECT,
  SINGLE_EMAIL_PATTERN,
  buildZipEmailRequest,
  defaultZipPassword,
  isPdfGoneError,
  validateZipPassword,
} from '../../utils/papReport';

interface PapEmailModalProps {
  examination: Examination;
  open: boolean;
  onClose: () => void;
  /** The server accepted the email (it also set the status to 'reviewed'): reload the examination. */
  onSent: () => void;
  /** The server answered 410: the stored PDF is gone. */
  onPdfGone: () => void;
}

/**
 * Email modal of a PAP test (Story 6, criterion 4). Sends the report as a ZIP through
 * POST /v1/examinations/{id}/email-report-zip; the client never uploads a PDF. A signed test
 * sends the stored signed PDF; an unsigned one (CR-1) sends a preliminary, watermarked PDF that
 * the server renders on demand — the modal only shows an info note, there is no confirmation.
 */
export default function PapEmailModal({
  examination,
  open,
  onClose,
  onSent,
  onPdfGone,
}: PapEmailModalProps) {
  const [isLoading, setIsLoading] = useState(false);
  const [provider, setProvider] = useState<EmailProviderSettings | null>(null);
  const [profileEmail, setProfileEmail] = useState('');
  const [recipient, setRecipient] = useState('');
  const [recipientTouched, setRecipientTouched] = useState(false);
  const [subject, setSubject] = useState(PAP_DEFAULT_SUBJECT);
  const [message, setMessage] = useState('');
  const [encryptZip, setEncryptZip] = useState(true);
  const [zipPassword, setZipPassword] = useState('');
  const [confirmUnprotected, setConfirmUnprotected] = useState(false);
  const [isSending, setIsSending] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [sendError, setSendError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const openCounter = useRef(0);
  const sentRef = useRef(false);

  const finish = useCallback(() => {
    const wasSent = sentRef.current;
    sentRef.current = false;
    setSuccessMessage(null);
    onClose();
    if (wasSent) onSent();
  }, [onClose, onSent]);
  useAutoNotification(successMessage, finish);

  useEffect(() => {
    if (!open) return;
    const openId = ++openCounter.current;
    sentRef.current = false;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setIsLoading(true);
    setLoadError(null);
    setSendError(null);
    setSuccessMessage(null);
    setRecipientTouched(false);
    setProvider(null);
    setProfileEmail('');
    setRecipient('');
    setSubject(PAP_DEFAULT_SUBJECT);
    setMessage('');
    setEncryptZip(true);
    setZipPassword('');
    setConfirmUnprotected(false);

    void (async () => {
      const [patientResult, providerResult] = await Promise.allSettled([
        patientService.getPatient(examination.patientId),
        emailProviderService.getProvider(),
      ]);
      if (openId !== openCounter.current) return; // closed or reopened meanwhile

      if (patientResult.status === 'fulfilled') {
        const email = patientResult.value.email?.trim() ?? '';
        setProfileEmail(email);
        setRecipient(email);
        setZipPassword(defaultZipPassword(patientResult.value.birthDate));
      } else {
        setLoadError(getEmailErrorMessage(patientResult.reason, 'Failed to load the patient'));
      }
      if (providerResult.status === 'fulfilled') {
        setProvider(providerResult.value);
      } else {
        setLoadError(getEmailErrorMessage(providerResult.reason, 'Failed to load email settings'));
      }
      setIsLoading(false);
    })();
  }, [open, examination.patientId]);

  const trimmedRecipient = recipient.trim();
  const recipientValid = SINGLE_EMAIL_PATTERN.test(trimmedRecipient);
  const recipientError =
    recipientTouched && !recipientValid
      ? trimmedRecipient
        ? 'Please enter a single, valid email address'
        : 'Recipient email is required'
      : '';
  const isUnsigned = examination.isSigned !== true;
  const isNotConfigured = provider !== null && !provider.configured;
  const isDifferentFromProfile =
    !!profileEmail && recipientValid && trimmedRecipient.toLowerCase() !== profileEmail.toLowerCase();
  const passwordError = encryptZip ? validateZipPassword(zipPassword) : '';
  const protectionOk = encryptZip ? !passwordError : confirmUnprotected;
  const canSend =
    !isLoading &&
    provider?.configured === true &&
    recipientValid &&
    protectionOk &&
    !isSending &&
    !successMessage;

  const handleToggle = (checked: boolean) => {
    setEncryptZip(checked);
    setConfirmUnprotected(false);
  };

  const handleClose = () => {
    if (isSending) return;
    finish();
  };

  const handleSend = async () => {
    if (!canSend) return;
    setIsSending(true);
    setSendError(null);
    try {
      const result = await examinationService.emailReportZip(
        examination.examinationId,
        buildZipEmailRequest({
          recipient,
          profileEmail,
          subject,
          message,
          encryptZip,
          zipPassword,
        })
      );
      sentRef.current = true;
      setSuccessMessage(`Report accepted for delivery to ${result?.recipient_email || trimmedRecipient}`);
    } catch (err) {
      if (isPdfGoneError(err)) {
        onPdfGone();
        return;
      }
      if (getEmailErrorCode(err) === 'EMAIL_PROVIDER_NOT_CONFIGURED') {
        setProvider({ configured: false });
      }
      setSendError(getEmailErrorMessage(err, 'Failed to send report'));
    } finally {
      setIsSending(false);
    }
  };

  return (
    <Modal
      open={open}
      modalHeading="Email Report"
      primaryButtonText="Confirm and send"
      secondaryButtonText={successMessage ? 'Close' : 'Cancel'}
      primaryButtonDisabled={!canSend}
      onRequestSubmit={handleSend}
      onRequestClose={handleClose}
      onSecondarySubmit={handleClose}
      preventCloseOnClickOutside
    >
      {isUnsigned && (
        <InlineNotification
          kind="info"
          title="Preliminary report"
          subtitle="This test is not signed yet. The patient will receive a preliminary, unsigned report, and the test status will not change."
          hideCloseButton
          lowContrast
          style={{ marginBottom: '1rem' }}
        />
      )}
      {successMessage && (
        <InlineNotification
          kind="success"
          title="Report accepted"
          subtitle={successMessage}
          lowContrast
          hideCloseButton
          style={{ marginBottom: '1rem' }}
        />
      )}
      {sendError && (
        <InlineNotification
          kind="error"
          title="Failed to send"
          subtitle={sendError}
          onCloseButtonClick={() => setSendError(null)}
          lowContrast
          style={{ marginBottom: '1rem' }}
        />
      )}
      {loadError && (
        <InlineNotification
          kind="error"
          title="Could not load data"
          subtitle={loadError}
          onCloseButtonClick={() => setLoadError(null)}
          lowContrast
          style={{ marginBottom: '1rem' }}
        />
      )}

      {isLoading && <InlineLoading description="Loading…" />}

      {isNotConfigured && (
        <>
          <InlineNotification
            kind="warning"
            title="Email provider not configured"
            subtitle={EMAIL_ERROR_MESSAGES.EMAIL_PROVIDER_NOT_CONFIGURED}
            hideCloseButton
            lowContrast
            style={{ marginBottom: '0.5rem' }}
          />
          {/* Carbon notifications must not contain interactive children, so the link sits below. */}
          <RouterLink to="/email-settings">Go to Email Settings</RouterLink>
        </>
      )}

      {!isLoading && provider?.configured && (
        <Stack gap={5} style={{ marginTop: '1rem' }}>
          {!profileEmail && !loadError && (
            <InlineNotification
              kind="warning"
              title="No patient email"
              subtitle="Patient has no email in the profile — enter the recipient address"
              hideCloseButton
              lowContrast
            />
          )}

          <p>
            From: {provider.from_name ? `${provider.from_name} <${provider.from_email}>` : provider.from_email}
          </p>

          <TextInput
            id="papRecipientEmail"
            labelText="Recipient Email"
            placeholder="patient@example.com"
            value={recipient}
            onChange={(e) => setRecipient(e.target.value)}
            onBlur={() => setRecipientTouched(true)}
            invalid={!!recipientError}
            invalidText={recipientError}
            type="email"
            disabled={isSending}
          />
          {isDifferentFromProfile && (
            <InlineNotification
              kind="info"
              title="Different recipient"
              subtitle="Different from the patient's email in the profile — this will be recorded in the audit log"
              hideCloseButton
              lowContrast
            />
          )}
          <TextInput
            id="papEmailSubject"
            labelText="Subject"
            value={subject}
            maxLength={MAX_SUBJECT_LENGTH}
            onChange={(e) => setSubject(e.target.value)}
            disabled={isSending}
          />
          <TextArea
            id="papEmailMessage"
            labelText="Treatment plan / message"
            helperText="Used only in the email body; it is not stored."
            rows={4}
            value={message}
            enableCounter
            maxCount={MAX_MESSAGE_LENGTH}
            onChange={(e) => setMessage(e.target.value)}
            disabled={isSending}
          />

          <Toggle
            id="papProtectZip"
            labelText="Protect ZIP with password"
            labelA="Off"
            labelB="On"
            toggled={encryptZip}
            onToggle={handleToggle}
            disabled={isSending}
          />
          {encryptZip ? (
            <TextInput
              id="papZipPassword"
              labelText="ZIP password"
              helperText="Share it with the patient through another channel. At least 8 characters."
              value={zipPassword}
              onChange={(e) => setZipPassword(e.target.value)}
              invalid={!!passwordError}
              invalidText={passwordError}
              autoComplete="off"
              disabled={isSending}
            />
          ) : (
            <>
              <InlineNotification
                kind="warning"
                title="Report will be unprotected"
                subtitle="The ZIP is sent without a password; anyone with access to the mailbox can open the report."
                hideCloseButton
                lowContrast
              />
              <Checkbox
                id="papConfirmUnprotected"
                labelText="I confirm the report will be sent unprotected"
                checked={confirmUnprotected}
                onChange={(_, { checked }) => setConfirmUnprotected(checked)}
                disabled={isSending}
              />
            </>
          )}
          {isSending && <InlineLoading description="Sending…" />}
        </Stack>
      )}
    </Modal>
  );
}
