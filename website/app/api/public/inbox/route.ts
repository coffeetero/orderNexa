import { createHash } from 'node:crypto';
import { NextResponse } from 'next/server';
import { createServiceClient } from '@/lib/supabase/service';
import { parseTenantSubdomain } from '@/lib/tenant-subdomain';
import { sendEmail } from '@/lib/email/send';
import { defaultFromAddress, type Sender } from '@/lib/email/user-emails';
import { inboxMessageEmail, type InboxMessage } from '@/lib/email/inbox-emails';

export const dynamic = 'force-dynamic';

// The public landing page is Alpine's until it gets per-company content (redesign), so hosts with no company in
// their address (localhost, bps-uat.vercel.app) use Alpine's inbox.
const PAGE_TENANT_SLUG = 'alpinebakerynj';
const slugFor = (request: Request) => parseTenantSubdomain(request.headers.get('host') ?? '') ?? PAGE_TENANT_SLUG;
const fail = (error: string, status = 400) => NextResponse.json({ error }, { status });

/** GET /api/public/inbox → { data: [{ inbox_topic_id, topic_name, asks_order_number, requires_company }] }: the Contact us form's "What is this about?" list. No sign-in. */
export async function GET(request: Request) {
  const { data, error } = await createServiceClient().rpc('fnd_inbox_topics_public', { p_tenant_slug: slugFor(request), p_source: 'WEBSITE' });
  if (error) return fail(error.message, 500);
  return NextResponse.json({ data });
}

/**
 * POST /api/public/inbox { inbox_topic_id, name, company?, email, phone?, message, current_customer?, order_reference?,
 *   reply_preference? (EMAIL | CALL), best_time_to_call?, website? } → { data: { received: true } }.
 * No sign-in: the Contact us form. fnd_inbox_message_submit checks the fields and the sending limits and saves the message;
 * it is then emailed to the topic's addresses (Reply-To the visitor) and the outcome recorded. A failed email still
 * answers success: the message is saved in the inbox. `website` is a hidden trap field: bots fill it, people don't.
 */
export async function POST(request: Request) {
  let body: Record<string, unknown>;
  try { body = await request.json(); } catch { return fail('Invalid body'); }
  if (!body || typeof body !== 'object') return fail('Invalid body');
  const text = (v: unknown) => (typeof v === 'string' ? v : '');
  if (text(body.website).trim()) return NextResponse.json({ data: { received: true } });

  const ip = (request.headers.get('x-forwarded-for') ?? '').split(',')[0].trim() || request.headers.get('x-real-ip') || '';
  const form = {
    inbox_topic_id: text(body.inbox_topic_id) || (typeof body.inbox_topic_id === 'number' ? String(body.inbox_topic_id) : ''),
    name: text(body.name), company: text(body.company), email: text(body.email), phone: text(body.phone), message: text(body.message),
    current_customer: body.current_customer === true,
    order_reference: text(body.order_reference), reply_preference: text(body.reply_preference) === 'CALL' ? 'CALL' : 'EMAIL',
    best_time_to_call: text(body.best_time_to_call),
  };
  const supabase = createServiceClient();
  const { data, error } = await supabase.rpc('fnd_inbox_message_submit', {
    p_tenant_slug: slugFor(request), p_form: form,
    p_client_ip_hash: ip ? createHash('sha256').update(`inbox:${ip}`).digest('hex') : null,
  });
  if (error) return fail(error.message);

  // the database decided what is kept (order number, best time to call); the email shows the same
  const saved = data as { inbox_message_id: number; topic_name: string; tenant_name: string; known_customer: string | null;
    send_to: string[]; sender: Sender; kept: { order_reference: string | null; best_time_to_call: string | null } };
  const message: InboxMessage = {
    topic_name: saved.topic_name, tenant_name: saved.tenant_name, sender_name: form.name.trim(),
    company_name: form.company.trim() || null, email: form.email.trim().toLowerCase(), phone: form.phone.trim() || null,
    message: form.message.trim(), current_customer: form.current_customer, reply_preference: form.reply_preference as 'EMAIL' | 'CALL',
    order_reference: saved.kept.order_reference,
    best_time_to_call: saved.kept.best_time_to_call, known_customer: saved.known_customer,
  };
  const sent: string[] = [];
  const errors: string[] = [];
  for (const to of saved.send_to) {
    const result = await sendEmail(inboxMessageEmail(to, message, saved.sender, defaultFromAddress()));
    if (result.sent) sent.push(to); else errors.push(`${to}: ${result.error ?? 'not sent'}`);
  }
  if (!saved.send_to.length) errors.push('No address to send to: set one on the topic or the company\'s Replies go to address');
  await supabase.rpc('fnd_inbox_message_emailed', {
    p_inbox_message_id: saved.inbox_message_id, p_emailed_to: sent.join(', '), p_email_error: errors.join('; ').slice(0, 1000),
  });
  return NextResponse.json({ data: { received: true } });
}
