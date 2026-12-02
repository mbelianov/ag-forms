declare const describe: any;
declare const test: any;
declare const expect: any;
declare const beforeEach: any;
declare const jest: any;

/**
 * Unit tests for papPdfRenderer (T5 / Story 9 AC1–3, Story 7 AC4).
 *
 * Strategy: mock pdfmake so the renderer never touches the file system or
 * the real PDF library.  Instead, we capture the doc-definition passed to
 * createPdf() and assert on its structure and content.  A synthetic PDF
 * buffer is returned so sha256 / buffer-type checks still pass.
 */

// ── Mock pdfmake ───────────────────────────────────────────────────────────────

let capturedDocDef: any = null;
const mockWriteFn = jest.fn();

jest.mock('pdfmake', () => {
    const mock: any = {
        urlAccessPolicy: undefined,
        localAccessPolicy: undefined,
        fonts: undefined,
        createPdf: (docDef: any) => {
            capturedDocDef = docDef;
            return { write: mockWriteFn };
        }
    };
    return mock;
});

// ── Mock fs / os / crypto so no real temp files are created ───────────────────

const FAKE_PDF = Buffer.from('%PDF-1.4 fake-pap-pdf');

jest.mock('fs', () => ({
    readFileSync: jest.fn(() => FAKE_PDF),
    unlinkSync: jest.fn()
}));

jest.mock('os', () => ({
    tmpdir: () => '/tmp'
}));

import { renderPapPdf, UNSIGNED_WATERMARK } from '../../shared/pdf/papPdfRenderer';
import type { PapPdfInput } from '../../shared/pdf/papPdfRenderer';
import { MOCK_SIGNATURE_MARKER } from '../../shared/qes/mockQesProvider';

// ── Test fixtures ──────────────────────────────────────────────────────────────

function makeInput(overrides: Partial<PapPdfInput> = {}): PapPdfInput {
    return {
        examination: {
            examinationId: 'exam-pap-1',
            mrn: 'MRN-ivanova-2026-000001',
            patientId: 'patient-1',
            patientName: 'Иванова Мария',
            examDate: '2026-11-28T10:00:00.000Z',
            status: 'completed',
            examinationType: 'pap_test',
            isSigned: true,
            createdBy: 'user-1',
            isDeleted: false,
            createdAt: '2026-11-28T09:00:00.000Z',
            data: {
                fetuses: [{
                    index: 0,
                    pap: {
                        materialSource: 'Liquid-based cytology',
                        clinicalDiagnosis: 'Routine screening',
                        specimenAdequacy: 'Satisfactory',
                        generalCategorization: 'Negative for Intraepithelial Lesion or Malignancy',
                        bethesdaInterpretation: 'NILM',
                        recommendation: 'Follow routine screening guidelines',
                        microscopicDescription: 'Squamous cells observed, no abnormalities.'
                    }
                }]
            }
        } as any,
        patientName: 'Иванова Мария',
        patientBirthDate: '1985-05-15',
        signerName: 'Д-р Петров Иван',
        signedAt: '2026-11-28T10:30:00.000Z',
        signatureProvider: 'mock',
        ...overrides
    };
}

// ── Helpers ────────────────────────────────────────────────────────────────────

function docText(docDef: any): string {
    return JSON.stringify(docDef);
}

// ── Tests ──────────────────────────────────────────────────────────────────────

describe('renderPapPdf', () => {
    beforeEach(() => {
        capturedDocDef = null;
        mockWriteFn.mockReset();
        mockWriteFn.mockResolvedValue(undefined);
    });

    // ── Return type ────────────────────────────────────────────────────────────

    test('returns buffer and sha256', async () => {
        const result = await renderPapPdf(makeInput());
        expect(result.buffer).toBeInstanceOf(Buffer);
        expect(result.buffer.length).toBeGreaterThan(0);
        expect(result.sha256).toMatch(/^[0-9a-f]{64}$/);
    });

    test('sha256 matches the buffer content', async () => {
        const crypto = require('crypto');
        const result = await renderPapPdf(makeInput());
        const expected = crypto.createHash('sha256').update(FAKE_PDF).digest('hex');
        expect(result.sha256).toBe(expected);
    });

    // ── Mock-signature marker ──────────────────────────────────────────────────

    test('includes MOCK_SIGNATURE_MARKER when provider is "mock"', async () => {
        await renderPapPdf(makeInput({ signatureProvider: 'mock' }));
        expect(docText(capturedDocDef)).toContain(MOCK_SIGNATURE_MARKER);
    });

    test('does NOT include MOCK_SIGNATURE_MARKER when provider is not "mock"', async () => {
        await renderPapPdf(makeInput({ signatureProvider: 'real-qes' }));
        expect(docText(capturedDocDef)).not.toContain(MOCK_SIGNATURE_MARKER);
    });

    test('does NOT include marker when no provider given', async () => {
        await renderPapPdf(makeInput({ signatureProvider: undefined }));
        expect(docText(capturedDocDef)).not.toContain(MOCK_SIGNATURE_MARKER);
    });

    // ── Recreated notice ───────────────────────────────────────────────────────

    test('includes RECREATED notice when recreated=true', async () => {
        await renderPapPdf(makeInput({
            recreated: true,
            recreatedAt: '2026-11-29T08:00:00.000Z',
            recreatedByName: 'Д-р Петрова'
        }));
        const text = docText(capturedDocDef);
        expect(text).toContain('RECREATED');
        expect(text).toContain('Д-р Петрова');
    });

    test('does NOT include recreated notice when recreated is false/undefined', async () => {
        await renderPapPdf(makeInput({ recreated: false }));
        expect(docText(capturedDocDef)).not.toContain('RECREATED');
    });

    // ── Patient and examination fields ─────────────────────────────────────────

    test('includes patient name in the document', async () => {
        await renderPapPdf(makeInput());
        expect(docText(capturedDocDef)).toContain('Иванова Мария');
    });

    test('includes MRN in the document', async () => {
        await renderPapPdf(makeInput());
        expect(docText(capturedDocDef)).toContain('MRN-ivanova-2026-000001');
    });

    test('includes exam date in the document', async () => {
        await renderPapPdf(makeInput());
        // Date is formatted as DD.MM.YYYY
        expect(docText(capturedDocDef)).toContain('28.11.2026');
    });

    // ── PAP cytology fields ────────────────────────────────────────────────────

    test('includes materialSource', async () => {
        await renderPapPdf(makeInput());
        expect(docText(capturedDocDef)).toContain('Liquid-based cytology');
    });

    test('reads the cytology data when Table Storage returns `data` as a JSON string', async () => {
        const input = makeInput();
        const raw = { ...(input.examination as any), data: JSON.stringify((input.examination as any).data) };
        await renderPapPdf({ ...input, examination: raw });
        const text = docText(capturedDocDef);
        expect(text).toContain('Satisfactory');
        expect(text).toContain('NILM');
        expect(text).toContain('Liquid-based cytology');
    });

    test('includes specimenAdequacy', async () => {
        await renderPapPdf(makeInput());
        expect(docText(capturedDocDef)).toContain('Satisfactory');
    });

    test('includes bethesdaInterpretation', async () => {
        await renderPapPdf(makeInput());
        expect(docText(capturedDocDef)).toContain('NILM');
    });

    test('includes microscopicDescription when present', async () => {
        await renderPapPdf(makeInput());
        expect(docText(capturedDocDef)).toContain('Squamous cells observed');
    });

    test('includes recommendation when present', async () => {
        await renderPapPdf(makeInput());
        expect(docText(capturedDocDef)).toContain('Follow routine screening guidelines');
    });

    test('includes notes when present', async () => {
        const input = makeInput();
        (input.examination as any).notes = 'Пациентката е бременна';
        await renderPapPdf(input);
        expect(docText(capturedDocDef)).toContain('Пациентката е бременна');
    });

    // ── Cyrillic labels ────────────────────────────────────────────────────────

    test('includes Cyrillic section label "ЦИТОЛОГИЧЕН РЕЗУЛТАТ"', async () => {
        await renderPapPdf(makeInput());
        expect(docText(capturedDocDef)).toContain('ЦИТОЛОГИЧЕН РЕЗУЛТАТ');
    });

    test('includes Cyrillic label "ПАЦИЕНТ"', async () => {
        await renderPapPdf(makeInput());
        expect(docText(capturedDocDef)).toContain('ПАЦИЕНТ');
    });

    test('includes Cyrillic label "ПРОБА"', async () => {
        await renderPapPdf(makeInput());
        expect(docText(capturedDocDef)).toContain('ПРОБА');
    });

    // ── Signer block ───────────────────────────────────────────────────────────

    test('includes signer name when provided', async () => {
        await renderPapPdf(makeInput({ signerName: 'Д-р Петров Иван' }));
        expect(docText(capturedDocDef)).toContain('Д-р Петров Иван');
    });

    test('renders blank signature line when no signer provided', async () => {
        await renderPapPdf(makeInput({ signerName: undefined, signedAt: undefined }));
        expect(docText(capturedDocDef)).toContain('___');
    });

    // ── Unsigned preview (CR-1) ────────────────────────────────────────────────

    describe('unsigned preview', () => {
        const unsignedInput = () => makeInput({
            unsigned: true,
            signerName: undefined,
            signedAt: undefined,
            signatureProvider: undefined
        });

        test('adds a watermark with the unsigned text', async () => {
            await renderPapPdf(unsignedInput());
            expect(capturedDocDef.watermark).toBeTruthy();
            expect(capturedDocDef.watermark.text).toBe(UNSIGNED_WATERMARK);
        });

        test('shows the examination status next to the unsigned notice in the header', async () => {
            const input = unsignedInput();
            input.examination.status = 'draft';
            await renderPapPdf(input);
            expect(docText(capturedDocDef)).toContain('Статус / Status: draft');
        });

        test('prints "Not signed" instead of the signature block', async () => {
            await renderPapPdf(unsignedInput());
            const text = docText(capturedDocDef);
            expect(text).toContain('Not signed');
            expect(text).not.toContain('Signed by');
            expect(text).not.toContain('___');
        });

        test('never prints signer data or the mock-signature marker, even if they are passed in', async () => {
            await renderPapPdf(makeInput({ unsigned: true }));
            const text = docText(capturedDocDef);
            expect(text).not.toContain(MOCK_SIGNATURE_MARKER);
            expect(text).not.toContain('Д-р Петров Иван');
            expect(text).not.toContain('Signed by');
        });

        test('still renders the cytology content', async () => {
            await renderPapPdf(unsignedInput());
            const text = docText(capturedDocDef);
            expect(text).toContain('Иванова Мария');
            expect(text).toContain('NILM');
        });

        test('a signed render has no watermark and no unsigned wording', async () => {
            await renderPapPdf(makeInput());
            expect(capturedDocDef.watermark).toBeUndefined();
            expect(docText(capturedDocDef)).not.toContain('Not signed');
        });
    });

    // ── Missing pap fields ─────────────────────────────────────────────────────

    test('renders with no pap data at all (graceful empty state)', async () => {
        const input = makeInput();
        input.examination.data = { fetuses: [{ index: 0 }] } as any;
        await expect(renderPapPdf(input)).resolves.toBeTruthy();
        // All fields should show '—'
        expect(docText(capturedDocDef)).toContain('—');
    });

    test('renders with no examination.data at all', async () => {
        const input = makeInput();
        input.examination.data = undefined;
        await expect(renderPapPdf(input)).resolves.toBeTruthy();
    });

    // ── Access hardening ───────────────────────────────────────────────────────

    test('pdfmake urlAccessPolicy is set to deny all', async () => {
        await renderPapPdf(makeInput());
        const pdfmakeModule = require('pdfmake');
        expect(typeof pdfmakeModule.urlAccessPolicy).toBe('function');
        // The deny-all function must return falsy for any URL
        expect(pdfmakeModule.urlAccessPolicy('https://evil.example.com/font.ttf')).toBeFalsy();
    });

    test('pdfmake localAccessPolicy allows only the Roboto fonts directory', async () => {
        await renderPapPdf(makeInput());
        const pdfmakeModule = require('pdfmake');
        expect(typeof pdfmakeModule.localAccessPolicy).toBe('function');
        // Deny paths outside the Roboto fonts dir
        expect(pdfmakeModule.localAccessPolicy('/etc/passwd')).toBeFalsy();
        expect(pdfmakeModule.localAccessPolicy('C:\\Windows\\System32\\secret.dll')).toBeFalsy();
    });

    // ── No network/file access from tests ─────────────────────────────────────

    test('does not make real HTTP requests (write mock is called)', async () => {
        await renderPapPdf(makeInput());
        expect(mockWriteFn).toHaveBeenCalledTimes(1);
    });
});

// Made with Bob
