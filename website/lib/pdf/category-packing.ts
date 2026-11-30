import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import { clean, LETTER } from './kit';

/** Item Category Packing by Customer (om_report_category_packing_get): what each customer gets, per production date and time. */
export interface CategoryPackingData {
  from: string;
  to: string;
  production_code: string | null;
  printed_label: string;
  customers: {
    production_date: string;
    date_label: string;
    production_code: string | null;
    time_name: string | null;
    customer_name: string;
    customer_number: string | null;
    stop_no: number | null;
    lines: { item_number: string | null; item_name: string; quantity: number }[];
  }[];
}

const INK = rgb(0, 0, 0);
const WHITE = rgb(1, 1, 1);
const BOX_LINE = rgb(0.7, 0.7, 0.7);
const H = LETTER.height;

// After the old BPS layout: Item No | Item Description | Total, one customer per page.
const X = { noL: 54, noR: 117, descL: 118, descR: 347, totL: 355, totR: 399, no: 86, desc: 118 } as const;
const FIRST_ROW = H - 166;
const BOTTOM = 50;
const ROW = 18.75;

const itemNo = (n: string | null) => (n && /^\d{5}$/.test(n) ? `${n.slice(0, 3)}-${n.slice(3)}` : (n ?? ''));
const qty = (v: number) => (Number.isInteger(Number(v)) ? String(Number(v)) : Number(v).toFixed(2).replace(/0$/, ''));

function fit(font: PDFFont, text: string, size: number, width: number): string {
  let s = clean(text);
  while (s.length > 1 && font.widthOfTextAtSize(s, size) > width) s = s.slice(0, -1);
  return s;
}

/** Item Category Packing by Customer PDF: each customer starts a page; a long list continues with the headings repeated. */
export async function categoryPackingPdf(data: CategoryPackingData): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  let page: PDFPage = doc.addPage([LETTER.width, H]);
  let started = false;

  const put = (t: string, x: number, y: number, size: number, f: PDFFont = font, align: 'left' | 'right' | 'center' = 'left', color = INK) => {
    const s = clean(t);
    const w = f.widthOfTextAtSize(s, size);
    page.drawText(s, { x: align === 'right' ? x - w : align === 'center' ? x - w / 2 : x, y, size, font: f, color });
  };
  const bar = (label: string, x1: number, x2: number, y: number, h: number, size: number) => {
    page.drawRectangle({ x: x1, y, width: x2 - x1, height: h, color: INK });
    put(label, (x1 + x2) / 2, y + (h - size) / 2 + 1.5, size, bold, 'center', WHITE);
  };

  const heading = (c: CategoryPackingData['customers'][number]) => {
    put('Item Category Packing by Customer', LETTER.width / 2, H - 52, 15.5, bold, 'center');
    bar('Production Date', 416, 500, H - 94, 11, 8.5);
    bar('Production Time', 501, 575, H - 94, 11, 8.5);
    page.drawRectangle({ x: 416, y: H - 108, width: 84, height: 13.5, borderColor: BOX_LINE, borderWidth: 0.6 });
    page.drawRectangle({ x: 501, y: H - 108, width: 74, height: 13.5, borderColor: BOX_LINE, borderWidth: 0.6 });
    put(c.date_label, 458, H - 104.5, 11.5, font, 'center');
    put(c.time_name ?? '', 538, H - 104.5, 11.5, font, 'center');
    put(`${c.customer_name}${c.customer_number ? ` (${c.customer_number})` : ''}`, 21, H - 130, 12.5);
    page.drawLine({ start: { x: 21, y: H - 133 }, end: { x: 286, y: H - 133 }, thickness: 0.4, color: BOX_LINE });
    bar('Item No', X.noL, X.noR, H - 151, 10, 8);
    bar('Item Description', X.descL, X.descR, H - 151, 10, 8);
    bar('Total', X.totL, X.totR, H - 151, 10, 8);
    put(data.printed_label, 53, 22, 9.5);
  };
  const newPage = (c: CategoryPackingData['customers'][number]) => {
    if (started) page = doc.addPage([LETTER.width, H]);
    started = true;
    heading(c);
    return FIRST_ROW;
  };

  for (const c of data.customers) {
    let y = newPage(c);
    for (const l of c.lines) {
      if (y < BOTTOM) y = newPage(c);
      put(itemNo(l.item_number), X.no, y, 12, font, 'center');
      page.drawText(fit(font, l.item_name, 12, X.totL - X.desc - 6), { x: X.desc, y, size: 12, font, color: INK });
      put(qty(l.quantity), X.totR, y, 12, bold, 'right');
      y -= ROW;
    }
  }
  if (!started) {
    heading({ production_date: data.from, date_label: data.from, production_code: null, time_name: null, customer_name: '', customer_number: null, stop_no: null, lines: [] });
    put('No orders found for these dates.', X.desc, FIRST_ROW, 11);
  }

  const pages = doc.getPages();
  pages.forEach((p, i) => p.drawText(`Page ${i + 1} of ${pages.length}`, { x: 54, y: H - 29, size: 10, font, color: INK }));
  return doc.save();
}
