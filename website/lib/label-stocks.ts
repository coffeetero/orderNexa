/** Label stocks Packing Labels can print on (owner choice 2026-11-29). Shared by the report screen and the label PDF. */
export const LABEL_STOCK_NAMES = {
  AVERY_5160: 'Avery 5160 (1" x 2⅝", 30 per sheet)',
  AVERY_5162: 'Avery 5162 (1⅓" x 4", 14 per sheet)',
  AVERY_5163: 'Avery 5163 (2" x 4", 10 per sheet)',
  DOT_MATRIX_3_5: 'Dot-matrix continuous (15/16" x 3½")',
} as const;
export type LabelStock = keyof typeof LABEL_STOCK_NAMES;
export const isLabelStock = (v: string): v is LabelStock => v in LABEL_STOCK_NAMES;
