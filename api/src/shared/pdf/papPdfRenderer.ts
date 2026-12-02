/**
 * Server-side PAP Test PDF Renderer (T5 / Story 9 AC1–3, Story 7 AC4)
 *
 * Uses pdfmake 0.3 with bundled Roboto (covers full Cyrillic block U+0410–U+044F + "ѝ").
 * Access hardening (Story 9 AC7):
 *   - `urlAccessPolicy` → deny all (no external resource fetches)
 *   - `localAccessPolicy` → allow only the pdfmake Roboto fonts directory
 *
 * Pattern (pdfmake 0.3 server-side):
 *   Set `pdfmake.fonts` once at module level.
 *   Call `pdfmake.createPdf(def).write(tmpFile)` → read buffer → delete temp file.
 *   Returns `{ buffer: Buffer, sha256: string }`.
 *
 * Labels are bilingual (Bulgarian primary / English secondary) to match the
 * existing frontend PDF conventions and Story 9 AC2.
 */

import * as path from 'path';
import * as fs from 'fs';
import * as os from 'os';
import * as crypto from 'crypto';
import type { Examination, PapTestData } from '../../types';
import { deserializeExaminationData } from '../storage/examinationSerializer';
import { MOCK_SIGNATURE_MARKER } from '../qes/mockQesProvider';

// ── pdfmake setup (module-level, done once) ────────────────────────────────────

// pdfmake has no @types package — use require() so tsconfig strict:false still compiles
// eslint-disable-next-line @typescript-eslint/no-require-imports
const pdfmake = require('pdfmake');

const _fontsDir: string = path.join(require.resolve('pdfmake'), '..', '..', 'fonts', 'Roboto');

// Hardening: deny all URL access; allow local access only for Roboto font files
pdfmake.urlAccessPolicy = () => false;
pdfmake.localAccessPolicy = (p: string) => p.startsWith(_fontsDir);

pdfmake.fonts = {
    Roboto: {
        normal:      path.join(_fontsDir, 'Roboto-Regular.ttf'),
        bold:        path.join(_fontsDir, 'Roboto-Medium.ttf'),
        italics:     path.join(_fontsDir, 'Roboto-Italic.ttf'),
        bolditalics: path.join(_fontsDir, 'Roboto-MediumItalic.ttf'),
    }
};

// ── Types ──────────────────────────────────────────────────────────────────────

export interface PapPdfInput {
    examination: Examination;
    patientName: string;
    patientBirthDate?: string;    // ISO date string (YYYY-MM-DD)
    patientEmail?: string;
    /** Display name of the signer (written in the signature block) */
    signerName?: string;
    /** ISO 8601 timestamp of the QES signing operation */
    signedAt?: string;
    /** QES provider key — if "mock" the TEST SIGNATURE marker is printed */
    signatureProvider?: string;
    /**
     * Preview of a test that has not been signed (CR-1): adds a watermark and the examination status,
     * prints "Not signed" instead of the signature block and never prints signer data or the
     * mock-signature marker. The result is never stored.
     */
    unsigned?: boolean;
    /** If true, adds a "RECREATED" notice with recreatedAt/recreatedByName */
    recreated?: boolean;
    recreatedAt?: string;
    recreatedByName?: string;
}

export interface PapPdfResult {
    buffer: Buffer;
    sha256: string;
}

// ── Helpers ────────────────────────────────────────────────────────────────────

function formatDate(iso?: string): string {
    if (!iso) return '—';
    const d = iso.slice(0, 10);
    const [y, m, day] = d.split('-');
    return `${day}.${m}.${y}`;
}

function ageFromBirthDate(birthDate?: string, examDate?: string): string {
    if (!birthDate || !examDate) return '—';
    const birth = new Date(birthDate);
    const exam = new Date(examDate);
    let age = exam.getFullYear() - birth.getFullYear();
    const monthDiff = exam.getMonth() - birth.getMonth();
    if (monthDiff < 0 || (monthDiff === 0 && exam.getDate() < birth.getDate())) {
        age--;
    }
    return age >= 0 ? String(age) : '—';
}

function papField(pap: PapTestData | undefined, field: keyof PapTestData): string {
    return (pap && pap[field]) ? String(pap[field]) : '—';
}

// ── Document definition builder ────────────────────────────────────────────────

/** Watermark text printed diagonally on every page of an unsigned preview. */
export const UNSIGNED_WATERMARK = 'НЕПОДПИСАН / UNSIGNED';

function buildDocDefinition(input: PapPdfInput): object {
    const { examination, patientName, patientBirthDate, signerName, signedAt, signatureProvider } = input;
    const unsigned = input.unsigned === true;
    // Table Storage returns `data` as a JSON string; callers pass the raw entity.
    const pap: PapTestData | undefined = deserializeExaminationData(examination.data as any)?.fetuses?.[0]?.pap;
    const isMockSignature = !unsigned && signatureProvider === 'mock';

    // ── Colour palette (matches existing frontend PDF) ─────────────────────────
    const C_DARK   = '#161616';
    const C_MID    = '#525252';
    const C_ACCENT = '#0f62fe';
    const C_RULE   = '#e5e7eb';
    const C_HEADER = '#f4f4f4';
    const C_WARN   = '#da1e28';

    const content: any[] = [];

    // ── Header band ───────────────────────────────────────────────────────────
    content.push({
        table: {
            widths: ['*'],
            body: [[{
                fillColor: C_HEADER,
                border: [false, false, false, false],
                stack: [
                    { text: 'ПАП Тест — Цитологичен доклад / PAP Test — Cytology Report', style: 'title', margin: [0, 6, 0, 0] },
                    {
                        columns: [
                            { text: `МРН / MRN: ${examination.mrn}`, style: 'subheader' },
                            { text: `Дата на изследване: ${formatDate(examination.examDate)}`, style: 'subheader', alignment: 'right' }
                        ],
                        margin: [0, 2, 0, unsigned ? 2 : 6]
                    },
                    ...(unsigned
                        ? [{
                            text: `Статус / Status: ${examination.status} — ${UNSIGNED_WATERMARK}`,
                            style: 'unsignedNotice',
                            margin: [0, 0, 0, 6]
                        }]
                        : [])
                ]
            }]]
        },
        layout: 'noBorders',
        margin: [0, 0, 0, 10]
    });

    // ── Mock signature warning (must be prominent) ────────────────────────────
    if (isMockSignature) {
        content.push({
            text: MOCK_SIGNATURE_MARKER,
            style: 'mockWarning',
            alignment: 'center',
            margin: [0, 0, 0, 8]
        });
    }

    // ── Recreated notice ──────────────────────────────────────────────────────
    if (input.recreated && input.recreatedAt) {
        content.push({
            text: [
                { text: 'ПРЕСЪЗДАДЕН ДОКУМЕНТ / RECREATED DOCUMENT — ', bold: true, color: C_WARN },
                `${formatDate(input.recreatedAt)}${input.recreatedByName ? ' от / by ' + input.recreatedByName : ''}`
            ],
            style: 'recreatedNotice',
            margin: [0, 0, 0, 8]
        });
    }

    // ── Patient section ───────────────────────────────────────────────────────
    content.push({ text: 'ПАЦИЕНТ / PATIENT', style: 'sectionHeader', margin: [0, 0, 0, 4] });
    content.push({
        table: {
            widths: ['*', '*'],
            body: [
                [
                    kvCell('Пациент / Patient', patientName),
                    kvCell('МРН / MRN', examination.mrn)
                ],
                [
                    kvCell('Дата на раждане / Birth Date', formatDate(patientBirthDate)),
                    kvCell('Възраст / Age', ageFromBirthDate(patientBirthDate, examination.examDate) + ' г.')
                ]
            ]
        },
        layout: lightTableLayout(C_RULE),
        margin: [0, 0, 0, 10]
    });

    // ── Specimen section ──────────────────────────────────────────────────────
    content.push({ text: 'ПРОБА / SPECIMEN', style: 'sectionHeader', margin: [0, 0, 0, 4] });
    content.push({
        table: {
            widths: ['*', '*'],
            body: [
                [
                    kvCell('Материал / Material Source', papField(pap, 'materialSource')),
                    kvCell('Дата на вземане / Collection Date', formatDate(examination.examDate))
                ],
                [
                    { ...kvCell('Клинична информация / Clinical Diagnosis', papField(pap, 'clinicalDiagnosis')), colSpan: 2 },
                    {}
                ]
            ]
        },
        layout: lightTableLayout(C_RULE),
        margin: [0, 0, 0, 10]
    });

    // ── Cytology results section ──────────────────────────────────────────────
    content.push({ text: 'ЦИТОЛОГИЧЕН РЕЗУЛТАТ / CYTOLOGY RESULTS', style: 'sectionHeader', margin: [0, 0, 0, 4] });
    content.push({
        table: {
            widths: ['*', '*'],
            body: [
                [
                    kvCell('Адекватност / Specimen Adequacy', papField(pap, 'specimenAdequacy')),
                    kvCell('Обща категория / General Categorization', papField(pap, 'generalCategorization'))
                ],
                [
                    { ...kvCell('Bethesda интерпретация / Bethesda Interpretation', papField(pap, 'bethesdaInterpretation')), colSpan: 2 },
                    {}
                ]
            ]
        },
        layout: lightTableLayout(C_RULE),
        margin: [0, 0, 0, 10]
    });

    // ── Free-text sections ────────────────────────────────────────────────────
    if (pap?.microscopicDescription) {
        content.push({ text: 'МИКРОСКОПСКО ОПИСАНИЕ / MICROSCOPIC DESCRIPTION', style: 'sectionHeader', margin: [0, 0, 0, 4] });
        content.push({ text: pap.microscopicDescription, style: 'bodyText', margin: [0, 0, 0, 10] });
    }

    if (pap?.recommendation) {
        content.push({ text: 'ПРЕПОРЪКА / RECOMMENDATION', style: 'sectionHeader', margin: [0, 0, 0, 4] });
        content.push({ text: pap.recommendation, style: 'bodyText', margin: [0, 0, 0, 10] });
    }

    if (examination.notes) {
        content.push({ text: 'БЕЛЕЖКИ / NOTES', style: 'sectionHeader', margin: [0, 0, 0, 4] });
        content.push({ text: examination.notes, style: 'bodyText', margin: [0, 0, 0, 10] });
    }

    // ── Signature block ───────────────────────────────────────────────────────
    content.push({
        canvas: [{ type: 'line', x1: 0, y1: 0, x2: 515, y2: 0, lineWidth: 0.5, lineColor: C_RULE }],
        margin: [0, 10, 0, 8]
    });

    if (unsigned) {
        content.push({
            text: 'Неподписан документ / Not signed',
            style: 'bodyText',
            margin: [0, 0, 0, 6]
        });
    } else if (signerName && signedAt) {
        content.push({
            table: {
                widths: ['*', '*'],
                body: [[
                    kvCell('Подписал / Signed by', signerName),
                    kvCell('Дата на подписване / Signed at', formatDate(signedAt) + ' ' + signedAt.slice(11, 16) + ' UTC')
                ]]
            },
            layout: lightTableLayout(C_RULE),
            margin: [0, 0, 0, 6]
        });
    } else {
        content.push({
            text: 'Подпис / Signature: ___________________________________     Дата / Date: ______________',
            style: 'bodyText',
            margin: [0, 0, 0, 6]
        });
    }

    // ── Footer note ───────────────────────────────────────────────────────────
    content.push({
        text: 'ПОВЕРИТЕЛНО — само за клинична употреба / CONFIDENTIAL — For clinical use only',
        style: 'footer',
        alignment: 'center',
        margin: [0, 10, 0, 0]
    });

    // ── Styles ────────────────────────────────────────────────────────────────
    return {
        pageSize: 'A4',
        pageMargins: [40, 40, 40, 40],
        defaultStyle: { font: 'Roboto', fontSize: 9, color: C_DARK },
        ...(unsigned
            ? { watermark: { text: UNSIGNED_WATERMARK, color: C_WARN, opacity: 0.12, bold: true } }
            : {}),
        content,
        styles: {
            title: { font: 'Roboto', fontSize: 13, bold: true, color: C_DARK },
            subheader: { font: 'Roboto', fontSize: 8, color: C_MID },
            sectionHeader: { font: 'Roboto', fontSize: 8.5, bold: true, color: C_ACCENT, decoration: 'underline' },
            bodyText: { font: 'Roboto', fontSize: 9, color: C_DARK },
            kvLabel: { font: 'Roboto', fontSize: 7.5, color: C_MID },
            kvValue: { font: 'Roboto', fontSize: 9, bold: true, color: C_DARK },
            mockWarning: { font: 'Roboto', fontSize: 10, bold: true, color: C_WARN },
            recreatedNotice: { font: 'Roboto', fontSize: 9, color: C_WARN },
            unsignedNotice: { font: 'Roboto', fontSize: 8, bold: true, color: C_WARN },
            footer: { font: 'Roboto', fontSize: 7, color: C_MID }
        }
    };
}

// ── Layout helpers ─────────────────────────────────────────────────────────────

function kvCell(label: string, value: string): object {
    return {
        stack: [
            { text: label, style: 'kvLabel' },
            { text: value || '—', style: 'kvValue' }
        ],
        margin: [4, 4, 4, 4],
        border: [false, false, false, false]
    };
}

function lightTableLayout(ruleColor: string): object {
    return {
        hLineWidth: (i: number, node: any) => (i === 0 || i === node.table.body.length) ? 0.5 : 0.3,
        vLineWidth: () => 0,
        hLineColor: () => ruleColor,
        paddingLeft: () => 4,
        paddingRight: () => 4,
        paddingTop: () => 3,
        paddingBottom: () => 3
    };
}

// ── Public API ─────────────────────────────────────────────────────────────────

/**
 * Render a PAP test cytology report to a PDF buffer.
 * Returns the buffer and its SHA-256 hex digest.
 * Uses a temp file internally (pdfmake 0.3 server-side write-to-path pattern).
 * @throws if pdfmake fails to render (unexpected; indicates a doc-definition bug)
 */
export async function renderPapPdf(input: PapPdfInput): Promise<PapPdfResult> {
    const docDef = buildDocDefinition(input);
    const tmpFile = path.join(os.tmpdir(), `pap-${input.examination.examinationId}-${Date.now()}.pdf`);
    try {
        await pdfmake.createPdf(docDef).write(tmpFile);
        const buffer = fs.readFileSync(tmpFile);
        const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
        return { buffer, sha256 };
    } finally {
        // Always clean up the temp file, even on error
        try { fs.unlinkSync(tmpFile); } catch { /* ignore */ }
    }
}

// Made with Bob
