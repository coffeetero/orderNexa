import { PDFDocument } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { specSheetPdf, type SpecSheetData } from '../spec-sheet';

const row = (code: string, label: string, indent: number, amount: string, dv: number | null) => ({ code, label, indent, amounts: [amount], dv: [dv] });
const sheet: SpecSheetData = {
  company_name: 'Alpine Bakery', item_number: '11674', item_name: 'Brioche Barbie # 5',
  product_dimensions: '1.5" x 1.5" x 0.75"', unit_weight: '0.16 lb', net_case_weight: '14.86 lb', gross_case_weight: '16.36 lb',
  case_pack: '600 pcs', case_dimensions: '20.25" x 20.25" x 6.5"', shelf_life: '90 days (Frozen)',
  label: {
    servings_text: '1 serving per container', serving_size_text: '1.8 oz (50g)', calories: ['150'],
    nutrients: [row('total_fat', 'Total Fat', 0, '4.5g', 6), row('trans_fat', 'Trans Fat', 1, '0g', null), row('added_sugars', 'Added Sugars', 2, '3g', 7)],
    vitamins: [row('vitamin_d', 'Vitamin D', 0, '0mcg', 0), row('iron', 'Iron', 0, '1.4mg', 8)],
    footnote: 'The % Daily Value (DV) tells you how much a nutrient in a serving of food contributes to a daily diet.',
    ingredient_statement: 'Wheat Flour (Untreated/Unbleached/Unbromated), Water, Sugar', contains_statement: 'Contains: Milk, Wheat, Soy', may_contain_text: null,
  },
};
// 1x1 white PNG
const PNG = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4//8/AAX+Av4N70a4AAAAAElFTkSuQmCC'), (c) => c.charCodeAt(0));

describe('product specification sheet', () => {
  it('draws one Letter page with the label and picture', async () => {
    const doc = await PDFDocument.load(await specSheetPdf(sheet, { bytes: PNG, type: 'png' }));
    expect(doc.getPageCount()).toBe(1);
    expect(doc.getPage(0).getSize()).toEqual({ width: 612, height: 792 });
    expect(doc.getTitle()).toBe('Spec Sheet - 11674 Brioche Barbie # 5');
  });

  it('prints without a label, a picture or spec values', async () => {
    const bare: SpecSheetData = { ...sheet, label: null, product_dimensions: null, case_pack: null, shelf_life: null };
    const doc = await PDFDocument.load(await specSheetPdf(bare, null));
    expect(doc.getPageCount()).toBe(1);
  });

  it('marks a label that is not approved as DRAFT', async () => {
    const bytes = await specSheetPdf({ ...sheet, nutrition_status: 'DRAFT' }, null);
    const approved = await specSheetPdf({ ...sheet, nutrition_status: 'APPROVED' }, null);
    expect((await PDFDocument.load(bytes)).getPageCount()).toBe(1);
    expect(bytes.length).toBeGreaterThan(approved.length);
  });

  it('ignores a picture it cannot read', async () => {
    const doc = await PDFDocument.load(await specSheetPdf(sheet, { bytes: new Uint8Array([1, 2, 3]), type: 'jpg' }));
    expect(doc.getPageCount()).toBe(1);
  });
});
