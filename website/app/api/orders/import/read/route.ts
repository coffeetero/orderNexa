import { NextResponse } from 'next/server';
import { requireStaff } from '@/lib/api/nav';
import { readOrderAttachment } from '@/lib/orders/read-order-attachment';

export const dynamic = 'force-dynamic';

const MAX_BYTES = 4 * 1024 * 1024;

/**
 * POST /api/orders/import/read (multipart, field "file") → { data: OrderFile }: reads an Excel (.xlsx) or PDF order file for
 * Upload Orders, the same way emailed files are read (readOrderAttachment). CSV files are read in the browser.
 */
export async function POST(request: Request) {
  const auth = await requireStaff();
  if (!auth.ok) return auth.response;
  const form = await request.formData().catch(() => null);
  const file = form?.get('file');
  if (!(file instanceof File)) return NextResponse.json({ error: 'file is required' }, { status: 400 });
  if (file.size > MAX_BYTES) return NextResponse.json({ error: 'The file is larger than 4 MB' }, { status: 400 });
  const r = await readOrderAttachment(Buffer.from(await file.arrayBuffer()), file.name, file.type);
  if (r.read_error) return NextResponse.json({ error: r.read_error }, { status: 400 });
  if (!r.order_file) return NextResponse.json({ error: 'Upload a CSV, Excel (.xlsx) or PDF file' }, { status: 400 });
  return NextResponse.json({ data: r.order_file });
}
