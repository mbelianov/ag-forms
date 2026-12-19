# PAP Expert Role, Doctor Restrictions, Revert to Draft and Tiered Retention — Implementation Plan (CR-2)

**Source:** [`pap-specialist-role-defintition.txt`](pap-specialist-role-defintition.txt) plus the clarification session with the product owner (decisions D1–D16 below; they win over older statements in [`PAP-TEST-USER-STORIES.md`](PAP-TEST-USER-STORIES.md)).
**Continues:** [`pap-test-implementation-plan.md`](pap-test-implementation-plan.md) (T0A–T21 done). Task numbering continues here (T22 …).
**Tracking:** status of each task is recorded in this file; accepted limitations go to [`KNOWN-ISSUES.md`](KNOWN-ISSUES.md) (task T29). Persistent `0?-*.md` documents are updated only after the change is real.

---

## 1. Top-Level Overview

`feature/pap_test` is a demonstration branch, so the guiding rule is **UI first, minimal server changes** (D1). Three changes:

1. **New role `pap_expert`** (lab specialist) with a PAP-only UI. The Doctor role loses only one thing: marking a PAP test Completed.
2. **Revert to Draft** (new UI action) that invalidates a Completed/Reviewed PAP test: PDF blob deleted, `isSigned=false`, signature fields cleared, audit record written.
3. **Tiered retention** of signed PDFs (compliance-confirmed): Hot 3 months, Cold tier until month 24, then delete.

**The UI replaces the existing `/examinations/pap-drafts` page by building on top of it.** The same page component and route are kept, and it is extended into a "PAP Tests" list with a status dropdown. This avoids new routes, redirects and changes to the `returnTo` navigation state.

### Server-side changes (the complete list)

| # | Change | Why it cannot be UI-only |
|---|---|---|
| S1 | Add `pap_expert` to the `User.role` type and the Joi role allowlist. | A user must be able to hold the role. |
| S2 | Add `pap_expert` to the allowed roles of `UpdateExamination`, `SignExamination`, `GetPapPdf`, `GetPapPdfPreview`. | Otherwise the expert's actions return 403. |
| S3 | `UpdateExamination`: when a `pap_test` changes from `completed`/`reviewed` to `draft`, additionally clear the signature and PDF fields on both rows, delete the PDF blob and write an audit record. | The signature and PDF fields and the blob are server-controlled. |
| S4 | Lifecycle policy template and script (infrastructure). | Storage-side rule. |

No new endpoint, no new role-based checks, no status-transition rules on the server. Every other rule of the matrix below is UI-only.

### Permission matrix (what the UI offers)

| Capability | pap_expert | doctor | admin |
|---|---|---|---|
| Home screen after login | PAP Tests list (Draft) | Dashboard (as today) | Dashboard (as today) |
| Navigation | PAP Tests, Patients (read-only), Change password | as today, plus PAP Tests | as today, plus PAP Tests |
| Create PAP test | no | yes (as today) | yes |
| Edit Draft: collection fields (patient, date, material source, diagnosis) | no (read-only) | yes | yes |
| Edit Draft: cytology fields and notes | yes | yes | yes |
| Mark as Completed | yes | **no** | yes |
| Sign completed (bulk) | yes | yes | yes |
| Sign a single completed test (details view) | yes | yes | yes |
| Status dropdown in the PAP Tests list | Draft, Completed | Draft, Completed, Reviewed | Draft, Completed, Reviewed |
| Edit Completed / Reviewed | no (Save disabled, all fields read-only) | no | no |
| Print (signed PDF or unsigned preview) | yes | yes | yes |
| Email ZIP, Mark as reviewed, email settings | no | yes (as today) | yes |
| Recreate PDF (when blob is missing) | no | yes (as today) | yes |
| Revert to Draft from **Completed** | yes | yes | yes |
| Revert to Draft from **Reviewed** | no | no | yes |
| Exam types visible | `pap_test` only | all | all |
| Patient search and detail | yes (read-only) | yes | yes |
| Delete exam / patient | no | as today | as today |

---

## 2. Decisions Recorded (D1–D16)

| ID | Decision |
|---|---|
| D1 | **Restrictions are UI-only.** The server gets only the changes S1–S4 above. Everything else is documented as a Known Issue (T29). |
| D2 | `pap_expert` is a new `User.role` value assigned by an admin by hand. Existing lab-specialist `doctor` accounts are changed manually; no data migration. |
| D3 | The expert cannot create PAP tests and edits only cytology fields and notes of a Draft (collection fields read-only). |
| D4 | The doctor keeps everything he has today except marking a PAP test Completed (the Completed option is not offered to him). |
| D5 | The expert may search patients (existing `/v1/patients-search`) and open patient details. Every examination query of the expert is sent with `examination_type=pap_test`, so other exam types never show up for him. |
| D6 | The expert sees Completed and Reviewed PAP tests read-only and may print the PDF. No Email, no Mark as reviewed, no Recreate PDF. |
| D7 | Revert to Draft: from **Completed** for expert, doctor and admin; from **Reviewed** for **admin only**; always to Draft. The reason is not required. |
| D8 | Every revert: PDF blob deleted, `isSigned=false`, signer/signature/PDF fields cleared, status `draft`, **audit record**. A reverted Draft is not distinguished from a normal Draft. |
| D9 | One shared "PAP Tests" list for expert, doctor and admin with a status dropdown (Draft, Completed, Reviewed). **Default status is role-dependent: Draft for the expert, Completed for the doctor** (admin: Completed, same as the doctor, see A4). "Sign completed" is visible to all three roles. |
| D10 | Completed and Reviewed PAP tests are read-only for everyone including admin (Save disabled, all fields read-only). The only way to change them is to revert to Draft. UI only. |
| D11 | Retention: **Cold** tier (`tierToCold`) 90 days after creation, delete 730 days after creation (24 months). The `state=pending` orphan rule stays (now 14 days, see T3 in the implementation plan). |
| D12 | A new signed or recreated PDF is a new blob, so the retention clock restarts. After a revert the old blob is gone. Recreate semantics are unchanged (the stored PDF is returned if the blob exists). |
| D13 | **Revert is implemented as a side effect of the existing `PUT /v1/examinations/{id}`** (status change to `draft` on a `completed`/`reviewed` `pap_test`), not as a new endpoint (minimal effort). This means that any API client that sets such a test to `draft` also invalidates the signature and deletes the PDF, which is safe. |
| D14 | The expert's "Patients" navigation entry is read-only: no New, Edit, Delete patient and no New examination. |
| D15 | **`isSigned` is kept** (assessed against the new rules). It separates "Completed, awaiting signature" from "Completed, signed" (signing is deliberately not a status), is the server-side filter behind the bulk-sign count (`is_signed=false`; Table Storage cannot filter on a missing property), distinguishes "signed but PDF missing" (Recreate PDF) from "never signed" after `dereferencePapBlob` or the 24-month lifecycle delete, and drives the report path (signed PDF vs unsigned preview, Signed tag, Signed by/at). The new rules do not replace it; they add one invariant: after a revert, `draft` implies `isSigned=false` and no signature/PDF fields. |
| D16 | **Recreate PDF keeps its current behaviour** (decided by the product owner). The recreating user (doctor or admin) becomes the signer of record (`signedBy`/`signedByName`) and the "recreated" notice names that user; the original signer stays only in the `PAP_PDF_RECREATED` audit event. The PDF is rendered from the currently stored data. Because Completed/Reviewed tests are read-only in the UI (D10) and any content change requires a revert (which clears `isSigned`, so Recreate is not offered), a recreated PDF has the same cytology as the original in normal UI use. Limitations go to KI-027 (T29). |



### Assumptions
- A1 (**confirmed by the product owner**): The expert has no Recreate PDF. Reasons: signed PDFs live for 24 months (compliance retention, D11), so a missing blob is an exception, and a reverted test can be signed again by the expert, which creates a new PDF. Recreate PDF stays with doctor and admin.
- A2 (**confirmed by the product owner**): Revert of an unsigned Completed test (no blob) is allowed and changes only the status and writes the audit record.
- A3 (**confirmed by the product owner**): Early-deletion charges on Cold-tier blobs are acceptable. Reasoning: reverting a test between Completed and Draft happens in practice within the first 10–15 days after creation, when the PDF is still on the Hot tier (no minimum storage period, no charge). A charge can occur only if a PDF is deleted between day 90 (move to Cold) and day 180 (end of the Cold 90-day minimum), for example an admin reverting a Reviewed test or deleting an examination/patient that late. This is rare and the amount per PDF is negligible. Precondition: the storage account default access tier is Hot (checked in T28).
- A4 (**confirmed by the product owner**): The admin's default status in the PAP Tests list is Completed, like the doctor (D9).

---

## 3. Cross-check with Existing Documents

| Document | Statement | Change |
|---|---|---|
| Stories §0 item 2, Story 8 AC4 | "No new role" | Superseded by D2. |
| Stories Story 4 | Doctor/lab specialist marks Completed | Expert and admin only in the UI (D4). |
| Stories Story 5, Story 6 AC9 | Any doctor does everything | Doctor keeps Sign and email, loses Complete. |
| Stories Story 12 AC1–2, KI-021, infra README, deployment guide | One retention value, delete only | Replaced by D11 (two parameters). |
| KI-017 | Revert does not reset signature or PDF | Revert path resolved (D8, D13); read-only locking stays UI-only. |
| KI-022 | Retention not checked, no tiering | Periods confirmed by compliance, tiering implemented; WORM/immutability and PHI deletion rules stay open. |
| KI-024 | Status lock UI-only, cytology still editable | All fields read-only in the UI (D10); server still not enforcing. |
| KI-025 | Preview can differ from the signed PDF | Reduced in the UI only; stays open. |
| KI-006 | Patient search allows silent enumeration | The expert is another role with that access; add a note. |
| `ProtectedRoute`, `AuthContext` | Role mismatch and login both go to `/dashboard` | Need a role-aware home route (the expert has no dashboard). |

---

## 4. Sub-Tasks

Each task is independent and reviewable one at a time, in this order.

### T22 — Backend: `pap_expert` role and allowlist additions (S1, S2)
- **Intent:** The role exists and the expert's actions are not rejected with 403.
- **Expected outcomes:** An admin can create/edit a user with role `pap_expert`; login and `/me` return it; `pap_expert` can call `UpdateExamination`, `SignExamination`, `GetPapPdf` and `GetPapPdfPreview`. Everything else keeps its current allowlist (no code change).
- **Todo:**
  1. Add `pap_expert` to the `User.role` union (API and frontend types, `UserRecord`, local `Role` alias in `ProtectedRoute`).
  2. Extend the Joi `roleField` allowlist and any role list in `UpdateUser` / `Register`.
  3. Add `pap_expert` to the four endpoint role checks listed above.
  4. Add the role option and label ("PAP Expert") to the user create/edit pages and users list.
  5. A few tests: role accepted by validation, user create with the role, the four endpoints accept the role, one existing endpoint (e.g. email-report-zip) still returns 403 for it.
- **Relevant context:** `api/src/types/index.ts`, `api/src/shared/validation/validation.ts` (`roleField`), `api/src/functions/users/*`, `api/src/functions/auth/Register.ts`, `api/src/functions/examinations/{UpdateExamination,SignExamination,GetPapPdf,GetPapPdfPreview}.ts`, `frontend/src/types/index.ts`, `frontend/src/services/userService.ts`, `frontend/src/features/users/*`, `frontend/src/components/ProtectedRoute.tsx`; tests `users.test.ts`, `validation.test.ts`, `papSignPdf.test.ts`.
- **Status:** `[x] done` — `pap_expert` added to the API types, validation, `Register`, `UpdateUser`, and the role allowlists of `GetPapPdf`, `GetPapPdfPreview`, `SignExamination` and `UpdateExamination` (recreate, email-zip and create stay `doctor`/`admin`). Frontend: types, `userService`, Create/Edit User pages, Users list badge. Tests: `users.test.ts`, `validation.test.ts`, `papSignPdf.test.ts`, `emailReportZip.test.ts`.

### T23 — Backend: revert side effect in `UpdateExamination` (S3)
- **Intent:** One audited way to invalidate a signed/completed PAP test, with minimal code (D8, D13).
- **Expected outcomes:** A `PUT` that moves a `pap_test` from `completed` or `reviewed` to `draft` also: clears `isSigned`, `signedBy`, `signedByName`, `signedAt`, `signatureProvider`, `signatureEnvelope`, `pdfBlobName`, `pdfSha256` on **both** rows (EXAM lookup and patient timeline row; the existing primary-row sync currently copies only `isSigned`); deletes the PDF blob; writes the audit event. A blob delete failure never blocks the update (it is logged and audited as in the existing delete flow). Other updates behave exactly as today.
- **Todo:**
  1. In `UpdateExamination`, detect the transition on a `pap_test` and apply the clearing to both rows. `updateEntity()` uses Merge mode, which cannot remove properties (only `isSigned: false` can be written as a value), so the signer, signature and PDF fields must be removed with Replace mode, as `dereferencePapBlob.ts` already does. Keep the existing primary-row sync, which copies only `isSigned`.
  2. Delete the blob with the existing idempotent helper after the Table write; on failure re-tag the blob `state=pending` so the 14-day orphan rule removes it (a revoked report must not survive for 24 months); audit via the existing blob-delete failed event.
  3. One new audit helper and action `PAP_REVERTED_TO_DRAFT` carrying identifiers only: exam id, patient id, MRN, previous status, previous `isSigned`, previous signer id, acting user id. Add the action to the audit screen filter if it enumerates actions.
  4. Tests: completed unsigned (no blob), completed signed (fields cleared on both rows, blob deleted, audit written), reviewed, normal draft save unchanged, blob delete failure still returns success.
- **Relevant context:** `UpdateExamination.ts` (primary-row sync block), `api/src/shared/pdf/signAndStore.ts`, `api/src/shared/pdf/dereferencePapBlob.ts`, `api/src/shared/storage/papBlobService.ts` (`deletePapPdfIfExists`), `api/src/shared/audit/auditService.ts`, `DeleteExamination.ts` (blob-delete pattern); tests `examinations.test.ts`, `papDeleteBlob.test.ts`.
- **Status:** `[x] done` — `UpdateExamination` handles completed/reviewed → draft on a `pap_test`: clears `isSigned`, signer and signature fields and the PDF reference (Replace mode), deletes the blob (on failure tags it `state=pending` via the new `markPapPdfPending` and audits the failure), writes `PAP_REVERTED_TO_DRAFT` (identifiers only). New `papRevert.test.ts`.

### T24 — Frontend: UI-permission helper, role-aware home and navigation
- **Intent:** The expert lands on the PAP list and sees only PAP-related navigation; the permission matrix lives in one place.
- **Expected outcomes:** After login the expert goes to the PAP Tests page; doctor and admin go to the dashboard as today. Navigation shows PAP Tests (all three roles; the entry is renamed from "PAP Drafts"), Patients (read-only for the expert) and Change password; Dashboard, Exams, Users, Audit logs and email settings are hidden for the expert. Direct URLs to hidden pages redirect the expert to the PAP Tests page.
- **Todo:**
  1. One small helper file answering the matrix questions (`isPapExpert`, `canCreatePap`, `canMarkCompleted`, `canEditCollectionFields`, `canEmail`, `canRecreate`, `canRevert(status)`); all other UI tasks use it.
  2. Role-aware login target and role-mismatch redirect.
  3. Nav entries for header and phone side nav; route guards for the expert.
  4. A few tests (login redirect per role, nav per role, guard).
- **Relevant context:** `frontend/src/App.tsx`, `frontend/src/components/{ProtectedRoute,Layout}.tsx`, `frontend/src/contexts/AuthContext.tsx:43`, `frontend/src/features/dashboard/DashboardPage.tsx`; tests `ProtectedRoute.test.tsx`, `Layout.test.tsx`.
- **Status:** `[x] done` — `frontend/src/utils/papPermissions.ts` (+ test) is the single permission matrix; used by `ProtectedRoute`, `AuthContext`, `App.tsx`, `Layout`, `DashboardPage` and `LoginPage` (expert lands on the PAP Tests list). Tests updated for `ProtectedRoute` and `Layout`.

### T25 — Frontend: extend the existing PAP drafts page into "PAP Tests"
- **Intent:** Replace the draft-only page by building on top of it (D9); the expert works from here.
- **Expected outcomes:** Same page, same route `/examinations/pap-drafts` (kept to avoid redirect and `returnTo` changes; only the title and nav label change). A status dropdown (Draft, Completed, Reviewed) whose initial value depends on the role: Draft for the expert, Completed for the doctor and admin (a default-status entry in the UI-permission helper from T24; the user can still switch, and the choice is not persisted across sessions). All existing Draft behaviour is preserved (date range, client-side name sort, 1,000-row cap, older-drafts hint, submit-only name search, Refresh). For Completed and Reviewed the list shows the same columns plus the Signed / Awaiting signature tag; a row opens the read-only details view; Draft rows open edit as today. "Sign completed (N)" is shown to all three roles.
- **Todo:**
  1. Add the status dropdown and parameterise the existing loading by status (older-drafts hint only for Draft).
  2. Row navigation depends on status.
  3. Show the sign control through the helper from T24.
  4. Adjust existing tests; add tests for the status switch and row navigation.
- **Relevant context:** `frontend/src/features/examinations/PapDraftsPage.tsx`, `frontend/src/utils/papDraftList.ts`, `BulkSignControl.tsx`, `statusHelpers.tsx` (`getSignedTag`); test `PapDraftsPage.test.tsx`.
- **Status:** `[x] done` — `PapDraftsPage` has a status dropdown (Draft/Completed/Reviewed/All, role-aware default: Draft for the expert, Completed otherwise), a Signature column and role-based "Sign completed". Tests extended in `PapDraftsPage.test.tsx`.

### T26 — Frontend: form and details rules, Revert action
- **Intent:** Implement the per-role field, status and action rules of the matrix (D3, D4, D6, D7, D10).
- **Expected outcomes:**
  - Completed and Reviewed tests are read-only for everyone: Save disabled, all fields read-only.
  - Draft: for the expert the collection fields are read-only and cytology and notes are editable; the status choice offers Completed to the **expert only** (doctor and admin see Draft only).
  - Report actions: Print for everyone; Email, Mark as reviewed and Recreate PDF for doctor/admin only; **Revert to Draft** button on Completed (expert, doctor, admin) and on Reviewed (admin only) with a confirmation dialog (no reason field; warns that the PDF will be deleted and the test must be completed and signed again; for Reviewed also warns it may already have been emailed).
  - Revert is a regular update call with `status: 'draft'` and the ETag (no new service method beyond a thin wrapper); a conflict shows the existing reload message; after the revert the page reloads and the test shows as a normal Draft.
  - The "New examination" entry is hidden for the expert.
- **Todo:** wire the helper from T24 into `PapExaminationForm`, `PapExaminationDetail`, `PapReportActions`, `ExaminationDetailPage` (existing `canEdit`/`canDelete`); replace the status-dropdown-only lock by the full read-only lock; add the revert wrapper and dialog; adjust and add tests (matrix per role and status, revert dialog).
- **Relevant context:** `PapExaminationForm.tsx` (status `SelectItem` options around line 296: the Completed option is rendered for the expert only), `PapExaminationDetail.tsx`, `PapReportActions.tsx`, `usePapReport.ts`, `ExaminationDetailPage.tsx` (lines 59–62), `EditExaminationPage.tsx`, `frontend/src/utils/papForm.ts`, `frontend/src/services/examinationService.ts`; tests `PapExaminationForm.test.tsx`, `PapReport.test.tsx`.
- **Status:** `[x] done` — `PapExaminationForm`: completed/reviewed tests fully read-only for all roles; collection fields locked for the expert; "Completed" offered to expert/admin only. New `PapRevertModal`, `examinationService.revertPapToDraft`, `usePapReport` revert state, "Revert to Draft" in `PapReportActions`; `ExaminationDetailPage` and `EditExaminationPage` made role-aware (edit hidden for completed/reviewed). Tests: `PapExaminationForm.test.tsx`, `PapReport.test.tsx`.

### T27 — Frontend: expert sees PAP tests only in patient pages
- **Intent:** The expert can search patients but does not see other exam types (D5, D14).
- **Expected outcomes:** For the expert, patient list and patient detail are read-only (no New, Edit, Delete) and the patient's examination list is requested with `examination_type=pap_test` and has no type filter. A patient without a PAP test shows an empty list.
- **Todo:** force the type in the patient-detail examination query, hide the controls through the helper, add a small test. No direct-URL guard for non-PAP examinations (accepted gap, covered by the Known Issue).
- **Relevant context:** `frontend/src/features/patients/{PatientsPage,PatientDetailPage}.tsx`.
- **Status:** `[x] done` — `PatientsPage` hides create for the expert; `PatientDetailPage` forces `examinationType: 'pap_test'`, hides the type filter and the patient create/edit/delete actions. New `PatientDetailPage.test.tsx`.

### T28 — Infrastructure: tiered lifecycle policy (S4)
- **Intent:** Implement D11.
- **Expected outcomes:** The template contains for blobs under `pap-pdfs/pap/`: move to Cold 90 days after creation, delete 730 days after creation; the orphan rule (`state=pending`) is unchanged at that time (since changed to 14 days). The script takes two parameters (days to Cold, days to delete), validates Cold < delete and keeps all existing checks. The policy is re-applied on the storage account by the product owner, because the policy there still deletes at 90 days, which would delete blobs too early.
- **Todo:**
  1. Update `lifecycle-policy.template.json` (add `tierToCold`, change placeholders) and the script parameters/messages.
  2. Verify in the Microsoft documentation that `tierToCold` is supported for the account type; note it in the README.
  3. Update `infra/pap-pdf-storage/README.md` and the retention text in `05-deployment-guide.md`.
  4. Add a check that the account default access tier is Hot (the A3 reasoning depends on it); the script reports the value and warns otherwise.
  5. Run the script read-only; applying is a manual step (recorded in the status line).
- **Relevant context:** `infra/pap-pdf-storage/{lifecycle-policy.template.json,verify-storage-account.ps1,README.md}`, `docs2/05-deployment-guide.md`; Story 12; KI-021, KI-022.
- **Status:** `[x] done in the repository; policy NOT applied to Azure` — `lifecycle-policy.template.json` now has `tierToCold` (`__COLD_DAYS__`, default 90) and `delete` (`__DELETE_DAYS__`, default 730); `verify-storage-account.ps1` takes `-ColdDays` / `-DeleteDays`, validates Cold < Delete and reports the access tier; README and `05-deployment-guide.md` updated. A read-only run against `agformssa` (resource group `ag-forms`) passed all checks; the account tier is Hot. **Open manual step (product owner):** run `verify-storage-account.ps1 -Apply` — the policy on the account still deletes at 90 days. Before applying, confirm in the Microsoft documentation that `tierToCold` is supported for this account/region (not looked up).

### T29 — Documentation and Known Issues
- **Intent:** Record the decisions and the accepted UI-only limitation, kept short.
- **Expected outcomes:**
  - [`KNOWN-ISSUES.md`](KNOWN-ISSUES.md): **new KI-027** "PAP Expert and Doctor restrictions are UI-only". It lists what the server does not enforce: any logged-in user can read other exam types and patient data through the API; the expert can create tests and edit collection fields through the API; the doctor can set Completed through the API; Completed/Reviewed edits are possible through the API; who may revert, and from which status, is not checked (only the revert side effect itself is server-side, D13); the expert's patient-search enumeration (KI-006); a recreated PDF is rendered from the currently stored data, so cytology changed through the API on a signed test would appear in it, and the patient's current birth date is read at recreate time; the recreating user becomes the signer of record and the original signer stays only in the audit event (D16). Suggested fix: server-side enforcement together with KI-017/KI-024. Short update notes on KI-006, KI-017 (revert resolved), KI-021/KI-022 (tiering and compliance periods confirmed; WORM and early-deletion remain), KI-024 and KI-025.
  - [`PAP-TEST-USER-STORIES.md`](PAP-TEST-USER-STORIES.md): amend §0 item 2, Stories 4, 5, 6 AC9 and 12 AC1–2, and add a short story for revert.
  - After the change is real: [`04-api-specification.md`](04-api-specification.md) (new role, revert side effect of `PUT`), [`user-management-req-spec.md`](user-management-req-spec.md) (role table), [`TEST-CASES.md`](TEST-CASES.md) (a few new cases after TC-PAP-019: expert login redirect, doctor cannot complete, revert, read-only lock). No status/progress text in `0?-*.md` files.
- **Status:** `[x] done` — `KNOWN-ISSUES.md` (CR-2 notes on KI-006/017/021/022/024/025, new KI-027), `PAP-TEST-USER-STORIES.md` (§0, Stories 4, 5, 6, 8, 9, 12, 13, new Story 16), `04-api-specification.md`, `user-management-req-spec.md`, `TEST-CASES.md` (TC-PAP-020…024), `05-deployment-guide.md`.

### T30 — Verification
- **Intent:** Confirm the change works and nothing regressed.
- **Expected outcomes:** API tests and `tsc --noEmit` clean; frontend `tsc -b`, lint, tests and build clean; `npm audit` still 0; a short manual check under `swa start` with an expert, a doctor and an admin account (login redirect, PAP Tests list with status dropdown, edit, complete, sign, print, revert, patient search showing only PAP tests). Real signing locally still needs a newer Azurite (KI-026).
- **Status:** `[x] done` (the manual `swa start` check is still open) — Lint: `frontend` `npm run lint` clean; `api` has no lint script, `npx tsc --noEmit -p .` clean. Build: `api` `npm run build` and `frontend` `npm run build` (`tsc -b && vite build`) succeed (only the existing Carbon font and chunk-size messages). Test: `frontend` `vitest run` 22 files / 280 tests passed; `api` `npm test` (Azurite running) 30 suites / 640 tests passed. `npm audit --omit=dev`: 0 in both `api` and `frontend`. A full `npm audit` still lists dev-only transitive advisories (`cross-spawn`, `minimatch` in `frontend`; `cross-spawn`, `glob` via Jest in `api`); no `package.json` or lock file was changed by CR-2. **Not done:** the manual `swa start` check with expert, doctor and admin accounts (not run in this session). Real signing locally is confirmed with Azurite 3.38.0 (KI-026, resolved).

### T31 — First-use feedback of the expert (three improvements)
- **Intent:** Apply the three improvements requested after the first use of the `pap_expert` role, without changing the server and without regression.
- **Expected outcomes:**
  1. The default date range of the PAP Tests list is the last 30 days (was 7); the older-drafts hint and the 90-day look-back are unchanged.
  2. The status dropdown no longer offers **Reviewed** to the expert (single helper `canFilterByStatus` in `papPermissions.ts`); doctor and admin still see Draft, Completed and Reviewed.
  3. The details view of a completed, unsigned PAP test offers a **Sign** button to the expert, the doctor and the admin (same `POST /v1/examinations/{id}/sign` as the bulk sign; role check `canBulkSign`). It is not offered for draft, reviewed or already signed tests; a 409 reloads the latest version.
  4. Documentation: Stories 2 and 5, the permission matrix above, TC-PAP-024 / TC-PAP-025, O-17 and KI-026 updated. Real signing is confirmed with the current Azurite (3.38.0), so KI-026 is closed.
- **Relevant context:** [`papDraftList.ts`](../frontend/src/utils/papDraftList.ts), [`papPermissions.ts`](../frontend/src/utils/papPermissions.ts), [`PapDraftsPage.tsx`](../frontend/src/features/examinations/PapDraftsPage.tsx), [`usePapReport.ts`](../frontend/src/hooks/usePapReport.ts), [`PapReportActions.tsx`](../frontend/src/features/examinations/PapReportActions.tsx), [`ExaminationDetailPage.tsx`](../frontend/src/features/examinations/ExaminationDetailPage.tsx).
- **Status:** `[x] done` — Frontend only; no API change. New tests: `canFilterByStatus` matrix, dropdown options per role, 30-day default range, and the Sign button (offered/not offered, success reload, failure, 409). Validation: frontend `tsc -b`, `npm run lint` and `vitest run` (22 files / 291 tests) pass.



---

## 5. Dependencies

T22 → T23 (backend). T24 depends on T22. T25, T26, T27 depend on T24; T26 also on T23. T28 is independent (any time before production use). T29 follows T23–T28. T30 last.

## 6. Risks

| Risk | Mitigation |
|---|---|
| UI-only restrictions can be bypassed through the API | Accepted (demonstration branch); recorded as KI-027 with the later server-side fix. |
| The storage account still has the 90-day delete rule (applied 27 Nov 2026) | Re-apply the new policy (T28) before production use; before then no blob is deleted earlier than the first lifecycle run after about 25 Feb 2027. |
| Revert leaves a revoked PDF if the blob delete fails | The blob is re-tagged `state=pending` so the 14-day orphan rule removes it; failure is audited. |
| Revert races with a concurrent sign | ETag on both operations; the sign flow already deletes its own blob when its Table update fails. |
| Matrix duplicated across components | Single UI-permission helper (T24) used by all UI tasks. |
