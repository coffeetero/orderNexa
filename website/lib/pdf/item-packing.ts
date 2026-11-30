import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import { clean, LETTER } from './kit';

/** Item Packing Summary (om_report_item_packing_get): one card per production date, time and item. */
export interface ItemPackingData {
  from: string;
  to: string;
  production_code: string | null;
  printed_label: string;
  cards: {
    production_date: string;
    date_label: string;
    production_code: string | null;
    time_name: string | null;
    item_id: number;
    item_number: string | null;
    item_name: string | null;
    category: string | null;
    sold: number;
    per_batch: number | null;
    recipes: number | null;
    per_tray: number | null;
    trays: number | null;
    items: number | null;
  }[];
}

const INK = rgb(0.1, 0.1, 0.1);
const LINE = rgb(0.75, 0.75, 0.75);

// Four cards per page (after the old BPS report), filled down the left column, then the right.
const CARD_X = [22, 309];
const CARD_TOP = [770, 393];
const CARD_W = 278;
const CARD_H = 357;

/** 11831 -> 118-31 (the old BPS item number display). */
const itemNo = (n: string | null) => (n && /^\d{5}$/.test(n) ? `${n.slice(0, 3)}-${n.slice(3)}` : (n ?? ''));
const whole = (v: number | null) => (v == null ? '' : String(Math.trunc(Number(v))));
const one = (v: number | null) => (v == null ? '' : Number(v).toFixed(1));

function fit(font: PDFFont, text: string, size: number, width: number): string {
  let t = clean(text);
  while (t && font.widthOfTextAtSize(t, size) > width) t = t.slice(0, -1);
  return t;
}

/** Item Packing Summary PDF: per item, recipes (1 lb each), full trays and items left, with a Scooper / Mixer sign-off. */
export async function itemPackingPdf(data: ItemPackingData): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  let page: PDFPage = doc.addPage([LETTER.width, LETTER.height]);

  const put = (t: string, x: number, y: number, size: number, f: PDFFont = font, align: 'left' | 'right' | 'center' = 'left') => {
    const s = clean(t);
    const w = f.widthOfTextAtSize(s, size);
    page.drawText(s, { x: align === 'right' ? x - w : align === 'center' ? x - w / 2 : x, y, size, font: f, color: INK });
  };
  const line = (x1: number, x2: number, y: number, c = INK, w = 0.7) => page.drawLine({ start: { x: x1, y }, end: { x: x2, y }, thickness: w, color: c });

  data.cards.forEach((c, i) => {
    const slot = i % 4;
    if (i > 0 && slot === 0) page = doc.addPage([LETTER.width, LETTER.height]);
    const x = CARD_X[Math.floor(slot / 2)];
    const top = CARD_TOP[slot % 2];
    page.drawRectangle({ x, y: top - CARD_H, width: CARD_W, height: CARD_H, borderColor: INK, borderWidth: 0.8 });

    put(fit(bold, (c.item_name ?? '').toUpperCase(), 13.5, CARD_W - 16), x + CARD_W / 2, top - 18, 13.5, bold, 'center');
    const info: [string, string][] = [
      ['Production Date', c.date_label],
      ['Production Time', c.time_name ?? ''],
      ['Item category', c.category ?? ''],
      ['Item No.', itemNo(c.item_number)],
    ];
    info.forEach(([label, value], k) => {
      const y = top - 37 - k * 15;
      put(label, x + 73, y, 10, font, 'right');
      put(fit(bold, value, 10, CARD_W - 86), x + 79, y, 10, bold);
    });

    const big: [string, number | null][] = [['Recipes', c.recipes], ['Trays', c.trays], ['Items', c.items]];
    big.forEach(([label, value], k) => {
      const y = top - 117 - k * 18.5;
      put(label, x + 76, y, 12.5, font, 'right');
      put(whole(value), x + 140, y, 12.5, bold, 'center');
    });

    (['Scooper', 'Mixer'] as const).forEach((label, k) => {
      const y = top - 194 - k * 24;
      put(label, x + 76, y, 12.5, font, 'right');
      line(x + 82, x + 248, y - 4);
    });

    put('Notes:', x + 4, top - 254, 12.5, bold);
    line(x + 4, x + 176, top - 258, LINE, 0.5);

    const totals: [string, string][] = [
      ['Total Items Sold', one(c.sold)],
      ['Items Per Batch', one(c.per_batch)],
      ['Items Per Tray', one(c.per_tray)],
    ];
    totals.forEach(([label, value], k) => {
      const y = top - 275 - k * 16;
      put(label, x + 82, y, 10, font, 'right');
      put(value, x + 152, y, 10, font, 'right');
    });

    put(data.printed_label, x + 4, top - CARD_H + 7, 7.5);
  });

  if (data.cards.length === 0) put('No items ordered for these dates.', 40, 740, 11);
  return doc.save();
}
