/**
 * Single source of truth for the PAP role/permission matrix (CR-2, D1–D14).
 * Restrictions are UI-only; the server enforces only the role allowlists.
 */
import type { User } from '../types';

type Role = User['role'];
export type PapStatus = 'draft' | 'completed' | 'reviewed';

type MaybeRole = Role | null | undefined;

export const isPapExpert = (role: MaybeRole): boolean => role === 'pap_expert';

/** Doctor and admin may create PAP tests and examinations; the expert and viewer may not. */
export const canCreatePap = (role: MaybeRole): boolean => role === 'doctor' || role === 'admin';

/** Collection fields (patient, date, material source, diagnosis) are editable in a Draft. */
export const canEditCollectionFields = (role: MaybeRole): boolean =>
  role === 'doctor' || role === 'admin';

/** Cytology fields and notes are editable in a Draft. */
export const canEditCytology = (role: MaybeRole): boolean =>
  role === 'doctor' || role === 'admin' || role === 'pap_expert';

/** Only the expert and admin are offered the Completed status (D4). */
export const canMarkCompleted = (role: MaybeRole): boolean =>
  role === 'pap_expert' || role === 'admin';

/** Bulk sign is available to expert, doctor and admin. */
export const canBulkSign = (role: MaybeRole): boolean =>
  role === 'pap_expert' || role === 'doctor' || role === 'admin';

/** Email ZIP, Mark as reviewed, email settings. */
export const canEmail = (role: MaybeRole): boolean => role === 'doctor' || role === 'admin';

export const canRecreate = (role: MaybeRole): boolean => role === 'doctor' || role === 'admin';

/** Revert to Draft: from Completed for expert/doctor/admin; from Reviewed for admin only (D7). */
export const canRevert = (role: MaybeRole, status: string | undefined): boolean => {
  if (status === 'completed') return role === 'pap_expert' || role === 'doctor' || role === 'admin';
  if (status === 'reviewed') return role === 'admin';
  return false;
};

/** Patient create/edit/delete is not offered to the expert (D14). */
export const canManagePatients = (role: MaybeRole): boolean => role === 'doctor' || role === 'admin';

/** The PAP Tests list is shown to expert, doctor and admin. */
export const canSeePapTests = (role: MaybeRole): boolean =>
  role === 'pap_expert' || role === 'doctor' || role === 'admin';

/** Default status in the PAP Tests list: Draft for the expert, Completed otherwise (D9, A4). */
export const defaultPapListStatus = (role: MaybeRole): PapStatus =>
  role === 'pap_expert' ? 'draft' : 'completed';

/** The expert is not offered the Reviewed status in the PAP Tests status dropdown. */
export const canFilterByStatus = (role: MaybeRole, status: PapStatus): boolean =>
  !(role === 'pap_expert' && status === 'reviewed');

/** Role-aware home route after login / role mismatch (the expert has no dashboard). */
export const homeRouteFor = (role: MaybeRole): string =>
  role === 'pap_expert' ? '/examinations/pap-drafts' : '/dashboard';

/** The expert only ever sees pap_test examinations (D5). */
export const forcedExaminationType = (role: MaybeRole): 'pap_test' | undefined =>
  role === 'pap_expert' ? 'pap_test' : undefined;
