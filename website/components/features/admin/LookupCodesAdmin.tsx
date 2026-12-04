'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { ChevronDown, ChevronUp, ExternalLink } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { GuardedLink as Link } from '@/components/layout/GuardedLink';
import { useNavGuard } from '@/components/layout/nav-context';
import { adminCall, adminPost, PageHead, useBanner } from '@/components/features/admin/adminShared';
import { cn } from '@/lib/utils';

type Kind = 'USED' | 'FIXED' | 'NOT_USED';
interface ListRow { code: string; name: string; kind: Kind; multi: boolean; active_codes: number }
interface Code { value: string; label: string; is_default: boolean; is_active: boolean; used: number; isNew?: boolean }
interface ListDetail { code: string; name: string; kind: Kind; multi: boolean; used_on: string; used_unit: string | null; can_edit: boolean; codes: Code[] }

const NOTE: Record<Kind, string> = { USED: 'Used on:', FIXED: 'Note:', NOT_USED: 'Note:' };
const same = (a: Code[], b: Code[]) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Admin › Company Settings › Lookup Codes (mockup lookup-codes.html): the code categories on the left, the codes of the one
 * picked on the right. Names, order (up/down, Sort by name), Default, Active, Add code, Delete (unused codes only).
 * Edits are kept per category until Save (which saves every changed category) or Cancel. Fixed categories are view only.
 */
export function LookupCodesAdmin({ tenantId }: { tenantId: number }) {
  const { notify, banner } = useBanner();
  const [lists, setLists] = useState<ListRow[]>([]);
  const [cur, setCur] = useState('ITEMDOUGH');
  const [details, setDetails] = useState<Record<string, ListDetail>>({});   // as loaded / saved
  const [edits, setEdits] = useState<Record<string, Code[]>>({});           // working copies
  const [deleted, setDeleted] = useState<Record<string, string[]>>({});
  const [q, setQ] = useState('');
  const [showOff, setShowOff] = useState(false);
  const [saving, setSaving] = useState(false);

  const loadLists = useCallback(async () => {
    try { setLists(await adminCall<ListRow[]>(`/api/admin/lookup-codes?tenant_id=${tenantId}`)); }
    catch (e) { notify((e as Error).message, 'error'); }
  }, [tenantId, notify]);
  useEffect(() => { void loadLists(); }, [loadLists]);

  const loadList = useCallback(async (code: string) => {
    try {
      const d = await adminCall<ListDetail>(`/api/admin/lookup-codes?tenant_id=${tenantId}&list=${encodeURIComponent(code)}`);
      setDetails((p) => ({ ...p, [code]: d }));
      setEdits((p) => (p[code] ? p : { ...p, [code]: d.codes }));
    } catch (e) { notify((e as Error).message, 'error'); }
  }, [tenantId, notify]);
  useEffect(() => { if (!details[cur]) void loadList(cur); }, [cur, details, loadList]);

  const detail = details[cur];
  const rows = useMemo(() => edits[cur] ?? [], [edits, cur]);
  const ro = !detail?.can_edit;
  const dirtyCodes = Object.keys(edits).filter((k) => details[k] && (!same(edits[k], details[k].codes) || (deleted[k]?.length ?? 0) > 0));
  const isDirty = dirtyCodes.length > 0;

  const setRows = (next: Code[]) => setEdits((p) => ({ ...p, [cur]: next }));
  const patch = (i: number, c: Partial<Code>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...c } : r)));
  const move = (i: number, d: -1 | 1) => { const n = [...rows]; [n[i], n[i + d]] = [n[i + d], n[i]]; setRows(n); };
  const setDefault = (i: number, on: boolean) =>
    setRows(rows.map((r, j) => (j === i ? { ...r, is_default: on } : detail?.multi ? r : { ...r, is_default: false })));
  const remove = (i: number) => {
    const r = rows[i];
    if (!r.isNew) setDeleted((p) => ({ ...p, [cur]: [...(p[cur] ?? []), r.value] }));
    setRows(rows.filter((_, j) => j !== i));
  };
  const add = () => { setQ(''); setRows([...rows, { value: '', label: '', is_default: false, is_active: true, used: 0, isNew: true }]); };

  const save = async (): Promise<boolean> => {
    setSaving(true);
    try {
      for (const k of dirtyCodes) {
        const bad = edits[k].find((r) => !r.value.trim() || !r.label.trim());
        if (bad) { setCur(k); notify(`${details[k].name}: each code needs a code and a name.`, 'error'); return false; }
        const d = await adminPost<ListDetail>('/api/admin/lookup-codes', {
          tenant_id: tenantId, list: k, deleted: deleted[k] ?? [],
          codes: edits[k].map(({ value, label, is_default, is_active }) => ({ value, label, is_default, is_active })),
        });
        setDetails((p) => ({ ...p, [k]: d }));
        setEdits((p) => ({ ...p, [k]: d.codes }));
        setDeleted((p) => ({ ...p, [k]: [] }));
      }
      await loadLists();
      notify('Lookup codes saved.', 'success');
      return true;
    } catch (e) { notify((e as Error).message, 'error'); return false; }
    finally { setSaving(false); }
  };
  const cancel = () => {
    setEdits(Object.fromEntries(Object.entries(details).map(([k, d]) => [k, d.codes])));
    setDeleted({});
    notify('Changes undone.', 'success');
  };
  useNavGuard(isDirty, save);

  const savedRow = (r: Code) => detail?.codes.find((c) => c.value === r.value);
  const changed = (r: Code, i: number) => {
    const s = savedRow(r);
    return !s || s.label !== r.label || s.is_active !== r.is_active || s.is_default !== r.is_default || detail!.codes.indexOf(s) !== i;
  };
  const ql = q.trim().toLowerCase();
  const unit = (n: number) => (detail?.used_unit ? `${n} ${n === 1 && !detail.multi ? detail.used_unit.replace(/s$/, '') : detail.used_unit}` : '');

  return (
    <div className="mx-auto max-w-6xl space-y-4 p-2 sm:p-3">
      <PageHead title="Lookup Codes">The lists people pick from on items, customers and orders: names, order, default and Active.</PageHead>
      {banner}
      <div className="grid items-start gap-3 md:grid-cols-[240px_minmax(0,1fr)]">
        <Card className="py-1.5">
          <p className="px-3 pb-1 pt-1.5 text-note font-bold uppercase tracking-wider text-primary">Categories</p>
          <nav aria-label="Code categories">
            {lists.map((l) => (
              <button key={l.code} type="button" aria-current={l.code === cur}
                onClick={() => { setCur(l.code); setQ(''); }}
                className={cn('flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left text-nav hover:bg-muted',
                  l.code === cur && 'bg-accent font-semibold text-accent-foreground shadow-[inset_3px_0_0_hsl(var(--primary))]')}>
                <span>
                  {l.name}
                  {l.kind === 'FIXED' && <span className="ml-1.5 text-note font-bold uppercase text-warning">fixed</span>}
                  {l.kind === 'NOT_USED' && <span className="ml-1.5 text-note font-bold uppercase text-muted-foreground">not used</span>}
                </span>
                <span className="tabular-nums text-muted-foreground">{l.active_codes}</span>
              </button>
            ))}
            <Link href="/admin/production?section=codes" className="flex w-full items-center justify-between px-3 py-1.5 text-nav text-muted-foreground hover:bg-muted">
              <span>Production Codes</span><ExternalLink className="h-3.5 w-3.5" />
            </Link>
            <Link href="/admin/item-setup" className="flex w-full items-center justify-between px-3 py-1.5 text-nav text-muted-foreground hover:bg-muted">
              <span>Item Categories, Units of Measure</span><ExternalLink className="h-3.5 w-3.5" />
            </Link>
          </nav>
        </Card>

        <Card className="min-w-0 gap-0 py-0">
          {detail && (
            <>
              <div className="space-y-1.5 border-b p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="mr-auto text-title font-semibold">{detail.name}</h2>
                  <span className="rounded-full bg-info/15 px-2.5 py-0.5 text-note leading-4 font-semibold text-info">{detail.multi ? 'Multiple choice' : 'Single choice'}</span>
                </div>
                <p className="text-nav text-muted-foreground">
                  <span className="font-semibold text-foreground">{NOTE[detail.kind]}</span> {detail.used_on}{' '}
                  · {rows.filter((r) => r.is_active).length} active codes{detail.kind === 'USED' ? `, ${rows.filter((r) => r.used > 0).length} in use` : ''}.
                </p>
              </div>
              {detail.kind === 'FIXED' && <p className="border-b bg-warning/10 px-3 py-2 text-nav text-warning">Fixed by the system: shown for reference, can&apos;t be changed here.</p>}
              {detail.kind !== 'FIXED' && !detail.can_edit && <p className="border-b bg-muted px-3 py-2 text-nav text-muted-foreground">You can view these codes. Changing them needs Application Settings access.</p>}
              <div className="flex flex-wrap items-center gap-2 border-b px-3 py-2">
                <Input type="search" placeholder="Search code or name" aria-label="Search codes" className="h-8 w-52" value={q} onChange={(e) => setQ(e.target.value)} />
                <label className="flex items-center gap-1.5 text-nav text-muted-foreground"><Checkbox checked={showOff} onCheckedChange={(v) => setShowOff(v === true)} />Show inactive</label>
                <span className="flex-1" />
                <Button size="sm" variant="outline" disabled={ro} onClick={() => setRows([...rows].sort((a, b) => a.label.localeCompare(b.label)))}>Sort by name</Button>
                <Button size="sm" disabled={ro} onClick={add}>Add code</Button>
              </div>
              <div className="max-h-[60vh] overflow-auto">
                <table className="w-full text-data">
                  <thead className="sticky top-0 z-10 bg-muted text-left text-note uppercase tracking-wide text-muted-foreground">
                    <tr><th className="w-16 px-2 py-1.5">Order</th><th className="w-40 px-2 py-1.5">Code</th><th className="px-2 py-1.5">Name</th>
                      <th className="w-28 px-2 py-1.5 text-right">Used by</th><th className="w-16 px-2 py-1.5 text-center">Default</th>
                      <th className="w-16 px-2 py-1.5 text-center">Active</th><th className="w-16 px-2 py-1.5" /></tr>
                  </thead>
                  <tbody>
                    {rows.map((r, i) => {
                      if (!showOff && !r.is_active && !r.isNew) return null;
                      if (ql && !r.value.toLowerCase().includes(ql) && !r.label.toLowerCase().includes(ql)) return null;
                      return (
                        <tr key={r.isNew ? `new-${i}` : r.value}
                          className={cn('border-t', r.isNew ? 'bg-info/10' : changed(r, i) && 'bg-warning/10', !r.is_active && 'text-muted-foreground')}>
                          <td className="px-1 py-0.5 whitespace-nowrap">
                            <Button variant="ghost" size="icon" className="h-6 w-6" aria-label="Move up" disabled={ro || i === 0} onClick={() => move(i, -1)}><ChevronUp className="h-3.5 w-3.5" /></Button>
                            <Button variant="ghost" size="icon" className="h-6 w-6" aria-label="Move down" disabled={ro || i === rows.length - 1} onClick={() => move(i, 1)}><ChevronDown className="h-3.5 w-3.5" /></Button>
                          </td>
                          <td className="px-2 py-0.5">
                            {r.isNew
                              ? <Input aria-label="Code" placeholder="NEW CODE" className="h-7 font-mono text-data leading-4 uppercase" value={r.value} autoFocus
                                  onChange={(e) => patch(i, { value: e.target.value.toUpperCase() })} />
                              : <span className="font-mono text-data leading-4 text-muted-foreground">{r.value}</span>}
                          </td>
                          <td className="px-2 py-0.5">
                            <Input aria-label={`Name of ${r.value || 'new code'}`} className="h-7 border-transparent bg-transparent shadow-none hover:border-input focus:bg-background"
                              value={r.label} disabled={ro} onChange={(e) => patch(i, { label: e.target.value })} />
                          </td>
                          <td className="px-2 py-0.5 text-right tabular-nums">{r.used ? unit(r.used) : detail.kind === 'USED' ? <span className="text-muted-foreground">—</span> : null}</td>
                          <td className="px-2 py-0.5 text-center">
                            <Checkbox aria-label="Default" checked={r.is_default} disabled={ro} onCheckedChange={(v) => setDefault(i, v === true)} />
                          </td>
                          <td className="px-2 py-0.5 text-center">
                            <Checkbox aria-label="Active" checked={r.is_active} disabled={ro} onCheckedChange={(v) => patch(i, { is_active: v === true })} />
                          </td>
                          <td className="px-2 py-0.5 text-right">
                            {ro ? null : r.used ? <span className="text-data leading-4 text-muted-foreground" title="In use: make it inactive instead">in use</span>
                              : <Button variant="ghost" size="sm" className="h-6 px-2 text-data leading-4 text-muted-foreground hover:text-destructive" onClick={() => remove(i)}>Delete</Button>}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <div className="flex items-center justify-end gap-2 border-t px-3 py-2">
                <span className="mr-auto text-nav text-muted-foreground">
                  {isDirty ? `Unsaved changes in ${dirtyCodes.map((k) => details[k].name).join(', ')}.` : 'No changes.'}
                </span>
                <Button size="sm" variant="outline" disabled={!isDirty || saving} onClick={cancel}>Cancel</Button>
                <Button size="sm" disabled={!isDirty || saving} onClick={() => void save()}>{saving ? 'Saving…' : 'Save'}</Button>
              </div>
            </>
          )}
        </Card>
      </div>
    </div>
  );
}
