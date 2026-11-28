/**
 * Self-healing dereference of a missing PAP PDF blob (Story 12 AC6).
 *
 * Clears `pdfBlobName` and `pdfSha256` from both the EXAM and the PATIENT_ rows and keeps
 * `isSigned` / `signedBy*` / `signedAt` as history. ETag conflicts are ignored.
 * Uses Replace mode (full entity overwrite) so the removed fields are truly deleted from storage.
 */

import { getEntity, getTableClient } from '../storage/tableClient';
import type { Examination } from '../../types';

const EXAMINATIONS_TABLE = 'Examinations';

function withoutBlobFields(e: any): any {
    const copy = { ...e };
    delete copy.pdfBlobName;
    delete copy.pdfSha256;
    return copy;
}

export async function dereferencePapBlob(exam: Examination): Promise<void> {
    const tableClient = getTableClient(EXAMINATIONS_TABLE);

    try {
        const cleaned = withoutBlobFields(exam);
        await tableClient.updateEntity(cleaned, 'Replace', { etag: cleaned.etag || '*' });
    } catch { /* ignore ETag conflict — another caller may have already dereferenced */ }

    if (exam.primaryRowKey) {
        try {
            const primary = await getEntity<Examination>(
                EXAMINATIONS_TABLE, `PATIENT_${exam.patientId}`, exam.primaryRowKey
            );
            if (primary) {
                await tableClient.updateEntity(withoutBlobFields(primary), 'Replace', { etag: '*' });
            }
        } catch { /* non-fatal */ }
    }
}
