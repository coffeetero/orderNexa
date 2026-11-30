import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import { clean, LETTER } from './kit';
import { LABEL_STOCK_NAMES, type LabelStock } from '../label-stocks';

export { isLabelStock, type LabelStock } from '../label-stocks';

/** Packing Labels (om_report_box_labels_get): one label per bag or box to pack. */
export interface BoxLabelsData {
  printed_label: string;
  labels: {
    production_date: string;
    production_code: string | null;
    date_label: string;
    customer_id?: number;
    customer_number?: string | null;
    customer_name: string;
    department: string | null;
    order_number: string | null;
    box_name: string | null;
    box_no: number;
    box_count: number;
    route_name: string | null;
    stop_no: number | null;
    lines: { item_number: string | null; item_name: string; quantity: number; unit: string | null; prep: string | null }[];
  }[];
}

/**
 * Label stocks (owner choice 2026-11-29). Sheets are Letter, filled across then down; the dot-matrix stock is continuous,
 * one label per page (the printer's paper size set to 3.5 x 15/16 in). Print at actual size (100%).
 */
type Sheet = { cols: number; rows: number; left: number; top: number; colGap: number } | null;
export const LABEL_STOCKS: Record<LabelStock, { name: string; w: number; h: number; sheet: Sheet }> = {
  AVERY_5160: { name: LABEL_STOCK_NAMES.AVERY_5160, w: 189, h: 72, sheet: { cols: 3, rows: 10, left: 13.5, top: 36, colGap: 9 } },
  AVERY_5162: { name: LABEL_STOCK_NAMES.AVERY_5162, w: 288, h: 96, sheet: { cols: 2, rows: 7, left: 11.25, top: 60, colGap: 13.5 } },
  AVERY_5163: { name: LABEL_STOCK_NAMES.AVERY_5163, w: 288, h: 144, sheet: { cols: 2, rows: 5, left: 11.25, top: 36, colGap: 13.5 } },
  DOT_MATRIX_3_5: { name: LABEL_STOCK_NAMES.DOT_MATRIX_3_5, w: 252, h: 67.5, sheet: null },
};

const MAX_LINES = 4;
const INK = rgb(0, 0, 0);
const BOX_LINE = rgb(0.6, 0.6, 0.6);

function fit(font: PDFFont, text: string, size: number, width: number): string {
  let s = clean(text);
  while (s.length > 1 && font.widthOfTextAtSize(s, size) > width) s = s.slice(0, -1);
  return s;
}

/**
 * Packing Labels PDF on the chosen stock. Each label: "(department)CUSTOMER" in bold capitals; up to 4 items (quantity bold,
 * prep letter and unit; more continue on a "…" label with the same bag number); bottom line: bag type | bag # / total (big) |
 * date and time | route (small) | stop (big). Sizes are those approved on the 1" x 2⅝" label, scaled to bigger labels.
 */
export async function boxLabelsPdf(data: BoxLabelsData, stock: LabelStock = 'AVERY_5160'): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const S = LABEL_STOCKS[stock];
  const W = S.w;
  const H = S.h;
  const k = Math.min(Math.max(H / 72, 0.94), 1.6);   // type scale: 1 on the 1" label
  const footH = 15 * k;
  const step = 9 * k;
  // how many item lines fit above the footer (at most 4)
  let lineCount = 0;
  while (lineCount < MAX_LINES && 20 * k + lineCount * step + 2 * k < H - 4 - footH - 2) lineCount += 1;
  lineCount = Math.max(lineCount, 1);

  type Piece = BoxLabelsData['labels'][number] & { part: number };
  const pieces: Piece[] = [];
  for (const l of data.labels) {
    for (let i = 0; i < Math.max(l.lines.length, 1); i += lineCount) pieces.push({ ...l, lines: l.lines.slice(i, i + lineCount), part: i });
  }

  let page: PDFPage | null = null;
  pieces.forEach((l, n) => {
    let x: number;
    let top: number;
    if (S.sheet) {
      const per = S.sheet.cols * S.sheet.rows;
      const slot = n % per;
      if (slot === 0) page = doc.addPage([LETTER.width, LETTER.height]);
      x = S.sheet.left + (slot % S.sheet.cols) * (W + S.sheet.colGap);
      top = LETTER.height - S.sheet.top - Math.floor(slot / S.sheet.cols) * H;
    } else {
      page = doc.addPage([W, H]);
      x = 0;
      top = H;
    }
    const p = page as PDFPage;

    const head = `${l.part > 0 ? '... ' : ''}${l.department ? `(${l.department})` : ''}${l.customer_name}`.toUpperCase();
    p.drawText(fit(bold, head, 8 * k, W - 8 * k), { x: x + 4 * k, y: top - 10 * k, size: 8 * k, font: bold, color: INK });

    const unitX = x + W - 37 * k;
    l.lines.forEach((it, i) => {
      const y = top - 20 * k - i * step;
      p.drawText(fit(font, it.item_name, 7.5 * k, unitX - x - 4 * k - 14 * k), { x: x + 4 * k, y, size: 7.5 * k, font, color: INK });
      const q = String(Number(it.quantity));
      p.drawText(q, { x: unitX - 3 * k - bold.widthOfTextAtSize(q, 7.5 * k), y, size: 7.5 * k, font: bold, color: INK });
      p.drawText(fit(font, `${it.prep ?? ''}(${it.unit ?? ''})`, 6.5 * k, x + W - unitX - 2), { x: unitX, y, size: 6.5 * k, font, color: INK });
    });

    // bottom line: bag type | bag # / total | date | route over stop (one cell), widths as approved on the 1" label
    const by = top - H + 4;
    const fullW = W - 4;
    const parts = [70, 32, 42, 41];
    const total = parts.reduce((a, b) => a + b, 0);
    let cx = x + 2;
    const cells = parts.map((w) => { const c = [cx, (w / total) * fullW] as const; cx += c[1]; return c; });
    cells.forEach(([cxx, cw]) => p.drawRectangle({ x: cxx, y: by, width: cw, height: footH, borderColor: BOX_LINE, borderWidth: 0.4 }));
    const put = (s: string, i: number, size: number, f: PDFFont) => {
      const [cxx, cw] = cells[i];
      const t = fit(f, s, size, cw - 3);
      p.drawText(t, { x: cxx + (cw - f.widthOfTextAtSize(t, size)) / 2, y: by + (footH - size * 0.72) / 2, size, font: f, color: INK });
    };
    put(l.box_name ?? '', 0, 7.5 * k, bold);
    put(`${l.box_no}/${l.box_count}`, 1, 10 * k, bold);
    put(l.date_label.replace('(', ' ('), 2, 6 * k, bold);
    // route (small) at the top of the last cell, the stop under it
    const [rx, rw] = cells[3];
    const route = fit(font, l.route_name ?? '', 4.5 * k, rw - 3);
    p.drawText(route, { x: rx + (rw - font.widthOfTextAtSize(route, 4.5 * k)) / 2, y: by + footH - 1 - 4.5 * k * 0.8, size: 4.5 * k, font, color: INK });
    const stop = l.stop_no == null ? '' : String(l.stop_no);
    p.drawText(stop, { x: rx + (rw - bold.widthOfTextAtSize(stop, 9 * k)) / 2, y: by + 1.5, size: 9 * k, font: bold, color: INK });
  });
  if (pieces.length === 0) {
    const pg = S.sheet ? doc.addPage([LETTER.width, LETTER.height]) : doc.addPage([W, H]);
    pg.drawText('No labels for the selected customers.', { x: 8, y: S.sheet ? LETTER.height - 60 : H / 2, size: 9, font, color: INK });
  }
  return doc.save();
}
