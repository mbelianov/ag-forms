import { describe, it, expect } from 'vitest';
import {
  canBulkSign,
  canCreatePap,
  canEditCollectionFields,
  canEditCytology,
  canEmail,
  canFilterByStatus,
  canManagePatients,
  canMarkCompleted,
  canRecreate,
  canRevert,
  defaultPapListStatus,
  forcedExaminationType,
  homeRouteFor,
} from './papPermissions';

describe('papPermissions matrix (CR-2)', () => {
  it('only doctor and admin create PAP tests and edit collection fields', () => {
    for (const fn of [canCreatePap, canEditCollectionFields, canManagePatients]) {
      expect(fn('doctor')).toBe(true);
      expect(fn('admin')).toBe(true);
      expect(fn('pap_expert')).toBe(false);
      expect(fn('viewer')).toBe(false);
    }
  });

  it('expert, doctor and admin edit cytology; viewer does not', () => {
    expect(canEditCytology('pap_expert')).toBe(true);
    expect(canEditCytology('doctor')).toBe(true);
    expect(canEditCytology('admin')).toBe(true);
    expect(canEditCytology('viewer')).toBe(false);
  });

  it('Completed is offered to the expert and admin only (not the doctor)', () => {
    expect(canMarkCompleted('pap_expert')).toBe(true);
    expect(canMarkCompleted('admin')).toBe(true);
    expect(canMarkCompleted('doctor')).toBe(false);
  });

  it('email and recreate are doctor/admin only; bulk sign includes the expert', () => {
    expect(canEmail('pap_expert')).toBe(false);
    expect(canRecreate('pap_expert')).toBe(false);
    expect(canEmail('doctor')).toBe(true);
    expect(canRecreate('admin')).toBe(true);
    expect(canBulkSign('pap_expert')).toBe(true);
    expect(canBulkSign('viewer')).toBe(false);
  });

  it('revert: Completed for expert/doctor/admin, Reviewed for admin only, never from Draft', () => {
    expect(canRevert('pap_expert', 'completed')).toBe(true);
    expect(canRevert('doctor', 'completed')).toBe(true);
    expect(canRevert('admin', 'completed')).toBe(true);
    expect(canRevert('viewer', 'completed')).toBe(false);
    expect(canRevert('admin', 'reviewed')).toBe(true);
    expect(canRevert('doctor', 'reviewed')).toBe(false);
    expect(canRevert('pap_expert', 'reviewed')).toBe(false);
    expect(canRevert('admin', 'draft')).toBe(false);
  });

  it('the expert is not offered the Reviewed status filter; other roles are', () => {
    expect(canFilterByStatus('pap_expert', 'reviewed')).toBe(false);
    expect(canFilterByStatus('pap_expert', 'draft')).toBe(true);
    expect(canFilterByStatus('pap_expert', 'completed')).toBe(true);
    expect(canFilterByStatus('doctor', 'reviewed')).toBe(true);
    expect(canFilterByStatus('admin', 'reviewed')).toBe(true);
  });

  it('default list status and home route depend on the role', () => {
    expect(defaultPapListStatus('pap_expert')).toBe('draft');
    expect(defaultPapListStatus('doctor')).toBe('completed');
    expect(defaultPapListStatus('admin')).toBe('completed');
    expect(homeRouteFor('pap_expert')).toBe('/examinations/pap-drafts');
    expect(homeRouteFor('doctor')).toBe('/dashboard');
    expect(homeRouteFor(undefined)).toBe('/dashboard');
  });

  it('forces pap_test examination type for the expert only', () => {
    expect(forcedExaminationType('pap_expert')).toBe('pap_test');
    expect(forcedExaminationType('doctor')).toBeUndefined();
  });
});
