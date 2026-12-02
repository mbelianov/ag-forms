import { Tag } from '@carbon/react';

type ExaminationStatus = 'draft' | 'completed' | 'reviewed';

const STATUS_CONFIG: Record<ExaminationStatus, { type: 'gray' | 'green' | 'blue'; label: string }> = {
  draft: { type: 'gray', label: 'Draft' },
  completed: { type: 'green', label: 'Completed' },
  reviewed: { type: 'blue', label: 'Reviewed' },
};

export function getStatusTag(status: string) {
  const config = STATUS_CONFIG[status as ExaminationStatus] ?? STATUS_CONFIG.draft;
  return <Tag type={config.type}>{config.label}</Tag>;
}

/**
 * Signed / Awaiting signature indicator for pap_test rows (returns a Carbon <Tag> or null, not a string).
 * A draft cannot await a signature, so an unsigned draft gets no tag at all.
 */
export function getSignedTag(isSigned?: boolean, status?: string) {
  if (isSigned) return <Tag type="teal">Signed</Tag>;
  if (status === 'draft') return null;
  return <Tag type="warm-gray">Awaiting signature</Tag>;
}

// Made with Bob
