import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import { clean, LETTER } from './kit';

/** Packing Manager's List (om_report_packing_manager_get): bags and cake boxes per department, route and stop. */
export interface PackingManagerData {
  from: string;
  to: string;
  production_code: string | null;
  printed_label: string;
  groups: {
    production_date: string;
    date_label: string;
    production_code: string | null;
    time_name: string | null;
    department: string;
    route_name: string;
    stops: { stop_no: number | null; lines: { customer_name: string; box_name: string; boxes: number }[] }[];
  }[];
}

const INK = rgb(0, 0, 0);
const WHITE = rgb(1, 1, 1);
const BOX_LINE = rgb(0.7, 0.7, 0.7);

// After the old BPS layout: Stop No | Bxs Qty | Box Description on the left; production date and time boxed at the top right.
const X = { stopL: 40, stopR: 82, qtyL: 84, qtyR: 125, descL: 127, descR: 282, stopNo: 52, qtyNum: 122, desc: 124 } as const;
const TOP = 792 - 128;
const BOTTOM = 50;
const ROW = 15.5;

/** Packing Manager's List PDF: one section per production date and time (each starts a page). */
export async function packingManagerPdf(data: PackingManagerData): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  let page: PDFPage = doc.addPage([LETTER.width, LETTER.height]);
  let y = TOP;
  let started = false;

  const put = (t: string, x: number, yy: number, size: number, f: PDFFont = font, align: 'left' | 'right' | 'center' = 'left', color = INK) => {
    const s = clean(t);
    const w = f.widthOfTextAtSize(s, size);
    page.drawText(s, { x: align === 'right' ? x - w : align === 'center' ? x - w / 2 : x, y: yy, size, font: f, color });
  };
  const bar = (label: string, x1: number, x2: number, yy: number, h: number, size: number) => {
    page.drawRectangle({ x: x1, y: yy, width: x2 - x1, height: h, color: INK });
    put(label, (x1 + x2) / 2, yy + (h - size) / 2 + 1.5, size, bold, 'center', WHITE);
  };

  const heading = (g: PackingManagerData['groups'][number]) => {
    put("Packing Manager's List", LETTER.width / 2, 792 - 42, 17, bold, 'center');
    bar('Production Date', 348, 428, 792 - 92, 12, 9.5);
    bar('Production Time', 429, 509, 792 - 92, 12, 9.5);
    page.drawRectangle({ x: 348, y: 792 - 107, width: 80, height: 14, borderColor: BOX_LINE, borderWidth: 0.6 });
    page.drawRectangle({ x: 429, y: 792 - 107, width: 80, height: 14, borderColor: BOX_LINE, borderWidth: 0.6 });
    put(g.date_label, 388, 792 - 103, 10.5, bold, 'center');
    put(g.time_name ?? '', 469, 792 - 103, 10.5, bold, 'center');
    bar('Stop No', X.stopL, X.stopR, 792 - 122, 12, 9.5);
    bar('Bxs Qty', X.qtyL, X.qtyR, 792 - 122, 12, 9.5);
    bar('Box Description', X.descL, X.descR, 792 - 122, 12, 9.5);
    put(data.printed_label, 42, 24, 9, bold);
  };
  const newPage = (g: PackingManagerData['groups'][number]) => {
    if (started) page = doc.addPage([LETTER.width, LETTER.height]);
    started = true;
    heading(g);
    y = TOP;
  };

  let lastSlot = '';
  for (const g of data.groups) {
    const slot = `${g.production_date}|${g.production_code ?? ''}`;
    if (slot !== lastSlot) { newPage(g); lastSlot = slot; }
    if (y - 3 * ROW < BOTTOM) newPage(g);
    put(g.department, X.stopL, y - 12, 12, bold);
    put(g.route_name, X.stopL, y - 12 - ROW, 12, bold);
    y -= 2 * ROW + 2;
    for (const s of g.stops) {
      s.lines.forEach((l, k) => {
        if (y - ROW < BOTTOM) newPage(g);
        if (k === 0) put(s.stop_no == null ? '' : String(s.stop_no), X.stopNo, y - 11, 11);
        put(String(l.boxes), X.qtyNum, y - 11, 11, bold, 'right');
        put(l.box_name, X.desc, y - 11, 11);
        y -= ROW;
      });
    }
    y -= 6;
  }
  if (!started) { heading({ production_date: data.from, date_label: data.from, production_code: null, time_name: null, department: '', route_name: '', stops: [] }); put('No bags or boxes to prepare for these dates.', X.stopL, TOP - 14, 11); }

  const pages = doc.getPages();
  pages.forEach((p, i) => p.drawText(`Page ${i + 1} of ${pages.length}`, { x: 42, y: 792 - 34, size: 10, font, color: INK }));
  return doc.save();
}
