import { describe, expect, it } from 'vitest';
import { inboxMessageEmail, type InboxMessage } from '@/lib/email/inbox-emails';

const msg: InboxMessage = { topic_name: 'Samples', tenant_name: 'Alpine Bakery', sender_name: 'Pat <b>', company_name: 'Cafe\nZZ',
  email: 'pat@cafe.test', phone: null, message: 'Line 1\n<script>x</script>', current_customer: false,
  order_reference: null, reply_preference: 'EMAIL', best_time_to_call: null, known_customer: null };
const none = { sender_name: null, sender_address: null, reply_to: null };

describe('inboxMessageEmail', () => {
  it('replies go to the visitor, from the bakery', () => {
    const e = inboxMessageEmail('info@bakery.test', msg, { sender_name: 'Alpine Bakery', sender_address: null, reply_to: null }, 'invites@ordernexa.com');
    expect(e.to).toBe('info@bakery.test');
    expect(e.replyTo).toBe('pat@cafe.test');
    expect(e.from).toBe('"Alpine Bakery" <invites@ordernexa.com>');
  });
  it('one-line subject; HTML escaped; no empty Phone row; not matched', () => {
    const e = inboxMessageEmail('i@b.test', msg, none, 'x@y.test');
    expect(e.subject).toBe('Website message: Samples from Pat <b> (Cafe ZZ)');
    expect(e.html).not.toContain('<script>');
    expect(e.html).toContain('&lt;script&gt;');
    expect(e.text).not.toContain('Phone:');
    expect(e.text).toContain('Registered contact: Not matched');
    expect(e.text).toContain('Answer by: Email');
  });
  it('known contact and call back show in the subject and body', () => {
    const e = inboxMessageEmail('i@b.test', { ...msg, current_customer: true, order_reference: '41234',
      reply_preference: 'CALL', phone: '201 555 0100', best_time_to_call: 'mornings', known_customer: 'Cafe ZZ (ZZ100)' }, none, 'x@y.test');
    expect(e.subject).toBe('Website message: Samples from Pat <b> (Cafe ZZ) · Known: Cafe ZZ (ZZ100) · Call back');
    expect(e.text).toContain('Existing Order No.: 41234');
    expect(e.text).toContain('Best time to call: mornings');
    expect(e.text).toContain('asked to be called back');
  });
  it('a current customer not matched is tagged Current customer', () => {
    const e = inboxMessageEmail('i@b.test', { ...msg, current_customer: true }, none, 'x@y.test');
    expect(e.subject).toContain('· Current customer');
  });
});
