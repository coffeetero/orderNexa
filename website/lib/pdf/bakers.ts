import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import { clean, LETTER, qty } from './kit';

type BakersShape = BakersData['doughs'][number]['shapes'][number];

/** Baker's Production Lists #1 and #2 (om_report_bakers_get): doughs, (#2: production times), shape + unit weight, items. */
export interface BakersData {
  /** 1 = all production times together, two columns; 2 = by production time with machine settings, one column */
  list?: 1 | 2;
  from: string;
  to: string;
  date_label: string;
  printed_label: string;
  production_code: string | null;
  order_count: number;
  quantity: number;
  weight: number;
  last_printed_at: string | null;
  changed_since_print: boolean;
  doughs: {
    dough_code: string | null;
    dough_name: string;
    quantity: number;
    weight: number;
    /** List #2: one entry per production time (AM, PM…), each with its shapes */
    times?: { production_code: string | null; time_name: string | null; quantity: number; pieces: number | null; weight: number; shapes: BakersShape[] }[];
    shapes: {
      shape_code: string | null;
      shape_name: string;
      unit_weight: number;
      weight_uom: string;
      quantity: number;
      /** quantity in pieces (Doz = 12, 5 Doz = 60); null when an item's unit is not a count */
      pieces: number | null;
      weight: number;
      items: { item_id: number; item_number: string | null; item_name: string | null; machine_setting?: string | null; unit: string | null; unit_pieces: number | null; quantity: number; pieces: number | null; weight: number }[];
    }[];
  }[];
}

const INK = rgb(0.1, 0.1, 0.1);
const MUTED = rgb(0.38, 0.38, 0.38);
const LINE = rgb(0.55, 0.55, 0.55);
const FILL = rgb(0.75, 0.75, 0.75);

// Layout, in points (Letter 612 x 792), after the old BPS list: two columns that fill left then right.
const COL_X = [22, 310];
const COL_W = 280;
const PCS_R = 180;          // right edge of the pieces figure (small, before Ttl Qty)
const QTY_R = 208;          // right edge of Ttl Qty, from the column's left
const UNIT_X = 211;         // unit after the item quantity
const WT_R = COL_W - 4;     // right edge of Ttl Wt
const TOP = 792 - 112;      // first row under the heading and column titles
const BOTTOM = 44;          // above the print time
const H_DOUGH = 15, H_SHAPE = 15, H_ITEM = 12.5, GAP_DOUGH = 7, GAP_SHAPE = 3;

const wt = (v: unknown) => Number(v ?? 0).toFixed(2);
/** 11831 -> 118-31 (the old BPS item number display). */
const itemNo = (n: string | null) => (n && /^\d{5}$/.test(n) ? `${n.slice(0, 3)}-${n.slice(3)}` : (n ?? ''));
/** KAISER BARBIE ROLLS #5 -> Kaiser Barbie Rolls #5 */
const titleCase = (s: string | null) => (s ?? '').toLowerCase().replace(/(^|[\s(/"-])([a-z])/g, (_, p: string, c: string) => p + c.toUpperCase());
/** the unit's name as set in Lookup Codes (Doz, 5 Doz, Pcs) */
const unitLabel = (u: string | null) => u ?? '';

function fit(font: PDFFont, text: string, size: number, width: number): string {
  let t = clean(text);
  while (t && font.widthOfTextAtSize(t, size) > width) t = t.slice(0, -1);
  return t;
}

/** Baker's Production List #1 or #2 PDF, like the old BPS reports. */
export async function bakersPdf(data: BakersData): Promise<Uint8Array> {
  return data.list === 2 ? list2Pdf(data) : list1Pdf(data);
}

/** List #1: two columns per page. */
async function list1Pdf(data: BakersData): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  let page: PDFPage = doc.addPage([LETTER.width, LETTER.height]);
  let col = 0;
  let y = TOP;

  const put = (t: string, x: number, yy: number, size: number, f: PDFFont = font, align: 'left' | 'right' = 'left', color = INK) => {
    const s = clean(t);
    page.drawText(s, { x: align === 'right' ? x - f.widthOfTextAtSize(s, size) : x, y: yy, size, font: f, color });
  };
  /** "120 pcs", shown when pieces differ from the quantity (not for items sold by the piece) */
  const pcs = (pieces: number | null, quantity: number, x: number, yy: number) => {
    if (pieces == null || Number(pieces) === Number(quantity)) return;
    put(`${qty(pieces)} pcs`, x + PCS_R, yy, 7.5, font, 'right', MUTED);
  };
  const line = (x1: number, x2: number, yy: number, w = 0.5, c = LINE) =>
    page.drawLine({ start: { x: x1, y: yy }, end: { x: x2, y: yy }, thickness: w, color: c });

  const heading = () => {
    const mid = LETTER.width / 2;
    const center = (t: string, yy: number, size: number) => put(t, mid - bold.widthOfTextAtSize(clean(t), size) / 2, yy, size, bold);
    center('BAKERS PRODUCTION LIST #1', 792 - 44, 16);
    center('For', 792 - 64, 12);
    center(data.date_label + (data.production_code ? `  -  ${data.production_code}` : ''), 792 - 80, 12);
    if (data.changed_since_print && data.last_printed_at) {
      const t = `Orders changed since this list was last printed (${data.last_printed_at.slice(0, 16).replace('T', ' ')})`;
      put(t, mid - font.widthOfTextAtSize(clean(t), 8) / 2, 792 - 93, 8);
    }
    for (const cx of COL_X) {
      put('Pcs', cx + PCS_R, 792 - 106, 7.5, font, 'right', MUTED);
      put('Ttl Qty', cx + QTY_R, 792 - 106, 7.5, font, 'right');
      line(cx + QTY_R - 26, cx + QTY_R, 792 - 108, 0.5);
      put('Ttl Wt', cx + WT_R, 792 - 106, 7.5, font, 'right');
      line(cx + WT_R - 26, cx + WT_R, 792 - 108, 0.5);
    }
    put(data.printed_label, 30, 22, 8.5, bold);
  };
  heading();

  /** Moves to the next column (or page) unless `needed` points fit in this one. */
  const room = (needed: number) => {
    if (y - needed >= BOTTOM) return;
    if (col === 0) { col = 1; } else { page = doc.addPage([LETTER.width, LETTER.height]); heading(); col = 0; }
    y = TOP;
  };

  for (const d of data.doughs) {
    room(H_DOUGH + H_SHAPE + H_ITEM);
    const L = COL_X[col];
    page.drawRectangle({ x: L, y: y - H_DOUGH + 2, width: COL_W, height: H_DOUGH - 1, color: FILL, borderColor: INK, borderWidth: 0.8 });
    put(fit(bold, d.dough_name, 10.5, QTY_R - 36), L + 3, y - 10.5, 10.5, bold);
    put(qty(d.quantity), L + QTY_R, y - 10.5, 10.5, bold, 'right');
    put(wt(d.weight), L + WT_R, y - 10.5, 10.5, bold, 'right');
    y -= H_DOUGH + GAP_DOUGH;

    for (const s of d.shapes) {
      room(H_SHAPE + H_ITEM);
      const X = COL_X[col];
      const label = s.unit_weight > 0 ? `${s.shape_name} (${wt(s.unit_weight)} ${s.weight_uom === 'LB' ? 'Lbs' : s.weight_uom.toLowerCase()})` : s.shape_name;
      put(fit(font, label, 10, PCS_R - 36), X + 6, y - 10, 10);
      pcs(s.pieces, s.quantity, X, y - 10);
      put(qty(s.quantity), X + QTY_R - 4, y - 10, 10, font, 'right');
      put(wt(s.weight), X + WT_R, y - 10, 10, font, 'right');
      line(X + 6, X + QTY_R - 34, y - 13);
      line(X + QTY_R - 30, X + QTY_R + 2, y - 13);
      line(X + QTY_R + 6, X + WT_R, y - 13);
      y -= H_SHAPE;

      for (const it of s.items) {
        room(H_ITEM);
        const IX = COL_X[col];
        put(itemNo(it.item_number), IX + 11, y - 9.5, 9.5, bold);
        put(fit(font, titleCase(it.item_name), 9.5, PCS_R - 50 - 34), IX + 50, y - 9.5, 9.5);
        pcs(it.pieces, it.quantity, IX, y - 9.5);
        put(qty(it.quantity), IX + QTY_R, y - 9.5, 9.5, font, 'right');
        put(fit(font, unitLabel(it.unit), 9.5, 34), IX + UNIT_X, y - 9.5, 9.5);
        put(wt(it.weight), IX + WT_R, y - 9.5, 9.5, font, 'right');
        y -= H_ITEM;
      }
      y -= GAP_SHAPE;
    }
    y -= 2;
  }

  const pages = doc.getPages();
  pages.forEach((p, i) => p.drawText(`Page ${i + 1} of ${pages.length}`, { x: 30, y: 792 - 40, size: 10, font, color: INK }));
  return doc.save();
}

// List #2 layout, one column (after the old BPS list): name area, then MchSet/Wt, Ttl Qty/Units and Ttl Wt columns.
const L2 = { left: 92, right: 518, pcsR: 318, mchL: 324, mchR: 382, qtyL: 383, qtyR: 436, unitX: 439, wtL: 465 } as const;
const L2_TOP = 792 - 112;

/** List #2: dough -> production time -> shape -> items with machine settings; dough and time headings repeat on a new page. */
async function list2Pdf(data: BakersData): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  let page: PDFPage = doc.addPage([LETTER.width, LETTER.height]);
  let y = L2_TOP;
  const n = (v: unknown) => Number(v ?? 0).toLocaleString('en-US', { maximumFractionDigits: 4 });
  const put = (t: string, x: number, yy: number, size: number, f: PDFFont = font, align: 'left' | 'right' = 'left', color = INK) => {
    const s = clean(t);
    page.drawText(s, { x: align === 'right' ? x - f.widthOfTextAtSize(s, size) : x, y: yy, size, font: f, color });
  };
  const line = (yy: number, w: number) => page.drawLine({ start: { x: L2.left, y: yy }, end: { x: L2.right, y: yy }, thickness: w, color: w > 0.6 ? INK : LINE });
  const pcs = (pieces: number | null, quantity: number, yy: number) => {
    if (pieces == null || Number(pieces) === Number(quantity)) return;
    put(`${n(pieces)} pcs`, L2.pcsR, yy, 7.5, font, 'right', MUTED);
  };

  const heading = () => {
    const mid = LETTER.width / 2;
    const center = (t: string, yy: number, size: number) => put(t, mid - bold.widthOfTextAtSize(clean(t), size) / 2, yy, size, bold);
    center('BAKERS PRODUCTION LIST #2', 792 - 44, 16);
    center('For', 792 - 64, 12);
    center(data.date_label + (data.production_code ? `  -  ${data.production_code}` : ''), 792 - 80, 12);
    if (data.changed_since_print && data.last_printed_at) {
      const t = `Orders changed since this list was last printed (${data.last_printed_at.slice(0, 16).replace('T', ' ')})`;
      put(t, mid - font.widthOfTextAtSize(clean(t), 8) / 2, 792 - 92, 8);
    }
    const box = (label: string, x1: number, x2: number) => {
      page.drawRectangle({ x: x1, y: 792 - 110, width: x2 - x1, height: 13, borderColor: LINE, borderWidth: 0.6 });
      put(label, (x1 + x2) / 2 - bold.widthOfTextAtSize(label, 9) / 2, 792 - 107, 9, bold);
    };
    box('MchSet/Wt', L2.mchL, L2.qtyL);
    box('Ttl Qty/Units', L2.qtyL, L2.wtL);
    box('Ttl Wt', L2.wtL, L2.right);
    put(data.printed_label, 30, 22, 8.5, bold);
  };
  heading();

  let curDough: BakersData['doughs'][number] | null = null;
  let curTime: NonNullable<BakersData['doughs'][number]['times']>[number] | null = null;
  const doughRow = (d: BakersData['doughs'][number]) => {
    page.drawRectangle({ x: L2.left, y: y - 14, width: L2.right - L2.left, height: 14, color: rgb(0.94, 0.94, 0.94) });
    put(fit(bold, d.dough_name, 10.5, L2.mchL - L2.left - 6), L2.left + 1, y - 10.5, 10.5, bold);
    put(n(d.quantity), L2.qtyR, y - 10.5, 10.5, bold, 'right');
    put(wt(d.weight), L2.right, y - 10.5, 10.5, bold, 'right');
    y -= 15;
  };
  const timeRow = (t: NonNullable<BakersData['doughs'][number]['times']>[number]) => {
    put(t.time_name ?? 'No production time', L2.left + 1, y - 10.5, 10.5, bold);
    pcs(t.pieces, t.quantity, y - 10.5);
    put(n(t.quantity), L2.qtyR, y - 10.5, 10.5, bold, 'right');
    put(wt(t.weight), L2.right, y - 10.5, 10.5, bold, 'right');
    line(y - 14, 1);
    y -= 19;
  };
  /** New page when `needed` points don't fit; the current dough and time headings are repeated. */
  const room = (needed: number) => {
    if (y - needed >= BOTTOM) return;
    page = doc.addPage([LETTER.width, LETTER.height]);
    heading();
    y = L2_TOP;
    if (curDough) doughRow(curDough);
    if (curTime) timeRow(curTime);
  };

  for (const d of data.doughs) {
    curDough = null; curTime = null;
    room(15 + 19 + 15 + 13);
    doughRow(d);
    curDough = d;
    for (const t of d.times ?? []) {
      curTime = null;
      room(19 + 15 + 13);
      timeRow(t);
      curTime = t;
      for (const s of t.shapes) {
        room(15 + 13);
        const label = s.unit_weight > 0 ? `${s.shape_name} (${wt(s.unit_weight)} ${s.weight_uom === 'LB' ? 'Lbs' : s.weight_uom.toLowerCase()})` : s.shape_name;
        put(fit(font, label, 10, L2.pcsR - L2.left - 40), L2.left + 1, y - 10, 10);
        pcs(s.pieces, s.quantity, y - 10);
        put(n(s.quantity), L2.qtyR, y - 10, 10, font, 'right');
        put(wt(s.weight), L2.right, y - 10, 10, font, 'right');
        line(y - 13, 0.4);
        y -= 16;
        for (const it of s.items) {
          room(13);
          put(itemNo(it.item_number), L2.left + 6, y - 9.5, 9.5);
          put(fit(font, titleCase(it.item_name), 9.5, L2.pcsR - L2.left - 50 - 36), L2.left + 48, y - 9.5, 9.5);
          pcs(it.pieces, it.quantity, y - 9.5);
          if (it.machine_setting) put(fit(bold, it.machine_setting, 9.5, L2.mchR - L2.mchL - 2), L2.mchR, y - 9.5, 9.5, bold, 'right');
          put(n(it.quantity), L2.qtyR, y - 9.5, 9.5, font, 'right');
          put(fit(font, unitLabel(it.unit), 9.5, L2.right - 30 - L2.unitX), L2.unitX, y - 9.5, 9.5);
          put(wt(it.weight), L2.right, y - 9.5, 9.5, font, 'right');
          y -= 13;
        }
        y -= 3;
      }
      y -= 3;
    }
    y -= 4;
  }

  const pages = doc.getPages();
  pages.forEach((p, i) => p.drawText(`Page ${i + 1} of ${pages.length}`, { x: 30, y: 792 - 40, size: 10, font, color: INK }));
  return doc.save();
}
