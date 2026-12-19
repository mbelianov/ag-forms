# Known Issues

Bugs confirmed but deferred for later resolution.

---

## KI-001 · Missing `InlineLoading` import in `PatientDetailPage`

- **File:** `frontend/src/pages/PatientDetailPage.tsx` (line 331)
- **Symptom:** Intermittent "Something went wrong" screen with a "Reload Page" button when navigating to a patient's detail page. Clicking reload usually shows the page normally.
- **Root cause:** `InlineLoading` is used on line 331 inside the examinations section (`isLoadingExaminations ? <InlineLoading ... />`) but is not included in the `@carbon/react` import block. When the component first mounts, `isLoadingExaminations` is `true` and React tries to render `<InlineLoading />`, which is `undefined`. This throws a render-time `ReferenceError` that is caught by the top-level `ErrorBoundary` in `App.tsx`, which replaces the entire page with the "Something went wrong" tile.
- **Why reload sometimes works:** `window.location.reload()` tears down and re-mounts the full React tree. On the fresh mount, if the examinations API response arrives fast enough (warm cache, small payload), `isLoadingExaminations` flips to `false` before React reaches that branch, bypassing the crash. The outcome is therefore timing-dependent — not a real fix.
- **Same class as:** TASK-001 (identical root cause in `PatientsPage.tsx`, already fixed).
- **Fix:** Add `InlineLoading` to the existing `@carbon/react` import statement in `PatientDetailPage.tsx`.
- **Priority:** P0 · Blocker (intermittent crash)
- **Status:** ✅ Resolved — `InlineLoading` is now imported at line 9 of `PatientDetailPage.tsx`.

---

## KI-002 · `CalculateExamination` backend endpoint is unreachable and contains formula bugs

- **Files:**
  - `api/src/functions/CalculateExamination.ts` (backend endpoint)
  - `frontend/src/utils/calculations.ts` (actual calculation engine)
  - `frontend/src/components/ExaminationForm.tsx` (calls calculations.ts directly)
- **Symptom:** The endpoint `POST /v1/examinations/{id}/calculate` is registered but produces no user-visible effect because no frontend code calls it.
- **Root cause — three distinct problems:**

  1. **Not wired up.** `examinationService.ts` has no method for the `/calculate` route. `ExaminationForm.tsx` calls `calculations.ts` functions directly on button click (pure client-side); results are included in the normal create/update payload. The backend endpoint is never invoked.

  2. **EFW formula: wrong unit scale.** The backend `calculateEFW()` comments say "Hadlock formula" and the coefficients match, but the inputs are in **mm** and are never converted to **cm** before being applied. The frontend `calcEFW()` correctly divides each input by 10 before using the same coefficients. For a typical BPD=70mm, the backend would compute `log₁₀(EFW) = 1.335 − 0.0034×(220×50) + ...` (AC and FL as mm), yielding a wildly incorrect weight. Additionally, the backend `hc` parameter is accepted but **silently ignored** in the computation; only AC, FL, and optionally BPD are used.

  3. **GA from biometry: wrong target field.** The backend `calculateGestationalAge()` writes its result to `examination.gestationalAge` — the field that holds the clinician-entered **LMP-based** GA — instead of `gestationalAgeFromBiometry`. If the endpoint were ever called it would overwrite the LMP-derived value with a biometry-derived estimate, losing the clinical distinction between the two. The frontend correctly targets `gestationalAgeFromBiometry`.

- **Formula divergence (GA from biometry):** Beyond the field mismatch, the algorithms differ entirely. The backend averages four independent per-measurement polynomials (each operating on raw mm values). The frontend uses a single 4-parameter combined regression `GA = 10.85 + 0.06(HC_cm × FL_cm) + 0.67(BPD_cm) + 0.168(AC_cm)` that requires all four inputs in cm. The two approaches will not produce the same result.

- **Fix options:**
  - **Option A (chosen):** Delete `CalculateExamination.ts`. All calculation logic already lives in the frontend; a server-side recalculation endpoint adds no value with the current architecture.
  - **Option B:** If a server-side endpoint is wanted (e.g., for batch jobs or non-UI clients), rewrite it to mirror `calculations.ts` exactly: convert mm → cm, use the identical Hadlock and combined-regression formulas, and write GA results to `gestationalAgeFromBiometry`. Then wire up `examinationService.ts` to call it.
- **Priority:** P2 · Non-blocking (endpoint is unreachable; existing UI behaviour is unaffected)
- **Status:** ✅ Resolved — deleted per Option A. `api/src/functions/CalculateExamination.ts` removed; `calculateExamination` import and its test block removed from `api/src/tests/integration/examinations.test.ts`; ST-03 marked done in `docs2/backend-test-suite-plan.md`.

---

## KI-003 · DR1-03 patient detail exam filter lacks load-more support in current UI

- **Related requirement:** `DR1-03`
- **File:** `frontend/src/pages/PatientDetailPage.tsx`
- **Symptom:** The patient detail page now supports filtering exams by type, but the requirement to keep filtered pagination working with a "Load More" flow could not be fully implemented.
- **Root cause:** [`PatientDetailPage`](../frontend/src/pages/PatientDetailPage.tsx) did not have an existing load-more control, continuation-token flow, or pagination UI for the examinations table. The plan for DR1-03 assumed there was an existing "Load More" handler to extend, but only a single fetch-and-render flow existed. As a result, the type filter and server refetch were implemented, but there is no current UI affordance to request subsequent filtered pages.
- **Impact:** Filtering by exam type works for the initially returned page of results, but users cannot load additional filtered pages from the patient detail exam table.
- **Fix:** Add a dedicated filtered pagination/load-more UX to [`PatientDetailPage`](../frontend/src/pages/PatientDetailPage.tsx) that stores and reuses the continuation token for the active `selectedExamType`.
- **Priority:** P2 · Non-blocking
- **Status:** Superseded by KI-004

---

## KI-004 · `PatientDetailPage` exam sub-table shows only the first server page when filtered by type

- **Related requirement:** DR3-01 (supersedes KI-003)
- **File:** `frontend/src/pages/PatientDetailPage.tsx`
- **Symptom:** When a type filter is selected in the exam sub-table on the Patient Detail page, at most 50 examinations are shown (the default backend page size). There is no "Load More" control, and the `continuationToken` returned by `GET /v1/examinations` is discarded.
- **Decision:** A patient accumulating more than 50 examinations of a single type is considered an **edge case** in the current clinical usage profile. Implementing server-side load-more pagination inside a detail-page sub-table adds meaningful complexity (continuation-token state, append-vs-replace logic, a conditionally visible button) for a scenario that is unlikely to occur in practice.
- **Accepted behaviour:** The exam sub-table on `PatientDetailPage` fetches a single page of results per filter selection. Client-side filtering over that page is sufficient for the expected data volumes.
- **If the edge case materialises:** Revisit this issue. The implementation path is documented in the original DR3-01 defect report (`docs/DEFECTS-ROUND3.md`) and in the removed REQ-3-01 section of the Round 3 requirements spec (removed in the UX improvement pass — see git history). The backend `GET /v1/examinations` endpoint already supports `continuationToken` and `examination_type` query parameters; no backend changes would be needed.
- **Priority:** P3 · Low — accepted edge case
- **Status:** Deferred / Won't fix unless usage patterns change

---

## KI-005 · O(N) full-table scan for total-count metrics is unbounded at scale

- **Affects:**
  - `api/src/functions/GetPatientsCount.ts` — `GET /v1/patients-count` (used by [`DashboardPage`](../frontend/src/pages/DashboardPage.tsx:47))
  - `api/src/functions/GetExaminations.ts` — no examinations-count endpoint exists yet; a `GET /v1/examinations-count` endpoint is required to fix Defect 1 from `defects-r5.txt` (Dashboard "Total Examinations" tile) and to surface filtered totals on the All Exams page (Change 3, same doc)
- **Symptom:** No user-visible symptom at current data volumes. As the patient and examination record counts grow, the count queries will take progressively longer, eventually causing dashboard load latency or Azure Function timeout (default 5 min, but the 30 s HTTP timeout is hit first).
- **Root cause:** Azure Table Storage has no `COUNT(*)` aggregate. The only way to count rows is to iterate over every matching entity. [`GetPatientsCount.ts:22`](../api/src/functions/GetPatientsCount.ts:22) does exactly this — a full scan of the `PATIENT` partition selecting only `PartitionKey` to minimise payload, but still one round-trip unit per entity page (~1 000 entities per page). The same pattern would be replicated for examinations. Both are unbounded O(N) operations.
- **Scale at which this becomes a problem:** Azure Table Storage pages entities in batches of up to 1 000. At 10 000 patients, the count scan issues ~10 sequential HTTP calls to the storage emulator/service. At 100 000 patients it issues ~100. With a conservative 20 ms per page-turn, 100 000 records ≈ 2 s just in storage round-trips, not counting deserialization.
- **Why the current `select: ['PartitionKey']` mitigates but does not solve it:** Projecting only `PartitionKey` reduces per-entity payload size but Azure Table Storage still returns full pages of OData entities; it does not support server-side aggregation. The network and iteration cost scales linearly regardless.

### Candidate solutions (ranked by implementation cost vs. benefit)

| Option | Approach | Cost | Benefit |
|--------|----------|------|---------|
| **A — Denormalized counter row (recommended)** | Maintain a dedicated `COUNTERS/PATIENT_COUNT` and `COUNTERS/EXAM_COUNT` entity in the respective tables. Increment on create, decrement on soft-delete (set `isDeleted = true`). The count endpoint reads a single entity instead of scanning. | Medium — requires coordinated writes in [`CreatePatient.ts`](../api/src/functions/CreatePatient.ts), [`DeletePatient.ts`](../api/src/functions/DeletePatient.ts), [`CreateExamination.ts`](../api/src/functions/CreateExamination.ts), [`DeleteExamination.ts`](../api/src/functions/DeleteExamination.ts). Optimistic concurrency on the counter row (same retry pattern as [`mrnGenerator.ts`](../api/src/utils/mrnGenerator.ts)) handles concurrent writes. | O(1) read. Accurate for total counts. No scan. |
| **B — Cached scan with TTL** | Keep the current scan but cache the result in memory (Azure Function host is long-lived between invocations in consumption plan during warm periods) or in a dedicated `Cache` table row with a `cachedAt` timestamp. Re-run the scan only when the cached value is stale (e.g., TTL = 5 min). | Low — add a cache read/write around the existing loop. | Reduces scan frequency dramatically under normal dashboard usage. Count may lag by up to TTL. |
| **C — Separate Counts table (like MRN `Counters`)** | A dedicated `Counters` Azure Table already exists for MRN generation ([`mrnGenerator.ts`](../api/src/utils/mrnGenerator.ts)). Add `PATIENT_TOTAL` and `EXAM_TOTAL` rows there. Same increments/decrements as Option A but reuses the existing table and the existing optimistic-concurrency retry helper. | Low-Medium — same coordinated writes as A, but no new table needed. | O(1) read. Consistent with existing counter pattern in the codebase. **This is the preferred variant of Option A.** |
| **D — Accept the scan (current state)** | Do nothing until a performance problem is observed in production. | Zero | Risk of dashboard timeout at scale; acceptable only if the dataset is expected to remain small (< 5 000 records). |

- **Recommended path:** Option C — extend the existing `Counters` table (already used by `mrnGenerator.ts`) with `PATIENT_TOTAL` and `EXAM_TOTAL` partition rows. Update create/delete functions to increment/decrement with optimistic-concurrency retries. Count endpoints become single-entity reads. This is consistent with the established pattern, adds no new infrastructure, and scales to any data volume.
- **Priority:** P3 · Low — no current impact; becomes P1 if data volume exceeds ~20 000 combined records
- **Status:** ✅ Resolved — Option C is now fully implemented. Patient and examination counters (PATIENT_TOTAL and EXAM_TOTAL) are tracked in the Counters table, decremented on deletions (including cascade-deletes), and queried in O(1) time by count endpoints.

---

## KI-006 · `SearchPatients` endpoint allows silent bulk patient enumeration

- **File:** `api/src/functions/SearchPatients.ts` (lines 9, 53–71, 73–77)
- **Severity:** 🟡 Medium — insider / stolen-credential threat; no unauthenticated exposure
- **Priority:** P2 · Non-blocking at current data volumes; elevate to P1 for GDPR compliance review
- **Status:** 🎯 Planned — Approved for the upcoming refactoring sprint (P1 · Security compliance). Will implement Option A (Search audit logging via `logAuditEvent()`).

### Symptom

Any authenticated user (including `viewer` role) can retrieve the full patient list — names, phone numbers, email addresses, birth dates, and addresses — by issuing a small number of sequential search requests. There is no audit trail for search queries.

### Root Cause Analysis

#### Storage layout

Patient creation writes two rows to the `Patients` table (see [`CreatePatient.ts:81-88`](../api/src/functions/CreatePatient.ts:81)):

```
PartitionKey              | RowKey
--------------------------|---------------------------------
PATIENT                   | {patientId}            ← primary record
PATIENT_SEARCH_{bucket}   | {normalizedName}_{patientId}   ← search index
```

`bucket` is the 4-hex Unicode code-point of the first character of the normalised name (e.g. `0061` for Latin "a", `0438` for Cyrillic "и"). The search index row key starts with the full normalised name, so a prefix query for `"ив"` hits only rows whose name starts with "ив" within the `PATIENT_SEARCH_0438` partition.

#### How the endpoint works

[`SearchPatients.ts:53-58`](../api/src/functions/SearchPatients.ts:53) calls `queryEntities()` with:

- `partitionKey = PATIENT_SEARCH_{bucket}` (derived from the first character of the search term)
- `rowKeyPrefix = normalizedSearch` (the full 2+ character search string)

[`tableClient.ts:80`](../api/src/utils/tableClient.ts:80) turns this into an OData range query:

```
RowKey ge '{prefix}' and RowKey lt '{prefix}\uFFFF'
```

The function then fetches the full `PATIENT` entity for each matching search row (one `getEntity` call per result), assembles all matching patients, and returns them with no pagination and no audit event. The `MAX_RESULTS = 1000` cap is a deliberate product requirement (D4-02 in [`REQUIREMENTS.md:219`](../docs2/REQUIREMENTS.md:219)): the endpoint must return **all** matches for a given prefix so the frontend can display a complete result set.

#### Enumeration attack

The minimum search length is 2 characters ([`SearchPatients.ts:47-49`](../api/src/functions/SearchPatients.ts:47)). Because the row key prefix is the full normalised name, a 2-character query like `"ив"` returns only patients whose names start with "ив", not the entire "и" bucket. This makes single-character enumeration impossible — but systematic 2-character enumeration remains feasible:

- For a Bulgarian clinical deployment the practical character space is ~30 Cyrillic + ~26 Latin starting characters, each with ~10–30 common second characters ≈ roughly 200–400 prefix pairs to cover the entire patient population.
- Each request returns **all** matching patients for a given prefix — required by D4-02. In practice results per prefix pair will be small (name distribution across prefixes is sparse), but an attacker systematically submitting every common 2-character combination will collect the full dataset.
- The total number of requests needed to enumerate the full patient list is proportional to the number of distinct 2-character name prefixes in the dataset — at worst a few hundred requests, taking seconds with a simple script.

#### Why this is silent

[`SearchPatients.ts:73-77`](../api/src/functions/SearchPatients.ts:73) logs to the Azure Functions invocation trace:

```ts
context.log('Patient search completed:', {
    searchTerm: normalizedSearch,
    resultCount: patients.length,
    requestedBy: user.userId
});
```

This goes to the Functions host trace — it is **not** written to the `AuditLogs` table. The `GET /v1/audit-logs` endpoint (admin-only) therefore shows no record of search queries. An admin reviewing the audit log for suspicious activity would see no signal from a bulk enumeration run.

#### Comparison with `GetPatients`

`GET /v1/patients` (paginated, max 100 per page) is the other patient listing endpoint. It uses cursor-based continuation tokens, so bulk extraction via that route requires many sequential pages each requiring the previous page's token — the access pattern is visible as a long chain of requests. `SearchPatients` has no pagination and no continuation tokens, making repeated queries structurally indistinguishable from normal typeahead usage.

### Impact

- **Data exposed per request:** Full `Patient` entity — `name`, `phone`, `email`, `address`, `birthDate`, `patientId`, `createdAt`, `updatedAt`, `createdBy` — all fields that constitute personal data under GDPR and healthcare data protection regulations.
- **Who can exploit it:** Any holder of a valid session cookie or Bearer token, including `viewer`-role accounts (read-only, lowest privilege level).
- **Precondition:** Valid authenticated session. Unauthenticated requests are rejected with 401.
- **Detection difficulty:** High — search queries are functionally identical to legitimate typeahead usage; only the volume and breadth of prefixes queried distinguishes an enumeration from normal use, and that signal is only visible in Functions host traces, not in the application audit log.

### Candidate Mitigations (ranked by implementation cost)

| Option | Change | Cost | Effect |
|--------|--------|------|--------|
| **A — Audit search queries** | Call `logAuditEvent('PATIENT_SEARCH', ...)` inside `SearchPatients.ts` with `userId`, `searchTerm`, and `resultCount`. | Low — one function call | Enumeration attempts become visible to admins in `GET /v1/audit-logs`. Does not prevent extraction but enables detection and forensic response. |
| **B — Reduce `MAX_RESULTS`** | **Not viable.** Requirement D4-02 mandates that all prefix matches are returned. Any cap below the full match count would break the patients search UI. Changing this requires a product decision to revise D4-02. | — | Blocked by D4-02. |
| **C — Request-level rate limiting** | Apply per-user rate limiting on the search endpoint (e.g. max 30 requests/minute). | Medium — requires Azure API Management or a counter-based in-process rate limiter | Makes systematic enumeration take hours instead of seconds; practical deterrent against scripted extraction. |

**Recommended path:** Implement **A** (audit logging) immediately — one function call, no product impact, closes the compliance gap of untracked PII access. Option C (rate limiting) is the stronger preventive control but belongs at the infrastructure layer (Azure API Management), consistent with the approach taken for Finding #9 in the security plan.

### Notes

- `MAX_RESULTS = 1000` is set by requirement D4-02 ([`REQUIREMENTS.md:219`](../docs2/REQUIREMENTS.md:219)), which mandates that all matches for a given prefix are returned. Reducing this cap would require a product decision to revise D4-02, not just a security change.
- Audit logging for search is also needed for compliance independently of the enumeration risk — any access to PII in a clinical system should be traceable.
- Finding #9 in `security-fixes-impl-plan.md` addresses rate limiting for the `Register` endpoint via an infrastructure note; the same infrastructure recommendation applies here.
- **CR-2 note:** The new `pap_expert` role may search patients (the expert's patient list and details are read-only and show PAP tests only, in the UI). This does not change the exposure above; it adds one more role that can call the search endpoint (see KI-027).

---

## KI-007 · Joi strict TLD validation rejects valid internal email addresses on user creation

- **Affects:**
  - `api/src/utils/validation.ts` — `emailField` (line 43), shared by both `registerSchema` and `userSchema`
  - `api/src/functions/Register.ts` — `POST /v1/auth/register` (first user and subsequent user registration via `manage-data.ps1`)
  - `api/src/functions/CreateUser.ts` — `POST /v1/users` (Create User form in the UI)
- **Symptom:** HTTP 400 "Validation error" is returned when the submitted email address uses a TLD that is not in Joi's built-in allowlist. Observed on first-user registration via `manage-data.ps1` and on the Create User page in the UI.
- **Root cause:** `emailField` is defined as `Joi.string().email().required()` with no TLD options. Joi 17's `.email()` defaults to `{ tlds: { allow: true } }`, which validates the domain TLD against an internal allowlist of real public TLDs. Email addresses commonly used in development and internal deployments — such as `admin@localhost`, `doctor@hospital.internal`, `user@example.test`, or any address whose TLD is not on the public internet — are rejected even though they are syntactically valid.
- **Scope:** Both entry points for user creation hit the same shared field definition:
  - `manage-data.ps1` → `POST /v1/auth/register` → `validateRegister` → `registerSchema` → `emailField`
  - UI Create User page → `POST /v1/users` → `validateUser` → `userSchema` → `emailField`
  
  The UI performs its own client-side email validation at [`CreateUserPage.tsx:44`](../frontend/src/pages/CreateUserPage.tsx:44) using a simple regex (`/^[^\s@]+@[^\s@]+\.[^\s@]+$/`) that does not check TLDs. This client-side check passes for addresses like `admin@hospital.internal`, but the server-side Joi check then rejects them, returning a 400 that surfaces as an error notification in the UI.
- **Fix:** Add `{ tlds: { allow: false } }` to the `emailField` definition in `validation.ts`. This disables TLD checking while preserving all other structural email validation (must contain `@`, must have a domain part, etc.):

  ```ts
  // api/src/utils/validation.ts — line 43
  const emailField = Joi.string()
      .email({ tlds: { allow: false } })
      .required()
      .messages({
          'string.email': 'Email must be a valid email address',
          'any.required': 'Email is required'
      });
  ```

  This is a one-line change to a shared field that fixes both `registerSchema` and `userSchema` simultaneously. No schema structure change, no new fields, no migration needed.
- **Priority:** P1 · High — blocks first-user bootstrap via `manage-data.ps1` and blocks user creation via the UI for any email address with a non-public TLD
- **Status:** 🎯 Planned — Approved for the upcoming refactoring sprint (P1 · Dev-Loop). Will disable strict Joi TLD checking by using `.email({ tlds: { allow: false } })` in `validation.ts`.

---

## KI-008 · `LA` and `LC` fields in `ExaminationForm` are inlined instead of using the shared `.map()` loop

- **File:** `frontend/src/components/ExaminationForm.tsx` (lines 882–903)
- **Symptom:** None — purely a code-style inconsistency with no functional impact.
- **Root cause:** The biometry row that renders `tcd`, `cm`, `ofd`, `vp`, `nuchalFold`, `nb`, `apad`, and `tad` uses a single `.map()` loop with a shared `labels` lookup. `LA` and `LC` were added later as part of TASK-035 and were bolted on as two manually inlined `<TextInput>` elements after the loop, rather than being inserted into the existing array and `labels` map.
- **Fix:** Add `'la'` and `'lc'` to the `.map()` field array at line 882 and their label strings to the `labels` object inside the loop:

  ```tsx
  {(['tcd', 'cm', 'ofd', 'vp', 'nuchalFold', 'nb', 'apad', 'tad', 'la', 'lc'] as const).map((field) => {
    const labels: Record<string, string> = {
      tcd: 'TCD (mm)', cm: 'CM (mm)', ofd: 'OFD (mm)', vp: 'Vp (mm)',
      nuchalFold: 'Nuchal Fold (mm)', nb: 'NB (mm)', apad: 'APAD (mm)', tad: 'TAD (mm)',
      la: 'LA — Left Atrium (mm)', lc: 'LC — Left Cardiac (mm)',
    };
    ...
  })}
  ```

  Remove the two standalone `<TextInput>` elements for `la` and `lc` at lines 902–903.
- **Priority:** P4 · Cosmetic — no functional or user-visible impact
- **Status:** ✅ Resolved / Obsolete — The entire biometry form has been modularized and extracted to `BiometrySection.tsx`. Standalone fields like `la`, `lc`, `vp`, `cm`, `nb`, and `nuchalFold` are individually positioned inside a 3-column CSS grid with empty filler cells, completely rendering the old `.map()` loop design obsolete.

---

## KI-009 · Biometry percentile fields in edit form are not populated on load, and percentiles are never persisted

- **Affects:**
  - `frontend/src/components/sections/BiometrySection.tsx`
  - `frontend/src/hooks/useExaminationForm.ts`
  - `frontend/src/pages/ExaminationDetailPage.tsx`
  - `frontend/src/services/viewModelBuilders.ts` (PDF)
- **Exam types:** `ultrasound_prenatal` (Single Fetus) and `ultrasound_prenatal_twins` (Twins) — both affected identically. First Trimester exams are not affected (no percentile column exists for FT).
- **Symptom:** When editing a Prenatal exam that already has biometry measurements saved (BPD, HC, AC, FL), the BPD Percentile, HC Percentile, AC Percentile, FL Percentile, and EFW Percentile input fields in the Biometry section all appear empty. The user must manually click **"Biometry / EFW"** to repopulate them. For twins exams both fetus columns are affected.
- **Root cause — two compounding problems:**

  1. **Percentile state is purely local and ephemeral.** In `BiometrySection.tsx` the percentile values are held in `useState` (`percentiles`, `efwPercentile`) which initialises to `undefined` on every mount. There is no `useEffect` that seeds these values from the incoming `data` prop on edit load. The only code path that sets them is the `handleCalcBiometryEFW` click handler — so they are always blank until the user clicks the button.

  2. **Percentiles are never saved to the backend.** The `formData` object in `useExaminationForm.ts` has no fields for percentile values, and the submit payload never includes them. Even if the auto-calculate button is clicked, the computed percentiles are discarded on form submit. On the detail view, `ExaminationDetailPage.tsx` re-computes percentiles client-side using `calcBiometryPercentiles()` each time the page loads; there is no stored source of truth.

- **Consequence:** Percentiles cannot be entered manually (inputs are `readOnly`), cannot be saved, and cannot survive a page reload. There is no way for a clinician to record a percentile value obtained from an external tool (e.g. a dedicated fetal growth calculator), which is a required clinical workflow.
- **Fix:** See implementation plan `docs2/percentiles-persistence-plan.md`. In summary:
  - Add `BiometryPercentileData` type to both API and frontend type definitions.
  - Add `biometryPercentiles` / `biometryPercentiles2` JSON-string columns to the Azure Table Storage row, following the same serialization/deserialization pattern as `biometry` / `biometry2`.
  - Lift percentile state out of `BiometrySection` into `formData`; make the inputs fully editable and controlled.
  - Seed `formData` percentile fields from `examination.biometryPercentiles` on edit load.
  - Include percentiles in create/update request payloads.
  - Replace client-side recomputation in `ExaminationDetailPage` and `viewModelBuilders` with reads from the stored field.
- **Priority:** P1 · High — blocks manual percentile entry, a required clinical workflow
- **Status:** ✅ Resolved — Percentiles persistence is fully implemented. The percentile, GA, and `IsManual` override flags are mapped directly inside the existing `biometry` and `biometry2` JSON-string properties on the `Examination` entity. Auto-calculation runs reactively via `useBiometryAutoCalc.ts`. Seeding on edit-load and view-model rendering are fully operational.

---

## KI-010 · First Trimester exam data uses a different storage layout than Prenatal exams — all clinical data is inside the `data` JSON blob

- **Type:** Architectural note — not a bug. Documents a non-obvious storage asymmetry that affects any future work on FT exams.
- **Affects:**
  - `api/src/functions/CreateExamination.ts`
  - `api/src/functions/UpdateExamination.ts`
  - `api/src/functions/GetExamination.ts`
  - `api/src/types/index.ts` (`ExaminationData`, `FtBiometry`, `FtMarkers`, `FtUltrasoundFindings`, `FtDoppler`)
  - `frontend/src/hooks/useExaminationForm.ts` (FT form-state seeding)
  - `frontend/src/services/viewModelBuilders.ts` (FT PDF rendering)

### Storage layout comparison

Every examination row in the `Examinations` Azure Table Storage table is a flat bag of typed columns. Prenatal exams and First Trimester exams share the same partition/row key scheme and the same scalar columns (`examDate`, `gestationalAge`, `status`, `mrn`, etc.), but differ significantly in how clinical data is stored:

**Prenatal (`ultrasound_prenatal`, `ultrasound_prenatal_twins`):**

| Column | Content |
|--------|---------|
| `biometry` | JSON string — `{ bpd, hc, ac, fl, efw, ofd, vp, … }` |
| `doppler` | JSON string — `{ pi, ri, utADexPI, … }` |
| `biometry2` | JSON string — Twin 2 biometry (absent on single-fetus rows) |
| `doppler2` | JSON string — Twin 2 doppler (absent on single-fetus rows) |
| `data` | JSON string — `{ pregnancy_data, ultrasound_findings, anatomy, twin2_ultrasound_findings, twin2_anatomy, comments }` |

**First Trimester (`ultrasound_first_trimester`, `ultrasound_first_trimester_twins`):**

| Column | Content |
|--------|---------|
| `biometry` | **absent** |
| `doppler` | **absent** |
| `biometry2` | **absent** |
| `doppler2` | **absent** |
| `data` | JSON string — contains **all** clinical sub-data: `pregnancy_data`, `ft_biometry`, `ft_markers`, `ft_ultrasound`, `ft_anatomy`, `ft_doppler`, and for twins `twin2_ft_biometry`, `twin2_ft_markers`, `twin2_ft_ultrasound`, `twin2_ft_anatomy`, `twin2_ft_doppler` |

For a single-fetus FT exam the `data` blob looks like:

```json
{
  "pregnancy_data": { "last_menstrual_period": "2024-09-15", "obstetric_history": "G1P0" },
  "ft_ultrasound":  { "placenta": "anterior", "heartRate": 162, "umbilicalCord": "3 vessels" },
  "ft_biometry":    { "crl": 58.2, "gaFromCrl": "12w 3d", "nt": 1.4, "nb": 2.1, "puls": 162 },
  "ft_markers":     { "arrhythmia": "no", "tricuspidRegurgitation": "no", "placenta": "normal", … },
  "ft_anatomy":     { "head": "normal", "brain": "normal", … },
  "ft_doppler":     { "utADexPI": 1.12, "utADexRI": 0.58, "utASinPI": 1.08, "utASinRI": 0.55 }
}
```

For an FT twins exam, the same blob also carries `twin2_ft_biometry`, `twin2_ft_markers`, `twin2_ft_ultrasound`, `twin2_ft_anatomy`, and `twin2_ft_doppler` alongside the fetus-1 keys.

### Why this matters

1. **No top-level `biometry` column for FT.** Any code that reads `examination.biometry` (e.g. `ExaminationDetailPage`, `viewModelBuilders`) receives `undefined` for FT exams. FT biometry is accessed as `examination.data?.ft_biometry`. This is currently handled correctly, but the asymmetry is a latent trap for new features.

2. **`gestationalAgeFromBiometry` is unused for FT.** Prenatal exams store GA derived from biometry in the top-level `gestationalAgeFromBiometry` column. For FT exams, GA derived from CRL is stored inside `data.ft_biometry.gaFromCrl` — one extra level of nesting, a different field name, and only accessible after parsing the `data` JSON blob.

3. **Percentile persistence (KI-009) does not apply to FT.** The planned `biometryPercentiles` / `biometryPercentiles2` columns will only be relevant for prenatal exam types. FT exams have no corresponding percentile calculations in the current clinical model.

4. **Adding new FT-specific fields requires modifying `ExaminationData`** (`api/src/types/index.ts` and `frontend/src/types/index.ts`) and the `data` JSON blob — not adding a new top-level column. This is in contrast to prenatal extensions (e.g. `biometry2`, `doppler2`) which each got their own top-level column.

5. **`GetExamination.ts` deserializes `data` as one opaque blob.** The `ft_biometry`, `ft_markers` etc. sub-keys are never individually deserialized at the API layer — they travel as nested objects inside the single parsed `data` object. This means the API has no awareness of individual FT field shapes; validation of FT sub-fields is enforced only via the Joi `dataSchema` in `validation.ts`.

- **Priority:** P5 · Informational — no action required; document for developer awareness
- **Status:** Documented — no fix planned; layout is consistent and intentional

---

## KI-011 · Marker definitions in `pdfSections.ts` and `viewModelBuilders.ts` are not driven by `EXAM_TYPE_CONFIG`

- **Files:**
  - `frontend/src/components/reports/pdfSections.ts` (lines 281–290) — hardcoded `[label, value]` pairs for all 10 first-trimester markers
  - `frontend/src/services/viewModelBuilders.ts` (lines 167–178) — hardcoded per-key reads from `fetus.markers` for all 10 markers
- **Symptom:** None — purely a maintenance debt. No user-visible impact.
- **Root cause:** `EXAM_TYPE_CONFIG['first_trimester'].markerTypes` is now the single source of truth for marker keys and labels (added during V2 refactor). The form (`ExaminationForm.tsx`) already iterates `examConfig.markerTypes` config-driven. However `pdfSections.ts` and `viewModelBuilders.ts` were not updated — they still contain their own hardcoded inline lists that duplicate the same 10 keys and labels.
- **Risk:** If a marker is added, removed, or renamed in `EXAM_TYPE_CONFIG`, the form will update correctly but the PDF and detail-page view model will silently diverge — the new marker will appear in the form but not in the PDF or detail page, and vice versa for removals.
- **Fix:**
  - In `viewModelBuilders.ts`: import `EXAM_TYPE_CONFIG` and iterate `EXAM_TYPE_CONFIG['first_trimester'].markerTypes` to build the `result.markers` object dynamically instead of hardcoding each key.
  - In `pdfSections.ts`: import `EXAM_TYPE_CONFIG` and iterate `markerTypes` to build the label/value rows for the markers PDF block instead of the hardcoded `[label, value]` array.
- **Priority:** P3 · Low — no current user impact; becomes a real bug the moment any marker definition changes
- **Status:** ✅ Resolved — `viewModelBuilders.ts` and `pdfSections.ts` now dynamically iterate `EXAM_TYPE_CONFIG` for all markers, ultrasound findings, anatomy, and doppler vessel pairings.

---

## KI-012 · `clinicalNotes` / `notes` field retained in data model but removed from input form

- **Files:**
  - `frontend/src/hooks/useExaminationForm.ts` — `clinicalNotes` field in `ExaminationFormData` state; mapped to `notes` in the submit payload
  - `frontend/src/types/formData.ts` — `clinicalNotes: string` on `ExaminationFormData`
  - `api/src/types/index.ts` — `notes?: string` on `Examination` entity
  - `api/src/functions/CreateExamination.ts` / `UpdateExamination.ts` — accept and store `notes`
  - `frontend/src/pages/ExaminationDetailPage.tsx` — may render `notes` on the detail page
  - `frontend/src/components/reports/pdfSections.ts` — may include `notes` in the PDF
- **Symptom:** None — the Notes `<TextArea>` was intentionally removed from `ExaminationForm.tsx` because Findings and Comments are sufficient. No user-visible regression.
- **Residual state:** `clinicalNotes` remains in `ExaminationFormData` and is still sent in the create/update payload as `notes: formData.clinicalNotes` (always empty string for new exams). Existing records that previously had `notes` data are unaffected — the field is still stored and returned by the API.
- **Decision needed:**
  - **Option A — Full removal:** Delete `clinicalNotes` from `ExaminationFormData`, remove `notes` from the create/update payload, remove `notes` rendering from the detail page and PDF. Requires a decision on whether existing records with non-empty `notes` should be migrated (copy to `findings` or `comments`) or silently dropped from display.
  - **Option B — Keep in model, hide in form (current state):** Leave the field in the data model and API layer. Existing notes are preserved and still visible on the detail page/PDF if present. New exams simply have an empty `notes` field. No migration needed.
- **Priority:** P3 · Low — no functional or clinical impact; purely a housekeeping decision
- **Status:** Deferred — Option B is the current state. Revisit when deciding whether to fully retire the `notes` field.

---

## KI-013 · "Send examination by email" — known limitations of the first release

- **Affects:** `POST /v1/examinations/{id}/email-report`, `/v1/profile/email-provider*`, frontend `/email-settings` and the Email Report dialog. Design record: `docs2/send-by-email-req-spec.md` (sections 13 and 14).
- **Limitations (accepted for this release):**
  1. **KL-01 · No patient consent record.** The system does not store whether the patient agreed to receive the report by email. GDPR consent handling remains a known gap (see also KI-006).
  2. **KL-02 · Unprotected PDF.** The PDF is sent without a password and stays in the doctor's Sent folder and in the patient's mailbox.
  3. **KL-03 · No Outlook / Microsoft 365 preset.** Only Google and Yahoo presets exist. The Generic option works only where the account still allows app-password SMTP authentication. OAuth is out of scope.
  4. **KL-04 · No email history for doctors.** Only admins can see sends and failures, in the audit log (`EXAMINATION_EMAIL_SENT`, `EXAMINATION_EMAIL_FAILED`).
  5. **KL-05 · Acceptance is not delivery.** `202` / `delivery_status: "accepted"` means the SMTP server accepted the message. No bounce handling, no read tracking.
  6. **KL-06 · PDF content is not verified.** The PDF is generated in the browser and uploaded; the server checks only that it is a PDF of at most 10 MB, not that it matches the stored examination.
- **Additional limitations introduced during implementation:**
  - **No rate limiting** on `email-report` or the provider `test` endpoint (decision A-08; test case TC-EMAIL-021 was removed). Abuse is bounded only by the doctor/admin role, the provider's own limits and the audit log.
  - **Master key sits in application settings** (`EMAIL_CREDENTIALS_ENCRYPTION_KEY`) next to `JWT_SECRET`. Someone who can read both the settings and the `Users` table can decrypt stored app passwords. No Key Vault integration. See `docs2/03-security-architecture.md`, "Email Provider Credentials".
  - **PR previews share production settings and storage.** The key must be set in the SWA application settings before release; a preview deployment uses the same key and the same stored credentials.
  - **Hosted behaviour not yet verified.** Unit and integration tests mock the SMTP transport. Real authentication and delivery through the SWA-managed API (outbound ports 587/465, a real PDF under 500 KB through the SWA proxy) is the end-to-end pass of sub-task 8.
  - **Key rotation is manual.** `EMAIL_CREDENTIALS_ENCRYPTION_KEY_PREVIOUS` lets old rows still decrypt; they are re-encrypted lazily (on save, successful test or successful send). Rows that are never used again stay on the previous key until the user saves them again; remove `_PREVIOUS` only after that. `keyVersion` is not a key selector.
  - **Audit sanitizer is not a reliable secret filter.** Its blocked-field list contains mixed-case names that never match lowercased keys. New email events avoid sensitive field names (`credentialsReplaced`) instead of relying on it.
- **Priority:** P2 · Accepted limitations, documented so they are not mistaken for defects.
- **Status:** Open — revisit KL-01 with the GDPR work, and the rate limit if abuse is observed.

---

## KI-014 · `npm audit` reports vulnerabilities in dependencies (pre-existing)

- **Files:** `api/package.json`, `frontend/package.json` and their lock files.
- **Symptom:** `npm audit` in `api/` reports **18** vulnerabilities (7 low, 4 moderate, 6 high, 1 critical); `frontend/` reports **26**. The counts were identical before and after the email feature was added (checked in sub-task 1); none of the findings come from `nodemailer`, the only dependency added by the feature.
- **Affected packages (api):** `joi` (<= 17.13.8), `@azure/identity` / `@azure/msal-node` — both are **runtime** dependencies; `handlebars`, `brace-expansion`, `browserslist`, `js-yaml`, `minimatch` / `glob` / `rimraf`, `deepmerge` (through `jest` / `ts-jest`) and `baseline-browser-mapping` are dev/test tooling.
- **Risk:** The runtime findings (`joi`, `@azure/identity`) are relevant to the deployed API; the dev-tooling findings do not ship to production.
- **Fix:** Upgrade the runtime packages to the patched versions and re-run the full backend suite; upgrade or replace dev tooling as part of normal maintenance. Do not use `npm audit fix --force` blindly.
- **Priority:** P2 · Required by the security policy (critical within 24 h, high within 30 days) — schedule a dedicated dependency-update task; not part of the email feature.
- **Status:** **Resolved** on 27 Nov 2026 (plan task T0A); the manual `swa start` smoke check was confirmed OK.
- **Resolution (T0A, 27 Nov 2026):** `npm audit` before → after (all findings / `--omit=dev`):
  - `api/`: 12 / 4 → **0 / 0** (before: 1 critical, 6 high, 4 moderate, 1 low). Fixed by `npm audit fix` (lock file only: `handlebars`, `brace-expansion`, `browserslist`, `js-yaml`, `baseline-browser-mapping`, `fast-xml-parser`, `@azure/msal-node`) plus direct bumps `joi` ^17.13.9, `@azure/identity` ^4.14.1 and `rimraf` ^5 → ^6.1.4 (the only major bump; clears `glob` / `minimatch`).
  - `frontend/`: 25 / 7 → **0 / 0** (before: 11 high, 14 moderate). Bumps within existing semver ranges: `axios` ^1.21.1, `react-router-dom` ^7.18.7, `vite` ^8.4.0, `vitest` ^4.1.12, `eslint` ^10.15.0, `typescript-eslint` ^8.74.0; transitive `dompurify`, `immutable`, `source-map-js`, `browserslist`, `baseline-browser-mapping`, `zod`, `@vitest/mocker` updated in the lock file.
  - No `--force`, no `overrides`, no accepted remaining findings. Test counts unchanged (api 455 in 23 suites, frontend 125 in 11 files); `npm ci` succeeds in both projects.
  - Tooling note: npm 10.9.8 crashes (`Cannot read properties of null (reading 'edgesOut')`) in `npm audit fix` and when installing `vitest` in `frontend/`. The frontend fix was done package by package; the `vitest` step ran with `npx npm@11`. The lock file stays at the existing lockfile version and `npm ci` works under npm 10.
- **Update (PAP spike O-4):** an audit of `api/package-lock.json` with `--omit=dev` (22 Nov 2026) still shows 4 runtime findings, 3 of them high: `joi` (<= 17.13.8), `@azure/identity` / `@azure/msal-node`, and `fast-xml-parser` (<= 5.11.2). They are present without the new PAP libraries (`pdfmake`, `@zip.js/zip.js`), which add none. Fixing them is open item O-12 and should happen before those libraries are added to `api/`.

---

## KI-015 · PAP Test: real QES integration (B-Trust / Evrotrust) is mocked

- **Source:** [`PAP-TEST-USER-STORIES.md`](PAP-TEST-USER-STORIES.md) Section 0 item 8, Story 10, Story 14 (DEFERRED); [`PAP-TEST-ImplementationGuideLines.txt`](PAP-TEST-ImplementationGuideLines.txt) II.3.
- **Description:** All QES signing runs against a mock provider (`QES_PROVIDER=mock`). Real provider REST client, PIN/OTP or provider-hosted authorisation, secrets/configuration, signer certificate validation (trust chain, revocation) and error mapping (wrong credentials, provider offline, lockout) are not implemented. Mock output carries a visible "TEST SIGNATURE – NOT LEGALLY VALID" marker.
- **Reason for deferral:** Stated: "actual implementation will be next iteration".
- **Suggested iteration:** Next iteration, after a time-boxed technical spike that confirms: supported authorisation flow, whether one authorisation can cover a **bulk** of documents, certificate/identity binding, signature format (PAdES level), request time limits on SWA, sandbox availability.
- **Related context / dependencies:**
  - Plug in behind the QES provider interface built in the PAP plan (task T4); callers must not change.
  - QES onboarding (certificate/identity enrolment) is system-wide and one-time, not per user.
  - **Performance acceptance:** `POST /v1/examinations/{id}/sign` must meet **< 3 s** (Story 11) with the real provider at the agreed concurrency; otherwise escalate and adjust concurrency/target. Open item O-16 (end-to-end measurement on a deployed instance) is combined with this.
  - Provider secrets come from environment variables/vault and are never logged.
- **Priority:** P1 · High (the legal validity of the signed PDF depends on it)
- **Status:** Deferred — next iteration.

---

## KI-016 · PAP Test: signature verification and integrity control

- **Source:** [`PAP-TEST-USER-STORIES.md`](PAP-TEST-USER-STORIES.md) Story 15 (DEFERRED, separate design discussion); [`PAP-TEST-ImplementationGuideLines.txt`](PAP-TEST-ImplementationGuideLines.txt) II.4 (Story 9 "separate design discussions").
- **Description:** No verification of stored signed PDFs. Acceptance criteria are open: authoritative integrity control, canonical hashing, pepper handling, mismatch behaviour, measurable verification checks instead of a generic eIDAS statement. Currently only `pdfSha256` is stored at signing time and is not re-checked on read.
- **Reason for deferral:** Criteria are subject to a separate design discussion.
- **Suggested iteration:** After or together with KI-015 (verification makes sense only with a real signature).
- **Related context / dependencies:** Must also address the gap between `completed` and signing and edits after signing (see KI-017). Depends on the signature envelope format chosen in KI-015.
- **Priority:** P2 · Medium
- **Status:** Deferred — needs design discussion first.

---

## KI-017 · Completed / signed examinations are not read-only; signature state is not reset on later edits

- **Source:** [`PAP-TEST-USER-STORIES.md`](PAP-TEST-USER-STORIES.md) Section 0 item 7, Story 4 edge cases, Section 5 "Other items deferred".
- **CR-2 update:** For `pap_test` the "setting a signed test back to `draft`" part is resolved: a status change from `completed`/`reviewed` to `draft` in `UpdateExamination` now clears `isSigned` and the signer, signature and PDF fields, deletes the PDF blob and writes the `PAP_REVERTED_TO_DRAFT` audit event (the "Revert to Draft" action). The UI also makes completed/reviewed PAP tests read-only. Field edits through the API on a completed/signed test are still accepted (see KI-024, KI-027).
- **Description:** Read-only locking of `completed` (and signed) examinations on the server is not implemented for **any** examination type. Consequences for `pap_test` in this iteration (accepted risk):
  - a test can be modified between `completed` and PDF creation; the PDF reflects the Table data at signing time;
  - a later edit through the API of a signed test does **not** reset `isSigned`, signer fields, `pdfBlobName` or `pdfSha256`, and does not update an already stored PDF (only a revert to `draft` does).
- **Reason for deferral:** Stated as an accepted risk; the locking is to be introduced for **all** exam types at a later stage.
- **Suggested iteration:** Dedicated cross-exam-type iteration, designed together with KI-016.
- **Related context / dependencies:** Touches [`UpdateExamination.ts`](../api/src/functions/examinations/UpdateExamination.ts), `DeleteExamination` rules and all exam forms. Existing `reviewed`/`completed` transitions have no restrictions today (Story 8 AC8). "Recreate PDF" (Story 7) is the only supported way to refresh a stored PDF.
- **Priority:** P2 · Medium (clinical-record integrity)
- **Status:** Deferred — accepted risk.

---

## KI-018 · PAP Test: Bethesda vocabulary is incomplete

- **Source:** [`PAP-TEST-USER-STORIES.md`](PAP-TEST-USER-STORIES.md) Story 3 AC3, Section 5; [`PAP-TEST-ImplementationGuideLines.txt`](PAP-TEST-ImplementationGuideLines.txt) II.5.
- **Description:** Only these values are in scope: Specimen Adequacy (*Satisfactory / Unsatisfactory*), General Categorization (*Negative for Intraepithelial Lesion / Epithelial Cell Abnormalities*), Interpretation (*NILM, ASC-US, LSIL, HSIL, Squamous Cell Carcinoma*). Not covered: ASC-H, AGC, AIS, adenocarcinoma, organisms and other Bethesda categories.
- **Reason for deferral:** Stated: "will be completed at subsequent iteration, proceed implementation with as specified coverage".
- **Suggested iteration:** Next iteration or next clinical content release.
- **Related context / dependencies:** Option lists live in one central constants location (frontend and backend allowlists must change together, as for exam types); completion validation rules (Story 4 AC2) may need extension; existing stored values stay valid because the lists are only extended.
- **Priority:** P2 · Medium
- **Status:** Deferred.

---

## KI-019 · PAP Test PWA: no offline editing, local storage or background sync

- **Source:** [`PAP-TEST-USER-STORIES.md`](PAP-TEST-USER-STORIES.md) Story 11 AC4, Section 5, open item O-6 (resolved as deferred); [`PAP-TEST-ImplementationGuideLines.txt`](PAP-TEST-ImplementationGuideLines.txt) II.6.
- **Description:** The PWA loads the app shell offline, shows an offline indicator and fails API calls with a friendly message. Offline queued editing, a local encrypted database and background sync are not implemented. Completing a test and signing are online-only. The service worker does not cache API responses or PHI.
- **Reason for deferral:** Product-owner decision (O-6).
- **Suggested iteration:** Later iteration, only if bench connectivity proves unreliable.
- **Related context / dependencies:** Requires a PHI-at-rest design (encrypted local DB, key handling, wipe on logout/session expiry), conflict resolution on top of the existing ETag-in-body concurrency, and an interaction design with the bulk sign process (KI-015). Cookie-first auth with a 24 h TTL and no refresh must be revisited.
- **Priority:** P3 · Low
- **Status:** Deferred.

---

## KI-020 · Soft-deleted records are never purged

- **Source:** [`PAP-TEST-USER-STORIES.md`](PAP-TEST-USER-STORIES.md) Section 2 item 4, Story 12 AC9, Section 5; [`PAP-TEST-ImplementationGuideLines.txt`](PAP-TEST-ImplementationGuideLines.txt) II.2.
- **Description:** Deleting an examination or patient is a soft delete (`isDeleted` + timestamps); only PAP **PDF blobs** are permanently deleted. Purging soft-deleted Table rows (patients, examinations, search rows, MRN lookup rows) is not implemented.
- **Reason for deferral:** Stated as future work ("purging soft-deleted objects is for further development").
- **Suggested iteration:** Later iteration, together with a retention/GDPR policy decision.
- **Related context / dependencies:** Must remove all row variants per entity (`PATIENT`, `PATIENT_SEARCH_*`, `PATIENT_{id}`, `EXAM`, `MRN`), decrement-safe counters (`PATIENT_TOTAL`, `EXAM_TOTAL` are already decremented on soft delete — see KI-005), and must not break MRN uniqueness. Related compliance gaps: KI-006, KI-013 (KL-01).
- **Priority:** P3 · Low (P2 if required by a GDPR review)
- **Status:** Deferred.

---

## KI-021 · PAP Test: PDF blob deletion failures are not shown to the user; lifecycle retention is approximate

- **Source:** [`PAP-TEST-USER-STORIES.md`](PAP-TEST-USER-STORIES.md) Story 12 AC10 and "Known limits of the lifecycle approach", open items O-8, O-14, O-15; Story 6 (unencrypted ZIP option).
- **Description (accepted limitations):**
  - If a blob delete fails during examination/patient delete, the soft delete still succeeds, the failure is logged and audited, and the user is **not** informed (O-8). The orphan is removed by the lifecycle rule at the latest.
  - Retention is enforced by an Azure Storage lifecycle policy only. It runs about once a day, so physical deletion can lag the nominal retention end by about a day, and a new/edited policy can take up to 24 h to apply. No expiry date is stored on the record; blob existence is the only authority.
  - Storage account must be general-purpose v2, without hierarchical namespace and without blob soft delete/versioning. Only **one** lifecycle policy per account (PAP rules must be merged with existing ones).
  - The retention periods exist only in the lifecycle policy (no application setting); changing them means re-running `verify-storage-account.ps1 -Apply` with the new `-ColdDays` / `-DeleteDays`.
  - CR-2: a revert to `draft` deletes the PDF blob. If that delete fails, the blob is re-tagged `state=pending` and removed by the orphan rule 14 days after the blob was created; the failure is audited (`PAP_BLOB_DELETE_FAILED`) and the user is not informed. Deleting a blob that was already moved to the Cold tier less than 90 days earlier incurs an early-deletion charge (accepted, rare).
  - The ZIP password format `DDMMYYYY` (8 digits) is accepted although short, and the doctor may send an unencrypted ZIP (Windows Explorer cannot open AES ZIPs).
- **Reason for deferral:** Product-owner decisions (O-2, O-8, O-10/O-11).
- **Suggested iteration:** Revisit with KI-020 (purging) or if retention must become a hard serving cutoff.
- **Related context / dependencies:** Verification still open: manual client checks of the ZIPs in Windows Explorer and WinRAR (O-15); the real storage account check ([`infra/pap-pdf-storage/verify-storage-account.ps1`](../infra/pap-pdf-storage/verify-storage-account.ps1), O-14) is done. The compliance check of the retention value is tracked in KI-022. The existing `email-report` endpoint is intentionally unchanged (KI-013 limitations KL-02, KL-06 still apply to non-PAP exam types).
- **Priority:** P3 · Low
- **Status:** Accepted / deferred.

---

## KI-022 · PAP Test: blob retention policy is not checked against PHI compliance rules

- **Source:** [`PAP-TEST-USER-STORIES.md`](PAP-TEST-USER-STORIES.md) Story 12 (lifecycle retention); [`infra/pap-pdf-storage/`](../infra/pap-pdf-storage/README.md).
- **CR-2 update:** The product owner confirmed the periods: move to the Cold tier 90 days after creation and delete 730 days (24 months) after creation (`lifecycle-policy.template.json`, `verify-storage-account.ps1 -ColdDays -DeleteDays`). Tiering is therefore implemented. The policy on the real storage account must still be re-applied by the product owner, because the policy there deletes after 90 days. Still open: WORM / immutability, and the early-deletion charge for Cold blobs deleted within 90 days of the move (accepted, A3).
- **Description:** The lifecycle policy originally applied to the storage account (delete signed PAP PDFs 90 days after creation; orphan `pending` blobs after 1 day) used a retention value (default 90 days) chosen as a technical default. It had **not** been checked against the compliance rules that apply to protected health information (PHI) / medical records (legal minimum and maximum retention, deletion and audit requirements, GDPR). Signed PAP PDFs are medical documents containing patient data. WORM and a formal compliance review are still open.
- **TODO:**
  - Check the retention period and the deletion behaviour against the applicable compliance rules (PHI / medical-record retention, GDPR, any customer or national requirements) and record the result.
  - Implement retention properly with Azure Storage access tiers (for example hot → cool → cold/archive for long-term retention, and a deletion rule only where the rules allow it), instead of only deleting after N days.
  - Re-check what this brings at blob level: archive-tier blobs cannot be read without rehydration (the app serves PDFs on request); lifecycle policy limits (one policy per account, runs about once a day, blob index tag filters); and whether immutability (WORM), soft delete or versioning is required, since the current design needs soft delete and versioning to be disabled (see KI-021).
- **Reason for deferral:** The full compliance requirements have not been collected yet; the periods are easy to change (`verify-storage-account.ps1 -Apply -ColdDays <n> -DeleteDays <n>`).
- **Suggested iteration:** Before the PAP test feature is used with real patient data in production; together with KI-020 (purging of soft-deleted records) and the GDPR work (KI-006, KI-013 KL-01).
- **Related context / dependencies:** KI-020, KI-021, [`lifecycle-policy.template.json`](../infra/pap-pdf-storage/lifecycle-policy.template.json), [`verify-storage-account.ps1`](../infra/pap-pdf-storage/verify-storage-account.ps1). The retention value exists only in the lifecycle policy (no application setting), so changing it needs no code change.
- **Priority:** P2 · Medium (P1 if production use with real patient data is planned before the check)
- **Status:** Open.

---

## KI-023 · PAP Test PWA: placeholder icons and unverified device/performance targets

- **Source:** [`PAP-TEST-USER-STORIES.md`](PAP-TEST-USER-STORIES.md) Story 11 AC1 and AC7; [`pap-test-implementation-plan.md`](pap-test-implementation-plan.md) T14.
- **Description:**
  - The PWA icons in `frontend/public/icons/` (192, 512, maskable 512, Apple touch icon) are generated **placeholder artwork** (a blue square with "AG"), not real branding.
  - Not yet measured: the PAP draft list with 50 rows rendering in under 3 seconds on a 4G connection (Story 11 AC7).
  - Not yet verified on real devices: installing the app on a phone ("Add to Home Screen"), visual and touch checks on real phone screens, and a real offline test (aeroplane mode) against a deployed instance. The service worker, the offline shell and the phone layouts were checked only in a desktop browser against `vite preview`.
  - Lighthouse (mobile, `/login`): Accessibility 100, Best Practices 100; SEO is lower only because `robots.txt` blocks indexing on purpose. The signed-in pages were not audited.
- **Reason for deferral:** Needs real branding assets, a deployed instance and physical devices, which the automated checks cannot replace.
- **Suggested iteration:** Before the PAP test feature is rolled out to users on phones.
- **Related context / dependencies:** [`frontend/vite.config.ts`](../frontend/vite.config.ts) (`manifest`), [`05-deployment-guide.md`](05-deployment-guide.md) (PWA section), test case TC-PAP-015 in [`TEST-CASES.md`](TEST-CASES.md), KI-019.
- **Priority:** P3 · Low (P2 if phones are a primary use)
- **Status:** Open.

---

## KI-024 · PAP Test: the status lock after `completed` is enforced in the UI only

- **Source:** PAP form alignment with `ExaminationForm` (T10 follow-up); decision of the product owner.
- **CR-2 update:** In the UI a completed or reviewed PAP test is now fully read-only (all fields and Save disabled, D10); the only way to change it is "Revert to Draft", which invalidates the signature and deletes the PDF. The server still does not enforce the lock.
- **Description:** In [`PapExaminationForm.tsx`](../frontend/src/features/examinations/PapExaminationForm.tsx) the form is read-only once the test is `completed` or `reviewed`. The server does not enforce this: [`UpdateExamination.ts`](../api/src/functions/examinations/UpdateExamination.ts) accepts any `status` value and field edits on update (only a change back to `draft` triggers the revert side effect). Consequences:
  - an API client (or a stale browser tab) can edit the cytology fields of a `completed` / `reviewed` pap_test, which can change the content of a test that is already signed; the stored PDF is not regenerated (see KI-017);
  - `reviewed` is set by the server after the ZIP e-mail and is intentionally not selectable in the dropdown.
- **Reason for deferral:** Product-owner decision: no server-side enforcement for now.
- **Suggested iteration:** Together with KI-017 (read-only locking of completed / signed examinations for all exam types): reject status regressions and field edits for `completed` / signed `pap_test` in `UpdateExamination`, and decide whether an explicit "reopen" action is needed.
- **Related context / dependencies:** KI-016, KI-017. [`SignExamination.ts`](../api/src/functions/examinations/SignExamination.ts) requires `status = completed`.
- **Priority:** P2 · Medium (clinical-record integrity)
- **Status:** Deferred.

---

## KI-025 · PAP Test: the unsigned preview can differ from the PDF that is signed later

- **Source:** CR-1 (T18, T20); risk noted at implementation time.
- **CR-2 update:** Since completed tests are read-only in the UI, the gap only exists through API clients or a revert, edit and re-complete sequence between a review and the signature. The server does not compare content.
- **Description:** The sign-review dialog, Print and the unsigned ZIP e-mail use `GET /v1/examinations/{id}/pdf-preview`, which renders the **current** stored data on demand. The signed PDF is rendered again at signing time. If the test is edited between the review and the signature (not blocked on the server, see KI-017 / KI-024), the signed PDF can differ from the one the lab specialist reviewed. The bulk sign re-reads the pending list before signing, but it does not compare content.
- **Reason for deferral:** No read-only locking of `completed` tests yet; a content hash or `etag` check between review and signing would be a new design item.
- **Suggested iteration:** With KI-017 / KI-024: lock `completed` tests, or have the review dialog pass the reviewed `etag` per test to `sign` and refuse a stale one.
- **Related context / dependencies:** KI-016, KI-017, KI-024. [`BulkSignReviewModal.tsx`](../frontend/src/features/examinations/BulkSignReviewModal.tsx), [`GetPapPdfPreview.ts`](../api/src/functions/examinations/GetPapPdfPreview.ts).
- **Priority:** P2 · Medium (clinical-record integrity)
- **Status:** Deferred.

---

## KI-026 · Local Azurite rejects the Blob API version used by the SDK (resolved)

- **Source:** Manual check of CR-1 under `swa start`.
- **Description:** With the Azurite version installed on the development machine, blob requests fail with "API version 2026-04-06 is not supported by Azurite". Table operations work, but signing a PAP test (which stores the PDF in the `pap-pdfs` container) returns an error locally. The API test suites mock the blob service and are not affected. Not an application defect.
- **Workaround:** Upgrade Azurite (`npm i -g azurite@latest`) or start it with `--skipApiVersionCheck`.
- **Reason for deferral:** Local environment only.
- **Priority:** P3 · Low
- **Status:** Resolved. Azurite was upgraded to 3.38.0 on the development machine; it supports Blob API versions up to `2026-10-06`, which includes `2026-04-06` used by `@azure/storage-blob` 12.32.0. Real PAP test signing (the signed PDF stored in `pap-pdfs`) is confirmed with this version. Keep Azurite at 3.38.0 or newer for local signing.

---

## KI-027 · PAP Test: Expert and Doctor restrictions are enforced in the UI only

- **Source:** CR-2 ([`pap-expert-role-plan.md`](pap-expert-role-plan.md), decisions D1, D16).
- **Description:** The new `pap_expert` role and the Doctor restrictions are implemented in the UI. The server only knows the role (the allowlists of the PAP report endpoints, user management and validation) and the revert side effect of `PUT /v1/examinations/{id}` (D13). The server does **not** enforce:
  - any logged-in user can read other examination types and patient data through the API (the expert sees only PAP tests in the UI; see also KI-006 for patient search enumeration);
  - the expert can create PAP tests and edit the collection fields (patient, date, material source, clinical diagnosis) through the API;
  - the doctor can set a PAP test to `completed` through the API;
  - completed / reviewed tests can be edited through the API (see KI-017, KI-024);
  - who may revert, and from which status, is not checked: any role allowed to update examinations can set `completed` / `reviewed` back to `draft`, including a doctor reverting a `reviewed` test;
  - a recreated PDF is rendered from the currently stored data, so cytology changed through the API on a signed test would appear in it, and the patient's current birth date is read at recreate time;
  - the recreating user (doctor or admin) becomes the signer of record (`signedBy`, `signedByName`); the original signer stays only in the `PAP_PDF_RECREATED` audit event (D16).
- **Reason for deferral:** Product-owner decision (D1): UI-only restrictions in this iteration.
- **Suggested iteration:** Server-side enforcement of the role matrix together with KI-017 / KI-024 (read-only locking of completed / signed examinations).
- **Related context / dependencies:** KI-006, KI-016, KI-017, KI-024, KI-025. [`UpdateExamination.ts`](../api/src/functions/examinations/UpdateExamination.ts), [`papPermissions.ts`](../frontend/src/utils/papPermissions.ts) (the single UI source of the matrix).
- **Priority:** P2 · Medium (clinical-record integrity, data access)
- **Status:** Open (accepted risk).
