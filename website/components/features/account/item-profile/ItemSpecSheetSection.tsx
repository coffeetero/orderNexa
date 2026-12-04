'use client';

import { useRef, useState } from 'react';
import { ImageIcon } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { cn } from '@/lib/utils';

/**
 * Item Management › Details › Specification Sheet (owner approved 2026-11-30, docs/design/mockups/item-spec-sheet.html):
 * the typed spec fields (saved with the page's Save) and Preview / Print / Email of the PDF. The item picture is on the
 * Profile tab (ItemPicture, owner request 2026-11-30). Unit Weight and Case Pack are the sheet's own figures (one piece; the
 * bulk shipping case): Weight and Qty / Box describe the packing box and can't stand in for them.
 */
export interface SpecFields {
  spec_product_length: number | null;
  spec_product_width: number | null;
  spec_product_height: number | null;
  spec_case_length: number | null;
  spec_case_width: number | null;
  spec_case_height: number | null;
  spec_net_case_weight: number | null;
  spec_gross_case_weight: number | null;
  shelf_life_days: number | null;
  shelf_life_storage: string | null;
  spec_show_in_portal: boolean;
  spec_unit_weight: number | null;
  spec_unit_weight_uom: string | null;
  spec_case_pack: number | null;
}
export interface SpecInfo { has_image: boolean; image_updated_at: string | null; nutrition_status: string | null }
interface Option { value: string; label: string }

const LABEL = 'text-data leading-4 font-semibold text-muted-foreground';
const STORAGE = [
  { value: 'FROZEN', label: 'Frozen' },
  { value: 'REFRIGERATED', label: 'Refrigerated' },
  { value: 'ROOM_TEMP', label: 'Room temperature' },
];

/**
 * A number typed as text (no up/down spinner, owner request 2026-11-30). Keeps what is typed while editing ("1." stays "1."),
 * hands the number up; whole = digits only.
 */
function NumberBox({ id, value, onChange, disabled, whole, label, className }: {
  id?: string; value: number | null; onChange: (v: number | null) => void; disabled: boolean; whole?: boolean; label?: string; className?: string;
}) {
  const [text, setText] = useState<string | null>(null);
  const shown = text ?? (value == null ? '' : String(value));
  return (
    <Input id={id} aria-label={label} disabled={disabled} inputMode={whole ? 'numeric' : 'decimal'} autoComplete="off"
      className={cn('text-right tabular-nums', className)} value={shown}
      onChange={(e) => {
        let t = e.target.value.replace(whole ? /[^0-9]/g : /[^0-9.]/g, '');
        if (!whole) { const dot = t.indexOf('.'); if (dot >= 0) t = t.slice(0, dot + 1) + t.slice(dot + 1).replace(/\./g, ''); }
        setText(t);
        onChange(t === '' || t === '.' ? null : Number(t));
      }}
      onBlur={() => setText(null)} />
  );
}

/** One line of the sheet: label on the left, field on the right (stacked on narrow screens). */
function Row({ label, htmlFor, children }: { label: string; htmlFor?: string; children: React.ReactNode }) {
  return (
    <div className="grid items-center gap-1 py-1.5 sm:grid-cols-[11rem_minmax(0,1fr)] sm:gap-3">
      <Label htmlFor={htmlFor} className={LABEL}>{label}</Label>
      <div className="min-w-0">{children}</div>
    </div>
  );
}

function Dims({ id, label, keys, values, onChange, disabled }: {
  id: string; label: string; keys: [keyof SpecFields, keyof SpecFields, keyof SpecFields];
  values: SpecFields; onChange: <K extends keyof SpecFields>(field: K, value: SpecFields[K]) => void; disabled: boolean;
}) {
  const names = ['length', 'width', 'height'];
  return (
    <div>
      <div className="flex max-w-sm items-center gap-1">
        {keys.map((k, i) => (
          <span key={k} className="contents">
            {i > 0 && <span className="text-data leading-4 text-muted-foreground">×</span>}
            <NumberBox id={`${id}-${i}`} label={`${label} ${names[i]}`} disabled={disabled} value={values[k] as number | null}
              onChange={(v) => onChange(k, v as never)} />
          </span>
        ))}
      </div>
    </div>
  );
}

/** Item picture: upload (click or drop), replace, remove. Saved as soon as it is chosen. Profile tab, upper left. */
export function ItemPicture({ tenantId, itemId, info, onInfoChange, disabled }: {
  tenantId: number; itemId: number | null; info: SpecInfo; onInfoChange: (info: SpecInfo) => void; disabled: boolean;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const saved = itemId !== null;
  const can = saved && !disabled;
  const imageUrl = saved && info.has_image ? `/api/items/image?tenant_id=${tenantId}&item_id=${itemId}&v=${encodeURIComponent(info.image_updated_at ?? '')}` : '';

  const upload = async (file: File | undefined) => {
    if (!file || !saved) return;
    if (!['image/jpeg', 'image/png'].includes(file.type)) { toast.error('The picture must be a JPG or PNG.'); return; }
    if (file.size > 5 * 1024 * 1024) { toast.error('The picture must be 5 MB or smaller.'); return; }
    setBusy(true);
    try {
      const form = new FormData();
      form.set('tenant_id', String(tenantId));
      form.set('item_id', String(itemId));
      form.set('file', file);
      const res = await fetch('/api/items/image', { method: 'POST', body: form });
      const json = (await res.json()) as { data?: { image_updated_at: string }; error?: string };
      if (!res.ok || json.error) { toast.error(json.error ?? 'The picture was not saved.', { duration: Infinity }); return; }
      onInfoChange({ ...info, has_image: true, image_updated_at: json.data?.image_updated_at ?? new Date().toISOString() });
      toast.success('Picture saved');
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const remove = async () => {
    setBusy(true);
    try {
      const res = await fetch(`/api/items/image?tenant_id=${tenantId}&item_id=${itemId}`, { method: 'DELETE' });
      const json = (await res.json()) as { error?: string };
      if (!res.ok || json.error) { toast.error(json.error ?? 'The picture was not removed.', { duration: Infinity }); return; }
      onInfoChange({ ...info, has_image: false, image_updated_at: null });
      toast.success('Picture removed');
    } finally { setBusy(false); }
  };

  return (
    <div className="space-y-2">
      <div
        role="button" tabIndex={can ? 0 : -1} aria-label={info.has_image ? 'Replace the item picture' : 'Upload an item picture'}
        onClick={() => can && fileRef.current?.click()}
        onKeyDown={(e) => { if ((e.key === 'Enter' || e.key === ' ') && can) { e.preventDefault(); fileRef.current?.click(); } }}
        onDragOver={(e) => { if (can) { e.preventDefault(); setDragOver(true); } }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => { e.preventDefault(); setDragOver(false); if (can) void upload(e.dataTransfer.files?.[0]); }}
        className={cn('relative grid aspect-square max-w-full place-items-center overflow-hidden rounded-lg border border-dashed border-input bg-card focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
          can ? 'cursor-pointer' : 'cursor-not-allowed opacity-70', dragOver && 'border-primary ring-2 ring-ring')}
      >
        {imageUrl
          // eslint-disable-next-line @next/next/no-img-element
          ? <img src={imageUrl} alt="Item" className="h-full w-full bg-white object-contain" />
          : <span className="flex flex-col items-center gap-1 px-3 text-center text-data leading-4 text-muted-foreground">
              <ImageIcon className="h-6 w-6" />{saved ? 'Drop a picture here or click to choose' : 'Save the item first'}
            </span>}
        {busy && <span className="absolute inset-0 grid place-items-center bg-card/70 text-data leading-4">Saving…</span>}
      </div>
      <input ref={fileRef} type="file" accept="image/jpeg,image/png" className="hidden" onChange={(e) => void upload(e.target.files?.[0])} />
      <div className="flex gap-1.5">
        <Button type="button" variant="outline" size="sm" className="flex-1" disabled={!can || busy} onClick={() => fileRef.current?.click()}>
          {info.has_image ? 'Replace' : 'Upload'}
        </Button>
        <Button type="button" variant="outline" size="sm" className="flex-1" disabled={!can || busy || !info.has_image} onClick={() => void remove()}>Remove</Button>
      </div>
      <p className="text-note leading-4 text-muted-foreground">JPG or PNG, up to 5 MB. Saved as soon as it is chosen.</p>
    </div>
  );
}

interface Props {
  tenantId: number;
  itemId: number | null;
  /** The item number, printed as Product Code. */
  itemNumber: string;
  values: SpecFields;
  onChange: <K extends keyof SpecFields>(field: K, value: SpecFields[K]) => void;
  /** The weight units (fnd_uom WEIGHT) for Unit Weight. */
  weightUnits: Option[];
  info: SpecInfo;
  disabled: boolean;
  /** Unsaved changes on the page: the sheet prints what is saved, so Preview / Print / Email wait for Save. */
  dirty: boolean;
}

export function ItemSpecSheetSection({ tenantId, itemId, itemNumber, values, onChange, weightUnits, info, disabled, dirty }: Props) {
  const [emailOpen, setEmailOpen] = useState(false);
  const [emailTo, setEmailTo] = useState('');
  const [emailNote, setEmailNote] = useState('');
  const [sending, setSending] = useState(false);

  const saved = itemId !== null;
  const sheetUrl = saved ? `/api/items/spec-sheet?tenant_id=${tenantId}&item_id=${itemId}` : '';
  const sheetBlocked = !saved || dirty;
  const sheetTip = !saved ? 'Save the item first' : dirty ? 'Save your changes first: the sheet shows what is saved' : undefined;

  const print = () => {
    const frame = document.createElement('iframe');
    frame.style.cssText = 'position:fixed;width:0;height:0;border:0;right:0;bottom:0';
    frame.src = sheetUrl;
    frame.onload = () => { frame.contentWindow?.print(); setTimeout(() => frame.remove(), 60000); };
    document.body.appendChild(frame);
  };

  const send = async () => {
    setSending(true);
    try {
      const res = await fetch('/api/items/spec-sheet', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tenant_id: tenantId, item_id: itemId, to: emailTo, note: emailNote }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok || json.error) { toast.error(json.error ?? 'The email was not sent.', { duration: Infinity }); return; }
      toast.success(`Spec sheet sent to ${emailTo}`);
      setEmailOpen(false);
      setEmailNote('');
    } finally { setSending(false); }
  };

  const nutrition = info.nutrition_status === 'APPROVED'
    ? { cls: 'bg-success-soft text-success', text: 'Nutrition label approved' }
    : info.nutrition_status === 'DRAFT'
      ? { cls: 'bg-warning-soft text-warning', text: 'Nutrition label is a draft' }
      : { cls: 'bg-muted text-muted-foreground', text: 'No nutrition label' };

  return (
    <fieldset className="rounded-lg border border-border/60 bg-muted/20 p-4">
      <legend className="m-0 px-1 text-data leading-4 font-semibold text-muted-foreground">Specification Sheet</legend>
      <div className="-mt-2 mb-3 flex flex-wrap items-center justify-end gap-2">
        <span className={cn('mr-auto inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-note leading-4 font-medium', nutrition.cls)}>
          <span className="h-1.5 w-1.5 rounded-full bg-current" />{nutrition.text}
        </span>
        <Button type="button" variant="outline" size="sm" disabled={sheetBlocked} title={sheetTip} onClick={() => window.open(sheetUrl, '_blank')}>Preview</Button>
        <Button type="button" variant="outline" size="sm" disabled={sheetBlocked} title={sheetTip} onClick={print}>Print</Button>
        <Button type="button" variant="outline" size="sm" disabled={sheetBlocked} title={sheetTip} onClick={() => setEmailOpen(true)}>Email…</Button>
      </div>

      {/* the fields in the order of the printed sheet (owner request 2026-12-01) */}
      <div className="max-w-xl divide-y divide-border/60">
        <Row label="Product Code"><span className="flex h-10 items-center text-nav tabular-nums">{itemNumber || '—'}</span></Row>
        <Row label="Product Dimensions (in)" htmlFor="spec-product-0">
          <Dims id="spec-product" label="Product Dimensions" keys={['spec_product_length', 'spec_product_width', 'spec_product_height']}
            values={values} onChange={onChange} disabled={disabled} />
        </Row>
        <Row label="Unit Weight (1 pc)" htmlFor="spec-unit-weight">
          <div className="flex items-center gap-1.5">
            <NumberBox id="spec-unit-weight" disabled={disabled} className="w-28" value={values.spec_unit_weight}
              onChange={(v) => onChange('spec_unit_weight', v)} />
            <Select disabled={disabled} value={values.spec_unit_weight_uom ?? '__none'}
              onValueChange={(v) => onChange('spec_unit_weight_uom', v === '__none' ? null : v)}>
              <SelectTrigger aria-label="Unit weight unit" className="w-20 shrink-0"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="__none">—</SelectItem>
                {weightUnits.map((u) => <SelectItem key={u.value} value={u.value}>{u.value.toLowerCase()}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
        </Row>
        <Row label="Net Case Weight (lb)" htmlFor="spec-net">
          <NumberBox id="spec-net" disabled={disabled} className="w-28" value={values.spec_net_case_weight} onChange={(v) => onChange('spec_net_case_weight', v)} />
        </Row>
        <Row label="Gross Case Weight (lb)" htmlFor="spec-gross">
          <NumberBox id="spec-gross" disabled={disabled} className="w-28" value={values.spec_gross_case_weight} onChange={(v) => onChange('spec_gross_case_weight', v)} />
        </Row>
        <Row label="Case Pack (pcs)" htmlFor="spec-case-pack">
          <NumberBox id="spec-case-pack" whole disabled={disabled} className="w-28" value={values.spec_case_pack} onChange={(v) => onChange('spec_case_pack', v)} />
        </Row>
        <Row label="Case Dimensions (in)" htmlFor="spec-case-0">
          <Dims id="spec-case" label="Case Dimensions" keys={['spec_case_length', 'spec_case_width', 'spec_case_height']}
            values={values} onChange={onChange} disabled={disabled} />
        </Row>
        <Row label="Shelf Life" htmlFor="spec-shelf-days">
          <div className="flex items-center gap-1.5">
            <NumberBox id="spec-shelf-days" whole disabled={disabled} className="w-20" value={values.shelf_life_days}
              onChange={(v) => onChange('shelf_life_days', v)} />
            <span className="text-data leading-4 text-muted-foreground">days</span>
            <Select disabled={disabled} value={values.shelf_life_storage ?? '__none'}
              onValueChange={(v) => onChange('shelf_life_storage', v === '__none' ? null : v)}>
              <SelectTrigger aria-label="Storage" className="w-44"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="__none">Storage…</SelectItem>
                {STORAGE.map((s) => <SelectItem key={s.value} value={s.value}>{s.label}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
        </Row>
        <Row label="Customer portal">
          <label className="flex h-10 cursor-pointer select-none items-center gap-2 text-nav">
            <Checkbox disabled={disabled} checked={values.spec_show_in_portal} onCheckedChange={(v) => onChange('spec_show_in_portal', v === true)} />
            Show spec sheet to customers
          </label>
        </Row>
      </div>

      <Dialog open={emailOpen} onOpenChange={(o) => !sending && setEmailOpen(o)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader><DialogTitle>Email spec sheet</DialogTitle></DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1">
              <Label htmlFor="spec-email-to" className={LABEL}>To *</Label>
              <Input id="spec-email-to" type="email" autoFocus value={emailTo} onChange={(e) => setEmailTo(e.target.value)} placeholder="name@company.com" />
            </div>
            <div className="space-y-1">
              <Label htmlFor="spec-email-note" className={LABEL}>Note</Label>
              <Textarea id="spec-email-note" rows={4} value={emailNote} onChange={(e) => setEmailNote(e.target.value)} placeholder="Optional message above the attachment" />
            </div>
            <p className="text-data leading-4 text-muted-foreground">Sent from your company with the PDF attached.</p>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setEmailOpen(false)} disabled={sending}>Cancel</Button>
            <Button type="button" onClick={() => void send()} disabled={sending || !emailTo.trim()}>{sending ? 'Sending…' : 'Send spec sheet'}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </fieldset>
  );
}
