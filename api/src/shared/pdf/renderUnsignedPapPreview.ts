/**
 * Unsigned PAP preview helper (CR-1 / T18).
 *
 * Shared by GetPapPdfPreview and the unsigned branch of EmailReportZip. Renders the report of a
 * test that has not been signed with the same renderer as the signed PDF, in `unsigned` mode
 * (watermark, no signature data). Nothing is stored, signed or cached.
 */

import type { Examination, Patient } from '../../types';
import { renderPapPdf } from './papPdfRenderer';
import { getEntity } from '../storage/tableClient';

const PATIENTS_TABLE = 'Patients';

/** Renders the unsigned preview of `exam`; a missing patient only costs the birth date. */
export async function renderUnsignedPapPreview(exam: Examination): Promise<Buffer> {
    const patient = await getEntity<Patient>(PATIENTS_TABLE, 'PATIENT', exam.patientId).catch(() => null);
    const { buffer } = await renderPapPdf({
        examination: exam,
        patientName: exam.patientName,
        patientBirthDate: patient?.birthDate,
        unsigned: true
    });
    return buffer;
}

/** `{mrn}_{YYYY-MM-DD}_UNSIGNED.pdf` with the MRN reduced to file-name-safe characters. */
export function unsignedPdfFileName(mrn: string, examDate: string): string {
    const datePart = (examDate || '').slice(0, 10).replace(/[^0-9-]/g, '') || 'date';
    const mrnPart = (mrn || 'report').replace(/[^A-Za-z0-9_-]/g, '_');
    return `${mrnPart}_${datePart}_UNSIGNED.pdf`;
}

// Made with Bob
