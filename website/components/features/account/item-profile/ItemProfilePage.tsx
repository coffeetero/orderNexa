'use client';

import { useCallback, useEffect, useRef, useState, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { Plus, ChevronDown, ExternalLink, PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import { LookupListDrawer } from '@/components/features/admin/LookupListEditor';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog';
import { cn } from '@/lib/utils';
import { EntityComboBox } from '@/components/bps/EntityComboBox';
import { ItemPricebooksTab, type ItemPricebooksTabHandle } from './ItemPricebooksTab';
import { ItemNotesTab } from './ItemNotesTab';
import { ItemComponentsTab, type ItemComponentsTabHandle } from './ItemComponentsTab';
import { ItemPicture, ItemSpecSheetSection, type SpecFields, type SpecInfo } from './ItemSpecSheetSection';
import { ItemNutritionPanel } from './ItemNutritionPanel';
import type { PrepOption } from '@/lib/types';
import { useCurrentRecord, useNav, useNavGuard } from '@/components/layout/nav-context';
import { useDeepLinkId } from '@/lib/use-deep-link';
import { SIDEBAR_DIVIDER } from '@/lib/sidebar-styles';

interface ItemProfile {
  tenant_id: number;
  item_id: number | null;
  item_number: string;
  item_name: string;
  item_description: string | null;
  category: string | null;
  unit_of_sale: string;
  item_weight: number | null;
  weight_uom: string | null;
  /** The box the item is packed in (inv_boxes); null = none */
  box_id: number | null;
  box_qty_per_box: number | null;
  box_capacity_weight: number | null;
  box_capacity_optimal: number | null;
  sales_terms_apply: boolean;
  is_active: boolean;
  item_type: ItemType;
  allowed_prep_options: string[];
  default_prep_options: string[];
  required_prep_options: string[];
  dough_type: string | null;
  shape: string | null;
  prep_group: string;
  packing: string | null;
  machine_setting: string | null;
  sheeter_setting: string | null;
  weight_adjuster: number;
  scale_weight: number;
  scale_qty: number;
}

/** The Specification Sheet fields are part of the profile draft (saved with Save). */
type ItemProfileWithSpec = ItemProfile & SpecFields;

const PROD_DETAILS_KEY = 'bps.itemProfile.productionDetails';

/** The item list's Show filter (one choice). */
type ListFilter = 'ACTIVE' | 'INACTIVE' | 'ALL' | 'COMPOUND' | 'UNPRICED' | 'STALE' | 'PREP';

interface SlimItem {
  item_id: number;
  item_number: string;
  item_name: string;
  is_active: boolean;
  is_compound?: boolean;
  category?: string | null;
  is_priced?: boolean;
  is_stale?: boolean;
  is_prep_option?: boolean;
}

interface ItemProfilePageProps {
  tenantId?: number;
}

const EMPTY_ITEM: Omit<ItemProfileWithSpec, 'tenant_id'> = {
  item_id: null,
  item_number: '',
  item_name: '',
  item_description: '',
  category: '',
  unit_of_sale: 'PCS',
  item_weight: null,
  weight_uom: 'LB',
  box_id: null,
  box_qty_per_box: null,
  box_capacity_weight: null,
  box_capacity_optimal: null,
  sales_terms_apply: true,
  is_active: true,
  item_type: 'BAKED',
  allowed_prep_options: [],
  default_prep_options: [],
  required_prep_options: [],
  dough_type: '',
  shape: '',
  prep_group: '',
  packing: '',
  machine_setting: '',
  sheeter_setting: '',
  weight_adjuster: 0,
  scale_weight: 0,
  scale_qty: 0,
  spec_product_length: null,
  spec_product_width: null,
  spec_product_height: null,
  spec_case_length: null,
  spec_case_width: null,
  spec_case_height: null,
  spec_net_case_weight: null,
  spec_gross_case_weight: null,
  shelf_life_days: null,
  shelf_life_storage: null,
  spec_show_in_portal: false,
  spec_unit_weight: null,
  spec_unit_weight_uom: null,
  spec_case_pack: null,
};
const EMPTY_SPEC_INFO: SpecInfo = { has_image: false, image_updated_at: null, nutrition_status: null };
const numOrNull = (v: unknown) => (v == null ? null : Number(v));

type ItemType = 'BAKED' | 'COMPOUND' | 'PREP';
const ITEM_TYPES: { value: ItemType; label: string }[] = [
  { value: 'BAKED', label: 'Baked item' },
  { value: 'COMPOUND', label: 'Compound' },
  { value: 'PREP', label: 'Prep Option' },
];
// Item Type decides which tabs show (owner decision 2026-12-05)
const TABS_BY_TYPE: Record<ItemType, string[]> = {
  BAKED: ['profile', 'details', 'prep', 'nutrition', 'pricebooks', 'notes'],
  COMPOUND: ['profile', 'components', 'nutrition', 'pricebooks', 'notes'],  // prep options go on Compound Items later
  PREP: ['profile', 'pricebooks', 'notes'],
};

function emptyDraft(tenantId: number): ItemProfileWithSpec {
  return { ...EMPTY_ITEM, tenant_id: tenantId };
}

function normalizePrepCodes(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((v) => String(v).trim().toUpperCase())
    .filter((v) => v.length > 0);
}

function normalizeItem(raw: Record<string, unknown>, tenantId: number): ItemProfileWithSpec {
  return {
    ...EMPTY_ITEM,
    tenant_id: tenantId,
    item_id: typeof raw.item_id === 'number' ? raw.item_id : Number(raw.item_id),
    item_number: String(raw.item_number ?? ''),
    item_name: String(raw.item_name ?? ''),
    item_description: raw.item_description == null ? '' : String(raw.item_description),
    category: raw.category == null ? '' : String(raw.category),
    unit_of_sale: String(raw.unit_of_sale ?? 'PCS'),
    item_weight: raw.item_weight == null ? null : Number(raw.item_weight),
    weight_uom: raw.weight_uom == null ? null : String(raw.weight_uom),
    box_id: raw.box_id == null ? null : Number(raw.box_id),
    box_qty_per_box: raw.box_qty_per_box == null ? null : Number(raw.box_qty_per_box),
    box_capacity_weight: raw.box_capacity_weight == null ? null : Number(raw.box_capacity_weight),
    box_capacity_optimal: raw.box_capacity_optimal == null ? null : Number(raw.box_capacity_optimal),
    sales_terms_apply: raw.sales_terms_apply !== false,
    is_active: raw.is_active !== false,
    item_type: raw.item_type === 'COMPOUND' || raw.item_type === 'PREP' ? raw.item_type : 'BAKED',
    allowed_prep_options: normalizePrepCodes(raw.allowed_prep_options),
    default_prep_options: normalizePrepCodes(raw.default_prep_options),
    required_prep_options: normalizePrepCodes(raw.required_prep_options),
    dough_type: raw.dough_type == null ? '' : String(raw.dough_type),
    shape: raw.shape == null ? '' : String(raw.shape),
    prep_group: raw.prep_group == null ? '' : String(raw.prep_group),
    packing: raw.packing == null ? '' : String(raw.packing),
    machine_setting: raw.machine_setting == null ? '' : String(raw.machine_setting),
    sheeter_setting: raw.sheeter_setting == null ? '' : String(raw.sheeter_setting),
    weight_adjuster: raw.weight_adjuster == null ? 0 : Number(raw.weight_adjuster),
    scale_weight: raw.scale_weight == null ? 0 : Number(raw.scale_weight),
    scale_qty: raw.scale_qty == null ? 0 : Number(raw.scale_qty),
    spec_product_length: numOrNull(raw.spec_product_length),
    spec_product_width: numOrNull(raw.spec_product_width),
    spec_product_height: numOrNull(raw.spec_product_height),
    spec_case_length: numOrNull(raw.spec_case_length),
    spec_case_width: numOrNull(raw.spec_case_width),
    spec_case_height: numOrNull(raw.spec_case_height),
    spec_net_case_weight: numOrNull(raw.spec_net_case_weight),
    spec_gross_case_weight: numOrNull(raw.spec_gross_case_weight),
    shelf_life_days: numOrNull(raw.shelf_life_days),
    shelf_life_storage: raw.shelf_life_storage == null ? null : String(raw.shelf_life_storage),
    spec_show_in_portal: raw.spec_show_in_portal === true,
    spec_unit_weight: numOrNull(raw.spec_unit_weight),
    spec_unit_weight_uom: raw.spec_unit_weight_uom == null ? null : String(raw.spec_unit_weight_uom),
    spec_case_pack: numOrNull(raw.spec_case_pack),
  };
}


const TAB_TRIGGER =
  'relative z-0 -mb-px rounded-b-none rounded-t-lg border border-muted bg-muted/70 px-4 py-1.5 data-[state=active]:z-10 data-[state=active]:translate-y-[1px] data-[state=active]:border-border/60 data-[state=active]:border-b-transparent data-[state=active]:bg-card';

type PrepChoice = '' | 'OPTIONAL' | 'DEFAULT' | 'ALWAYS';
const PREP_CHOICES: { value: PrepChoice; label: string }[] = [
  { value: '', label: 'Not offered' },
  { value: 'OPTIONAL', label: 'Optional' },
  { value: 'DEFAULT', label: 'Default' },
  { value: 'ALWAYS', label: 'Always' },
];

/** One row per prep option: Not offered / Optional (customer may pick) / Default (pre-ticked) / Always (always on). */
function PrepOptionsGrid({
  options, groups, allowed, defaults, required, disabled, onChange,
}: {
  options: (PrepOption & { group?: string | null })[];
  groups: PrepOption[];
  allowed: string[];
  defaults: string[];
  required: string[];
  disabled: boolean;
  onChange: (allowed: string[], defaults: string[], required: string[]) => void;
}) {
  const choiceOf = (id: string): PrepChoice =>
    required.includes(id) ? 'ALWAYS' : defaults.includes(id) ? 'DEFAULT' : allowed.includes(id) ? 'OPTIONAL' : '';
  const setChoice = (id: string, choice: PrepChoice) => {
    // keep the saved order: rows already offered stay in place, a newly offered one goes last
    const nextAllowed = choice === '' ? allowed.filter((v) => v !== id) : allowed.includes(id) ? allowed : [...allowed, id];
    // one Default or Always per prep group: picking one turns the group's other Default / Always back to Optional
    const group = options.find((o) => o.value === id)?.group;
    const sameGroup = new Set(group ? options.filter((o) => o.group === group && o.value !== id).map((o) => o.value) : []);
    const without = (list: string[]) => list.filter((v) => v !== id && !(choice === 'DEFAULT' || choice === 'ALWAYS' ? sameGroup.has(v) : false));
    onChange(
      nextAllowed,
      choice === 'DEFAULT' ? [...without(defaults), id] : without(defaults),
      choice === 'ALWAYS' ? [...without(required), id] : without(required),
    );
  };

  return (
    <div className="max-w-xl overflow-x-auto rounded-md border">
      <table className="w-full text-data">
        <thead className="bg-muted/50 text-data leading-4">
          <tr><th className="px-3 py-2 text-left">Prep Option</th><th className="w-32 px-3 py-2">Group</th><th className="w-40 px-3 py-2">Choice</th></tr>
        </thead>
        <tbody>
          {options.map((o) => (
            <tr key={o.value} className="border-t hover:bg-muted/40">
              <td className="px-3">{o.label}</td>
              <td className="px-3 text-center">{groups.find((g) => g.value === o.group)?.label ?? o.group ?? ''}</td>
              <td className="px-3 py-0.5">
                <select
                  value={choiceOf(o.value)}
                  disabled={disabled}
                  aria-label={`Choice for ${o.label}`}
                  onChange={(e) => setChoice(o.value, e.target.value as PrepChoice)}
                  className="h-7 w-full rounded border border-input bg-background px-2 text-data text-foreground focus:outline-none focus:ring-1 focus:ring-primary disabled:opacity-50"
                >
                  {PREP_CHOICES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
                </select>
              </td>
            </tr>
          ))}
          {options.length === 0 && (
            <tr><td colSpan={3} className="px-3 py-4 text-muted-foreground">No prep options yet. Add items with Item Type Prep Option.</td></tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

export function ItemProfilePage({ tenantId }: ItemProfilePageProps) {
  const [items, setItems] = useState<SlimItem[]>([]);
  const [prepValues, setPrepValues] = useState<(PrepOption & { is_default?: boolean; group?: string | null })[]>([]);
  const [prepGroups, setPrepGroups] = useState<PrepOption[]>([]);
  const [prepGroupsOpen, setPrepGroupsOpen] = useState(false);   // Prep Options Group drawer
  const [categories, setCategories] = useState<PrepOption[]>([]);
  const [doughTypes, setDoughTypes] = useState<PrepOption[]>([]);
  const [shapes, setShapes] = useState<PrepOption[]>([]);
  const [packings, setPackings] = useState<PrepOption[]>([]);
  const [boxes, setBoxes] = useState<{ box_id: number; box_name: string; box_code: string | null; is_active: boolean }[]>([]);
  const [units, setUnits] = useState<PrepOption[]>([]);
  const [weightUnits, setWeightUnits] = useState<PrepOption[]>([]);
  const [selectedItemId, setSelectedItemId] = useState<number | null>(null);
  const [draft, setDraft] = useState<ItemProfileWithSpec>(() => emptyDraft(tenantId ?? 0));
  const [originalDraft, setOriginalDraft] = useState<ItemProfileWithSpec>(() => emptyDraft(tenantId ?? 0));
  const [specInfo, setSpecInfo] = useState<SpecInfo>(EMPTY_SPEC_INFO);
  const [isPricebooksDirty, setIsPricebooksDirty] = useState(false);
  const [isComponentsDirty, setIsComponentsDirty] = useState(false);
  const [tab, setTab] = useState('profile');
  const [pendingType, setPendingType] = useState<ItemType | null>(null);  // leaving Compound while it has components
  const [isLoading, setIsLoading] = useState(false);
  const [isDetailLoading, setIsDetailLoading] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [listOpen, setListOpen] = useState(true);
  const [listFilter, setListFilter] = useState<ListFilter>('ACTIVE');
  // Details tab: Production Details starts as the user last left it (this browser), open the first time.
  const [prodDetailsOpen, setProdDetailsOpen] = useState(() =>
    typeof window === 'undefined' || window.localStorage.getItem(PROD_DETAILS_KEY) !== 'closed');
  const toggleProdDetails = () => setProdDetailsOpen((open) => {
    window.localStorage.setItem(PROD_DETAILS_KEY, open ? 'closed' : 'open');
    return !open;
  });
  const [staleYears, setStaleYears] = useState(2);
  const [isCreatingNew, setIsCreatingNew] = useState(false);
  const loadedRef = useRef(false);
  const detailAbortRef = useRef<AbortController | null>(null);
  const pricebooksRef = useRef<ItemPricebooksTabHandle>(null);
  const componentsRef = useRef<ItemComponentsTabHandle>(null);

  // Fetches slim list + valueset lookups once on mount (and after save to refresh names).
  const loadItems = useCallback(async () => {
    if (!tenantId) return;
    setIsLoading(true);
    try {
      const response = await fetch(`/api/items/profile?tenant_id=${tenantId}&inactive_only=false`);
      const json = (await response.json()) as {
        data?: SlimItem[];
        prepValues?: (PrepOption & { is_default?: boolean; group?: string | null })[];
        categories?: PrepOption[];
        doughTypes?: PrepOption[];
        shapes?: PrepOption[];
        packings?: PrepOption[];
        prepGroups?: PrepOption[];
        boxes?: { box_id: number; box_name: string; box_code: string | null; is_active: boolean }[];
        units?: PrepOption[];
        weightUnits?: PrepOption[];
        error?: string;
      };
      if (!response.ok || json.error) {
        toast.error(json.error ?? 'Could not load items.', { duration: Infinity });
        return;
      }
      setItems(Array.isArray(json.data) ? json.data : []);
      setPrepValues(Array.isArray(json.prepValues) ? json.prepValues : []);
      setCategories(Array.isArray(json.categories) ? json.categories : []);
      setDoughTypes(Array.isArray(json.doughTypes) ? json.doughTypes : []);
      setShapes(Array.isArray(json.shapes) ? json.shapes : []);
      setPackings(Array.isArray(json.packings) ? json.packings : []);
      setPrepGroups(Array.isArray(json.prepGroups) ? json.prepGroups : []);
      setBoxes(Array.isArray(json.boxes) ? json.boxes : []);
      setUnits(Array.isArray(json.units) ? json.units : []);
      setWeightUnits(Array.isArray(json.weightUnits) ? json.weightUnits : []);
    } catch {
      toast.error('Could not load items. Reload the page to try again.', { duration: Infinity });
    } finally {
      setIsLoading(false);
    }
  }, [tenantId]);

  // Fetches full detail for a single item. Cancels any in-flight request.
  const loadItemDetail = useCallback(async (itemId: number) => {
    if (!tenantId) return;
    detailAbortRef.current?.abort();
    const controller = new AbortController();
    detailAbortRef.current = controller;
    setIsDetailLoading(true);
    try {
      const response = await fetch(
        `/api/items/profile?tenant_id=${tenantId}&item_id=${itemId}`,
        { signal: controller.signal },
      );
      const json = (await response.json()) as { data?: Record<string, unknown> | null; error?: string };
      if (!response.ok || json.error) {
        toast.error(json.error ?? 'Could not load item detail.', { duration: Infinity });
        return;
      }
      if (json.data && typeof json.data === 'object') {
        const normalized = normalizeItem(json.data, tenantId);
        setDraft(normalized);
        setOriginalDraft(normalized);
        setSpecInfo({
          has_image: json.data.has_image === true,
          image_updated_at: json.data.image_updated_at == null ? null : String(json.data.image_updated_at),
          nutrition_status: json.data.nutrition_status == null ? null : String(json.data.nutrition_status),
        });
        setSelectedItemId(itemId);
      }
    } catch (err) {
      if ((err as Error).name !== 'AbortError') toast.error('Could not load item detail.', { duration: Infinity });
    } finally {
      if (!controller.signal.aborted) setIsDetailLoading(false);
    }
  }, [tenantId]);

  useEffect(() => {
    if (loadedRef.current) return;
    loadedRef.current = true;
    void loadItems();
    if (tenantId) {
      fetch(`/api/admin/pricing-settings?tenant_id=${tenantId}`)
        .then((r) => r.json() as Promise<{ data?: { pricebook_unused_years: number } }>)
        .then((j) => { if (j.data?.pricebook_unused_years) setStaleYears(j.data.pricebook_unused_years); })
        .catch(() => {});
    }
  }, [loadItems, tenantId]);

  const isFormDisabled = !isCreatingNew && selectedItemId === null && draft.item_id === null;

  // Profile is dirty when creating new, or when the draft differs from what was last loaded/saved.
  const isProfileDirty = useMemo(
    () => isCreatingNew || JSON.stringify(draft) !== JSON.stringify(originalDraft),
    [draft, originalDraft, isCreatingNew],
  );
  const isAnythingDirty = isProfileDirty || isPricebooksDirty || isComponentsDirty;


  // Sidebar / breadcrumb integration: the open item, unsaved-changes guard, and ?item=ID deep links.
  const navLabel = [originalDraft.item_number, originalDraft.item_name].filter(Boolean).join(' · ');
  useCurrentRecord(
    selectedItemId !== null && originalDraft.item_id === selectedItemId && navLabel
      ? { type: 'item', key: String(selectedItemId), label: navLabel }
      : null,
  );
  useNavGuard(isAnythingDirty);
  const { sidebarSlot } = useNav(); // docked sidebar: the item list lives there (hidden while the sidebar is closed)
  useDeepLinkId('item', items.length > 0, (id) => {
    setIsCreatingNew(false);
    void loadItemDetail(id);
  });

  const isCompound = draft.item_type === 'COMPOUND';
  const showsTab = (t: string) => TABS_BY_TYPE[draft.item_type].includes(t);
  const changeItemType = (next: ItemType) => {
    if (isCompound && next !== 'COMPOUND' && (componentsRef.current?.count() ?? 0) > 0) { setPendingType(next); return; }
    set('item_type', next);
  };

  const set = <K extends keyof ItemProfileWithSpec>(field: K, value: ItemProfileWithSpec[K]) =>
    setDraft((prev) => ({ ...prev, [field]: value }));

  const resetAll = useCallback(() => {
    setDraft(originalDraft);
    setIsCreatingNew(false);
    pricebooksRef.current?.reset();
    componentsRef.current?.reset();
  }, [originalDraft]);

  const selectItem = (item: SlimItem | null) => {
    if (!item) {
      const empty = emptyDraft(tenantId ?? 0);
      setSelectedItemId(null);
      setDraft(empty);
      setOriginalDraft(empty);
      setSpecInfo(EMPTY_SPEC_INFO);
      setIsCreatingNew(false);
      return;
    }
    void loadItemDetail(item.item_id);
    setIsCreatingNew(false);
  };

  const startNewItem = () => {
    detailAbortRef.current?.abort();
    // a new item starts with the preparation options marked is_default allowed (prep option items carry none: none allowed)
    const empty = { ...emptyDraft(tenantId ?? 0), allowed_prep_options: prepValues.filter((p) => p.is_default).map((p) => p.value) };
    setSelectedItemId(null);
    setDraft(empty);
    setOriginalDraft(empty);
    setSpecInfo(EMPTY_SPEC_INFO);
    setIsCreatingNew(true);
  };

  // The item search lists the items the checkboxes allow, plus the open item.
  // Inactive and All show by status; the other choices show active items only.
  const searchItems = useMemo(() => items.filter((it) => it.item_id === selectedItemId || (
    listFilter === 'ALL' ? true
      : listFilter === 'INACTIVE' ? !it.is_active
      : it.is_active && (listFilter === 'ACTIVE' || (listFilter === 'COMPOUND' && !!it.is_compound)
        || (listFilter === 'UNPRICED' && it.is_priced === false) || (listFilter === 'STALE' && !!it.is_stale)
        || (listFilter === 'PREP' && !!it.is_prep_option))
  )), [items, selectedItemId, listFilter]);

  // Changing a filter closes the open item, unless it has unsaved changes.
  const filterChanged = () => { if (!isAnythingDirty) selectItem(null); };

  const saveAll = async () => {
    if (!tenantId) return;
    setIsSaving(true);
    try {
      // A saved compound item must keep at least one component (a brand-new one gets its components after its first save).
      if (isCompound && selectedItemId !== null && (componentsRef.current?.count() ?? 0) === 0) {
        toast.error('A compound item needs at least one component. Add components on the Compound Items tab, or change its Item Type.');
        setTab('components');
        return;
      }

      // ── 0. Leaving Compound: the components must go first ─────────────
      if (!isCompound && isComponentsDirty) {
        const ok = await componentsRef.current?.save();
        if (!ok) return;
      }

      // ── 1. Save profile (if dirty or creating) ────────────────────────
      let savedId: number | null | undefined = draft.item_id;
      if (isProfileDirty) {
        const response = await fetch('/api/items/profile', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...draft, tenant_id: tenantId }),
        });
        const json = (await response.json()) as { data?: { item_id?: number }; error?: string };
        if (!response.ok || json.error) {
          toast.error(json.error ?? 'Could not save item.', { duration: Infinity });
          return;
        }
        savedId = json.data?.item_id ?? draft.item_id;
        setIsCreatingNew(false);
        await loadItems();
        if (savedId) await loadItemDetail(savedId);
      }

      // ── 2. Save pricebooks (if dirty) ─────────────────────────────────
      if (isPricebooksDirty) {
        const ok = await pricebooksRef.current?.save();
        if (!ok) {
          // Error already toasted by the tab; profile may have saved — inform user.
          if (isProfileDirty) toast.error('Profile saved, but prices could not be saved.', { duration: Infinity });
          return;
        }
      }

      // ── 3. Save components (if dirty) ─────────────────────────────────
      if (isComponentsDirty && isCompound) {
        const ok = await componentsRef.current?.save();
        if (!ok) {
          if (isProfileDirty) toast.error('Profile saved, but components could not be saved.', { duration: Infinity });
          return;
        }
      }

      if (isCompound && selectedItemId === null) {
        setTab('components');
        toast.success('Saved. Add its components on this tab.');
      } else {
        toast.success('Saved.');
      }
    } finally {
      setIsSaving(false);
    }
  };

  // Box and Qty / Box show on Details (baked) and on Compound Items (compound)
  const boxField = (
                        <div className="space-y-1">
                          <Label className="text-data leading-4 font-semibold text-muted-foreground">Box</Label>
                          <Select disabled={isFormDisabled} value={draft.box_id == null ? '__none' : String(draft.box_id)}
                            onValueChange={(v) => set('box_id', v === '__none' ? null : Number(v))}>
                            <SelectTrigger><SelectValue /></SelectTrigger>
                            <SelectContent>
                              <SelectItem value="__none">None</SelectItem>
                              {boxes.filter((b) => b.is_active || b.box_id === draft.box_id).map((b) => (
                                <SelectItem key={b.box_id} value={String(b.box_id)}>{b.box_name}{b.is_active ? '' : ' (inactive)'}</SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </div>
  );
  const qtyPerBoxField = (
                        <div className="space-y-1">
                          <Label className="text-data leading-4 font-semibold text-muted-foreground">Qty / Box</Label>
                          <Input disabled={isFormDisabled} type="number" value={draft.box_qty_per_box ?? ''} onChange={(e) => set('box_qty_per_box', e.target.value === '' ? null : Number(e.target.value))} placeholder="0" />
                        </div>
  );

  if (!tenantId) {
    return <div className="p-4 text-nav text-muted-foreground">Company context is unavailable.</div>;
  }

  const formTitle = draft.item_number || draft.item_name
    ? `${draft.item_number || 'New'} — ${draft.item_name || 'Item'}`
    : 'Item Form';

  const selectedLabel = selectedItemId ? formTitle : 'No item selected';

  // Item list: New, the Show filter and the Enter Orders item search with its list kept open (owner request 2026-12-01).
  const listBody = (
    <>
      <div className={cn('space-y-2', sidebarSlot ? 'px-2 pb-2' : 'border-b p-3')}>
        {/* In the sidebar the breadcrumb already names the page, so only New sits on top. */}
        <div className={cn('flex items-center justify-between gap-2', sidebarSlot ? 'mb-4' : '-mx-3 border-b px-3 pb-3')}>
          <h1 className={cn('text-title font-semibold', sidebarSlot && 'sr-only')}>Items</h1>
          <Button type="button" size="sm" className={cn('gap-1', sidebarSlot && '-order-1')} onClick={startNewItem} disabled={isLoading || isDetailLoading}><Plus className="h-4 w-4" />New</Button>
        </div>
        <select aria-label="Show" className="h-9 w-full rounded-md border border-input bg-background px-2 text-data" value={listFilter} onChange={(e) => { setListFilter(e.target.value as ListFilter); filterChanged(); }}>
          <option value="ACTIVE">Active</option>
          <option value="INACTIVE">Inactive</option>
          <option value="ALL">All</option>
          <option value="COMPOUND">Compound</option>
          <option value="UNPRICED">Unpriced</option>
          <option value="STALE">Stale ({staleYears} {staleYears === 1 ? 'Year' : 'Years'})</option>
          <option value="PREP">Prep Options</option>
        </select>
      </div>
      <div className={cn('flex min-h-0 flex-col', sidebarSlot ? 'flex-1 px-2 pb-2' : 'h-[70vh] p-3 pt-0')}>
        <EntityComboBox<SlimItem>
          items={searchItems}
          value={selectedItemId}
          onChange={(item) => { if (item && item.item_id !== selectedItemId) selectItem(item); }}
          getId={(item) => item.item_id}
          getLabel={(item) => `${item.item_number} ${item.item_name}`}
          getSearchText={(item) => `${item.item_number} ${item.item_name} ${item.category ?? ''}`}
          getItemLabelClassName={(item) => (item.is_active ? undefined : 'text-muted-foreground')}
          getItemTrailing={(item) => [item.is_compound && 'Compound', !item.is_active && 'Inactive'].filter(Boolean).join(' · ') || undefined}
          getParentId={() => null}
          getSortKey={(item) => item.item_number}
          placeholder="Search items…"
          loading={isLoading}
          emptyText="No items found."
          clearable
          alwaysOpen
          listStaysOpen
          clearSearchOnFocus
          contentClassName="[&_[role=option]_span]:text-data"
          triggerClassName="[&_input]:text-data"
        />
      </div>
    </>
  );

  // The list toggle (below 1280px) and Cancel / Save share the tabs row (owner request 2026-12-01).
  const listToggle = !sidebarSlot && (
    <Button type="button" variant="outline" size="sm" className="mb-1" onClick={() => setListOpen((o) => !o)} aria-label={listOpen ? 'Hide item list' : 'Show item list'}>
      {listOpen ? <PanelLeftClose className="h-4 w-4" /> : <PanelLeftOpen className="h-4 w-4" />}
    </Button>
  );
  const actionButtons = (
    <div className="mb-1 ml-auto flex items-center gap-2">
      {!listOpen && !sidebarSlot && (
        <Button type="button" variant="outline" size="sm" onClick={startNewItem} disabled={isLoading || isDetailLoading}>
          <Plus className="mr-1 h-3.5 w-3.5" />
          Item
        </Button>
      )}
      <Button type="button" variant="outline" size="sm" onClick={resetAll} disabled={isSaving || isDetailLoading || !isAnythingDirty}>
        Cancel
      </Button>
      <Button type="button" size="sm" onClick={saveAll} disabled={isSaving || isDetailLoading || isFormDisabled || !isAnythingDirty}>
        {isSaving ? 'Saving…' : isDetailLoading ? 'Loading…' : 'Save'}
      </Button>
    </div>
  );

  return (
    <div className="space-y-6">
      <div className="flex min-h-0 flex-1 flex-col gap-4">

        <div className={cn('grid items-start gap-4', listOpen && !sidebarSlot && 'lg:grid-cols-[18rem_1fr]')}>

        {/* ── Item list (in the docked sidebar when there is one) ───────── */}
        {sidebarSlot
          ? createPortal(<section aria-label="Item list" className={cn('flex min-h-0 flex-1 flex-col', SIDEBAR_DIVIDER)}>
            {listBody}
            </section>, sidebarSlot)
          : listOpen && (
          <Card><CardContent className="space-y-2 p-0">
            {listBody}
          </CardContent></Card>
        )}

        <div className="flex min-w-0 flex-col gap-4">
        {/* ── Tabs ────────────────────────────────────────────────────── */}
        {isFormDisabled ? (
          <>
          <div className="flex items-end gap-2 pt-1">{listToggle}{actionButtons}</div>
          <Card><CardContent className="flex min-h-[40vh] items-center justify-center p-6 text-center text-nav text-muted-foreground">
            Select an item or create a new one.
          </CardContent></Card>
          </>
        ) : (
        <Tabs value={showsTab(tab) ? tab : 'profile'} onValueChange={setTab} className="space-y-0">
          <div className="sticky top-0 z-10 flex items-end gap-2 bg-background pt-1">
          {listToggle}
          <TabsList className="relative z-0 h-auto w-fit justify-start gap-0.5 rounded-none bg-transparent p-0">
            <TabsTrigger value="profile" className={TAB_TRIGGER}>Profile</TabsTrigger>
            {showsTab('details') && <TabsTrigger value="details" className={TAB_TRIGGER}>Details</TabsTrigger>}
            {showsTab('prep') && <TabsTrigger value="prep" className={TAB_TRIGGER}>Prep Options</TabsTrigger>}
            {showsTab('components') && <TabsTrigger value="components" className={TAB_TRIGGER}>Compound Items</TabsTrigger>}
            {showsTab('nutrition') && <TabsTrigger value="nutrition" className={TAB_TRIGGER}>Nutrition Facts</TabsTrigger>}
            <TabsTrigger value="pricebooks" className={TAB_TRIGGER}>Pricebooks</TabsTrigger>
            <TabsTrigger value="notes" className={TAB_TRIGGER}>Notes</TabsTrigger>
          </TabsList>
          {actionButtons}
          </div>

          <Card className="rounded-b-lg border border-border/60 border-t-0">
            <CardContent className="pt-4">

              {/* ── Profile Tab ─────────────────────────────────────── */}
              <TabsContent value="profile">
                {/* item picture upper left (owner request 2026-11-30), the profile fields beside it */}
                <div className="grid gap-4 md:grid-cols-[180px_minmax(0,1fr)]">
                {tenantId && (
                  <ItemPicture tenantId={tenantId} itemId={isCreatingNew ? null : draft.item_id} info={specInfo}
                    onInfoChange={setSpecInfo} disabled={isFormDisabled} />
                )}
                <div className="min-w-0 space-y-9">

                {/* Item Description */}
                <fieldset className="rounded-lg border border-border/60 bg-muted/20 p-4">
                  <legend className="m-0 px-1 text-data leading-4 font-semibold text-muted-foreground">Item Description</legend>
                  <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 -mt-2">
                    <div className="space-y-1">
                      <Label className="text-data leading-4 font-semibold text-muted-foreground">Item Number</Label>
                      <Input disabled={isFormDisabled} value={draft.item_number} onChange={(e) => set('item_number', e.target.value)} placeholder="SKU or item code" />
                    </div>
                    <div className="space-y-1">
                      <Label className="text-data leading-4 font-semibold text-muted-foreground">Item Name</Label>
                      <Input disabled={isFormDisabled} value={draft.item_name} onChange={(e) => set('item_name', e.target.value)} placeholder="Item name" />
                    </div>
                    <div className="flex items-end gap-6 pb-1">
                      <label className="flex items-center gap-2 text-nav cursor-pointer select-none">
                        <Checkbox
                          disabled={isFormDisabled}
                          checked={draft.is_active}
                          onCheckedChange={(v) => set('is_active', v === true)}
                        />
                        Active
                      </label>
                    </div>
                  </div>
                </fieldset>

                {/* Classification */}
                <fieldset className="rounded-lg border border-border/60 bg-muted/20 p-4">
                  <legend className="m-0 px-1 text-data leading-4 font-semibold text-muted-foreground">Classification</legend>
                  <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4 -mt-2">
                    <div className="space-y-1">
                      <Label className="text-data leading-4 font-semibold text-muted-foreground">Item Type</Label>
                      <Select disabled={isFormDisabled} value={draft.item_type} onValueChange={(v) => changeItemType(v as ItemType)}>
                        <SelectTrigger><SelectValue /></SelectTrigger>
                        <SelectContent>{ITEM_TYPES.map((t) => <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>)}</SelectContent>
                      </Select>
                    </div>
                    {draft.item_type === 'PREP' && (
                      <div className="space-y-1">
                        <div className="flex items-center gap-1">
                          <Label className="text-data leading-4 font-semibold text-muted-foreground">Prep Group</Label>
                          <button type="button" onClick={() => setPrepGroupsOpen(true)} title="Set up prep groups" aria-label="Set up prep groups"
                            className="text-muted-foreground hover:text-foreground"><ExternalLink className="h-3 w-3" /></button>
                        </div>
                        <Select disabled={isFormDisabled} value={draft.prep_group || '__none'} onValueChange={(v) => set('prep_group', v === '__none' ? '' : v)}>
                          <SelectTrigger><SelectValue /></SelectTrigger>
                          <SelectContent>
                            <SelectItem value="__none">None</SelectItem>
                            {prepGroups.map((g) => <SelectItem key={g.value} value={g.value}>{g.label}</SelectItem>)}
                          </SelectContent>
                        </Select>
                      </div>
                    )}
                    <div className="space-y-1">
                      <Label className="text-data leading-4 font-semibold text-muted-foreground">Unit of Sale</Label>
                      <Select disabled={isFormDisabled} value={draft.unit_of_sale || 'PCS'} onValueChange={(v) => set('unit_of_sale', v)}>
                        <SelectTrigger><SelectValue /></SelectTrigger>
                        <SelectContent>{(units.length ? units : [{ value: 'PCS', label: 'Pcs' }]).map((u) => <SelectItem key={u.value} value={u.value}>{u.label}</SelectItem>)}</SelectContent>
                      </Select>
                    </div>
                  </div>
                </fieldset>

                </div>
                </div>
              </TabsContent>

              {/* ── Details Tab ─────────────────────────────────────── */}
              <TabsContent value="details" className="space-y-9">

                {/* Classification (moved from Profile 2026-12-05: baked items only) */}
                <fieldset className="rounded-lg border border-border/60 bg-muted/20 p-4">
                  <legend className="m-0 px-1 text-data leading-4 font-semibold text-muted-foreground">Classification</legend>
                  <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4 -mt-2">
                    <div className="space-y-1">
                      <Label className="text-data leading-4 font-semibold text-muted-foreground">Category *</Label>
                      <Select disabled={isFormDisabled} value={draft.category || ''} onValueChange={(v) => set('category', v)}>
                        <SelectTrigger><SelectValue placeholder="Select…" /></SelectTrigger>
                        <SelectContent>{categories.map((c) => <SelectItem key={c.value} value={c.value}>{c.label}</SelectItem>)}</SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-1">
                      <Label className="text-data leading-4 font-semibold text-muted-foreground">Dough Type</Label>
                      <Select disabled={isFormDisabled} value={draft.dough_type || ''} onValueChange={(v) => set('dough_type', v)}>
                        <SelectTrigger><SelectValue placeholder="Select…" /></SelectTrigger>
                        <SelectContent>{doughTypes.map((d) => <SelectItem key={d.value} value={d.value}>{d.label}</SelectItem>)}</SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-1">
                      <Label className="text-data leading-4 font-semibold text-muted-foreground">Shape</Label>
                      <Select disabled={isFormDisabled} value={draft.shape || ''} onValueChange={(v) => set('shape', v)}>
                        <SelectTrigger><SelectValue placeholder="Select…" /></SelectTrigger>
                        <SelectContent>{shapes.map((s) => <SelectItem key={s.value} value={s.value}>{s.label}</SelectItem>)}</SelectContent>
                      </Select>
                    </div>
                  </div>
                </fieldset>

                {/* Production Details: Preparation, Dimensions and Production in one section that folds (owner request 2026-12-01) */}
                <section className="rounded-lg border border-border/60 bg-muted/20">
                  <button type="button" onClick={toggleProdDetails} aria-expanded={prodDetailsOpen}
                    className="flex w-full items-center gap-1.5 px-4 py-2 text-left text-nav font-semibold">
                    <ChevronDown className={cn('h-4 w-4 shrink-0 text-muted-foreground transition-transform', !prodDetailsOpen && '-rotate-90')} />
                    Production Details
                  </button>
                  {prodDetailsOpen && (
                  <div className="space-y-5 px-4 pb-4">
                    <div>
                      <h4 className="mb-2 text-data leading-4 font-semibold text-muted-foreground">Sales</h4>
                      <div className="grid gap-4 sm:grid-cols-3">
                        <div className="flex items-center gap-2">
                          <Checkbox id="sales-terms" disabled={isFormDisabled} checked={draft.sales_terms_apply} onCheckedChange={(v) => set('sales_terms_apply', Boolean(v))} />
                          <label htmlFor="sales-terms" className="text-nav cursor-pointer">Eligible for discount</label>
                        </div>
                      </div>
                    </div>
                    <div>
                      <h4 className="mb-2 text-data leading-4 font-semibold text-muted-foreground">Dimensions</h4>
                      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-6">
                        <div className="space-y-1">
                          <Label className="text-data leading-4 font-semibold text-muted-foreground">Weight</Label>
                          <Input disabled={isFormDisabled} type="number" value={draft.item_weight ?? ''} onChange={(e) => set('item_weight', e.target.value === '' ? null : Number(e.target.value))} placeholder="0" />
                        </div>
                        <div className="space-y-1">
                          <Label className="text-data leading-4 font-semibold text-muted-foreground">Weight Unit</Label>
                          <Select disabled={isFormDisabled} value={draft.weight_uom || '__none'} onValueChange={(v) => set('weight_uom', v === '__none' ? null : v)}>
                            <SelectTrigger><SelectValue /></SelectTrigger>
                            <SelectContent>
                              <SelectItem value="__none">None</SelectItem>
                              {weightUnits.map((u) => <SelectItem key={u.value} value={u.value}>{u.label}</SelectItem>)}
                            </SelectContent>
                          </Select>
                        </div>
                        {boxField}
                        {qtyPerBoxField}
                        <div className="space-y-1">
                          <Label className="text-data leading-4 font-semibold text-muted-foreground">Box Wt. Cap.</Label>
                          <Input disabled={isFormDisabled} type="number" value={draft.box_capacity_weight ?? ''} onChange={(e) => set('box_capacity_weight', e.target.value === '' ? null : Number(e.target.value))} placeholder="0" />
                        </div>
                        <div className="space-y-1">
                          <Label className="text-data leading-4 font-semibold text-muted-foreground">Box Opt. Cap.</Label>
                          <Input disabled={isFormDisabled} type="number" value={draft.box_capacity_optimal ?? ''} onChange={(e) => set('box_capacity_optimal', e.target.value === '' ? null : Number(e.target.value))} placeholder="0" />
                        </div>
                      </div>
                    </div>
                    <div>
                      <h4 className="mb-2 text-data leading-4 font-semibold text-muted-foreground">Production</h4>
                      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                        <div className="space-y-1">
                          <Label className="text-data leading-4 font-semibold text-muted-foreground">Packing</Label>
                          <Select disabled={isFormDisabled} value={draft.packing || ''} onValueChange={(v) => set('packing', v)}>
                            <SelectTrigger><SelectValue placeholder="Select…" /></SelectTrigger>
                            <SelectContent>{packings.map((p) => <SelectItem key={p.value} value={p.value}>{p.label}</SelectItem>)}</SelectContent>
                          </Select>
                        </div>
                        <div className="space-y-1">
                          <Label className="text-data leading-4 font-semibold text-muted-foreground">Machine Setting</Label>
                          <Input disabled={isFormDisabled} value={draft.machine_setting ?? ''} onChange={(e) => set('machine_setting', e.target.value)} placeholder="Code" />
                        </div>
                        <div className="space-y-1">
                          <Label className="text-data leading-4 font-semibold text-muted-foreground">Sheeter Setting</Label>
                          <Input disabled={isFormDisabled} value={draft.sheeter_setting ?? ''} onChange={(e) => set('sheeter_setting', e.target.value)} placeholder="Code" />
                        </div>
                        <div className="space-y-1">
                          <Label className="text-data leading-4 font-semibold text-muted-foreground">Weight Adjuster</Label>
                          <Input disabled={isFormDisabled} type="number" value={draft.weight_adjuster ?? 0} onChange={(e) => set('weight_adjuster', Number(e.target.value || 0))} placeholder="0" />
                        </div>
                        <div className="space-y-1">
                          <Label className="text-data leading-4 font-semibold text-muted-foreground">Scale Weight</Label>
                          <Input disabled={isFormDisabled} type="number" value={draft.scale_weight ?? 0} onChange={(e) => set('scale_weight', Number(e.target.value || 0))} placeholder="0" />
                        </div>
                        <div className="space-y-1">
                          <Label className="text-data leading-4 font-semibold text-muted-foreground">Scale Quantity</Label>
                          <Input disabled={isFormDisabled} type="number" value={draft.scale_qty ?? 0} onChange={(e) => set('scale_qty', Number(e.target.value || 0))} placeholder="0" />
                        </div>
                      </div>
                    </div>
                  </div>
                  )}
                </section>

                {/* Specification Sheet (2026-11-30) */}
                {tenantId && (
                  <ItemSpecSheetSection
                    tenantId={tenantId}
                    itemId={isCreatingNew ? null : draft.item_id}
                    itemNumber={draft.item_number}
                    values={draft}
                    onChange={(field, value) => set(field, value as ItemProfileWithSpec[typeof field])}
                    weightUnits={weightUnits}
                    info={specInfo}
                    disabled={isFormDisabled}
                    dirty={isAnythingDirty}
                  />
                )}

              </TabsContent>

              {/* ── Prep Options Tab (owner request 2026-12-05): every prep option and its Choice for this item ── */}
              <TabsContent value="prep">
                <PrepOptionsGrid
                  options={prepValues}
                  groups={prepGroups}
                  allowed={draft.allowed_prep_options}
                  defaults={draft.default_prep_options}
                  required={draft.required_prep_options}
                  disabled={isFormDisabled}
                  onChange={(allowed, defaults, required) => setDraft((d) => ({
                    ...d, allowed_prep_options: allowed, default_prep_options: defaults, required_prep_options: required,
                  }))}
                />
              </TabsContent>

              {/* ── Nutrition Facts Tab (own tab 2026-12-05; read-only, edited in Nutrition Labels) ── */}
              <TabsContent value="nutrition">
                {tenantId && <ItemNutritionPanel tenantId={tenantId} itemId={isCreatingNew ? null : draft.item_id} />}
              </TabsContent>

              {/* ── Components Tab ──────────────────────────────────── */}
              <TabsContent value="components" forceMount className="data-[state=inactive]:hidden space-y-4">
                {/* the fields a compound item needs from Details, which compound items don't have (2026-12-05) */}
                <fieldset className="rounded-lg border border-border/60 bg-muted/20 p-4">
                  <legend className="m-0 px-1 text-data leading-4 font-semibold text-muted-foreground">Compound Item</legend>
                  <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4 -mt-2">
                    <div className="space-y-1">
                      <Label className="text-data leading-4 font-semibold text-muted-foreground">Category *</Label>
                      <Select disabled={isFormDisabled} value={draft.category || ''} onValueChange={(v) => set('category', v)}>
                        <SelectTrigger><SelectValue placeholder="Select…" /></SelectTrigger>
                        <SelectContent>{categories.map((c) => <SelectItem key={c.value} value={c.value}>{c.label}</SelectItem>)}</SelectContent>
                      </Select>
                    </div>
                    {boxField}
                    {qtyPerBoxField}
                    <div className="flex items-end gap-2 pb-2">
                      <Checkbox id="sales-terms-compound" disabled={isFormDisabled} checked={draft.sales_terms_apply} onCheckedChange={(v) => set('sales_terms_apply', Boolean(v))} />
                      <label htmlFor="sales-terms-compound" className="text-nav cursor-pointer">Eligible for discount</label>
                    </div>
                  </div>
                </fieldset>
                <ItemComponentsTab
                  ref={componentsRef}
                  tenantId={tenantId}
                  itemId={selectedItemId}
                  candidates={items}
                  disabled={isFormDisabled}
                  onDirtyChange={setIsComponentsDirty}
                />
              </TabsContent>

              {/* ── Pricebooks Tab ──────────────────────────────────── */}
              <TabsContent value="pricebooks" forceMount className="data-[state=inactive]:hidden">
                <ItemPricebooksTab
                  ref={pricebooksRef}
                  tenantId={tenantId}
                  itemId={selectedItemId}
                  onDirtyChange={setIsPricebooksDirty}
                />
              </TabsContent>

              {/* ── Notes Tab ───────────────────────────────────────── */}
              <TabsContent value="notes" forceMount className="data-[state=inactive]:hidden">
                <ItemNotesTab tenantId={tenantId} itemId={selectedItemId} />
              </TabsContent>

            </CardContent>
          </Card>
        </Tabs>
        )}
        </div>

        {tenantId && (
          <LookupListDrawer tenantId={tenantId} code="ITEMPREPGROUP" open={prepGroupsOpen} onOpenChange={setPrepGroupsOpen}
            onSaved={() => void loadItems()} />
        )}

        <AlertDialog open={pendingType !== null} onOpenChange={(open) => { if (!open) setPendingType(null); }}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Remove the components first</AlertDialogTitle>
              <AlertDialogDescription>
                This item has {componentsRef.current?.count() ?? 0} component(s). A compound item can&apos;t change its Item Type while it has components.
                Remove them and change the Item Type? Nothing is deleted until you Save.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Keep compound</AlertDialogCancel>
              <AlertDialogAction onClick={() => { componentsRef.current?.clear(); if (pendingType) set('item_type', pendingType); setPendingType(null); }}>Remove components</AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
        </div>
      </div>
    </div>
  );
}
