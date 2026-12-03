import { describe, expect, it } from 'vitest';
import ExcelJS from 'exceljs';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { readOrderAttachment } from '@/lib/orders/read-order-attachment';
import { STANDARD_COLUMNS, writeStandardSheet, type StandardRow } from '@/lib/orders/import-csv';

const X = [30, 75, 160, 215, 285, 345, 395, 440, 560, 600, 680]; // column starts, landscape
const ROWS = [
  ['15700', 'Featherstone', 'C-2003', '12/05/2026', 'MORNING', 'TEST-1', '11631', 'Brioche Soft Hamburger', '4', '', ''],
  ['15700', 'Featherstone', 'C-2003', '12/05/2026', 'MORNING', 'TEST-1', '10308', 'Kaiser Roll', '16', 'sliced, bagged', 'Back door'],
];

async function orderPdf(opts: { header?: boolean; wrap?: boolean; secondPage?: boolean } = {}) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const size = 7;
  let page = doc.addPage([842, 595]);
  let y = 560;
  const text = (s: string, x: number) => { if (s) page.drawText(s, { x, y, size, font }); };
  const right = (s: string, x: number) => text(s, x - font.widthOfTextAtSize(s, size));
  page.drawText('Weekly order', { x: 30, y: 575, size: 12, font });
  const header = () => { if (opts.header !== false) { STANDARD_COLUMNS.forEach((c, i) => text(c, X[i])); y -= 14; } };
  header();
  const row = (r: string[]) => { r.forEach((v, i) => (i === 8 ? right(v, X[8] + 14) : text(v, X[i]))); y -= 12; };
  row(ROWS[0]);
  if (opts.wrap) { text('with sesame', X[7]); y -= 12; }
  if (opts.secondPage) { page = doc.addPage([842, 595]); y = 560; header(); }
  row(ROWS[1]);
  text('Total', X[0]); right('20', X[8] + 14);
  return Buffer.from(await doc.save());
}

describe('readOrderAttachment', () => {
  it('reads a PDF of the standard layout, right-aligned Qty and the Total row included', async () => {
    const r = await readOrderAttachment(await orderPdf(), 'order.pdf');
    expect(r.read_error).toBeUndefined();
    expect(r.order_file?.layout).toBe('standard');
    expect(r.order_file?.file_total).toBe('20');
    const rows = r.order_file!.rows as unknown as Record<string, string>[];
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ item_number: '11631', item_desc: 'Brioche Soft Hamburger', qty: '4', production_time: 'MORNING' });
    expect(rows[1]).toMatchObject({ item_number: '10308', qty: '16', prep_options: 'sliced, bagged', notes: 'Back door' });
  });

  it('joins wrapped text to the row above and skips the header repeated on a later page', async () => {
    const r = await readOrderAttachment(await orderPdf({ wrap: true, secondPage: true }), 'order.pdf');
    const rows = r.order_file!.rows as unknown as Record<string, string>[];
    expect(rows).toHaveLength(2);
    expect(rows[0].item_desc).toBe('Brioche Soft Hamburger with sesame');
  });

  it('explains a PDF without the standard header', async () => {
    const r = await readOrderAttachment(await orderPdf({ header: false }), 'order.pdf');
    expect(r.read_error).toMatch(/no header row with the standard columns/);
  });

  it('reads the first sheet of an .xlsx', async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Orders');
    ws.addRow(STANDARD_COLUMNS); ROWS.forEach((r) => ws.addRow(r)); ws.addRow(['Total', 20]);
    const r = await readOrderAttachment(Buffer.from(await wb.xlsx.writeBuffer()), 'order.xlsx');
    expect(r.order_file?.rows).toHaveLength(2);
    expect(r.order_file?.file_total).toBe('20');
  });

  it('ignores images, explains .xls', async () => {
    expect(await readOrderAttachment(Buffer.from('x'), 'logo.png', 'image/png')).toEqual({});
    expect((await readOrderAttachment(Buffer.from('x'), 'old.xls')).read_error).toMatch(/\.xls/);
  });

  it('reads back an Export Orders Excel file as the same standard rows (leading zeros kept)', async () => {
    const keys = ['cus_no', 'customer_name', 'department_event', 'production_date', 'production_time', 'po_number', 'item_number',
      'item_desc', 'qty', 'prep_options', 'notes'] as const;
    const rows = [...ROWS, ['15700', 'Featherstone', '', '12/05/2026', 'MORNING', '', '00100', 'Baguette', '1.5', '', '']]
      .map((r) => Object.fromEntries(keys.map((k, i) => [k, r[i]])) as unknown as StandardRow);
    const wb = new ExcelJS.Workbook();
    writeStandardSheet(wb, rows);
    const r = await readOrderAttachment(Buffer.from(await wb.xlsx.writeBuffer()), 'orders.xlsx');
    expect(r.read_error).toBeUndefined();
    expect(r.order_file).toEqual({ layout: 'standard', rows, file_total: null });
  });

  it('finds the header when neighbouring labels come out of the PDF as one run', async () => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const page = doc.addPage([842, 595]);
    // labels packed tight (1pt apart), so the PDF text joins them; the data sits under each label's start
    const xs: number[] = [];
    let x = 30;
    for (const c of STANDARD_COLUMNS) { xs.push(x); x += font.widthOfTextAtSize(c, 7) + 1; }
    STANDARD_COLUMNS.forEach((c, i) => page.drawText(c, { x: xs[i], y: 560, size: 7, font }));
    ['15700', 'F', 'C-1', '12/05/2026', 'MORNING', 'P1', '11631', 'Bun', '4', '', ''].forEach((v, i) => { if (v) page.drawText(v, { x: xs[i], y: 548, size: 7, font }); });
    const r = await readOrderAttachment(Buffer.from(await doc.save()), 'tight.pdf');
    expect(r.read_error).toBeUndefined();
    const f = r.order_file as unknown as { rows: Record<string, string>[] };
    expect(f.rows[0]).toMatchObject({ cus_no: '15700', production_date: '12/05/2026', production_time: 'MORNING', item_number: '11631', qty: '4' });
  });
});
