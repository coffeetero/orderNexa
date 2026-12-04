'use client';

import { useCallback, useEffect, useState } from 'react';
import { Copy, Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { adminCall, adminPost, PageHead, useBanner } from './adminShared';

/** Company Settings › Email Orders (backlog 20): the address customers email order files to, and the company's own mailboxes that forward to it. */
interface Address { inbox_address_id: number | null; email_address: string; is_given: boolean; last_email_at: string | null }
interface Settings { retain_days: number; unregistered_days: number }

const seen = (ts: string | null) => (ts ? new Date(ts).toLocaleString('en-US', { month: '2-digit', day: '2-digit', year: 'numeric', hour: 'numeric', minute: '2-digit' }) : 'Never');

export function EmailOrdersAdmin({ tenantId }: { tenantId: number }) {
  const { notify, banner } = useBanner();
  const [saved, setSaved] = useState<Address[]>([]);
  const [rows, setRows] = useState<Address[]>([]);
  const [busy, setBusy] = useState(false);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [days, setDays] = useState('');
  const apply = (a: Address[]) => { setSaved(a); setRows(a.filter((x) => !x.is_given)); };
  const applySettings = (v: Settings) => { setSettings(v); setDays(String(v.retain_days)); };
  const load = useCallback(async () => {
    try {
      apply(await adminCall<Address[]>(`/api/admin/email-orders?tenant_id=${tenantId}`));
      applySettings(await adminCall<Settings>(`/api/admin/email-orders/settings?tenant_id=${tenantId}`));
    } catch (e) { notify((e as Error).message, 'error'); }
  }, [tenantId, notify]);
  useEffect(() => { load(); }, [load]);

  const given = saved.find((a) => a.is_given);
  const addressesDirty = JSON.stringify(rows) !== JSON.stringify(saved.filter((x) => !x.is_given));
  const daysDirty = !!settings && days !== String(settings.retain_days);
  const dirty = addressesDirty || daysDirty;
  const set = (i: number, email_address: string) => setRows(rows.map((r, j) => (j === i ? { ...r, email_address } : r)));

  const save = async () => {
    setBusy(true);
    try {
      if (daysDirty) applySettings(await adminPost<Settings>('/api/admin/email-orders/settings', { tenant_id: tenantId, retain_days: Number(days) }));
      if (addressesDirty) apply(await adminPost<Address[]>('/api/admin/email-orders', { tenant_id: tenantId, addresses: rows.filter((r) => r.email_address.trim()) }));
      notify('Email order settings saved.', 'success');
    } catch (e) { notify((e as Error).message, 'error'); } finally { setBusy(false); }
  };
  const copy = async () => {
    if (!given) return;
    try { await navigator.clipboard.writeText(given.email_address); notify('Address copied.', 'success'); } catch { notify('Could not copy the address.', 'error'); }
  };

  return (
    <div className="mx-auto max-w-4xl space-y-4 p-2 sm:p-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <PageHead title="Email Orders">
          Customers email their order files to your orders address. Each file is checked and priced like an upload in Import Orders,
          and the orders wait there for approval.
        </PageHead>
        <div className="flex gap-2">
          <Button variant="outline" disabled={busy || !dirty} onClick={() => { apply(saved); if (settings) applySettings(settings); }}>Cancel</Button>
          <Button disabled={busy || !dirty} onClick={save}>{busy ? 'Saving…' : 'Save'}</Button>
        </div>
      </div>
      {banner}

      <section className="space-y-2 rounded-md border p-4">
        <h2 className="text-title font-medium">Your orders address</h2>
        <div className="flex flex-wrap items-center gap-2">
          <code className="rounded bg-muted px-2 py-1 text-nav">{given?.email_address ?? '—'}</code>
          <Button size="sm" variant="outline" className="gap-1.5" disabled={!given} onClick={copy}><Copy className="h-4 w-4" />Copy</Button>
          {given && <span className="text-data leading-4 text-muted-foreground">Last email: {seen(given.last_email_at)}</span>}
        </div>
        <p className="text-data leading-4 text-muted-foreground">Give this address to customers, or forward one of your own mailboxes to it and list that mailbox below.</p>
      </section>

      <section className="space-y-3 rounded-md border p-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-title font-medium">Your mailboxes that forward here</h2>
          <Button size="sm" variant="outline" className="gap-1.5" disabled={busy}
            onClick={() => setRows([...rows, { inbox_address_id: null, email_address: '', is_given: false, last_email_at: null }])}>
            <Plus className="h-4 w-4" />Address
          </Button>
        </div>
        {rows.length === 0 ? <p className="text-nav text-muted-foreground">None. Orders sent to your own mailbox are only read when it forwards them here and is listed.</p> : (
          <div className="overflow-auto rounded-md border">
            <table className="w-full text-data">
              <thead className="bg-muted text-left text-data leading-4"><tr><th className="px-2 py-1.5">Address</th><th className="px-2 py-1.5">Last email</th><th className="w-10" /></tr></thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr key={r.inbox_address_id ?? `new-${i}`} className="border-t">
                    <td className="px-2 py-1"><Input aria-label="Forwarding address" type="email" value={r.email_address} placeholder="orders@yourbakery.com" onChange={(e) => set(i, e.target.value)} /></td>
                    <td className="whitespace-nowrap px-2 py-1 text-muted-foreground">{seen(r.last_email_at)}</td>
                    <td className="px-1 py-1 text-right">
                      <Button size="icon" variant="ghost" className="h-8 w-8" aria-label={`Remove ${r.email_address || 'address'}`} disabled={busy}
                        onClick={() => setRows(rows.filter((_, j) => j !== i))}><Trash2 className="h-4 w-4" /></Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="space-y-2 rounded-md border p-4">
        <h2 className="text-title font-medium">Keeping emailed orders</h2>
        <label className="flex flex-wrap items-center gap-2 text-nav">
          Number of days to retain emailed orders
          <Input aria-label="Number of days to retain emailed orders" type="number" min={7} max={60} step={1} className="w-20" value={days}
            disabled={!settings} onChange={(e) => setDays(e.target.value)} />
          <span className="text-muted-foreground">(7 to 60)</span>
        </label>
        <p className="text-data leading-4 text-muted-foreground">
          After that, the email and its attached files are deleted. The imports and orders made from it stay, and an email is kept
          while one of its imports waits for approval. Emails from senders not registered are deleted after {settings?.unregistered_days ?? 7} days.
        </p>
      </section>

      <section className="space-y-2 rounded-md border p-4">
        <h2 className="text-title font-medium">Rules</h2>
        <ul className="list-disc space-y-1 pl-5 text-nav text-muted-foreground">
          <li>The sender must be a customer email address ticked &ldquo;Approved to send orders by email&rdquo; on the customer&rsquo;s Contacts. An email from anyone else is rejected (&ldquo;Rejected: sender not registered&rdquo;) and shows in Import Orders &rsaquo; Email Orders, where staff can add the sender to a customer; it is deleted after {settings?.unregistered_days ?? 7} days.</li>
          <li>Order files are CSV in the standard layout (the template is in Import Orders). Every row needs its production date and time; a file with a missing or unknown date or time is rejected whole. The customer is the one the sender is registered for, so Cus no may be left blank; a Cus no that is filled in must be that account or one of its departments or sites. The subject is not used. Excel (.xlsx) files are read from their first sheet.</li>
          <li>A sender registered on the account may order for all its departments and sites, on a site for that site&rsquo;s departments, on a department for that department only. Dept/Event holds the department&rsquo;s number or name; anything else is kept as the order&rsquo;s event (with a warning unless the account&rsquo;s &ldquo;Dept/Event holds the customer&rsquo;s own codes&rdquo; is ticked).</li>
          <li>A later file for the same customer, date and time replaces an import that is not approved yet.</li>
          <li>Nothing goes to production until someone approves the import.</li>
        </ul>
        <label className="flex items-center gap-2 pt-1 text-nav text-muted-foreground">
          <Checkbox checked={false} disabled /> Reply &ldquo;Processed&rdquo; to the sender after approval (coming later)
        </label>
      </section>
    </div>
  );
}
