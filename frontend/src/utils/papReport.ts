import type { EmailReportZipRequest } from '../types';

/** Default subject of the PAP report email (Story 7). */
export const PAP_DEFAULT_SUBJECT = 'Laboratory Results \u2013 PAP Test';

export const ZIP_PASSWORD_MIN_LENGTH = 8;
export const MAX_SUBJECT_LENGTH = 200;
export const MAX_MESSAGE_LENGTH = 2000;

/** Single, well-formed address: no whitespace, list separators or display-name forms. */
export const SINGLE_EMAIL_PATTERN = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/;

function getResponseStatus(err: unknown): number | undefined {
  if (err && typeof err === 'object' && 'response' in err) {
    return (err as { response?: { status?: number } }).response?.status;
  }
  return undefined;
}

/**
 * True when the stored PAP PDF no longer exists (HTTP 410 from GET /pdf or POST /email-report-zip).
 * Services keep the axios error as `cause`, so both levels are inspected.
 */
export function isPdfGoneError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  if (getResponseStatus(err) === 410) return true;
  return getResponseStatus((err as { cause?: unknown }).cause) === 410;
}

/** Default ZIP password: the patient's birth date as DDMMYYYY (empty when unknown/malformed). */
export function defaultZipPassword(birthDate?: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(birthDate ?? '');
  return match ? `${match[3]}${match[2]}${match[1]}` : '';
}

/** Validation message for the ZIP password, or '' when it is acceptable. */
export function validateZipPassword(password: string): string {
  if (password.length < ZIP_PASSWORD_MIN_LENGTH) {
    return `Password must be at least ${ZIP_PASSWORD_MIN_LENGTH} characters`;
  }
  return '';
}

export interface ZipEmailForm {
  recipient: string;
  /** Recipient email stored in the patient profile ('' when none). */
  profileEmail: string;
  subject: string;
  message: string;
  encryptZip: boolean;
  zipPassword: string;
}

/**
 * Build the request body. `encrypt_zip` is always a real boolean; the password is only sent when
 * protection is on; the recipient is only sent when it overrides (or replaces a missing) profile email.
 */
export function buildZipEmailRequest(form: ZipEmailForm): EmailReportZipRequest {
  const recipient = form.recipient.trim();
  const isOverride =
    !form.profileEmail || recipient.toLowerCase() !== form.profileEmail.trim().toLowerCase();
  const body: EmailReportZipRequest = {
    subject: form.subject.trim() || PAP_DEFAULT_SUBJECT,
    encrypt_zip: form.encryptZip === true,
  };
  if (isOverride) body.recipient_email = recipient;
  const message = form.message.trim();
  if (message) body.message = message;
  if (form.encryptZip) body.zip_password = form.zipPassword;
  return body;
}
