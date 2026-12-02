// Organizer › Inbox: shapes returned by fnd_inbox_get / fnd_inbox_badge_get (database/functions/fnd_inbox.sql).

export type InboxView = 'MINE' | 'ME' | 'ALL' | 'UNASSIGNED' | 'CALL' | 'ARCHIVED';

export interface InboxMessage {
  inbox_message_id: number;
  source: 'WEBSITE' | 'PORTAL';
  message_status: 'NEW' | 'READ' | 'ARCHIVED';
  inbox_topic_id: number | null;
  topic_name: string | null;
  sender_name: string;
  company_name: string | null;
  email: string;
  phone: string | null;
  message_text: string;
  is_current_customer: boolean;
  order_reference: string | null;
  order_id: number | null;
  reply_preference: 'EMAIL' | 'CALL';
  best_time_to_call: string | null;
  customer_id: number | null;
  customer_label: string | null;
  assigned_user_id: number | null;
  assigned_name: string | null;
  emailed_to: string | null;
  email_error: string | null;
  received_at: string;
  seen_by: string | null;
}

export interface InboxPage {
  messages: InboxMessage[];
  counts: Record<Exclude<InboxView, 'ARCHIVED'>, number>;
  topics: { inbox_topic_id: number; topic_name: string; new_count: number }[];
  staff: { user_id: number; user_name: string }[];
  can_edit: boolean;
}

export interface InboxBadge {
  enabled: boolean;
  new_count: number;
  latest: { inbox_message_id: number; sender_name: string; company_name: string | null; topic_name: string | null;
    reply_preference: 'EMAIL' | 'CALL'; received_at: string; first_line: string }[];
}

export const INBOX_VIEWS: { view: InboxView; label: string; empty: string }[] = [
  { view: 'MINE', label: 'For me and my roles', empty: 'No messages for you or your roles.' },
  { view: 'ME', label: 'Assigned to me', empty: 'Nothing is assigned to you.' },
  { view: 'ALL', label: 'All', empty: 'No messages yet.' },
  { view: 'UNASSIGNED', label: 'Unassigned', empty: 'Every message is assigned.' },
  { view: 'CALL', label: 'Call backs', empty: 'Nobody asked for a call back.' },
  { view: 'ARCHIVED', label: 'Archived', empty: 'Nothing archived.' },
];

export const inboxLink = (id: number) => `/organizer/inbox?message=${id}`;

/** "12 min", "3 h", "2 days": how long ago, for the envelope and the Dashboard. */
export function timeAgo(iso: string, now: Date = new Date()): string {
  const min = Math.max(0, Math.round((now.getTime() - new Date(iso).getTime()) / 60000));
  if (min < 1) return 'now';
  if (min < 60) return `${min} min`;
  const h = Math.round(min / 60);
  if (h < 24) return `${h} h`;
  const d = Math.round(h / 24);
  return d === 1 ? '1 day' : `${d} days`;
}

/** Badge text: hidden at 0, "9+" above 9. */
export const badgeText = (n: number) => (n <= 0 ? '' : n > 9 ? '9+' : String(n));

/** mailto: for Reply by email, quoting the visitor's message. */
export function replyMailto(m: Pick<InboxMessage, 'email' | 'topic_name' | 'message_text' | 'received_at'>): string {
  const subject = `Re: ${m.topic_name ?? 'Your message'}`;
  const quoted = m.message_text.split('\n').map((l) => `> ${l}`).join('\n');
  const body = `\n\n---\nYou wrote on ${new Date(m.received_at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}:\n${quoted}`;
  return `mailto:${encodeURIComponent(m.email)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}
