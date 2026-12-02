'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { CheckCircle2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';

interface Topic { inbox_topic_id: number; topic_name: string; asks_order_number: boolean; requires_company: boolean }
// New Account Inquiry opens with this editable message: what the bakery needs to quote (owner 2026-12-02, option A).
const STARTER = "Hi, I'm interested in buying your products for my business.\nProducts I'm interested in: \nAbout how much per week: \nDelivery area / town: ";
const empty = {
  messageTouched: false,
  topic: '', name: '', company: '', email: '', phone: '', message: '', website: '',
  current: false, orderRef: '', reply: 'EMAIL' as 'EMAIL' | 'CALL', bestTime: '',
};

/** Contact us popup on the public landing page: saved in the company's inbox and emailed to the topic's addresses. */
export function ContactDialog({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [topics, setTopics] = useState<Topic[]>([]);
  const [form, setForm] = useState(empty);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);

  useEffect(() => {
    if (!open || topics.length) return;
    fetch('/api/public/inbox').then((r) => r.json()).then((j) => setTopics(j.data ?? [])).catch(() => setTopics([]));
  }, [open, topics.length]);

  function change(open: boolean) {
    setOpen(open);
    if (!open) { setError(null); if (sent) { setSent(false); setForm(empty); } }
  }
  // opens on the first topic (New Account Inquiry). Other topics show "I'm a current customer", ask for the existing order
  // number (not a PO or invoice number, which can cover many orders) and most require Company.
  const topic = form.topic || (topics[0] ? String(topics[0].inbox_topic_id) : '');
  const picked = topics.find((t) => String(t.inbox_topic_id) === topic);
  const asksOrder = !!picked?.asks_order_number;
  const current = asksOrder && form.current;
  // the starter text shows on New Account Inquiry until the visitor edits the message; then their text stays
  const message = form.messageTouched ? form.message : (picked && !asksOrder ? STARTER : '');
  const needsCompany = !!picked?.requires_company;
  const callBack = form.reply === 'CALL';
  const set = (k: 'name' | 'company' | 'email' | 'phone' | 'website' | 'orderRef' | 'bestTime') => (e: { target: { value: string } }) => setForm({ ...form, [k]: e.target.value });

  async function send(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/public/inbox', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ inbox_topic_id: Number(topic) || null, name: form.name, company: form.company, email: form.email,
          phone: form.phone, message, website: form.website, current_customer: current,
          order_reference: asksOrder ? form.orderRef : '',
          reply_preference: form.reply, best_time_to_call: callBack ? form.bestTime : '' }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j.error || 'Your message was not sent. Please try again or call us.');
      setSent(true);
    } catch (err) { setError((err as Error).message); } finally { setBusy(false); }
  }

  return (
    <Dialog open={open} onOpenChange={change}>
      <DialogTrigger asChild>{children}</DialogTrigger>
      <DialogContent className="sm:max-w-lg max-h-[90vh] overflow-y-auto">
        {sent ? (
          <>
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2"><CheckCircle2 className="h-5 w-5 text-success" /> Message sent</DialogTitle>
              <DialogDescription>
                Thank you, {form.name.trim()}. We received your message and will {callBack ? `call you back at ${form.phone.trim()}` : `get back to you at ${form.email.trim()}`}.
              </DialogDescription>
            </DialogHeader>
            <DialogFooter><Button onClick={() => change(false)}>Close</Button></DialogFooter>
          </>
        ) : (
          <form onSubmit={send} className="space-y-4">
            <DialogHeader>
              <DialogTitle>Contact us</DialogTitle>
              <DialogDescription>Ask about our products, request a sample or ask about pricing.</DialogDescription>
            </DialogHeader>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="ct-topic">Topic *</Label>
                <Select value={topic} onValueChange={(v) => setForm({ ...form, topic: v })}>
                  <SelectTrigger id="ct-topic"><SelectValue placeholder="Choose a topic" /></SelectTrigger>
                  <SelectContent>
                    {topics.map((t) => <SelectItem key={t.inbox_topic_id} value={String(t.inbox_topic_id)}>{t.topic_name}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              {asksOrder && <div className="space-y-1.5"><Label htmlFor="ct-order">Existing Order No.</Label><Input id="ct-order" value={form.orderRef} onChange={set('orderRef')} maxLength={60} /></div>}
            </div>
            {asksOrder && (
              <div className="flex items-center gap-2">
                <Checkbox id="ct-current" checked={form.current} onCheckedChange={(v) => setForm({ ...form, current: v === true })} />
                <Label htmlFor="ct-current" className="font-normal">I&apos;m a current customer</Label>
              </div>
            )}
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5"><Label htmlFor="ct-name">Name *</Label><Input id="ct-name" value={form.name} onChange={set('name')} maxLength={120} required autoComplete="name" /></div>
              <div className="space-y-1.5"><Label htmlFor="ct-company">Company{needsCompany ? ' *' : ''}</Label><Input id="ct-company" value={form.company} onChange={set('company')} maxLength={120} required={needsCompany} autoComplete="organization" /></div>
              <div className="space-y-1.5"><Label htmlFor="ct-email">Email *</Label><Input id="ct-email" type="email" value={form.email} onChange={set('email')} maxLength={254} required autoComplete="email" /></div>
              <div className="space-y-1.5"><Label htmlFor="ct-phone">Phone{callBack ? ' *' : ''}</Label><Input id="ct-phone" type="tel" value={form.phone} onChange={set('phone')} maxLength={40} required={callBack} autoComplete="tel" /></div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="ct-message">Message *</Label>
              <Textarea id="ct-message" value={message} onChange={(e) => setForm({ ...form, message: e.target.value, messageTouched: true })} rows={5} maxLength={4000} required />
            </div>
            <div className="space-y-2">
              <Label id="ct-reply">How should we get back to you?</Label>
              <RadioGroup aria-labelledby="ct-reply" value={form.reply} onValueChange={(v) => setForm({ ...form, reply: v === 'CALL' ? 'CALL' : 'EMAIL' })} className="flex gap-6">
                <div className="flex items-center gap-2"><RadioGroupItem value="EMAIL" id="ct-reply-email" /><Label htmlFor="ct-reply-email" className="font-normal">Email</Label></div>
                <div className="flex items-center gap-2"><RadioGroupItem value="CALL" id="ct-reply-call" /><Label htmlFor="ct-reply-call" className="font-normal">Call me back</Label></div>
              </RadioGroup>
              {callBack && (
                <div className="space-y-1.5"><Label htmlFor="ct-time">Best time to call</Label><Input id="ct-time" value={form.bestTime} onChange={set('bestTime')} maxLength={120} placeholder="e.g. mornings before 11" /></div>
              )}
            </div>
            {/* trap for bots: hidden from people and screen readers */}
            <input type="text" name="website" value={form.website} onChange={set('website')} tabIndex={-1} autoComplete="off" aria-hidden="true"
              className="absolute -left-[9999px] h-0 w-0 opacity-0" />
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
            <DialogFooter className="gap-2">
              <Button type="button" variant="outline" onClick={() => change(false)}>Cancel</Button>
              <Button type="submit" disabled={busy || !topic}>{busy ? 'Sending…' : 'Send message'}</Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
