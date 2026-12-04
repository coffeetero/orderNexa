'use client';

import { useCallback, useEffect, useMemo, useState, type DragEvent, type KeyboardEvent } from 'react';
import { GripVertical, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { HoverTip } from '@/components/bps/HoverTip';
import { useNavGuard } from '@/components/layout/nav-context';
import { adminCall, adminPost, useBanner } from '@/components/features/admin/adminShared';
import { cn } from '@/lib/utils';

const ITEM_SETUP_SECTIONS = ['categories', 'uoms', 'boxes'] as const;
export type ItemSetupSection = (typeof ITEM_SETUP_SECTIONS)[number];

type Base = 'PIECE' | 'POUND' | 'GRAM' | 'MILLILITER' | 'NONE' | null;
interface Row {
  key: string;             // React key: the id, or new-n
  id: number | null;       // null = added on screen
  code: string;            // categories and units: typed only when added
  name: string;
  fixed: boolean;          // units: a weight unit (G, KG, OZ, LB): only its name and order can change
  baking: boolean;         // categories
  packing: boolean;        // categories
  base: Base;              // units
  qty: string;             // units: how many base units it holds
  dept: string;            // boxes: packing department
  active: boolean;
  activeItems: number;
  allItems: number;
}
type Lists = Record<ItemSetupSection, Row[]>;
interface Loaded { can_edit: boolean; lists: Lists }

interface ApiData {
  can_edit: boolean;
  categories: { category_id: number; category_code: string; category_name: string; requires_baking: boolean; requires_packing: boolean; is_active: boolean; active_items: number; all_items: number }[];
  uoms: { uom_id: number; uom_code: string; uom_name: string; base_unit: Base; base_qty: number | null; is_active: boolean; uom_category?: string; active_items: number; all_items: number }[];
  boxes: { box_id: number; box_name: string; packing_department: string | null; is_active: boolean; active_items: number; all_items: number }[];
}

const blank = { code: '', name: '', fixed: false, baking: true, packing: true, base: null as Base, qty: '', dept: '', active: true, activeItems: 0, allItems: 0 };
const toLists = (d: ApiData): Lists => ({
  categories: d.categories.map((c) => ({ ...blank, key: String(c.category_id), id: c.category_id, code: c.category_code, name: c.category_name,
    baking: c.requires_baking, packing: c.requires_packing, active: c.is_active, activeItems: c.active_items, allItems: c.all_items })),
  uoms: d.uoms.map((u) => ({ ...blank, key: String(u.uom_id), id: u.uom_id, code: u.uom_code, name: u.uom_name, fixed: u.uom_category === 'WEIGHT', base: u.base_unit,
    qty: u.base_qty == null ? '' : String(u.base_qty), active: u.is_active, activeItems: u.active_items, allItems: u.all_items })),
  boxes: d.boxes.map((b) => ({ ...blank, key: String(b.box_id), id: b.box_id, name: b.box_name, dept: b.packing_department ?? '',
    active: b.is_active, activeItems: b.active_items, allItems: b.all_items })),
});
const sig = (r: Row) => JSON.stringify([r.id, r.code, r.name, r.baking, r.packing, r.base, r.qty, r.dept, r.active]);
const sameList = (a: Row[], b: Row[]) => a.length === b.length && a.every((r, i) => sig(r) === sig(b[i]));

const META: Record<ItemSetupSection, { title: string; about: string; add: string; search: string; thing: string }> = {
  categories: {
    title: 'Item Categories', add: 'Category', search: 'Search categories', thing: 'category',
    about: 'Every item must have a category. Requires Baking: its items are on the Baker’s lists and the Item Packing Summary. Requires Packing: its items are on the packing reports.',
  },
  uoms: {
    title: 'Units of Measure', add: 'Unit', search: 'Search units of measure', thing: 'unit',
    about: 'How each unit counts. Base is what the unit is made of; Holds is how many: 5 Doz holds 60 pieces, 5 Lb holds 5 pounds. The Baker’s lists show pieces for units based on Piece.',
  },
  boxes: {
    title: 'Boxes', add: 'Box', search: 'Search boxes', thing: 'box',
    about: 'The boxes items are packed in. A box with a packing department is on the Packing Manager’s List; blank means it isn’t. How many items fit is set on each item (Item Management › Details).',
  },
};
const BASES: { value: Exclude<Base, null>; label: string }[] = [{ value: 'PIECE', label: 'Piece' }, { value: 'POUND', label: 'Pound' }, { value: 'GRAM', label: 'Gram' },
  { value: 'MILLILITER', label: 'Millilitre' }, { value: 'NONE', label: 'Not counted' }];
const cellInput = 'h-7 border-transparent bg-transparent shadow-none hover:border-input focus:bg-background';

/**
 * Admin › Company Settings › Item Setup (mockup item-setup.html, approved 2026-11-29): item categories, units of measure and
 * boxes, each its own table; the Admin sidebar picks the section. Rows are reordered by dragging the grip (or Alt+Up / Alt+Down
 * on it); a line shows where the row will land. Cancel and Save sit top right. A row in use can't be deleted, only made inactive.
 */
export function ItemSetupAdmin({ tenantId, section }: { tenantId: number; section: ItemSetupSection }) {
  const { notify, banner } = useBanner();
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [edits, setEdits] = useState<Lists | null>(null);
  const [deleted, setDeleted] = useState<Record<ItemSetupSection, number[]>>({ categories: [], uoms: [], boxes: [] });
  const [search, setSearch] = useState<Record<ItemSetupSection, string>>({ categories: '', uoms: '', boxes: '' });
  const [showOff, setShowOff] = useState(false);
  const [saving, setSaving] = useState(false);
  const [drag, setDrag] = useState<{ from: number; over: number | null; after: boolean } | null>(null);
  const [newCount, setNewCount] = useState(0);

  const apply = useCallback((d: ApiData) => {
    const lists = toLists(d);
    setLoaded({ can_edit: d.can_edit, lists });
    setEdits(lists);
    setDeleted({ categories: [], uoms: [], boxes: [] });
  }, []);
  useEffect(() => {
    adminCall<ApiData>(`/api/admin/item-setup?tenant_id=${tenantId}`).then(apply).catch((e: Error) => notify(e.message, 'error'));
  }, [tenantId, apply, notify]);
  const q = search[section];
  const setQ = (v: string) => setSearch((p) => ({ ...p, [section]: v }));

  const meta = META[section];
  const ro = !loaded?.can_edit;
  const rows = useMemo(() => edits?.[section] ?? [], [edits, section]);
  const saved = loaded?.lists[section] ?? [];
  const dirtySections = ITEM_SETUP_SECTIONS.filter((s) => edits && loaded && (!sameList(edits[s], loaded.lists[s]) || deleted[s].length > 0));
  const isDirty = dirtySections.length > 0;
  const changes = ITEM_SETUP_SECTIONS.reduce((n, s) => {
    if (!edits || !loaded) return n;
    const before = new Map(loaded.lists[s].map((r, i) => [r.key, { r, i }]));
    return n + deleted[s].length + edits[s].filter((r, i) => { const b = before.get(r.key); return !b || b.i !== i || sig(b.r) !== sig(r); }).length;
  }, 0);

  const setRows = (next: Row[]) => setEdits((p) => (p ? { ...p, [section]: next } : p));
  const patch = (i: number, c: Partial<Row>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...c } : r)));
  const moveTo = (from: number, to: number) => {
    if (from === to) return;
    const n = [...rows]; const [r] = n.splice(from, 1); n.splice(to, 0, r); setRows(n);
    requestAnimationFrame(() => document.querySelector<HTMLButtonElement>(`[data-grip="${r.key}"]`)?.focus());
  };
  const remove = (i: number) => {
    const r = rows[i];
    if (r.id !== null) setDeleted((p) => ({ ...p, [section]: [...p[section], r.id as number] }));
    setRows(rows.filter((_, j) => j !== i));
  };
  const add = () => {
    setQ(''); setShowOff(true);
    setNewCount((n) => n + 1);
    setRows([...rows, { ...blank, key: `new-${newCount}`, id: null }]);
  };

  const payloadFor = (s: ItemSetupSection, list: Row[]) => {
    if (s === 'categories') return list.map((r) => ({ category_id: r.id, category_code: r.code, category_name: r.name, requires_baking: r.baking, requires_packing: r.packing, is_active: r.active }));
    if (s === 'uoms') return list.map((r) => ({ uom_id: r.id, uom_code: r.code, uom_name: r.name, base_unit: r.base, base_qty: r.qty === '' ? null : Number(r.qty), is_active: r.active }));
    return list.map((r) => ({ box_id: r.id, box_name: r.name, packing_department: r.dept, is_active: r.active }));
  };
  const save = async (): Promise<boolean> => {
    if (!edits) return false;
    for (const s of dirtySections) {
      const bad = edits[s].find((r) => !r.name.trim() || (s !== 'boxes' && r.id === null && !r.code.trim()));
      if (bad) { notify(`${META[s].title}: each ${META[s].thing} needs ${s === 'boxes' ? 'a name' : 'a code and a name'}.`, 'error'); return false; }
      if (s === 'uoms') {
        const noQty = edits.uoms.find((r) => r.base !== null && r.base !== 'NONE' && !(Number(r.qty) > 0));
        if (noQty) { notify(`Units of Measure: ${noQty.name || noQty.code} needs how many it holds.`, 'error'); return false; }
      }
    }
    setSaving(true);
    try {
      const body: Record<string, unknown> = { tenant_id: tenantId, deleted: {} };
      for (const s of dirtySections) { body[s] = payloadFor(s, edits[s]); (body.deleted as Record<string, number[]>)[s] = deleted[s]; }
      apply(await adminPost<ApiData>('/api/admin/item-setup', body));
      notify('Item setup saved.', 'success');
      return true;
    } catch (e) { notify((e as Error).message, 'error'); return false; }
    finally { setSaving(false); }
  };
  const cancel = () => {
    if (loaded) setEdits(loaded.lists);
    setDeleted({ categories: [], uoms: [], boxes: [] });
    notify('Changes undone.', 'success');
  };
  useNavGuard(isDirty, save);

  const savedIdx = new Map(saved.map((r, i) => [r.key, { r, i }]));
  const changed = (r: Row, i: number) => { const b = savedIdx.get(r.key); return !b || b.i !== i || sig(b.r) !== sig(r); };
  const ql = q.trim().toLowerCase();
  const visible = (r: Row) => (showOff || r.active || r.id === null) && (!ql || r.code.toLowerCase().includes(ql) || r.name.toLowerCase().includes(ql) || r.dept.toLowerCase().includes(ql));
  const needSetting = section === 'uoms' ? rows.filter((r) => r.base === null && r.activeItems > 0).length : 0;

  // drag and drop (by the grip only) with a line showing where the row lands; Alt+Up / Alt+Down on the grip
  const dragProps = (i: number) => ({
    onDragOver: (e: DragEvent<HTMLTableRowElement>) => {
      if (!drag) return;
      e.preventDefault();
      const b = e.currentTarget.getBoundingClientRect();
      const after = e.clientY > b.top + b.height / 2;
      if (drag.over !== i || drag.after !== after) setDrag({ ...drag, over: i, after });
    },
    onDrop: (e: DragEvent<HTMLTableRowElement>) => {
      e.preventDefault();
      if (!drag || drag.over === null) return;
      let to = drag.after ? drag.over + 1 : drag.over;
      if (drag.from < to) to -= 1;
      moveTo(drag.from, to);
      setDrag(null);
    },
  });
  const gripKeys = (i: number) => (e: KeyboardEvent<HTMLButtonElement>) => {
    if (!e.altKey) return;
    if (e.key === 'ArrowUp' && i > 0) { e.preventDefault(); moveTo(i, i - 1); }
    if (e.key === 'ArrowDown' && i < rows.length - 1) { e.preventDefault(); moveTo(i, i + 1); }
  };

  const th = 'px-2 py-1.5 align-bottom';
  return (
    <div className="mx-auto max-w-6xl space-y-4 p-2 sm:p-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Item Setup</h1>
          <p className="mt-1 max-w-3xl text-nav text-muted-foreground">Categories, units of measure and boxes used by Item Management, Order Entry and the production and packing reports.</p>
        </div>
        <div className="ml-auto flex items-center gap-2">
          {isDirty && <span className="text-nav text-muted-foreground">{changes} unsaved change{changes === 1 ? '' : 's'}</span>}
          <Button size="sm" variant="outline" disabled={!isDirty || saving} onClick={cancel}>Cancel</Button>
          <Button size="sm" disabled={!isDirty || saving} onClick={() => void save()}>{saving ? 'Saving…' : 'Save'}</Button>
        </div>
      </div>
      {banner}

      <Card className="min-w-0 gap-0 py-0">
        <div className="space-y-1 border-b p-3">
          <h2 className="text-title font-semibold">{meta.title}</h2>
          <p className="text-nav text-muted-foreground">{meta.about}</p>
        </div>
        {loaded && ro && <p className="border-b bg-muted px-3 py-2 text-nav text-muted-foreground">You can view these. Changing them needs Application Settings or Item Management access.</p>}
        <div className="flex flex-wrap items-center gap-2 border-b px-3 py-2">
          <Input type="search" placeholder={meta.search} aria-label={meta.search} className="h-8 w-56" value={q} onChange={(e) => setQ(e.target.value)} />
          {needSetting > 0 && <span className="rounded-full bg-warning/15 px-2.5 py-0.5 text-note leading-4 font-semibold text-warning">{needSetting} in use need setting</span>}
          <label className="flex items-center gap-1.5 text-nav text-muted-foreground"><Checkbox checked={showOff} onCheckedChange={(v) => setShowOff(v === true)} />Show inactive</label>
          <span className="flex-1" />
          <Button size="sm" variant="outline" disabled={ro} onClick={add}>+ {meta.add}</Button>
        </div>
        <div className="max-h-[65vh] overflow-auto">
          <table className="w-full min-w-[760px] text-data">
            <thead className="sticky top-0 z-10 bg-muted text-note uppercase tracking-wide text-muted-foreground">
              <tr>
                <th className={cn(th, 'w-10')}><span className="sr-only">Order</span></th>
                {section !== 'boxes' && <th className={cn(th, 'w-36')}>Code</th>}
                <th className={cn(th, 'min-w-[11rem]')}>Name</th>
                {section === 'categories' && <><th className={cn(th, 'w-24')}>Requires<br />Baking</th><th className={cn(th, 'w-24')}>Requires<br />Packing</th></>}
                {section === 'uoms' && <><th className={cn(th, 'w-40')}>Base</th><th className={cn(th, 'w-24')}>Holds</th></>}
                {section === 'boxes' && <th className={cn(th, 'w-56')}>Packing<br />department</th>}
                <th className={cn(th, 'w-20')}>Active<br />items</th><th className={cn(th, 'w-20')}>All<br />items</th>
                <th className={cn(th, 'w-16')}>Active</th><th className={cn(th, 'w-12')}><span className="sr-only">Delete</span></th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => {
                if (!visible(r)) return null;
                const need = section === 'uoms' && r.base === null;
                const mark = drag && drag.over === i && drag.from !== i ? (drag.after ? 'after' : 'before') : null;
                return (
                  <tr key={r.key} {...dragProps(i)} draggable={!ro && drag?.from === i}
                    onDragEnd={() => setDrag(null)}
                    className={cn('border-t', r.id === null ? 'bg-info/10' : need ? 'bg-warning/10' : changed(r, i) && 'bg-warning/10',
                      !r.active && 'text-muted-foreground', drag?.from === i && 'opacity-40',
                      mark === 'before' && '[&>td]:shadow-[inset_0_2px_0_hsl(var(--primary))]', mark === 'after' && '[&>td]:shadow-[inset_0_-2px_0_hsl(var(--primary))]')}>
                    <td className="px-1 py-0.5">
                      <HoverTip label="Drag to reorder (Alt+↑ / Alt+↓)">
                        <button type="button" data-grip={r.key} disabled={ro} aria-label="Drag to reorder, or Alt+Up / Alt+Down"
                          className="flex h-7 w-7 cursor-grab items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default disabled:opacity-40"
                          onMouseDown={() => setDrag({ from: i, over: null, after: false })}
                          onMouseUp={() => { if (drag && drag.over === null) setDrag(null); }}
                          onKeyDown={gripKeys(i)}
                          onDragStart={(e) => { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', r.key); }}>
                          <GripVertical className="h-4 w-4" />
                        </button>
                      </HoverTip>
                    </td>
                    {section !== 'boxes' && (
                      <td className="px-2 py-0.5">
                        {r.id === null
                          ? <Input aria-label="Code" placeholder="NEW CODE" className="h-7 font-mono text-data leading-4 uppercase" value={r.code} autoFocus
                              onChange={(e) => patch(i, { code: e.target.value.toUpperCase() })} />
                          : <span className="font-mono text-data leading-4 text-muted-foreground">{r.code}</span>}
                      </td>
                    )}
                    <td className="px-2 py-0.5">
                      <Input aria-label={`Name of ${r.code || r.name || `new ${meta.thing}`}`} className={cellInput} value={r.name} disabled={ro}
                        autoFocus={section === 'boxes' && r.id === null} onChange={(e) => patch(i, { name: e.target.value })} />
                    </td>
                    {section === 'categories' && (
                      <>
                        <td className="px-2 py-0.5 text-center"><Checkbox aria-label="Requires baking" checked={r.baking} disabled={ro} onCheckedChange={(v) => patch(i, { baking: v === true })} /></td>
                        <td className="px-2 py-0.5 text-center"><Checkbox aria-label="Requires packing" checked={r.packing} disabled={ro} onCheckedChange={(v) => patch(i, { packing: v === true })} /></td>
                      </>
                    )}
                    {section === 'uoms' && (
                      <>
                        <td className="px-2 py-0.5">
                          <select aria-label="Base" disabled={ro || r.fixed} title={r.fixed ? 'Weight unit: fixed' : undefined} value={r.base ?? ''}
                            className={cn('h-7 w-full rounded-md border border-transparent bg-transparent px-1.5 text-data hover:border-input focus:bg-background', need && 'font-semibold text-warning')}
                            onChange={(e) => { const base = (e.target.value || null) as Base; patch(i, { base, qty: base === 'NONE' || base === null ? '' : r.qty }); }}>
                            {r.base === null && <option value="">Needs setting</option>}
                            {BASES.map((b) => <option key={b.value} value={b.value}>{b.label}</option>)}
                          </select>
                        </td>
                        <td className="px-2 py-0.5">
                          <Input aria-label="Holds" inputMode="decimal" className={cn(cellInput, 'text-right tabular-nums')} disabled={ro || r.fixed || r.base === null || r.base === 'NONE'}
                            placeholder={r.base !== null && r.base !== 'NONE' ? '?' : ''} value={r.qty} onChange={(e) => patch(i, { qty: e.target.value.replace(/[^0-9.]/g, '') })} />
                        </td>
                      </>
                    )}
                    {section === 'boxes' && (
                      <td className="px-2 py-0.5">
                        <Input aria-label="Packing department" placeholder="—" className={cellInput} value={r.dept} disabled={ro} onChange={(e) => patch(i, { dept: e.target.value })} />
                      </td>
                    )}
                    <td className="px-2 py-0.5 text-right tabular-nums">{r.activeItems}</td>
                    <td className="px-2 py-0.5 text-right tabular-nums text-muted-foreground">{r.allItems}</td>
                    <td className="px-2 py-0.5 text-center"><Checkbox aria-label="Active" checked={r.active} disabled={ro || r.fixed} onCheckedChange={(v) => patch(i, { active: v === true })} /></td>
                    <td className="px-1 py-0.5 text-center">
                      <HoverTip label={r.fixed ? 'Weight unit: fixed, it can\'t be deleted' : r.allItems > 0 ? `In use on ${r.allItems} item${r.allItems === 1 ? '' : 's'}: clear Active instead` : `Delete this ${meta.thing}`}>
                        <Button variant="ghost" size="icon" className="h-7 w-7 text-muted-foreground hover:text-destructive" disabled={ro || r.fixed || r.allItems > 0}
                          aria-label={r.fixed ? 'Delete (fixed weight unit)' : r.allItems > 0 ? 'Delete (in use)' : 'Delete'} onClick={() => remove(i)}>
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </HoverTip>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
