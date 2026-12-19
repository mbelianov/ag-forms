# API Specification Documentation
## Ultrasound Form Cloud Application

**Document Version:** 2.0  
**Date:** June 12, 2026  
**Base URL:** `https://api.ultrasound-app.example.com/api/v1`  
**Related:** 01-architecture-overview.md, 03-security-architecture.md

---

## Table of Contents

1. [API Overview](#api-overview)
2. [Authentication Endpoints](#authentication-endpoints)
3. [Patient Endpoints](#patient-endpoints)
4. [Examination Endpoints](#examination-endpoints)
5. [Email Provider Endpoints](#email-provider-endpoints)
6. [User Management Endpoints](#user-management-endpoints)
7. [Audit Log Endpoints](#audit-log-endpoints)
8. [Error Handling](#error-handling)

---

## API Overview

### API Design Principles

- **Function-backed HTTP API:** Each endpoint is implemented by an Azure Function
- **REST-like resource model:** Resource-oriented URLs and standard HTTP methods
- **JSON:** All requests and responses use JSON except binary PDF responses
- **Versioned:** API version in URL path (`/api/v1/`)
- **Secure:** HTTPS only, authenticated access required for protected endpoints
- **Consistent:** Standard response envelope across all endpoints
- **Serverless-aware:** PDF output is rendered on demand and returned directly to the client

### Base URL

```text
Production:  https://api.ultrasound-app.example.com/api/v1
Staging:     https://staging-api.ultrasound-app.example.com/api/v1
Development: http://localhost:7071/api/v1
```

### Authentication

All endpoints except `/auth/login` require authentication.

Supported patterns:
- Secure httpOnly cookie
- Or bearer token if the frontend integration chooses token-based transport

Example:

```http
Cookie: session_token=<signed-token>
```

or

```http
Authorization: Bearer <signed-token>
```

### Standard Response Format

#### Success Response

```json
{
  "success": true,
  "data": {},
  "meta": {
    "timestamp": "2026-06-12T10:30:00Z",
    "request_id": "req_abc123"
  }
}
```

#### Error Response

```json
{
  "success": false,
  "error": {
    "code": "ERROR_CODE",
    "message": "Human-readable error message",
    "details": []
  },
  "meta": {
    "timestamp": "2026-06-12T10:30:00Z",
    "request_id": "req_abc123"
  }
}
```

### Concurrency and ETags

Azure Table Storage uses optimistic concurrency. For update operations:
- The API may return an `etag` field in resource responses
- Clients should send the current ETag when updating mutable resources
- Conflicting updates return `409 Conflict`

### Pagination Model

Because Azure Table Storage does not support SQL-style offset pagination efficiently, list endpoints use:
- `limit`
- `continuation_token`

This replaces page-number-based pagination for scalable serverless access patterns.

### HTTP Status Codes

| Code | Meaning | Usage |
|------|---------|-------|
| 200 | OK | Successful GET, PUT, POST for synchronous operations |
| 201 | Created | Successful resource creation |
| 202 | Accepted | Reserved for future asynchronous operations if introduced |
| 204 | No Content | Successful delete with no body when used |
| 400 | Bad Request | Invalid request data |
| 401 | Unauthorized | Missing or invalid authentication |
| 403 | Forbidden | Insufficient permissions |
| 404 | Not Found | Resource not found |
| 409 | Conflict | Concurrency conflict or duplicate resource |
| 422 | Unprocessable Entity | Validation error |
| 429 | Too Many Requests | Rate limit exceeded |
| 500 | Internal Server Error | Server error |
| 503 | Service Unavailable | Temporary service issue |

---

## Authentication Endpoints

### POST /auth/login

Authenticate user and establish a session.

**Request:**

```http
POST /api/v1/auth/login
Content-Type: application/json

{
  "username": "dr.arabadzhikova",
  "password": "SecureP@ss123"
}
```

**Response (200 OK):**

```json
{
  "success": true,
  "data": {
    "user": {
      "id": "550e8400-e29b-41d4-a716-446655440000",
      "username": "dr.arabadzhikova",
      "full_name": "Dr. Arabadzhikova",
      "email": "arabadzhikova@hospital.bg",
      "role": "doctor"
    }
  },
  "meta": {
    "timestamp": "2026-06-12T10:30:00Z",
    "request_id": "req_login_001"
  }
}
```

**Set-Cookie Header Example:**

```text
Set-Cookie: session_token=<signed-token>; HttpOnly; Secure; SameSite=Strict; Max-Age=28800; Path=/
```

**Errors:**
- `401 Unauthorized`: Invalid credentials
- `423 Locked`: Account locked due to failed attempts
- `429 Too Many Requests`: Too many login attempts

---

### POST /auth/logout

Logout user and invalidate the current session.

**Request:**

```http
POST /api/v1/auth/logout
Cookie: session_token=<signed-token>
```

**Response (200 OK):**

```json
{
  "success": true,
  "data": {
    "message": "Logged out successfully"
  },
  "meta": {
    "timestamp": "2026-06-12T10:35:00Z",
    "request_id": "req_logout_001"
  }
}
```

---

### GET /auth/me

Get current authenticated user information.

**Request:**

```http
GET /api/v1/auth/me
Cookie: session_token=<signed-token>
```

**Response (200 OK):**

```json
{
  "success": true,
  "data": {
    "id": "550e8400-e29b-41d4-a716-446655440000",
    "username": "dr.arabadzhikova",
    "full_name": "Dr. Arabadzhikova",
    "email": "arabadzhikova@hospital.bg",
    "role": "doctor",
    "last_login": "2026-06-12T09:00:00Z"
  },
  "meta": {
    "timestamp": "2026-06-12T10:36:00Z",
    "request_id": "req_me_001"
  }
}
```

---

### POST /auth/change-password

Change the current user password.

**Request:**

```http
POST /api/v1/auth/change-password
Cookie: session_token=<signed-token>
Content-Type: application/json

{
  "current_password": "<current-password>",
  "new_password": "<new-password>",
  "confirm_password": "<new-password>"
}
```

**Response (200 OK):**

```json
{
  "success": true,
  "data": {
    "message": "Password changed successfully"
  },
  "meta": {
    "timestamp": "2026-06-12T10:40:00Z",
    "request_id": "req_pwd_001"
  }
}
```

**Errors:**
- `400 Bad Request`: Passwords do not match
- `401 Unauthorized`: Current password incorrect
- `422 Unprocessable Entity`: Password does not meet requirements

---

## Patient Endpoints

### GET /patients

List patients using continuation-token pagination.

**Request:**

```http
GET /api/v1/patients?limit=20&search=Maria
Cookie: session_token=<signed-token>
```

**Query Parameters:**
- `limit` (optional): Items per page, default `20`, max `100`
- `search` (optional): Exact or prefix-oriented patient search
- `continuation_token` (optional): Token returned by previous response
- `sort` (optional): Limited supported values such as `name` or `created_at`
- `order` (optional): `asc` or `desc` where supported by the backing query pattern

**Response (200 OK):**

```json
{
  "success": true,
  "data": {
    "patients": [
      {
        "id": "660e8400-e29b-41d4-a716-446655440001",
        "name": "Мария Иванова",
        "age": 28,
        "created_at": "2026-06-10T10:30:00Z",
        "etag": "W/\"datetime'2026-06-10T10%3A30%3A00.0000000Z'\""
      }
    ],
    "pagination": {
      "limit": 20,
      "continuation_token": "next-token-value",
      "has_more": true
    }
  },
  "meta": {
    "timestamp": "2026-06-12T10:45:00Z",
    "request_id": "req_patients_list_001"
  }
}
```

---

### POST /patients

Create a new patient.

**Request:**

```http
POST /api/v1/patients
Cookie: session_token=<signed-token>
Content-Type: application/json

{
  "name": "Мария Иванова",
  "age": 28,
  "address": "София, ул. Витоша 15",
  "phone": "+359888123456",
  "email": "maria.ivanova@email.bg"
}
```

**Response (201 Created):**

```json
{
  "success": true,
  "data": {
    "id": "660e8400-e29b-41d4-a716-446655440001",
    "name": "Мария Иванова",
    "age": 28,
    "address": "София, ул. Витоша 15",
    "phone": "+359888123456",
    "email": "maria.ivanova@email.bg",
    "created_by": "550e8400-e29b-41d4-a716-446655440000",
    "created_at": "2026-06-12T10:46:00Z",
    "etag": "W/\"datetime'2026-06-12T10%3A46%3A00.0000000Z'\""
  },
  "meta": {
    "timestamp": "2026-06-12T10:46:00Z",
    "request_id": "req_patients_create_001"
  }
}
```

**Errors:**
- `400 Bad Request`: Invalid input data
- `422 Unprocessable Entity`: Validation errors

---

### GET /patients/:id

Get a specific patient by ID.

**Request:**

```http
GET /api/v1/patients/660e8400-e29b-41d4-a716-446655440001
Cookie: session_token=<signed-token>
```

**Response (200 OK):**

```json
{
  "success": true,
  "data": {
    "id": "660e8400-e29b-41d4-a716-446655440001",
    "name": "Мария Иванова",
    "age": 28,
    "address": "София, ул. Витоша 15",
    "phone": "+359888123456",
    "email": "maria.ivanova@email.bg",
    "created_by": "550e8400-e29b-41d4-a716-446655440000",
    "created_at": "2026-06-12T10:30:00Z",
    "updated_at": "2026-06-12T10:30:00Z",
    "etag": "W/\"datetime'2026-06-12T10%3A30%3A00.0000000Z'\""
  },
  "meta": {
    "timestamp": "2026-06-12T10:47:00Z",
    "request_id": "req_patients_get_001"
  }
}
```

**Errors:**
- `404 Not Found`: Patient not found

---

### PUT /patients/:id

Update a patient using optimistic concurrency.

**Request:**

```http
PUT /api/v1/patients/660e8400-e29b-41d4-a716-446655440001
Cookie: session_token=<signed-token>
Content-Type: application/json
If-Match: W/"datetime'2026-06-12T10%3A30%3A00.0000000Z'"

{
  "name": "Мария Иванова-Петрова",
  "age": 29,
  "phone": "+359888999888"
}
```

**Response (200 OK):**

```json
{
  "success": true,
  "data": {
    "id": "660e8400-e29b-41d4-a716-446655440001",
    "name": "Мария Иванова-Петрова",
    "age": 29,
    "address": "София, ул. Витоша 15",
    "phone": "+359888999888",
    "email": "maria.ivanova@email.bg",
    "updated_at": "2026-06-12T11:00:00Z",
    "etag": "W/\"datetime'2026-06-12T11%3A00%3A00.0000000Z'\""
  },
  "meta": {
    "timestamp": "2026-06-12T11:00:00Z",
    "request_id": "req_patients_update_001"
  }
}
```

**Errors:**
- `404 Not Found`: Patient not found
- `409 Conflict`: ETag mismatch or concurrent update
- `422 Unprocessable Entity`: Validation errors

---

### DELETE /patients/:id

Soft delete a patient.

**Request:**

```http
DELETE /api/v1/patients/660e8400-e29b-41d4-a716-446655440001
Cookie: session_token=<signed-token>
```

**Response (200 OK):**

```json
{
  "success": true,
  "data": {
    "message": "Patient deleted successfully"
  },
  "meta": {
    "timestamp": "2026-06-12T11:05:00Z",
    "request_id": "req_patients_delete_001"
  }
}
```

---

## Examination Endpoints

### GET /examinations

List examinations with filters and continuation-token pagination.

**Request:**

```http
GET /api/v1/examinations?patient_id=660e8400-e29b-41d4-a716-446655440001&limit=10
Cookie: session_token=<signed-token>
```

**Query Parameters:**
- `patient_id` (optional): Filter by patient
- `examination_type` (optional): Filter by type key (`ultrasound_prenatal`, `pap_test`, …); unknown values return `400`
- `is_signed` (optional): `true` or `false`; only valid together with `examination_type=pap_test`, otherwise `400`
- `status` (optional): Filter by status
- `from_date` (optional): Filter from date (`YYYY-MM-DD`)
- `to_date` (optional): Filter to date (`YYYY-MM-DD`)
- `limit` (optional): Items per page
- `continuation_token` (optional): Continuation token from previous response

**Response (200 OK):**

```json
{
  "success": true,
  "data": {
    "examinations": [
      {
        "id": "770e8400-e29b-41d4-a716-446655440002",
        "mrn": "MRN-mariya-ivanova-2026-000001",
        "patient_id": "660e8400-e29b-41d4-a716-446655440001",
        "patient_name": "Мария Иванова",
        "exam_date": "2026-06-12",
        "status": "completed",
        "created_by_name": "Dr. Arabadzhikova",
        "created_at": "2026-06-12T10:35:00Z",
        "etag": "W/\"datetime'2026-06-12T10%3A35%3A00.0000000Z'\""
      }
    ],
    "pagination": {
      "limit": 10,
      "continuation_token": null,
      "has_more": false
    }
  },
  "meta": {
    "timestamp": "2026-06-12T11:10:00Z",
    "request_id": "req_exams_list_001"
  }
}
```

---

### POST /examinations

Create a new examination.

**Request:**

```http
POST /api/v1/examinations
Cookie: session_token=<signed-token>
Content-Type: application/json

{
  "patient_id": "660e8400-e29b-41d4-a716-446655440001",
  "exam_date": "2026-06-12",
  "status": "draft",
  "data": {
    "pregnancy_data": {
      "last_menstrual_period": "2026-01-15",
      "ultrasound_date": "2026-06-12",
      "obstetric_history": "G1P0",
      "family_history": "None"
    },
    "ultrasound_findings": {
      "presentation": "cephalic",
      "gender": "female",
      "heart_rate": 145,
      "fetal_movement": "active",
      "placenta": "anterior, grade 1",
      "umbilical_cord": "3 vessels"
    },
    "biometry": {
      "bpd": { "value": 52.3, "unit": "mm" },
      "hc": { "value": 185.4, "unit": "mm" },
      "ac": { "value": 162.8, "unit": "mm" },
      "fl": { "value": 35.2, "unit": "mm" },
      "efw": { "value": 425, "unit": "g" }
    },
    "anatomy": {
      "head": "normal",
      "brain": "normal",
      "heart": "4-chamber view normal",
      "abdomen": "normal",
      "kidneys": "bilateral, normal",
      "limbs": "normal",
      "skeleton": "normal"
    },
    "doppler": {
      "uterine_artery_right": { "pi": 0.85, "ri": 0.52 },
      "uterine_artery_left": { "pi": 0.88, "ri": 0.54 },
      "umbilical_artery": { "pi": 1.02, "ri": 0.65 }
    },
    "comments": "Normal examination"
  }
}
```

**Response (201 Created):**

```json
{
  "success": true,
  "data": {
    "id": "770e8400-e29b-41d4-a716-446655440002",
    "mrn": "MRN-mariya-ivanova-2026-000001",
    "patient_id": "660e8400-e29b-41d4-a716-446655440001",
    "patient_name": "Мария Иванова",
    "exam_date": "2026-06-12",
    "status": "draft",
    "created_by": "550e8400-e29b-41d4-a716-446655440000",
    "created_at": "2026-06-12T10:35:00Z",
    "etag": "W/\"datetime'2026-06-12T10%3A35%3A00.0000000Z'\""
  },
  "meta": {
    "timestamp": "2026-06-12T10:35:00Z",
    "request_id": "req_exams_create_001"
  }
}
```

---

### GET /examinations/:id

Get a specific examination.

**Request:**

```http
GET /api/v1/examinations/770e8400-e29b-41d4-a716-446655440002
Cookie: session_token=<signed-token>
```

**Response (200 OK):**

```json
{
  "success": true,
  "data": {
    "id": "770e8400-e29b-41d4-a716-446655440002",
    "mrn": "MRN-mariya-ivanova-2026-000001",
    "patient_id": "660e8400-e29b-41d4-a716-446655440001",
    "patient_name": "Мария Иванова",
    "exam_date": "2026-06-12",
    "gestational_age": "28w 3d",
    "status": "completed",
    "biometry": { "bpd": 70, "hc": 250, "ac": 220, "fl": 50 },
    "doppler": { "pi": 1.2, "ri": 0.7, "vessel": "Umbilical Artery" },
    "findings": "Normal examination",
    "notes": "",
    "created_by": "550e8400-e29b-41d4-a716-446655440000",
    "created_at": "2026-06-12T10:35:00Z",
    "updated_at": "2026-06-12T10:35:00Z",
    "etag": "W/\"datetime'2026-06-12T10%3A35%3A00.0000000Z'\""
  },
  "meta": {
    "timestamp": "2026-06-12T11:12:00Z",
    "request_id": "req_exams_get_001"
  }
}
```

---

### PUT /examinations/:id

Update an examination using optimistic concurrency.

**Request:**

```http
PUT /api/v1/examinations/770e8400-e29b-41d4-a716-446655440002
Cookie: session_token=<signed-token>
Content-Type: application/json
If-Match: W/"datetime'2026-06-12T10%3A35%3A00.0000000Z'"

{
  "status": "completed",
  "data": {
    "comments": "Updated examination data"
  }
}
```

**Response (200 OK):**

```json
{
  "success": true,
  "data": {
    "id": "770e8400-e29b-41d4-a716-446655440002",
    "status": "completed",
    "updated_by": "550e8400-e29b-41d4-a716-446655440000",
    "updated_at": "2026-06-12T11:15:00Z",
    "etag": "W/\"datetime'2026-06-12T11%3A15%3A00.0000000Z'\""
  },
  "meta": {
    "timestamp": "2026-06-12T11:15:00Z",
    "request_id": "req_exams_update_001"
  }
}
```

**Errors:**
- `404 Not Found`: Examination not found
- `409 Conflict`: ETag mismatch or concurrent update
- `422 Unprocessable Entity`: Validation errors

---

### GET /examinations/mrn/{mrn}

Resolve a Medical Record Number to a full examination record.

**Request:**

```http
GET /api/v1/examinations/mrn/MRN-mariya-ivanova-2026-000001
Cookie: session_token=<signed-token>
```

**Route note:** The literal path segment `mrn` is matched before the `{id}` wildcard in `GET /examinations/{id}`, so there is no route collision.

**Response (200 OK):** Identical shape to `GET /examinations/:id`.

**Errors:**
- `400 Bad Request`: MRN format is invalid (does not match `MRN-{nameSegment}-YYYY-NNNNNN`)
- `404 Not Found`: No examination with this MRN exists, or it is soft-deleted

---

### ~~GET /patients/mrn/{mrn}~~ — **Retired**

`GET /v1/patients/mrn/{mrn}` is retired with no replacement at the patient level. MRN is now examination-level. Use `GET /v1/examinations/mrn/{mrn}` instead.

---

### DELETE /examinations/:id

Soft delete an examination.

**Request:**

```http
DELETE /api/v1/examinations/770e8400-e29b-41d4-a716-446655440002
Cookie: session_token=<signed-token>
```

**Response (200 OK):**

```json
{
  "success": true,
  "data": {
    "message": "Examination deleted successfully"
  },
  "meta": {
    "timestamp": "2026-06-12T11:20:00Z",
    "request_id": "req_exams_delete_001"
  }
}
```

---

### ~~POST /examinations/:id/calculate~~ — **Removed**

> **Removed.** All EFW, gestational age, and percentile calculations are performed client-side in the React application using `frontend/src/utils/calculations.ts`. No server-side calculation endpoint exists or is needed. See `docs2/KNOWN-ISSUES.md §KI-002` for the full rationale.

---

### Client-Side PDF Generation

PDF generation is performed in the React client, not through a dedicated PDF rendering API endpoint.

Client-side flow:
1. The client retrieves the examination record through authenticated API endpoints.
2. The client uses the canonical examination payload to build a print-ready document model.
3. The browser generates the PDF locally for preview, download, or printing.
4. No PDF artifact is persisted by the platform in the current design.

There is therefore no `/examinations/:id/pdf` endpoint in the current API baseline.

**Security requirements:**
- The client must generate PDFs only from authenticated, authorized examination data returned by the API.
- Authorization remains enforced on the examination read endpoints.
- Any future server-side PDF rendering endpoint must be introduced only if compliance or formatting requirements justify it.

### POST /examinations/:id/email-report

Send the generated examination PDF report by email, using the **calling doctor's own mailbox** (the provider saved through the [email provider endpoints](#email-provider-endpoints)).

Roles: `doctor`, `admin`. Examinations in any status (`draft`, `completed`, `reviewed`) may be sent; deleted examinations return `404`. The PDF is generated in the browser and uploaded; the server validates it but cannot verify that its content matches the stored examination. Nothing (PDF, message) is persisted. The request is synchronous: it returns after the provider's SMTP server accepted or rejected the message (connect timeout 10 s, total 30 s).

**Request:**

```http
POST /api/v1/examinations/770e8400-e29b-41d4-a716-446655440002/email-report
Cookie: session_token=<signed-token>
Content-Type: application/json
```

```json
{
  "recipient_email": "other.address@example.com",
  "subject": "Examination report — Prenatal ultrasound — 2026-06-12",
  "message": "Please find the report attached.",
  "file_name": "MRN-maria-ivanova-2026-000001_2026-06-12.pdf",
  "pdf_base64": "<base64-encoded-pdf>"
}
```

| Field | Required | Rule |
|---|---|---|
| `recipient_email` | no | Override for this send only; never saved to the patient. Exactly one bare address (max 254); lists, whitespace, `,`, `;`, CR/LF and display-name forms are rejected. When absent, the patient's profile email is used. The web client omits the field when the doctor kept the profile address, so `recipient_overridden` is `true` only for a real override. |
| `subject` | no | Max 200, no line breaks. Default: `Examination report — {examination type label} — {YYYY-MM-DD}` (no patient name, no MRN). |
| `message` | no | Max 2000. Plain text. The doctor's saved footer (or the built-in default footer) is appended. |
| `file_name` | no | Max 255, no path separators or line breaks. Default: `{mrn}_{examDate}.pdf`. |
| `pdf_base64` | yes | Valid base64; decoded size at most 10 MB; must start with `%PDF-`. |

**Response (202 Accepted):**

```json
{
  "success": true,
  "data": {
    "message": "Report accepted for delivery",
    "recipient_email": "other.address@example.com",
    "delivery_status": "accepted",
    "recipient_overridden": true
  },
  "meta": {
    "timestamp": "2026-06-12T11:35:00Z",
    "request_id": "req_exam_email_001"
  }
}
```

`delivery_status: "accepted"` means the provider's SMTP server accepted the message. It does not guarantee inbox delivery; there is no bounce or read tracking.

**Errors** (all validation happens before any SMTP connection is opened):

| Status | `error.code` | Message / meaning |
|---|---|---|
| 400 | `ERROR` | `Validation failed`, with `error.details.errors[]` (invalid or oversize `pdf_base64`, not a PDF, bad subject/message/file name, invalid or multiple recipients). Oversize is `400`, not `413`. |
| 401 | `ERROR` | `Authentication required` |
| 403 | `ERROR` | `Doctor or admin role required` |
| 404 | `ERROR` | `Examination not found` (missing or soft-deleted) or `Patient not found` |
| 409 | `EMAIL_PROVIDER_NOT_CONFIGURED` | `Configure your email provider in Email Settings` — the caller has no saved provider |
| 422 | `ERROR` | `No recipient email available` (no patient profile email and no override) |
| 500 | `ERROR` | `Email settings are temporarily unavailable` — master key missing/malformed or the stored secret cannot be decrypted; details only in server logs |
| 502 | `EMAIL_AUTH_FAILED` | `Your mail provider rejected the login. For Google/Yahoo use an app password` |
| 502 | `EMAIL_CONNECTION_FAILED` | `Could not reach your mail server` (DNS, TCP, TLS, timeout, blocked host; also the default for unrecognised failures) |
| 502 | `EMAIL_REJECTED` | `Your mail provider rejected the message` (sender, recipient, size) |

Raw SMTP responses, host names and credentials are never returned to the client.

**Audit:** `EXAMINATION_EMAIL_SENT` (`examinationId`, `patientId`, `examinationStatus`, `recipientEmail`, `patientProfileEmail`, `recipientOverridden`, `fromEmail`, `pdfSizeKB`, `deliveryStatus`) and `EXAMINATION_EMAIL_FAILED` (`examinationId`, `recipientEmail`, `failureCode`). Neither contains the PDF, the message or any secret.

### PAP test (`examination_type = pap_test`) endpoints

A PAP (Bethesda cytology) test is a regular examination with `examination_type: "pap_test"`, exactly one fetus entry and the cytology data under `fetuses[0].pap`. It uses the same create/read/update/list endpoints as any examination (ETag in the request body, soft delete). Deleting a `pap_test` examination is **admin-only**. The following fields are **server-controlled** and are never taken from a client request: `isSigned`, `signedBy`, `signedByName`, `signedAt`, `signatureProvider`, `pdfBlobName`, `pdfSha256`. `pdfBlobName` is never returned to clients.

The PDF is rendered on the server from the stored data at signing time. Only `completed` examinations can be signed. Signing is **not** a status: `status` stays `draft | completed | reviewed` and signing is tracked by `isSigned`. The server does not lock completed or signed examinations: they can still be edited through `PUT /examinations/:id` (the web UI makes them read-only), and such an edit does not change an already stored PDF. The lab-specialist role `pap_expert` may call `PUT`, sign, download and preview, but not create, delete, recreate or email.

**Revert to draft.** `PUT /examinations/:id` with `status: "draft"` on a `pap_test` whose stored status is `completed` or `reviewed` additionally: sets `isSigned` to `false`, clears `signedBy`, `signedByName`, `signedAt`, `signatureProvider`, the signature envelope, `pdfBlobName` and `pdfSha256`, and deletes the stored PDF blob (a failed delete does not fail the request; the blob is tagged `state=pending` for the lifecycle rule (14 days) and the failure is audited). Audit: `PAP_REVERTED_TO_DRAFT` (identifiers only). The response is the normal update response.

#### POST /examinations/:id/sign

Signs a `completed`, unsigned `pap_test` examination: renders the PDF on the server, signs it through the configured QES provider, stores it in blob storage and sets the signer fields on the examination. Roles: `doctor`, `admin`, `pap_expert`. No request body.

**Response (200 OK):** `data` = `{ message, isSigned: true, signedBy, signedByName, signedAt, signatureProvider, pdfSha256, examinationId }`. The call is **idempotent**: signing an already signed examination returns the stored sign fields with `message: "Examination already signed"` and does not sign again.

| Status | Meaning |
|---|---|
| 400 | Not a `pap_test` examination, or status is not `completed` |
| 401 / 403 | Not authenticated / role is not `doctor`, `admin` or `pap_expert` |
| 404 | Examination not found |
| 409 | The examination was signed concurrently (optimistic-concurrency conflict); reload it |
| 410 | Examination is deleted |
| 500 | Signing provider is not configured |
| 502 | Signing provider unavailable or rejected the request; the examination stays `completed` and unsigned |
| 503 | PDF could not be stored |

**Audit:** `PAP_SIGN_SUCCESS` and `PAP_SIGN_FAILED` (failure reason code only).

#### GET /examinations/:id/pdf

Downloads the stored signed PDF. Roles: `doctor`, `admin`, `viewer`, `pap_expert`.

**Response (200 OK):** binary body, **not** the JSON envelope. Headers: `Content-Type: application/pdf`, `Content-Disposition: attachment; filename="{mrn}_{examDate}.pdf"`, `Content-Length`, plus the CORS headers.

| Status | Meaning |
|---|---|
| 401 / 403 | Not authenticated / role not allowed |
| 404 | Examination not found, deleted, not a `pap_test`, or not signed |
| 410 | The signed PDF is no longer in blob storage. The server clears the stale blob reference (`pdfBlobName`, `pdfSha256`) so the UI offers recreation |

**Audit:** `PAP_PDF_DOWNLOADED`; `PAP_BLOB_MISSING_DETECTED` when `410` is returned.

#### GET /examinations/:id/pdf-preview

Renders a **preliminary, unsigned** PDF of a `pap_test` on demand, from the stored examination data, with the same `pdfmake` renderer as the signed PDF. The page carries an "UNSIGNED" watermark and the status line reads "UNSIGNED"; the signature block shows "Not signed". Roles: `doctor`, `admin`, `viewer`, `pap_expert`. Nothing is stored, signed or cached; no blob is written and the examination is not modified.

**Response (200 OK):** binary body, **not** the JSON envelope. Headers: `Content-Type: application/pdf`, `Content-Disposition: attachment; filename="{mrn}_{examDate}_UNSIGNED.pdf"`, `Content-Length`, plus the CORS headers.

| Status | Meaning |
|---|---|
| 400 | Examination ID missing |
| 401 / 403 | Not authenticated / role not allowed |
| 404 | Examination not found, deleted, or not a `pap_test` |
| 409 | The examination is already signed; use `GET /examinations/:id/pdf` |

**Audit:** `PAP_PDF_DOWNLOADED` with `unsigned: true`.

#### POST /examinations/:id/pdf

Recreates the signed PDF of an already signed `pap_test` (for example after the blob was removed by the retention policy). Roles: `doctor`, `admin`. No request body. If the stored PDF is still readable it is returned unchanged; otherwise a new PDF is rendered from the stored data, signed again, stored, the signer fields are updated to the recreating user, and the PDF carries a "recreated" notice. Examination data and status do not change.

**Response (200 OK):** binary PDF, same headers as `GET /examinations/:id/pdf`.

| Status | Meaning |
|---|---|
| 400 | Examination has not been signed |
| 401 / 403 | Not authenticated / role not allowed |
| 404 | Examination not found, deleted, or not a `pap_test` |
| 409 | Recreation conflicted with another operation; retry |
| 500 | Signing provider is not configured |
| 502 | Signing provider unavailable |
| 503 | The recreated PDF could not be read back |

**Audit:** `PAP_PDF_RECREATED` (previous and new signer, new PDF hash).

#### POST /examinations/:id/email-report-zip

Sends a PDF, inside a ZIP archive, from the **calling doctor's own mailbox** (see [email provider endpoints](#email-provider-endpoints)). Roles: `doctor`, `admin`. For a **signed** test the stored signed PDF is sent. For an **unsigned** test a preliminary PDF is rendered on demand (as for `GET /examinations/:id/pdf-preview`), the attachment is named `{mrn}_{examDate}_UNSIGNED.zip` and the message body states that the report is preliminary and unsigned. The existing `POST /examinations/:id/email-report` is unchanged and is not used for PAP tests.

```json
{
  "recipient_email": "other.address@example.com",
  "subject": "PAP test report — 2026-06-12",
  "message": "Please find the report attached.",
  "encrypt_zip": true,
  "zip_password": "at-least-8-characters"
}
```

| Field | Required | Rule |
|---|---|---|
| `recipient_email` | no | Same rules as `email-report`; override for this send only. When absent the patient's profile email is used. |
| `subject` | no | Max 200, no line breaks. Default: `PAP test report — {YYYY-MM-DD}`. |
| `message` | no | Max 2000, plain text. The doctor's footer (or the default footer) is appended, followed by a note that the attachment is a ZIP. |
| `encrypt_zip` | yes | Must be a real JSON boolean (strings are rejected). `true` produces an **AES-256** (WinZip AES) encrypted ZIP; `false` a plain ZIP. |
| `zip_password` | if `encrypt_zip` is `true` | At least 8 characters. Used only to build the archive; never stored, logged or audited. Must be communicated to the recipient through a separate channel. |

The ZIP contains one entry, `{mrn}_{examDate}.pdf`. The attachment (PDF and ZIP) is limited to 10 MB. Windows Explorer cannot open AES-encrypted ZIPs; recipients need an AES-capable tool (7-Zip, WinRAR); the message body says so.

**Response (202 Accepted):** `data` = `{ message, recipient_email, delivery_status: "accepted", recipient_overridden, zip_encrypted }`. `accepted` means the provider's SMTP server accepted the message, not that it was delivered. After acceptance of a **signed** test the server sets the examination status to `reviewed` (best effort; a failure there does not change the response). Sending an unsigned test never changes the status.

| Status | `error.code` | Meaning |
|---|---|---|
| 400 | `ERROR` | Validation failed (`encrypt_zip` not a boolean, short password, bad recipient/subject/message) |
| 401 / 403 | `ERROR` | Not authenticated / role not allowed |
| 404 | `ERROR` | Examination or patient not found or deleted |
| 409 | `EMAIL_PROVIDER_NOT_CONFIGURED` | The caller has no saved email provider |
| 410 | `ERROR` | The signed PDF is no longer available; the stale reference is cleared. Recreate the PDF first |
| 422 | `ERROR` | Examination is not a `pap_test`; no recipient email available; attachment over 10 MB |
| 500 | `ERROR` | Email settings temporarily unavailable |
| 502 | `EMAIL_AUTH_FAILED` / `EMAIL_CONNECTION_FAILED` / `EMAIL_REJECTED` | Same meaning as for `email-report` |

**Audit:** `PAP_ZIP_EMAIL_SENT` (`examinationId`, `patientId`, `recipientEmail`, `recipientOverridden`, `zipEncrypted`, `pdfSizeKB`, `deliveryStatus`) and, when the status changes, `PAP_STATUS_REVIEWED` (trigger `automatic_email`). Neither contains the ZIP password, the PDF or the message.

#### Marking a PAP test as reviewed manually

Use the regular `PUT /examinations/:id` with `status: "reviewed"` and the `etag` in the body. No additional status-transition rules apply.

---

## Email Provider Endpoints

Each doctor (or admin) stores **one** SMTP connection for sending reports from their own mailbox. All four endpoints act on the **authenticated user only** (no user id in the path); roles `doctor` and `admin`, `viewer` receives `403`. Nothing the endpoints return ever contains the password or any ciphertext field.

The row is stored in table `Users` with `PartitionKey = EMAIL_PROVIDER`, `RowKey = {userId}`; only the password is encrypted (see `03-security-architecture.md`, *Email provider credentials*).

### GET /profile/email-provider

Returns the caller's settings, or `{ "configured": false }` when nothing is saved (never `404`).

```json
{
  "success": true,
  "data": {
    "configured": true,
    "provider": "google",
    "host": "smtp.gmail.com",
    "port": 587,
    "security": "starttls",
    "username": "dr.ivanova@gmail.com",
    "from_email": "dr.ivanova@gmail.com",
    "from_name": "Dr. Maria Ivanova",
    "footer": "Dr. Maria Ivanova, Clinic Name, +359 ...",
    "secret_set": true,
    "last_tested_at": "2026-11-07T10:00:00.000Z",
    "last_test_status": "success",
    "etag": "W/\"datetime'2026-11-07T10%3A00%3A00.0000000Z'\""
  },
  "meta": { "timestamp": "2026-11-07T10:00:01Z", "request_id": "req_..." }
}
```

`last_tested_at` / `last_test_status` are omitted until a test was run and are cleared whenever the connection fields or the password change. `last_test_status` is `success` or an `EMAIL_*` failure code.

### PUT /profile/email-provider

Creates or updates the caller's settings.

```json
{
  "provider": "google",
  "host": "smtp.example.com",
  "port": 587,
  "security": "starttls",
  "username": "dr.ivanova@gmail.com",
  "password": "abcd efgh ijkl mnop",
  "from_email": "dr.ivanova@gmail.com",
  "from_name": "Dr. Maria Ivanova",
  "footer": "Clinic Name, +359 ...",
  "etag": "<etag from GET, required on update>"
}
```

| Field | Rule |
|---|---|
| `provider` | `google`, `yahoo` or `generic` (required) |
| `host`, `port`, `security` | For `google` / `yahoo` the server **overwrites** them with the preset (`smtp.gmail.com` / `smtp.mail.yahoo.com`, port `587`, `starttls`); client values are ignored. For `generic` all three are required: hostname without scheme/path/port, port 1–65535, `starttls` or `ssl`. |
| Host guard (generic) | The host must not resolve to loopback, private (RFC 1918), link-local / metadata (169.254.0.0/16), carrier-grade NAT, multicast or other reserved addresses (IPv4 and IPv6). Rejected with `400` `Host is not allowed`. Re-checked at send time. |
| `username` | 1–254 chars, no control characters |
| `password` | Max 512. **Required on create**; on update an empty/absent value keeps the stored secret. Trimmed; for `google` internal spaces are removed (app passwords are shown with spaces). |
| `from_email` | Valid single address, max 254; for `google` / `yahoo` it must equal `username` |
| `from_name` | Optional, max 100, no line breaks |
| `footer` | Optional, max 500, plain text, line breaks allowed, other control characters rejected |
| `etag` | Required on update (ETag in the body, per project convention) |

Behaviour:
- Changing `provider`, `host`, `port`, `security` or `username` with an empty password makes the server decrypt the stored secret with the **old** values and re-encrypt it with the **new** ones in the same write. If the old secret cannot be decrypted the request fails with `400` ("Stored password cannot be reused. Please enter the password again.").
- A secret written with the previous master key is re-encrypted with the current key on save.
- Success returns `200` with the same body as `GET` (including the new `etag`).

Errors: `400` validation (`error.details.errors[]`, or missing ETag / unusable stored password), `401`, `403`, `409` stale or invalid ETag (concurrency conflict — **not** "not configured" for this method), `500` `Email settings are temporarily unavailable` (master key missing or malformed; nothing is written).

Audit: `EMAIL_PROVIDER_SAVED` (`provider`, `host`, `port`, `security`, `username`, `fromEmail`, `credentialsReplaced`).

### DELETE /profile/email-provider

Hard-deletes the caller's row, including the encrypted secret. Idempotent: returns `200` `{ "message": "Email provider settings removed" }` also when nothing was stored. Audit `EMAIL_PROVIDER_DELETED` (`provider`) is written only when a row existed. Deleting a user account also purges that user's row.

### POST /profile/email-provider/test

Sends a short test message (no attachment, no footer) from the saved settings to the caller's own account email (`User.email`; nothing is taken from the request body).

Success `200`:

```json
{
  "success": true,
  "data": { "message": "Test email sent", "recipient_email": "dr.ivanova@gmail.com", "result": "success" },
  "meta": { "timestamp": "2026-11-07T10:00:00Z", "request_id": "req_..." }
}
```

The result (`lastTestedAt`, `lastTestStatus`) is persisted on the row, also for failures. Errors: `401`, `403`, `409` `EMAIL_PROVIDER_NOT_CONFIGURED`, `422` `No account email available`, `500` `Email settings are temporarily unavailable`, `502` `EMAIL_AUTH_FAILED` / `EMAIL_CONNECTION_FAILED` / `EMAIL_REJECTED` (same messages as above). Audit: `EMAIL_PROVIDER_TEST` (`result` = `success` or the failure code).

### Email error codes

| Code | HTTP | Meaning |
|---|---|---|
| `EMAIL_PROVIDER_NOT_CONFIGURED` | 409 | The caller has no saved provider (test and send) |
| `EMAIL_AUTH_FAILED` | 502 | Provider rejected the login |
| `EMAIL_CONNECTION_FAILED` | 502 | Cannot connect, TLS failure, timeout or blocked host |
| `EMAIL_REJECTED` | 502 | Provider rejected the message |

All other errors, including the email endpoints' `400`, `401`, `403`, `404`, `422`, `500`, use the generic `code: "ERROR"` of the shared response helper. Clients read `error.code` for the four codes above and `error.message` otherwise.

---

## User Management Endpoints

### GET /users

List users. Admin only.

**Request:**

```http
GET /api/v1/users?limit=20
Cookie: session_token=<signed-token>
```

**Query Parameters:**
- `limit` (optional): Items per page
- `continuation_token` (optional): Continuation token from previous response

**Response (200 OK):**

```json
{
  "success": true,
  "data": {
    "users": [
      {
        "id": "550e8400-e29b-41d4-a716-446655440000",
        "username": "dr.arabadzhikova",
        "full_name": "Dr. Arabadzhikova",
        "email": "arabadzhikova@hospital.bg",
        "role": "doctor",
        "is_active": true,
        "last_login": "2026-06-12T09:00:00Z",
        "created_at": "2026-01-01T00:00:00Z",
        "etag": "W/\"datetime'2026-01-01T00%3A00%3A00.0000000Z'\""
      }
    ],
    "pagination": {
      "limit": 20,
      "continuation_token": null,
      "has_more": false
    }
  },
  "meta": {
    "timestamp": "2026-06-12T11:35:00Z",
    "request_id": "req_users_list_001"
  }
}
```

---

### POST /users

Create a new user. Admin only.

**Request:**

```http
POST /api/v1/users
Cookie: session_token=<signed-token>
Content-Type: application/json

{
  "username": "dr.petrov",
  "password": "SecureP@ss123",
  "full_name": "Dr. Petrov",
  "email": "petrov@hospital.bg",
  "role": "doctor"
}
```

**Response (201 Created):**

```json
{
  "success": true,
  "data": {
    "id": "880e8400-e29b-41d4-a716-446655440003",
    "username": "dr.petrov",
    "full_name": "Dr. Petrov",
    "email": "petrov@hospital.bg",
    "role": "doctor",
    "is_active": true,
    "created_at": "2026-06-12T11:36:00Z",
    "etag": "W/\"datetime'2026-06-12T11%3A36%3A00.0000000Z'\""
  },
  "meta": {
    "timestamp": "2026-06-12T11:36:00Z",
    "request_id": "req_users_create_001"
  }
}
```

**Errors:**
- `409 Conflict`: Username already exists
- `422 Unprocessable Entity`: Validation errors

---

### PUT /users/:id

Update a user profile or role. Admin only, except self-service profile updates if enabled later.

**Request:**

```http
PUT /api/v1/users/880e8400-e29b-41d4-a716-446655440003
Cookie: session_token=<signed-token>
Content-Type: application/json
If-Match: W/"datetime'2026-06-12T11%3A36%3A00.0000000Z'"

{
  "full_name": "Dr. Ivan Petrov",
  "role": "doctor",
  "is_active": true
}
```

**Response (200 OK):**

```json
{
  "success": true,
  "data": {
    "id": "880e8400-e29b-41d4-a716-446655440003",
    "username": "dr.petrov",
    "full_name": "Dr. Ivan Petrov",
    "email": "petrov@hospital.bg",
    "role": "doctor",
    "is_active": true,
    "updated_at": "2026-06-12T11:40:00Z",
    "etag": "W/\"datetime'2026-06-12T11%3A40%3A00.0000000Z'\""
  },
  "meta": {
    "timestamp": "2026-06-12T11:40:00Z",
    "request_id": "req_users_update_001"
  }
}
```

---

## Audit Log Endpoints

### GET /audit-logs

Get audit logs. Admin only.

**Request:**

```http
GET /api/v1/audit-logs?limit=50&action=login&month=2026-06
Cookie: session_token=<signed-token>
```

**Query Parameters:**
- `user_id` (optional): Filter by user
- `action` (optional): Filter by action
- `resource_type` (optional): Filter by resource type
- `from_date` (optional): Filter from date
- `to_date` (optional): Filter to date
- `month` (optional): Preferred partition hint for efficient retrieval
- `limit` (optional): Items per page
- `continuation_token` (optional): Continuation token from previous response

**Response (200 OK):**

```json
{
  "success": true,
  "data": {
    "logs": [
      {
        "id": "990e8400-e29b-41d4-a716-446655440004",
        "user_id": "550e8400-e29b-41d4-a716-446655440000",
        "user_name": "Dr. Arabadzhikova",
        "action": "login",
        "resource_type": null,
        "resource_id": null,
        "ip_address": "192.168.1.100",
        "created_at": "2026-06-12T09:00:00Z"
      }
    ],
    "pagination": {
      "limit": 50,
      "continuation_token": null,
      "has_more": false
    }
  },
  "meta": {
    "timestamp": "2026-06-12T11:45:00Z",
    "request_id": "req_audit_list_001"
  }
}
```

---

## Error Handling

### Error Codes

| Code | Description |
|------|-------------|
| `VALIDATION_ERROR` | Input validation failed |
| `AUTHENTICATION_ERROR` | Authentication failed |
| `AUTHORIZATION_ERROR` | Insufficient permissions |
| `NOT_FOUND` | Resource not found |
| `CONFLICT` | Resource conflict or concurrency mismatch |
| `RATE_LIMIT_EXCEEDED` | Too many requests (not implemented for the email endpoints, see decision A-08 in `send-by-email-req-spec.md`) |
| `EMAIL_PROVIDER_NOT_CONFIGURED` | Sender has no email provider saved (HTTP 409) |
| `EMAIL_AUTH_FAILED` | SMTP server rejected the login (HTTP 502) |
| `EMAIL_CONNECTION_FAILED` | SMTP server unreachable, TLS failure or timeout (HTTP 502) |
| `EMAIL_REJECTED` | SMTP server rejected the sender, recipient or message (HTTP 502) |

| `INTERNAL_ERROR` | Server error |
| `ACCOUNT_LOCKED` | Account temporarily locked |

> Only the `EMAIL_*` codes above are emitted as specific `error.code` values by the email endpoints. All other errors use the generic code `ERROR`; rely on the HTTP status.

### Example Error Responses

**Validation Error (422):**

```json
{
  "success": false,
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Invalid input data",
    "details": [
      {
        "field": "age",
        "message": "Age must be between 15 and 50"
      },
      {
        "field": "email",
        "message": "Invalid email format"
      }
    ]
  },
  "meta": {
    "timestamp": "2026-06-12T11:50:00Z",
    "request_id": "req_error_001"
  }
}
```

**Authentication Error (401):**

```json
{
  "success": false,
  "error": {
    "code": "AUTHENTICATION_ERROR",
    "message": "Invalid credentials"
  },
  "meta": {
    "timestamp": "2026-06-12T11:50:10Z",
    "request_id": "req_error_002"
  }
}
```

**Authorization Error (403):**

```json
{
  "success": false,
  "error": {
    "code": "AUTHORIZATION_ERROR",
    "message": "Insufficient permissions to perform this action"
  },
  "meta": {
    "timestamp": "2026-06-12T11:50:20Z",
    "request_id": "req_error_003"
  }
}
```

**Conflict Error (409):**

```json
{
  "success": false,
  "error": {
    "code": "CONFLICT",
    "message": "The resource was modified by another request"
  },
  "meta": {
    "timestamp": "2026-06-12T11:50:30Z",
    "request_id": "req_error_004"
  }
}
```

**Job Not Ready Error (409):**

```json
{
  "success": false,
  "error": {
    "code": "JOB_NOT_READY",
    "message": "The requested report is not ready yet"
  },
  "meta": {
    "timestamp": "2026-06-12T11:50:40Z",
    "request_id": "req_error_005"
  }
}
```

**Not Found Error (404):**

```json
{
  "success": false,
  "error": {
    "code": "NOT_FOUND",
    "message": "Patient not found"
  },
  "meta": {
    "timestamp": "2026-06-12T11:50:50Z",
    "request_id": "req_error_006"
  }
}
```

---

**Related Documents:**
- 01-architecture-overview.md - System architecture
- 03-security-architecture.md - Security implementation
- 05-deployment-guide.md - Deployment and operations