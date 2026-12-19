import api from './api';
import { isNetworkError, NETWORK_ERROR_MESSAGE } from '../utils/networkError';
import type {
  Examination,
  CreateExaminationRequest,
  UpdateExaminationRequest,
  ExaminationsListResponse,
  EmailReportRequest,
  EmailReportResponse,
  EmailReportZipRequest,
  EmailReportZipResponse
} from '../types';

export interface GetExaminationsOptions {
  patientId?: string;
  status?: string;
  from_date?: string;
  to_date?: string;
  examinationType?: string;
  patientName?: string;
  continuationToken?: string;
  /** Page size (server caps at 100). */
  pageSize?: number;
  /** pap_test only: filter by signature state (server rejects it for other types). */
  isSigned?: boolean;
  signal?: AbortSignal;
}

function extractMessage(err: unknown, fallback: string): string {
  if (isNetworkError(err)) return NETWORK_ERROR_MESSAGE;
  if (err && typeof err === 'object' && 'response' in err) {
    const r = (err as {
      response?: {
        data?: {
          error?: { message?: string; details?: { errors?: string[] } } | string;
        };
      };
    }).response;
    const e = r?.data?.error;
    if (typeof e === 'object' && e?.message) {
      const details = e.details?.errors;
      if (details && details.length > 0) {
        return e.message + '\n• ' + details.join('\n• ');
      }
      return e.message;
    }
    if (typeof e === 'string') return e;
  }
  return fallback;
}

/** Error bodies of blob requests arrive as Blob: parse the envelope message out of it. */
async function extractBlobMessage(err: unknown, fallback: string): Promise<string> {
  const data = err && typeof err === 'object'
    ? (err as { response?: { data?: unknown } }).response?.data
    : undefined;
  if (typeof Blob !== 'undefined' && data instanceof Blob) {
    try {
      const parsed = JSON.parse(await data.text()) as { error?: { message?: string } | string };
      const e = parsed?.error;
      if (typeof e === 'object' && e?.message) return e.message;
      if (typeof e === 'string') return e;
    } catch {
      /* not JSON — use the fallback */
    }
    return fallback;
  }
  return extractMessage(err, fallback);
}

function getResponseStatus(err: unknown): number | undefined {
  if (err && typeof err === 'object' && 'response' in err) {
    return (err as { response?: { status?: number } }).response?.status;
  }
  return undefined;
}

function isCanceledError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { code?: string; name?: string };
  return e.code === 'ERR_CANCELED' || e.name === 'AbortError' || e.name === 'CanceledError';
}

/**
 * Examination service for handling examination-related API operations
 */
class ExaminationService {
  private readonly EXAMINATIONS_BASE_URL = '/v1/examinations';

  /**
   * Get list of examinations with optional filters and pagination.
   * Accepts either a plain patientId string (legacy callers) or an options object.
   */
  async getExaminations(
    optsOrPatientId?: string | GetExaminationsOptions
  ): Promise<ExaminationsListResponse> {
    try {
      const params: Record<string, string | undefined> = {};
      if (typeof optsOrPatientId === 'string') {
        // Legacy call: getExaminations(patientId)
        if (optsOrPatientId) params.patient_id = optsOrPatientId;
      } else if (optsOrPatientId) {
        const opts = optsOrPatientId;
        // TASK-017: query param is patient_id, not patientId
        if (opts.patientId) params.patient_id = opts.patientId;
        if (opts.status)    params.status = opts.status;
        if (opts.from_date) params.from_date = opts.from_date;
        if (opts.to_date)   params.to_date = opts.to_date;
        if (opts.examinationType) params.examination_type = opts.examinationType;
        if (opts.patientName) params.patient_name = opts.patientName;
        if (opts.continuationToken) params.continuationToken = opts.continuationToken;
        if (opts.pageSize) params.pageSize = String(opts.pageSize);
        if (opts.isSigned !== undefined) params.is_signed = String(opts.isSigned);
      }
      const response = await api.get<ExaminationsListResponse>(this.EXAMINATIONS_BASE_URL, {
        params,
        signal: typeof optsOrPatientId === 'object' ? optsOrPatientId.signal : undefined,
      });
      // Backend returns { examinations: [...], continuationToken?: string }
      // After envelope unwrap, response.data is that inner object
      const data = response.data as ExaminationsListResponse & { examinations?: Examination[] };
      if (data && Array.isArray(data.examinations)) {
        return { examinations: data.examinations, continuationToken: data.continuationToken };
      }
      // Fallback for legacy responses that return an array directly
      if (Array.isArray(data)) {
        return { examinations: data as unknown as Examination[] };
      }
      return { examinations: [] };
    } catch (err) {
      if (isCanceledError(err)) throw err;
      throw new Error(extractMessage(err, 'Failed to fetch examinations'), { cause: err });
    }
  }

  /**
   * Get a single examination by ID
   * @param id - Examination ID
   * @returns Examination object
   */
  async getExamination(id: string): Promise<Examination> {
    try {
      const response = await api.get<{ examination: Examination }>(`${this.EXAMINATIONS_BASE_URL}/${id}`);
      return response.data.examination;
    } catch (err) {
      throw new Error(extractMessage(err, 'Failed to fetch examination'), { cause: err });
    }
  }

  /**
   * Create a new examination
   * @param data - Examination data
   * @returns Created examination object
   */
  async createExamination(data: CreateExaminationRequest): Promise<Examination> {
    try {
      const response = await api.post<{ examination: Examination }>(this.EXAMINATIONS_BASE_URL, data);
      return response.data.examination;
    } catch (err) {
      throw new Error(extractMessage(err, 'Failed to create examination'), { cause: err });
    }
  }

  /**
   * Update an existing examination
   * @param id - Examination ID
   * @param data - Updated examination data
   * @param etag - ETag for optimistic concurrency control
   * @returns Updated examination object
   */
  async updateExamination(id: string, data: UpdateExaminationRequest, etag: string): Promise<Examination> {
    try {
      // Backend reads etag from the request body (see UpdateExamination.ts)
      const response = await api.put<{ examination: Examination }>(
        `${this.EXAMINATIONS_BASE_URL}/${id}`,
        { ...data, etag }
      );
      return response.data.examination;
    } catch (err) {
      const status = getResponseStatus(err);
      // Backend returns 409 for concurrency conflicts (conflictResponse helper)
      if (status === 409) {
        const conflictError = new Error(
          'This examination record was modified by another user. Please go back and reload before editing.',
          { cause: err }
        ) as Error & { isConcurrencyConflict: boolean };
        conflictError.isConcurrencyConflict = true;
        throw conflictError;
      }
      throw new Error(extractMessage(err, 'Failed to update examination'), { cause: err });
    }
  }

  /**
   * Delete an examination (admin and doctor roles)
   * @param id - Examination ID
   */
  async deleteExamination(id: string): Promise<void> {
    try {
      await api.delete(`${this.EXAMINATIONS_BASE_URL}/${id}`);
    } catch (err) {
      throw new Error(extractMessage(err, 'Failed to delete examination'), { cause: err });
    }
  }

  /**
   * Sign a completed PAP test (idempotent on the server). The thrown error keeps the axios error as
   * `cause` so the bulk process can classify it by HTTP status (see utils/papBulkSign.ts).
   */
  async signExamination(id: string): Promise<{ isSigned: boolean; examinationId: string }> {
    try {
      const response = await api.post<{ isSigned: boolean; examinationId: string }>(
        `${this.EXAMINATIONS_BASE_URL}/${id}/sign`
      );
      return response.data;
    } catch (err) {
      throw new Error(extractMessage(err, 'Failed to sign examination'), { cause: err });
    }
  }

  /**
   * Email the examination PDF to a recipient through the caller's own mail provider.
   * On failure the thrown error keeps the axios error as `cause`, so
   * `getEmailErrorMessage()` can map the REQ-EML-05 codes (EMAIL_AUTH_FAILED, ...).
   * @param id - Examination ID
   * @param data - Request body per REQ-EML-03 3.2
   */
  async emailReport(id: string, data: EmailReportRequest): Promise<EmailReportResponse> {
    try {
      const response = await api.post<EmailReportResponse>(
        `${this.EXAMINATIONS_BASE_URL}/${id}/email-report`,
        data
      );
      return response.data;
    } catch (err) {
      throw new Error(extractMessage(err, 'Failed to send report'), { cause: err });
    }
  }

  /**
   * Download the stored signed PDF of a PAP test. A missing blob yields an error for which
   * `isPdfGoneError()` is true.
   */
  async getPapPdf(id: string): Promise<Blob> {
    try {
      const response = await api.get<Blob>(`${this.EXAMINATIONS_BASE_URL}/${id}/pdf`, {
        responseType: 'blob',
      });
      return response.data;
    } catch (err) {
      throw new Error(await extractBlobMessage(err, 'Failed to load the PDF'), { cause: err });
    }
  }

  /**
   * Render a preliminary, watermarked PDF of an unsigned PAP test (draft / completed). The server
   * stores nothing; a signed test answers 409 — use `getPapPdf` for those.
   */
  async getPapPdfPreview(id: string): Promise<Blob> {
    try {
      const response = await api.get<Blob>(`${this.EXAMINATIONS_BASE_URL}/${id}/pdf-preview`, {
        responseType: 'blob',
      });
      return response.data;
    } catch (err) {
      throw new Error(await extractBlobMessage(err, 'Failed to load the PDF preview'), { cause: err });
    }
  }

  /** Recreate the signed PDF of a PAP test whose blob is gone (re-signs as the caller if needed). */
  async recreatePapPdf(id: string): Promise<void> {
    try {
      await api.post(`${this.EXAMINATIONS_BASE_URL}/${id}/pdf`);
    } catch (err) {
      const status = getResponseStatus(err);
      if (status === 409) {
        const conflictError = new Error(
          'This examination record was modified by another user. Please reload and try again.',
          { cause: err }
        ) as Error & { isConcurrencyConflict: boolean };
        conflictError.isConcurrencyConflict = true;
        throw conflictError;
      }
      throw new Error(extractMessage(err, 'Failed to recreate the PDF'), { cause: err });
    }
  }

  /**
   * Email the stored PAP PDF as a (optionally password-protected) ZIP. The thrown error keeps the
   * axios error as `cause` for `getEmailErrorMessage()` and `isPdfGoneError()`.
   */
  async emailReportZip(id: string, data: EmailReportZipRequest): Promise<EmailReportZipResponse> {
    try {
      const response = await api.post<EmailReportZipResponse>(
        `${this.EXAMINATIONS_BASE_URL}/${id}/email-report-zip`,
        data
      );
      return response.data;
    } catch (err) {
      throw new Error(extractMessage(err, 'Failed to send report'), { cause: err });
    }
  }

  /**
   * Mark a completed PAP test as reviewed. There is no dedicated endpoint: this is a regular update
   * carrying the stored content with status 'reviewed' (ETag in the body).
   */
  async markPapReviewed(exam: Examination): Promise<Examination> {
    if (!exam.etag) throw new Error('Examination version is unknown. Please reload.');
    return this.updateExamination(
      exam.examinationId,
      {
        examDate: exam.examDate,
        status: 'reviewed',
        examinationType: 'pap_test',
        notes: exam.notes,
        data: exam.data,
        patientAgeAtExam: exam.patientAgeAtExam,
        etag: exam.etag,
      },
      exam.etag
    );
  }

  /**
   * Revert a completed/reviewed PAP test to draft (CR-2, D13). A regular update with status 'draft':
   * the server deletes the PDF and clears the signature as a side effect (ETag in the body).
   */
  async revertPapToDraft(exam: Examination): Promise<Examination> {
    if (!exam.etag) throw new Error('Examination version is unknown. Please reload.');
    return this.updateExamination(
      exam.examinationId,
      {
        examDate: exam.examDate,
        status: 'draft',
        examinationType: 'pap_test',
        notes: exam.notes,
        data: exam.data,
        patientAgeAtExam: exam.patientAgeAtExam,
        etag: exam.etag,
      },
      exam.etag
    );
  }

  /**
   * Get the total examination count from the counter
   * @returns Total examination count
   */
  async getExaminationCount(): Promise<number> {
    try {
      const response = await api.get<{ count: number }>('/v1/examinations-count');
      return response.data.count;
    } catch (err) {
      throw new Error(extractMessage(err, 'Failed to fetch examination count'), { cause: err });
    }
  }
}

// Export singleton instance
export const examinationService = new ExaminationService();

// Made with Bob
