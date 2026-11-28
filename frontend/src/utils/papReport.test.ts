import { describe, it, expect } from 'vitest';
import {
  PAP_DEFAULT_SUBJECT,
  buildZipEmailRequest,
  defaultZipPassword,
  isPdfGoneError,
  validateZipPassword,
} from './papReport';

describe('defaultZipPassword', () => {
  it('formats the birth date as DDMMYYYY', () => {
    expect(defaultZipPassword('1985-03-07')).toBe('07031985');
  });
  it('returns an empty string for missing or malformed dates', () => {
    expect(defaultZipPassword(undefined)).toBe('');
    expect(defaultZipPassword('07/03/1985')).toBe('');
  });
});

describe('validateZipPassword', () => {
  it('rejects passwords shorter than 8 characters', () => {
    expect(validateZipPassword('1234567')).not.toBe('');
    expect(validateZipPassword('')).not.toBe('');
  });
  it('accepts 8 characters (the DDMMYYYY default)', () => {
    expect(validateZipPassword('07031985')).toBe('');
  });
});

describe('isPdfGoneError', () => {
  it('detects 410 on the error itself and on its cause', () => {
    expect(isPdfGoneError({ response: { status: 410 } })).toBe(true);
    expect(isPdfGoneError(new Error('x', { cause: { response: { status: 410 } } }))).toBe(true);
  });
  it('is false for other statuses and non-errors', () => {
    expect(isPdfGoneError({ response: { status: 404 } })).toBe(false);
    expect(isPdfGoneError(new Error('x'))).toBe(false);
    expect(isPdfGoneError(undefined)).toBe(false);
  });
});

describe('buildZipEmailRequest', () => {
  const base = {
    recipient: 'patient@example.com',
    profileEmail: 'patient@example.com',
    subject: '  ',
    message: '  ',
    encryptZip: true,
    zipPassword: '07031985',
  };

  it('sends a real boolean and the password when protection is on', () => {
    const body = buildZipEmailRequest(base);
    expect(body.encrypt_zip).toBe(true);
    expect(body.zip_password).toBe('07031985');
  });

  it('omits the password when protection is off', () => {
    const body = buildZipEmailRequest({ ...base, encryptZip: false });
    expect(body.encrypt_zip).toBe(false);
    expect('zip_password' in body).toBe(false);
  });

  it('falls back to the default subject and omits an empty message', () => {
    const body = buildZipEmailRequest(base);
    expect(body.subject).toBe(PAP_DEFAULT_SUBJECT);
    expect('message' in body).toBe(false);
  });

  it('sends the recipient only when it differs from (or replaces a missing) profile email', () => {
    expect('recipient_email' in buildZipEmailRequest(base)).toBe(false);
    expect(buildZipEmailRequest({ ...base, recipient: 'other@example.com' }).recipient_email).toBe(
      'other@example.com'
    );
    expect(buildZipEmailRequest({ ...base, profileEmail: '' }).recipient_email).toBe('patient@example.com');
  });
});
