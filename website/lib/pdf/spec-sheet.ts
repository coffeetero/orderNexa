import { PDFDocument, StandardFonts, degrees, rgb, type PDFFont, type PDFImage } from 'pdf-lib';
import { clean, wrap } from './kit';

/**
 * Product Specification Sheet (owner approved 2026-11-30, docs/design/mockups/item-spec-sheet.html), modelled on Alpine
 * Bakery's sheet: header box, item picture, the spec values, and the approved Nutrition Facts panel with ingredients and the
 * Contains line. Every value comes ready to print from fnd_item_spec_sheet_get; this only draws them. Black on white.
 */
export interface SpecLabelRow { code: string; label: string; indent: number; amounts: string[]; dv: (number | null)[] }
export interface SpecLabel {
  servings_text: string | null; serving_size_text: string | null; calories: string[];
  nutrients: SpecLabelRow[]; vitamins: SpecLabelRow[]; footnote: string;
  ingredient_statement: string | null; contains_statement: string | null; may_contain_text: string | null;
}
export interface SpecSheetData {
  company_name: string; item_number: string | null; item_name: string;
  product_dimensions: string | null; unit_weight: string | null; net_case_weight: string | null; gross_case_weight: string | null;
  case_pack: string | null; case_dimensions: string | null; shelf_life: string | null;
  label: SpecLabel | null;
  /** DRAFT / APPROVED: a label that is not approved is marked DRAFT on the sheet (owner request 2026-12-01). */
  nutrition_status?: string | null;
}
export interface SpecImage { bytes: Uint8Array; type: 'png' | 'jpg' }

const BLACK = rgb(0, 0, 0);
const FRAME = rgb(0.45, 0.45, 0.45);
const PANEL = rgb(0.94, 0.94, 0.94);
const RULE = rgb(0.6, 0.6, 0.6);
const W = 612, H = 792, M = 40;
const LEFT = [M, 300] as const;        // picture and nutrition column
const RIGHT = [330, W - M] as const;   // spec column
const NF_W = 196;                      // nutrition panel width

const pct = (v: number | null | undefined) => (v === null || v === undefined ? '' : `${v}%`);

export async function specSheetPdf(data: SpecSheetData, image?: SpecImage | null): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const italic = await pdf.embedFont(StandardFonts.HelveticaOblique);
  const page = pdf.addPage([W, H]);
  let img: PDFImage | null = null;
  if (image) {
    try { img = image.type === 'png' ? await pdf.embedPng(image.bytes) : await pdf.embedJpg(image.bytes); } catch { img = null; }
  }

  const text = (t: string, x: number, y: number, size: number, f: PDFFont = font) =>
    page.drawText(clean(t), { x, y, size, font: f, color: BLACK });
  const width = (t: string, size: number, f: PDFFont = font) => f.widthOfTextAtSize(clean(t), size);
  const center = (t: string, a: number, b: number, y: number, size: number, f: PDFFont = font) =>
    text(t, a + (b - a - width(t, size, f)) / 2, y, size, f);
  const right = (t: string, xr: number, y: number, size: number, f: PDFFont = font) => text(t, xr - width(t, size, f), y, size, f);
  const hline = (a: number, b: number, y: number, thickness: number, color = BLACK) =>
    page.drawLine({ start: { x: a, y }, end: { x: b, y }, thickness, color });

  // header box
  page.drawRectangle({ x: M, y: H - M - 72, width: W - 2 * M, height: 72, borderColor: rgb(0.13, 0.13, 0.13), borderWidth: 2.5 });
  center(data.company_name.toUpperCase(), M, W - M, H - M - 34, 26, bold);
  center('PRODUCT SPECIFICATION SHEET', M, W - M, H - M - 60, 10, bold);

  const top = H - M - 100;
  page.drawLine({ start: { x: 316, y: top }, end: { x: 316, y: 330 }, thickness: 1.5, color: FRAME });

  // left: picture
  center('PRODUCT IMAGE', LEFT[0], LEFT[1], top - 14, 12, bold);
  const frame = { x: LEFT[0] + 8, y: top - 200, w: LEFT[1] - LEFT[0] - 16, h: 170 };
  page.drawRectangle({ x: frame.x, y: frame.y, width: frame.w, height: frame.h, color: PANEL, borderColor: FRAME, borderWidth: 1.5 });
  if (img) {
    const box = { w: frame.w - 40, h: frame.h - 20 };
    const s = Math.min(box.w / img.width, box.h / img.height);
    const iw = img.width * s, ih = img.height * s;
    page.drawRectangle({ x: frame.x + 20, y: frame.y + 10, width: box.w, height: box.h, color: rgb(1, 1, 1) });
    page.drawImage(img, { x: frame.x + (frame.w - iw) / 2, y: frame.y + (frame.h - ih) / 2, width: iw, height: ih });
  } else {
    center('No picture', frame.x, frame.x + frame.w, frame.y + frame.h / 2 - 4, 10, italic);
  }

  // left: nutrition facts, ingredients, contains
  center('NUTRITION FACTS / INGREDIENTS', LEFT[0], LEFT[1], frame.y - 26, 12, bold);
  const nx = LEFT[0] + (LEFT[1] - LEFT[0] - NF_W) / 2, nr = nx + NF_W, pad = 4;
  const a = nx + pad, b = nr - pad;
  let y = frame.y - 44;
  const l = data.label;
  if (!l) {
    page.drawRectangle({ x: nx, y: y - 40, width: NF_W, height: 40, borderColor: BLACK, borderWidth: 0.8 });
    center('Nutrition Facts not available', nx, nr, y - 24, 9, italic);
  } else {
    const panelTop = y;
    y -= 20; text('Nutrition Facts', a, y, 20.5, bold);
    y -= 4; hline(a, b, y, 0.6);
    if (l.servings_text) { y -= 10; text(l.servings_text, a, y, 8.5); }
    y -= 11; text('Serving size', a, y, 9, bold); right(l.serving_size_text ?? '', b, y, 9, bold);
    y -= 6; hline(a, b, y, 7);
    y -= 13; text('Amount per serving', a, y, 7, bold);
    y -= 17; text('Calories', a, y, 15, bold); right(l.calories[0] ?? '', b, y, 22, bold);
    y -= 5; hline(a, b, y, 3.5);
    y -= 10; right('% Daily Value*', b, y, 7, bold);
    const row = (r: SpecLabelRow, vitamin: boolean, first: boolean) => {
      const indent = r.indent * 10;
      y -= 3;
      if (!first) hline(r.code === 'added_sugars' ? a + indent : a, b, y, 0.5);
      y -= 8.5;
      const x = a + indent, amount = r.amounts[0] ?? '';
      if (r.code === 'added_sugars') text(`Includes ${amount} Added Sugars`, x, y, 7.5);
      else if (r.code === 'trans_fat') { text('Trans', x, y, 7.5, italic); text(` Fat ${amount}`, x + width('Trans', 7.5, italic), y, 7.5); }
      else if (r.indent === 0 && !vitamin) { text(r.label, x, y, 7.5, bold); text(` ${amount}`, x + width(r.label, 7.5, bold), y, 7.5); }
      else text(`${r.label} ${amount}`, x, y, 7.5);
      right(pct(r.dv[0]), b, y, 7.5, vitamin ? font : bold);
    };
    l.nutrients.forEach((r) => row(r, false, false));
    y -= 7; hline(a, b, y, 7); y -= 3;
    l.vitamins.forEach((r, i) => row(r, true, i === 0));
    y -= 5; hline(a, b, y, 3.5);
    for (const line of wrap(l.footnote, font, 6, b - a - 4)) { y -= 7; text(line, a, y, 6); }
    y -= 4;
    page.drawRectangle({ x: nx, y, width: NF_W, height: panelTop - y, borderColor: BLACK, borderWidth: 0.8 });
    if (data.nutrition_status !== 'APPROVED') {
      // not approved yet: a large grey DRAFT across the panel and a note above it
      const size = 54, word = 'DRAFT', w = bold.widthOfTextAtSize(word, size), cx = nx + NF_W / 2, cy = (panelTop + y) / 2, a = Math.PI / 4;
      page.drawText(word, { x: cx - (w / 2) * Math.cos(a) + (size / 3) * Math.sin(a), y: cy - (w / 2) * Math.sin(a) - (size / 3) * Math.cos(a),
        size, font: bold, color: rgb(0.55, 0.55, 0.55), opacity: 0.35, rotate: degrees(45) });
      center('DRAFT - nutrition label not yet approved', nx, nr, panelTop + 4, 7, bold);
    }

    const para = (t: string) => { for (const line of wrap(t, font, 7.5, NF_W)) { y -= 9.5; text(line, nx, y, 7.5); } };
    y -= 4;
    if (l.ingredient_statement) para(`Ingredients: ${l.ingredient_statement}`);
    if (l.contains_statement) { y -= 6; para(l.contains_statement); }
    if (l.may_contain_text) { y -= 6; para(l.may_contain_text); }
  }

  // right: name and spec rows
  y = top - 4;
  for (const line of wrap(data.item_name, bold, 22, RIGHT[1] - RIGHT[0]).slice(0, 3)) { y -= 24; text(line, RIGHT[0], y, 22, bold); }
  y -= 10;
  const rows: [string, string | null][] = [
    ['Product Code', data.item_number], ['Product Dimensions', data.product_dimensions], ['Unit Weight', data.unit_weight],
    ['Net Case Weight', data.net_case_weight], ['Gross Case Weight', data.gross_case_weight], ['Case Pack', data.case_pack],
    ['Case Dimensions', data.case_dimensions], ['Shelf Life', data.shelf_life],
  ];
  for (const [label, value] of rows) {
    y -= 12; text(label, RIGHT[0] + 2, y, 9, bold);
    y -= 15; text(value ?? '', RIGHT[0] + 2, y, 12);
    y -= 5; hline(RIGHT[0], RIGHT[1], y, 0.6, RULE);
  }

  pdf.setTitle(clean(`Spec Sheet - ${data.item_number ?? ''} ${data.item_name}`).trim(), { showInWindowTitleBar: true });
  return pdf.save();
}

