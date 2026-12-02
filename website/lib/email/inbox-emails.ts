import { fromHeader, type Email, type Sender } from './user-emails';

/** A Contact us message as saved by fnd_inbox_message_submit, to be emailed to the topic's addresses. */
export interface InboxMessage {
  topic_name: string; tenant_name: string; sender_name: string; company_name: string | null;
  email: string; phone: string | null; message: string;
  current_customer: boolean; order_reference: string | null;
  reply_preference: 'EMAIL' | 'CALL'; best_time_to_call: string | null;
  /** the customer whose registered email matches the sender's, "Name (number)"; null = not matched */
  known_customer: string | null;
}

const esc = (v: string) => v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const oneLine = (v: string) => v.replace(/[\r\n]+/g, ' ').trim();

/** The email to the bakery for one website message. Reply-To is the visitor, so the bakery just answers it. */
export function inboxMessageEmail(to: string, m: InboxMessage, sender: Sender, fallbackAddress: string): Email {
  const row = (k: string, v: string | null | false): [string, string][] => (v ? [[k, v]] : []);
  const callBack = m.reply_preference === 'CALL';
  const rows: [string, string][] = [
    ['Topic', m.topic_name], ['Name', m.sender_name], ...row('Company', m.company_name),
    ['Email', m.email], ...row('Phone', m.phone),
    ['Current customer', m.current_customer ? 'Yes' : 'No'],
    ['Registered contact', m.known_customer ? `Yes: ${m.known_customer}` : 'Not matched'],
    ...row('Existing Order No.', m.order_reference),
    ['Answer by', callBack ? 'Call back' : 'Email'], ...row('Best time to call', callBack && m.best_time_to_call),
  ];
  const tags = [m.known_customer ? `Known: ${m.known_customer}` : m.current_customer ? 'Current customer' : '', callBack ? 'Call back' : ''].filter(Boolean);
  const subject = oneLine(`Website message: ${m.topic_name} from ${m.sender_name}${m.company_name ? ` (${m.company_name})` : ''}`
    + tags.map((t) => ` · ${t}`).join('')).slice(0, 200);
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;max-width:560px;margin:0 auto;color:#222;line-height:1.5">
<h2 style="font-size:18px;margin:20px 0 12px">New message from your website</h2>
<table style="border-collapse:collapse;font-size:14px">${rows.map(([k, v]) =>
    `<tr><td style="padding:2px 12px 2px 0;color:#666">${esc(k)}</td><td style="padding:2px 0">${esc(v)}</td></tr>`).join('')}</table>
<p style="margin:16px 0 0;white-space:pre-wrap">${esc(m.message)}</p>
<p style="margin:24px 0 0;font-size:12px;color:#888">${callBack ? `${esc(m.sender_name)} asked to be called back.` : `Reply to this email to answer ${esc(m.sender_name)}.`} Sent from the Contact us form on the ${esc(m.tenant_name)} website.</p></div>`;
  const text = `New message from your website\n\n${rows.map(([k, v]) => `${k}: ${v}`).join('\n')}\n\n${m.message}\n\n`
    + (callBack ? `${m.sender_name} asked to be called back.` : `Reply to this email to answer ${m.sender_name}.`);
  return { from: fromHeader(sender, fallbackAddress), to, replyTo: m.email, subject, html, text };
}
