/**
 * PAP test (Bethesda cytology) controlled option lists.
 * T1: Central allowlists for specimen adequacy, general categorization, Bethesda interpretation,
 *     and material source. These values are used by the validation schema (T2) and by the
 *     PDF renderer (T5). Frontend mirror: frontend/src/constants/papTestOptions.ts
 */

/** Specimen adequacy categories (Bethesda 2014). */
export const PAP_SPECIMEN_ADEQUACY: ReadonlyArray<string> = [
    'Satisfactory',
    'Unsatisfactory',
];

/** General categorization (only relevant when specimen is Satisfactory). */
export const PAP_GENERAL_CATEGORIZATION: ReadonlyArray<string> = [
    'Negative for Intraepithelial Lesion or Malignancy',
    'Epithelial Cell Abnormality',
    'Other',
];

/** Bethesda interpretation / result categories. */
export const PAP_BETHESDA_INTERPRETATION: ReadonlyArray<string> = [
    'NILM',
    'ASC-US',
    'LSIL',
    'ASC-H',
    'HSIL',
    'AGC',
    'AIS',
    'Squamous Cell Carcinoma',
    'Adenocarcinoma',
    'Other Malignancy',
];

/** Material (specimen) source options. */
export const PAP_MATERIAL_SOURCE: ReadonlyArray<string> = [
    'Conventional smear',
    'Liquid-based cytology',
    'Other',
];

// Made with Bob
