/**
 * Frontend type definitions.
 *
 * ST-04: Replaced flat Biometry/Doppler/FtBiometry/FtDoppler/FtMarkers/FtUltrasoundFindings
 *         and the legacy ExaminationData with the Observable fetus-array model.
 *        Removed top-level biometry/doppler/biometry2/doppler2/gestationalAgeFromBiometry
 *        fields from Examination — all measurement data now lives in data.fetuses[].
 *        Added Observable, GaFromBiometry, FetusSectionData, new ExaminationData.
 */

// User types
export interface User {
  id: string;
  username: string;
  full_name: string;
  email: string;
  role: 'admin' | 'doctor' | 'viewer' | 'pap_expert';
  last_login?: string;
}

// Patient types
export interface Patient {
  patientId: string;
  name: string;
  age?: number;        // legacy — still returned for old records
  birthDate?: string;  // TASK-038: YYYY-MM-DD — replaces age
  phone: string;
  email?: string;
  address?: string;
  mrn?: string;
  createdAt: string;
  updatedAt?: string;
  isDeleted: boolean;
  etag?: string;
}

export interface CreatePatientRequest {
  name: string;
  age?: number;
  birthDate?: string;
  phone: string;
  email?: string;
  address?: string;
}

export interface UpdatePatientRequest {
  name: string;
  age?: number;
  birthDate?: string;
  phone: string;
  email?: string;
  address?: string;
}

export interface PatientsListResponse {
  patients: Patient[];
  continuationToken?: string;
}

export interface PatientCountResponse {
  count: number;
}

// ── Observable Type Config interfaces (ST-06) ────────────────────────────────
// Defined here (not in examinationTypes.ts) to break the circular dependency
// between examinationTypes.ts and observableRegistry.ts.

export interface ObservableTypeConfig {
  type: string;             // canonical key: "bpd", "crl", etc.
  label: string;            // display label: "BPD", "CRL", etc.
  unit: string;             // unit string: "mm", "g", "bpm", "" for dimensionless
  hasPercentile: boolean;   // whether a percentile column is rendered and calculated
  hasGa: boolean;           // whether a GA column is rendered and calculated
  validRange?: { min: number; max: number }; // valid input range (from registry)
  sourceTag?: string;       // attribution label (e.g. "Hadlock") — from registry
  valueKind?: 'float' | 'integer' | 'text'; // validation kind; absent means 'float'
}

export interface DopplerVesselGroup {
  vesselLabel: string;                          // display name for the vessel row: "A.ut.Dex"
  measurements: readonly ObservableTypeConfig[]; // measurement entries for this vessel (PI, RI, …)
}

export interface DescriptorOption {
  value: string; // Stored value, e.g. "cephalic"
  label: string; // User-facing label, e.g. "Cephalic"
}

export interface DescriptorTypeConfig {
  key: string;                           // Storage key: "presentation", "gender", "head", "heart_rate"
  label: string;                         // Display title: "Presentation", "FHR (bpm)", "Head"
  inputType?: 'select' | 'text';         // UI control type (default: 'text')
  options?: readonly DescriptorOption[]; // Allowed dropdown options (when inputType === 'select')
  unit?: string;                         // Optional unit suffix: "bpm", etc.
  placeholder?: string;                  // Optional placeholder text: "e.g. 145"
}

export interface MarkerTypeConfig {
  key: string;                    // storage key: "arrhythmia", "cordInsertion", etc.
  label: string;                  // display label
  inputType: 'boolean' | 'text'; // 'boolean' → Yes/No radios; 'text' → plain TextInput
}

export interface ExamTypeConfig {
  label: string;                              // display label for the exam type
  trimester: 'first' | 'second';             // 'first' → render markers block
  biometryTypes: readonly ObservableTypeConfig[];
  dopplerVessels: readonly DopplerVesselGroup[];   // explicit vessel groups — each has vesselLabel + measurements
  dopplerSingle: readonly ObservableTypeConfig[];  // single-value rows (CMA PI, PSV, CPR, DucVen)
  ultrasoundFindingTypes: readonly DescriptorTypeConfig[];
  anatomyTypes: readonly DescriptorTypeConfig[];
  markerTypes: readonly MarkerTypeConfig[];        // empty for prenatal; defined for first_trimester
  // fetusSectionCount is NOT here — runtime state
  isPapTest?: boolean; // T1: true for pap_test only — signals PAP cytology UI instead of biometry/doppler
}

// ── PAP Test cytology data (T1) ───────────────────────────────────────────────

/**
 * Bethesda-based cytology data stored in fetuses[0].pap for pap_test examinations (D3).
 * All fields are optional so draft saves can be partial (see T2 completion validation).
 */
export interface PapTestData {
  materialSource?: string;         // controlled list — PAP_MATERIAL_SOURCE
  clinicalDiagnosis?: string;      // free text, max 1000 chars
  specimenAdequacy?: string;       // controlled list — PAP_SPECIMEN_ADEQUACY (required on completion)
  generalCategorization?: string;  // controlled list — PAP_GENERAL_CATEGORIZATION (required when Satisfactory)
  bethesdaInterpretation?: string; // controlled list — PAP_BETHESDA_INTERPRETATION (required when Satisfactory)
  recommendation?: string;         // free text, max 1000 chars
  microscopicDescription?: string; // free text, max 5000 chars
}

// ── Observable Fetus-Array Data Model (ST-04) ─────────────────────────────────

/**
 * A single ultrasound measurement with all its derived quantities co-located.
 * §14.2 authoritative definition.
 */
export interface Observable {
  type: string;              // canonical key: "bpd", "hc", "crl", "pi", etc.
  value: number | string;    // raw measurement; string for free-text (vp, la)
  isManual?: boolean;        // ONLY set on EFW
  percentile?: {
    value: number;           // integer [1–99]
    isManual?: boolean;
  };
  ga?: {
    value: string;           // "Xw Yd"
    isManual?: boolean;
  };
}

/**
 * Fetus-level composite GA.
 */
export interface GaFromBiometry {
  value: string;
  isManual?: boolean;
}

/**
 * Clinical sub-data for a single fetus.
 * T1 (D3): pap_test stores cytology in fetuses[0].pap — biometry/doppler/etc. unused for pap_test.
 */
export interface FetusSectionData {
  index: number;
  gaFromBiometry?: GaFromBiometry;
  biometry?: Observable[];
  doppler?: Observable[];
  ultrasoundFindings?: Record<string, string>;
  anatomy?: Record<string, string>;
  markers?: Record<string, string>;  // first_trimester only
  pap?: PapTestData;                 // pap_test only (T1/D3)
}

/**
 * Top-level clinical data container for an examination.
 */
export interface ExaminationData {
  pregnancyData?: {
    lastMenstrualPeriod?: string;  // YYYY-MM-DD
    obstetricHistory?: string;
    familyHistory?: string;
  };
  comments?: string;
  fetuses: FetusSectionData[];
}

// ── Examination types ──────────────────────────────────────────────────────────

export interface Examination {
  examinationId: string;
  mrn: string;
  patientId: string;
  patientName: string;
  examDate: string;
  gestationalAge?: string;       // "Xw Yd" — GA from LMP
  gestationalAgeIsManual?: boolean;
  status: 'draft' | 'completed' | 'reviewed';
  examinationType?: string;      // "prenatal" | "first_trimester" | "pap_test"
  notes?: string;
  findings?: string;
  data?: ExaminationData;        // all clinical measurement data
  patientAgeAtExam?: number;
  primaryRowKey?: string;        // ST-02
  createdBy: string;
  createdByName?: string;
  createdAt: string;
  updatedAt?: string;
  isDeleted: boolean;
  etag?: string;
  // ── PAP test signing and PDF fields (T1 / S8) — server-controlled, read-only on FE ──
  isSigned?: boolean;            // pap_test only; false until signed
  signedBy?: string;             // userId of the signer
  signedByName?: string;         // denormalized full name of the signer
  signedAt?: string;             // ISO 8601 timestamp
  signatureProvider?: string;    // QES provider key (e.g. "mock")
  pdfBlobName?: string;          // present while blob exists; cleared on 410
  pdfSha256?: string;            // SHA-256 hex digest of the stored PDF
}

export interface CreateExaminationRequest {
  patientId: string;
  examDate: string;
  gestationalAge?: string;
  gestationalAgeIsManual?: boolean;
  status: 'draft' | 'completed' | 'reviewed';
  examinationType?: string;
  notes?: string;
  findings?: string;
  data?: ExaminationData;
  patientAgeAtExam?: number;
}

export interface UpdateExaminationRequest {
  examDate: string;
  gestationalAge?: string;
  gestationalAgeIsManual?: boolean;
  status: 'draft' | 'completed' | 'reviewed';
  examinationType?: string;
  notes?: string;
  findings?: string;
  data?: ExaminationData;
  patientAgeAtExam?: number;
  etag: string;
}

export interface ExaminationsListResponse {
  examinations: Examination[];
  continuationToken?: string;
}

// API Response types
export interface ApiResponse<T> {
  data?: T;
  error?: string;
  message?: string;
}

// Auth types
export interface LoginRequest {
  username: string;
  password: string;
}

export interface LoginResponse {
  user: User;
  token: string;
}

// Email provider types (mirror api/src/types/index.ts; REQ-EML-02)
export type EmailProviderType = 'google' | 'yahoo' | 'generic';
export type EmailSecurityMode = 'starttls' | 'ssl';

/** Error codes returned in error.code by the email endpoints (REQ-EML-05). */
export type EmailErrorCode =
  | 'EMAIL_PROVIDER_NOT_CONFIGURED'
  | 'EMAIL_AUTH_FAILED'
  | 'EMAIL_CONNECTION_FAILED'
  | 'EMAIL_REJECTED';

/** GET /v1/profile/email-provider — the password or ciphertext is never returned. */
export interface EmailProviderSettings {
  configured: boolean;
  provider?: EmailProviderType;
  host?: string;
  port?: number;
  security?: EmailSecurityMode;
  username?: string;
  from_email?: string;
  from_name?: string;
  footer?: string;
  secret_set?: boolean;
  last_tested_at?: string;
  last_test_status?: string;
  etag?: string;
}

/** PUT /v1/profile/email-provider body; the ETag travels in the body. */
export interface SaveEmailProviderRequest {
  provider: EmailProviderType;
  host?: string;
  port?: number;
  security?: EmailSecurityMode;
  username: string;
  password?: string;
  from_email: string;
  from_name?: string;
  footer?: string;
  etag?: string;
}

/** POST /v1/profile/email-provider/test success payload. */
export interface EmailProviderTestResult {
  message: string;
  recipient_email: string;
  result: string;
}

/** POST /v1/examinations/{id}/email-report body (REQ-EML-03 3.2). */
export interface EmailReportRequest {
  /** Override address; omit to let the server use the patient's profile email. */
  recipient_email?: string;
  subject: string;
  message?: string;
  file_name: string;
  pdf_base64: string;
}

/** POST /v1/examinations/{id}/email-report 202 payload. */
export interface EmailReportResponse {
  message: string;
  recipient_email: string;
  delivery_status: 'accepted';
  recipient_overridden: boolean;
}

/** POST /v1/examinations/{id}/email-report-zip body (PAP test, Story 7). */
export interface EmailReportZipRequest {
  /** Override address; omit to let the server use the patient's profile email. */
  recipient_email?: string;
  subject?: string;
  /** Treatment plan / free text for the mail body; never stored by the server. */
  message?: string;
  /** Must be a real JSON boolean (the server validates without type coercion). */
  encrypt_zip: boolean;
  /** Required (min 8 characters) when encrypt_zip is true. */
  zip_password?: string;
}

/** POST /v1/examinations/{id}/email-report-zip 202 payload. */
export interface EmailReportZipResponse extends EmailReportResponse {
  zip_encrypted: boolean;
}

// Made with Bob
