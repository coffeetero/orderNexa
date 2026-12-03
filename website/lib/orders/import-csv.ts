import type ExcelJS from 'exceljs';

/** Customer order file (comma or tab separated, optional header row), the same layout Export Orders writes:
 *  Cus no, Customer, Department/Event, Item no, Item description, Qty. Customer and Department/Event may be blank. */
export interface ImportRow { cus_no: string; customer_name: string; department_event: string; item_number: string; item_desc: string; qty: string }
export const IMPORT_COLUMNS = ['Cus no', 'Customer', 'Department/Event', 'Item no', 'Item description', 'Qty'];

/** Splits CSV text into rows of cells. Handles quoted cells ("a, b" and "" for a quote), CRLF and a leading BOM. */
export function parseCsv(text: string): string[][] {
  const src = text.replace(/^﻿/, '');
  const firstLine = src.split(/\r?\n/, 1)[0] ?? '';
  const sep = firstLine.includes('\t') && !firstLine.includes(',') ? '\t' : ',';
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"' && cell === '') quoted = true;
    else if (ch === sep) { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += ch;
  }
  if (cell !== '' || row.length > 0) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((c) => c.trim() !== ''));
}

/** A first row is a header when its quantity is not a number and its customer number has no digits ("Cus no", "Qty"). */
const isHeader = (r: string[]) => !/^\s*\d+(\.\d+)?\s*$/.test(r[5] ?? '') && !/\d/.test(r[0] ?? '');

/** File text → import rows (six columns, trimmed). A row with fewer than six columns is refused (e.g. the old 4-column layout). The database checks each value. */
export function toImportRows(text: string): ImportRow[] {
  return importRowsFromCells(parseCsv(text));
}

function importRowsFromCells(rows: string[][]): ImportRow[] {
  const data = rows.length > 0 && isHeader(rows[0]) ? rows.slice(1) : rows;
  const short = data.findIndex((r) => r.length < IMPORT_COLUMNS.length);
  if (short >= 0) {
    throw new Error(`Data row ${short + 1} has ${data[short].length} columns. The file needs ${IMPORT_COLUMNS.length}: ${IMPORT_COLUMNS.join(', ')}.`);
  }
  const c = (r: string[], i: number) => (r[i] ?? '').trim();
  return data.map((r) => ({ cus_no: c(r, 0), customer_name: c(r, 1), department_event: c(r, 2), item_number: c(r, 3), item_desc: c(r, 4), qty: c(r, 5) }));
}

/** The standard order file layout (email orders, backlog 20): one row per item; a file may cover several production dates
 *  and times. Prep Options are full names separated by commas ("sliced,bagged"). An optional last row "Total, <qty>". */
export interface StandardRow {
  cus_no: string; customer_name: string; department_event: string; production_date: string; production_time: string; po_number: string;
  item_number: string; item_desc: string; qty: string; prep_options: string; notes: string;
}
export const STANDARD_COLUMNS = ['Cus no', 'Customer', 'Dept/Event', 'Production date', 'Production time', 'PO Number', 'Item no',
  'Item description', 'Qty', 'Prep Options', 'Notes'];
const STANDARD_KEYS: (keyof StandardRow)[] = ['cus_no', 'customer_name', 'department_event', 'production_date', 'production_time', 'po_number',
  'item_number', 'item_desc', 'qty', 'prep_options', 'notes'];

/** Standard rows → CSV text with the header row (Export Orders; reads back with readOrderFile). */
export function toStandardCsv(rows: StandardRow[]): string {
  const cell = (v: string) => (/[",\r\n]|^\s|\s$/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  const lines = [STANDARD_COLUMNS, ...rows.map((r) => STANDARD_KEYS.map((k) => r[k] ?? ''))];
  return lines.map((l) => l.map((v) => cell(v ?? '')).join(',')).join('\r\n') + '\r\n';
}

/** Standard rows → an Excel sheet with the header row; every cell is text, so item numbers keep their leading zeros. */
export function writeStandardSheet(wb: ExcelJS.Workbook, rows: StandardRow[]): void {
  const widths = [9, 30, 18, 14, 14, 12, 10, 34, 8, 18, 30];
  const ws = wb.addWorksheet('Orders', { views: [{ state: 'frozen', ySplit: 1 }] });
  ws.columns = STANDARD_KEYS.map((k, i) => ({ header: STANDARD_COLUMNS[i], key: k, width: widths[i], style: { numFmt: '@' } }));
  ws.getRow(1).font = { bold: true };
  for (const r of rows) ws.addRow(Object.fromEntries(STANDARD_KEYS.map((k) => [k, r[k] ?? ''])));
}

export type OrderFile =
  | { layout: 'standard'; rows: StandardRow[]; file_total: string | null }
  | { layout: 'export'; rows: ImportRow[]; file_total: null };

/** File text → rows in either layout. Nine or more columns (or a header naming a production column) is the standard layout,
 *  missing trailing cells (Prep Options, Notes) count as blank; otherwise the six-column Export Orders layout. */
export function readOrderFile(text: string): OrderFile {
  return readOrderCells(parseCsv(text));
}

/** The same for cells already split (an Excel sheet). Blank rows are skipped. */
export function readOrderCells(cells: string[][]): OrderFile {
  const rows = cells.filter((r) => r.some((c) => c.trim() !== ''));
  const first = rows[0] ?? [];
  const standard = Math.max(0, ...rows.map((r) => r.length)) >= 9 || first.some((c) => /production/i.test(c));
  if (!standard) return { layout: 'export', rows: importRowsFromCells(rows), file_total: null };
  const header = !/^\s*\d+(\.\d+)?\s*$/.test(first[8] ?? '') && !/\d/.test(first[0] ?? '');
  let data = header ? rows.slice(1) : rows;
  let file_total: string | null = null;
  const last = data[data.length - 1];
  if (last && /^\s*total\s*$/i.test(last[0] ?? '')) {
    file_total = last.slice(1).map((c) => c.trim()).find((c) => c !== '') ?? '';
    data = data.slice(0, -1);
  }
  const short = data.findIndex((r) => r.length < 9);
  if (short >= 0) {
    throw new Error(`Data row ${short + 1} has ${data[short].length} columns. The file needs ${STANDARD_COLUMNS.length}: ${STANDARD_COLUMNS.join(', ')}.`);
  }
  const out = data.map((r) => Object.fromEntries(STANDARD_KEYS.map((k, i) => [k, (r[i] ?? '').trim()])) as unknown as StandardRow);
  return { layout: 'standard', rows: out, file_total };
}

/** The downloadable template: the header, two example rows and the optional Total row. */
export function standardTemplateCsv(): string {
  const lines = [
    STANDARD_COLUMNS,
    ['1001', 'Main Street Cafe', '', '12/20/2026', 'MORNING', 'PO-123', '10100', 'BAGUETTE', '12', 'sliced', ''],
    ['1001', 'Main Street Cafe', '', '12/20/2026', 'MORNING', 'PO-123', '10200', 'RYE LOAF', '6', 'sliced,bagged', 'Leave at the back door'],
    ['Total', '18'],
  ];
  return lines.map((l) => l.map((v) => (/[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v)).join(',')).join('\r\n') + '\r\n';
}
