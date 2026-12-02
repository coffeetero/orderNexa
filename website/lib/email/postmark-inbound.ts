import { timingSafeEqual } from 'crypto';
import ExcelJS from 'exceljs';
import { sheetCells } from '@/lib/customers/customer-file';
import { readOrderCells, readOrderFile, type OrderFile } from '@/lib/orders/import-csv';

/** Postmark's inbound webhook JSON (the fields we use). https://postmarkapp.com/developer/webhooks/inbound-webhook */
export interface PostmarkAddress { Email?: string; Name?: string }
export interface PostmarkInbound {
  MessageID?: string; From?: string; FromName?: string; FromFull?: PostmarkAddress; To?: string; ToFull?: PostmarkAddress[];
  Cc?: string; CcFull?: PostmarkAddress[]; OriginalRecipient?: string; Subject?: string; Date?: string; TextBody?: string;
  Headers?: { Name?: string; Value?: string }[];
  Attachments?: { Name?: string; Content?: string; ContentType?: string; ContentLength?: number }[];
}

/** What om_inbound_email_receive takes, plus the attachment bytes to store (same order as payload.attachments). */
export interface ReceivePayload {
  message_id: string; from_address: string; from_name: string | null; recipients: string[]; subject: string | null;
  sent_at: string | null; text_body: string | null;
  attachments: { file_name: string; content_type: string | null; size_bytes: number; order_file?: unknown; read_error?: string }[];
}
export interface InboundFile { bytes: Buffer; contentType: string }

export const MAX_STORED_BYTES = 10 * 1024 * 1024;
const EMAIL_RE = /[A-Za-z0-9._%+'-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
/** Headers that keep the address an email was first sent to when a mailbox forwards it (Gmail filter forwards, aliases). */
const FORWARD_HEADERS = ['x-original-to', 'x-forwarded-to', 'delivered-to', 'x-forwarded-for', 'envelope-to', 'to', 'cc'];

/** Basic Auth from the webhook URL (https://user:password@host/api/email/inbound) against the configured values. */
export function inboundAuthorized(header: string | null, user: string | undefined, password: string | undefined): boolean {
  if (!user || !password || !header?.startsWith('Basic ')) return false;
  const got = Buffer.from(Buffer.from(header.slice(6), 'base64').toString('utf8'));
  const want = Buffer.from(`${user}:${password}`);
  return got.length === want.length && timingSafeEqual(got, want);
}

const header = (m: PostmarkInbound, name: string) =>
  (m.Headers ?? []).filter((h) => h.Name?.toLowerCase() === name).map((h) => h.Value ?? '');

/** Every address the email was sent to, Postmark's recipient and forwarding headers included, lower case, no repeats. */
export function recipientsOf(m: PostmarkInbound): string[] {
  const found: string[] = [];
  const add = (s: string | undefined) => { for (const a of s?.match(EMAIL_RE) ?? []) found.push(a.toLowerCase()); };
  for (const a of m.ToFull ?? []) add(a.Email);
  for (const a of m.CcFull ?? []) add(a.Email);
  add(m.To); add(m.Cc); add(m.OriginalRecipient);
  for (const h of FORWARD_HEADERS) for (const v of header(m, h)) add(v);
  return [...new Set(found)];
}

const ORDER_FILE = /\.(csv|txt|tsv)$/i;
const EXCEL_FILE = /\.xlsx$/i;
const NOT_YET: [RegExp, string][] = [
  [/\.xls$/i, 'Old Excel (.xls) files are not read: save it as .xlsx or CSV'],
  [/\.pdf$/i, 'PDF files are not read yet'],
];

async function readExcel(bytes: Buffer): Promise<OrderFile> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(bytes as unknown as ArrayBuffer);
  return readOrderCells(sheetCells(wb));
}

/** Postmark JSON → the receive payload and the files to store. CSV / text attachments and the first sheet of .xlsx files
 *  are read here (readOrderFile); the database checks every value. Throws when the message has no id or sender. */
export async function toReceivePayload(m: PostmarkInbound): Promise<{ payload: ReceivePayload; files: InboundFile[] }> {
  const message_id = (header(m, 'message-id')[0] || m.MessageID || '').trim();
  const from_address = (m.FromFull?.Email || m.From?.match(EMAIL_RE)?.[0] || '').trim().toLowerCase();
  if (!message_id || !from_address) throw new Error('The email has no message id or sender');
  const date = m.Date ? new Date(m.Date) : null;
  const files: InboundFile[] = [];
  const attachments: ReceivePayload['attachments'] = [];
  for (const a of m.Attachments ?? []) {
    const file_name = (a.Name || 'attachment').slice(0, 200);
    const bytes = Buffer.from(a.Content ?? '', 'base64');
    const contentType = a.ContentType || 'application/octet-stream';
    files.push({ bytes, contentType });
    const out: ReceivePayload['attachments'][number] = { file_name, content_type: contentType, size_bytes: bytes.length };
    const excel = EXCEL_FILE.test(file_name);
    if (excel || ORDER_FILE.test(file_name) || /^text\/(csv|plain|tab-separated-values)/i.test(contentType)) {
      try {
        const f = excel ? await readExcel(bytes) : readOrderFile(bytes.toString('utf8'));
        if (f.rows.length === 0) throw new Error('The file has no rows');
        if (f.rows.length > 10000) throw new Error('The file has more than 10,000 rows');
        out.order_file = f;
      } catch (e) {
        out.read_error = (e as Error).message;
      }
    } else {
      const why = NOT_YET.find(([re]) => re.test(file_name));
      if (why) out.read_error = why[1];
    }
    attachments.push(out);
  }
  return {
    payload: {
      message_id: message_id.slice(0, 500), from_address, from_name: (m.FromFull?.Name || m.FromName || '').trim() || null,
      recipients: recipientsOf(m), subject: m.Subject?.trim() || null,
      sent_at: date && !Number.isNaN(date.getTime()) ? date.toISOString() : null,
      text_body: m.TextBody ? m.TextBody.slice(0, 100_000) : null, attachments,
    },
    files,
  };
}
