import { timingSafeEqual } from 'node:crypto';
import { NextResponse } from 'next/server';
import { createServiceClient } from '@/lib/supabase/service';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const BUCKET = 'order-emails';

const authorized = (header: string | null, secret: string | undefined) => {
  if (!secret || !header) return false;
  const a = Buffer.from(header);
  const b = Buffer.from(`Bearer ${secret}`);
  return a.length === b.length && timingSafeEqual(a, b);
};

/**
 * GET /api/email/purge: the daily Vercel Cron job (vercel.json) that deletes emailed orders past their retention
 * (om_inbound_emails_retention.sql). Vercel sends Authorization: Bearer <CRON_SECRET> (set in the environment by the owner).
 * Asks the database what is due, removes the attached files from Storage first, then deletes the email rows.
 */
export async function GET(request: Request) {
  if (!process.env.CRON_SECRET) return NextResponse.json({ error: 'The purge job is not configured' }, { status: 503 });
  if (!authorized(request.headers.get('authorization'), process.env.CRON_SECRET)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const supabase = createServiceClient();
  const { data, error } = await supabase.rpc('om_inbound_emails_purge_due');
  if (error) {
    console.error('[email purge] listing failed', error.message);
    return NextResponse.json({ error: 'Could not list the emails due' }, { status: 500 });
  }
  const due = data as { email_ids: number[]; storage_paths: string[] };
  if (!due.email_ids?.length) return NextResponse.json({ deleted: 0 });

  for (let i = 0; i < due.storage_paths.length; i += 100) {
    const { error: rmErr } = await supabase.storage.from(BUCKET).remove(due.storage_paths.slice(i, i + 100));
    if (rmErr) {
      console.error('[email purge] removing files failed', rmErr.message);
      return NextResponse.json({ error: 'Could not remove the files' }, { status: 500 });
    }
  }
  const { data: deleted, error: delErr } = await supabase.rpc('om_inbound_emails_purge', { p_email_ids: due.email_ids });
  if (delErr) {
    console.error('[email purge] deleting emails failed', delErr.message);
    return NextResponse.json({ error: 'Could not delete the emails' }, { status: 500 });
  }
  return NextResponse.json({ deleted });
}
