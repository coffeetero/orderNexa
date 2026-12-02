import ExcelJS from 'exceljs';
import { sheetCells } from '@/lib/customers/customer-file';
import { readOrderCells, readOrderFile, type OrderFile } from '@/lib/orders/import-csv';
import { readOrderPdfCells } from '@/lib/orders/order-pdf';

const TEXT_FILE = /\.(csv|txt|tsv)$/i;
const EXCEL_FILE = /\.xlsx$/i;
const PDF_FILE = /\.pdf$/i;
const NOT_READ: [RegExp, string][] = [[/\.xls$/i, 'Old Excel (.xls) files are not read: save it as .xlsx or CSV']];

async function readExcel(bytes: Buffer): Promise<OrderFile> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(bytes as unknown as ArrayBuffer);
  return readOrderCells(sheetCells(wb));
}

/** Whether a file is one we try to read as an order file (by name, or a text content type). */
export const isOrderFileType = (name: string, contentType = '') =>
  TEXT_FILE.test(name) || EXCEL_FILE.test(name) || PDF_FILE.test(name) || /^text\/(csv|plain|tab-separated-values)/i.test(contentType)
  || /^application\/pdf/i.test(contentType);

/**
 * An order file's bytes → rows (server only): CSV / text, the first sheet of an .xlsx, or a PDF of the standard layout
 * (lib/orders/order-pdf.ts). `{}` for files that are not order files (images, signatures); read_error when it cannot be read.
 */
export async function readOrderAttachment(bytes: Buffer, name: string, contentType = ''): Promise<{ order_file?: OrderFile; read_error?: string }> {
  if (!isOrderFileType(name, contentType)) {
    const why = NOT_READ.find(([re]) => re.test(name));
    return why ? { read_error: why[1] } : {};
  }
  try {
    const f = EXCEL_FILE.test(name) ? await readExcel(bytes)
      : PDF_FILE.test(name) || /^application\/pdf/i.test(contentType) ? readOrderCells(await readOrderPdfCells(new Uint8Array(bytes)))
      : readOrderFile(bytes.toString('utf8'));
    if (f.rows.length === 0) throw new Error('The file has no rows');
    if (f.rows.length > 10000) throw new Error('The file has more than 10,000 rows');
    return { order_file: f };
  } catch (e) {
    return { read_error: (e as Error).message };
  }
}
