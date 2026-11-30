import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib';

/**
 * Bill of Lading (owner request 2026-11-29): the invoice layout (lib/pdf/invoices.ts) without money, one or more pages per
 * customer, production date and time. Every value comes from om_report_bill_of_lading_get; this only draws them.
 */
export interface BolLine { item_number: string | null; description: string | null; quantity: number; unit: string | null }
export interface BolGroup { department_event: string | null; department_number: string | null; order_number: string | null; lines: BolLine[] }
export interface BolDocument {
  customer_id: number; customer_name: string; customer_number: string | null; account_type: string | null;
  address_lines: string[]; phone: string | null; delivery_instructions: string | null;
  production_date: string; weekday: string; production_code: string; production_code_label: string; delivery_date: string;
  route_name: string | null; stop_no: number | null; driver_name: string | null;
  item_quantity: number; bag_count: number; groups: BolGroup[];
}
export interface BillOfLadingData { company_name: string; footer_note: string | null; tagline: string | null; documents: BolDocument[] }

const BLACK = rgb(0, 0, 0);
const GREY = rgb(0.86, 0.86, 0.86);
const LINE = rgb(0.6, 0.6, 0.6);
const PAGE: [number, number] = [612, 792];
const L = 31;           // left margin
const R = 574;          // right edge
const ROW = 15;
const BOTTOM = 130;     // the footer (totals and Received by) starts below this

// header box: [label, x from, x to]
const BOX = [['Cstmr No', 270, 323], ['Date', 323, 376], ['Delivery Time', 376, 432], ['Route', 432, 538], ['Stop', 538, R]] as const;
// footer totals: [label, x from, x to]
const FOOT = [['Ttl Items', 410, 470], ['Bags / Boxes', 470, R]] as const;

const safe = (s: string) => s.replace(/[–—]/g, '-').replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[^\x20-\x7e\xa0-\xff]/g, '?');
const qty = (v: unknown) => Number(v ?? 0).toLocaleString('en-US', { maximumFractionDigits: 3 });
/** 2026-11-20 → 11.20.26 */
const shortDate = (v: string) => (v ? `${v.slice(5, 7)}.${v.slice(8, 10)}.${v.slice(2, 4)}` : '');

export async function billOfLadingPdf(data: BillOfLadingData): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);

  for (const doc of data.documents) {
    const pages: PDFPage[] = [];
    let page!: PDFPage;
    let y = 0;   // baseline of the current row, from the bottom

    const text = (t: string, x: number, size: number, f: PDFFont = font) => page.drawText(safe(t), { x, y, size, font: f, color: BLACK });
    const right = (t: string, xr: number, size: number, f: PDFFont = font) => text(t, xr - f.widthOfTextAtSize(safe(t), size), size, f);
    const center = (t: string, a: number, b: number, size: number, f: PDFFont = font) => text(t, a + (b - a - f.widthOfTextAtSize(safe(t), size)) / 2, size, f);
    const fit = (t: string, size: number, width: number, f: PDFFont = font) => {
      let s = safe(t);
      while (s.length > 1 && f.widthOfTextAtSize(s, size) > width) s = s.slice(0, -1);
      return s;
    };
    const cell = (a: number, b: number, top: number, h: number, fill?: typeof GREY) =>
      page.drawRectangle({ x: a, y: top - h, width: b - a, height: h, borderColor: LINE, borderWidth: 0.6, ...(fill ? { color: fill } : {}) });

    const newPage = () => {
      page = pdf.addPage(PAGE);
      pages.push(page);
      y = 792 - 125; right('BILL OF LADING', R, 14, bold);
      // ship-to customer, top left
      y = 792 - 162; text(doc.customer_name, L, 9.5, bold);
      const addr = [...doc.address_lines];
      y -= 16; if (addr[0]) text(addr[0], L, 7.5);
      y -= 11;   // a blank line after the street, as on the invoice
      for (const a of addr.slice(1)) { y -= 11; text(a, L, 7.5); }
      if (doc.phone) { y -= 11; text(doc.phone, L, 7.5); }
      // header box, top right
      const top = 792 - 153;
      for (const [label, a, b] of BOX) { cell(a, b, top, 9, GREY); y = top - 7; center(label, a, b, 6.5, bold); }
      const values = [doc.customer_number ?? '', shortDate(doc.production_date), doc.production_code_label ?? '', doc.route_name ?? '', doc.stop_no == null ? '' : String(doc.stop_no)];
      BOX.forEach(([, a, b], i) => { cell(a, b, top - 9, 13); y = top - 19; center(fit(values[i], 8.5, b - a - 4), a, b, 8.5, i === 4 ? bold : font); });
      y = top - 34; right(`Driver: ${doc.driver_name ?? '______________________'}`, R, 7.5);
      // company and weekday
      y = 792 - 240; text(data.company_name.toUpperCase(), L, 9);
      right(doc.weekday, R, 9, bold);
      // column bar
      const bar = 792 - 248;
      page.drawRectangle({ x: L, y: bar - 10, width: R - L, height: 10, color: GREY, borderColor: LINE, borderWidth: 0.6 });
      y = bar - 7.5;
      center('Item No', L, 80, 6.5, bold); center('Description', 86, 420, 6.5, bold);
      right('QTY', 490, 6.5, bold); text('Unit', 496, 6.5, bold);
      y = bar - 10 - 12;
    };
    const room = (rows: number) => { if (y - rows * ROW < BOTTOM) newPage(); };

    newPage();
    for (const g of doc.groups) {
      room(3);
      const heading = [g.department_event ?? 'Other', g.department_number ? `(${g.department_number})` : ''].filter(Boolean).join(' ');
      text(heading, L, 8.5, bold);
      if (g.order_number) right(`Order ${g.order_number}`, R, 7.5);
      y -= ROW;
      for (const ln of g.lines) {
        room(1);
        right(ln.item_number ?? '', 72, 8.5);
        text(fit(ln.description ?? '', 8.5, 400), 86, 8.5);
        right(qty(ln.quantity), 490, 8.5, bold);
        text(ln.unit ?? '', 496, 6);
        y -= ROW;
      }
      y -= 3;
    }

    // footer on every page: delivery instructions and totals, Received by lines, allergen note, tagline; "Page x of y"
    pages.forEach((p, i) => {
      page = p;
      const top = 792 - 690;
      // delivery instructions (the Shipping address's), left of the totals, three lines at most
      cell(L, 410, top, 22);
      if (doc.delivery_instructions) {
        const words = safe(`Delivery: ${doc.delivery_instructions}`).split(/\s+/);
        const lines: string[] = [''];
        for (const w of words) {
          const next = lines[lines.length - 1] ? `${lines[lines.length - 1]} ${w}` : w;
          if (font.widthOfTextAtSize(next, 6) <= 410 - L - 6) lines[lines.length - 1] = next;
          else if (lines.length < 3) lines.push(w);
          else { lines[2] = `${lines[2].replace(/\S*$/, '').trimEnd()}...`; break; }
        }
        lines.forEach((ln, k) => { y = top - 7 - k * 6.5; text(ln, L + 3, 6); });
      }
      for (const [label, a, b] of FOOT) { cell(a, b, top, 9, GREY); y = top - 7; center(label, a, b, 6, font); }
      const vals = [qty(doc.item_quantity), String(doc.bag_count)];
      FOOT.forEach(([, a, b], k) => { cell(a, b, top - 9, 13); y = top - 19; center(vals[k], a, b, 9, bold); });
      // received by
      y = 792 - 732;
      const sign = [['Received by (print)', L, 230], ['Signature', 245, 450], ['Time', 465, R]] as const;
      for (const [label, a, b] of sign) {
        page.drawLine({ start: { x: a, y: y + 10 }, end: { x: b, y: y + 10 }, thickness: 0.6, color: BLACK });
        text(label, a, 6.5);
      }
      y = 792 - 752; if (data.footer_note) center(data.footer_note, L, R, 5.5);
      y = 792 - 785; if (data.tagline) center(`'${data.tagline}'`, L, R, 9, bold);
      y = 792 - 143; right(`Page ${i + 1} of ${pages.length}`, R, 7.5);
    });
  }
  return pdf.save();
}
