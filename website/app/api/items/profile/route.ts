import { NextResponse } from 'next/server';
import { createClient, getSessionUser } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

const VALUESET_CODES = ['ITEMDOUGH', 'ITEMSHAPE', 'ITEMPACKING', 'ITEMPREPGROUP'] as const;
type LookupOption = { value: string; label: string };

function parseInteger(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const parsed = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(parsed) || !Number.isInteger(parsed)) return null;
  return parsed;
}

function parseNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function asString(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const text = String(value).trim();
  return text.length > 0 ? text : null;
}

function prepCodes(payload: Record<string, unknown>, prefix: 'allowed' | 'default' | 'required') {
  const raw = payload[`${prefix}_prep_options`];
  if (Array.isArray(raw)) {
    return raw
      .map((value) => String(value).trim().toUpperCase())
      .filter((value) => value.length > 0);
  }
  return [];
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const tenantId = parseInteger(url.searchParams.get('tenant_id'));
  if (tenantId === null) {
    return NextResponse.json({ error: 'Invalid or missing tenant_id' }, { status: 400 });
  }

  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const supabase = await createClient();
  const itemId = parseInteger(url.searchParams.get('item_id'));

  // ── Detail mode: single item requested ──────────────────────────────────
  if (itemId !== null) {
    const { data, error } = await supabase.rpc('fnd_items_profile_get', {
      p_tenant_id: tenantId,
      p_item_id: itemId,
    });
    if (error) return NextResponse.json({ error: error.message }, { status: 400 });
    const row = Array.isArray(data) ? (data[0] ?? null) : (data ?? null);
    return NextResponse.json({ data: row });
  }

  // ── List mode: slim list + valueset lookups + prep options ───────────────
  const inactiveOnly = url.searchParams.get('inactive_only') === 'true';

  // Every read goes through a database function: the item list, the lookup lists (Lookup Codes) and the item setup tables
  // (categories, units of measure, boxes; inactive ones are listed so an item keeps showing its own).
  const [
    { data: items, error: itemError },
    { data: lists, error: listError },
    { data: setup, error: setupError },
  ] = await Promise.all([
    supabase.rpc('fnd_items_profile_get', { p_tenant_id: tenantId, p_inactive_only: inactiveOnly }),
    supabase.rpc('fnd_valueset_values_get', { p_tenant_id: tenantId, p_codes: VALUESET_CODES }),
    supabase.rpc('inv_item_setup_get', { p_tenant_id: tenantId }),
  ]);
  if (itemError) return NextResponse.json({ error: `itemError: ${itemError.message}` }, { status: 400 });
  if (listError) return NextResponse.json({ error: `listError: ${listError.message}` }, { status: 400 });
  if (setupError) return NextResponse.json({ error: `setupError: ${setupError.message}` }, { status: 400 });

  type ListValue = { value: string; label: string; is_default: boolean };
  const values = (lists ?? {}) as Record<string, ListValue[]>;
  const pick = (code: string): LookupOption[] => (values[code] ?? []).map((v) => ({ value: v.value, label: v.label }));
  // Preparation options: the active items of the Prep Options category (value = the prep item id; backlog 23)
  type ListItem = { item_id: number; item_number: string; item_name: string; is_active: boolean; is_prep_option?: boolean; prep_group?: string | null };
  let activeItems = items;
  if (inactiveOnly) {
    const { data: active, error: activeError } = await supabase.rpc('fnd_items_profile_get', { p_tenant_id: tenantId, p_inactive_only: false });
    if (activeError) return NextResponse.json({ error: `itemError: ${activeError.message}` }, { status: 400 });
    activeItems = active;
  }
  const prepValues = ((activeItems ?? []) as ListItem[])
    .filter((i) => i.is_prep_option && i.is_active)
    .map((i) => ({ value: String(i.item_id), label: `${i.item_number} – ${i.item_name}`, group: i.prep_group ?? null }));

  type SetupRows = {
    categories: { category_code: string; category_name: string; is_active: boolean }[];
    uoms: { uom_code: string; uom_name: string; is_active: boolean; uom_category?: string }[];
    boxes: { box_id: number; box_name: string; box_code: string | null; is_active: boolean }[];
  };
  const s = (setup ?? { categories: [], uoms: [], boxes: [] }) as SetupRows;
  const mark = (label: string, active: boolean) => (active ? label : `${label} (inactive)`);
  const categories: LookupOption[] = s.categories.map((r) => ({ value: r.category_code, label: mark(r.category_name, r.is_active) }));
  const units: LookupOption[] = s.uoms.map((r) => ({ value: r.uom_code, label: mark(r.uom_name, r.is_active) }));
  // Weight Unit offers only the weight units (fnd_uom category WEIGHT: G, KG, OZ, LB)
  const weightUnits: LookupOption[] = s.uoms.filter((r) => r.uom_category === 'WEIGHT').map((r) => ({ value: r.uom_code, label: `${r.uom_code} – ${r.uom_name}` }));
  const boxRows = s.boxes.map((b) => ({ box_id: b.box_id, box_name: b.box_name, box_code: b.box_code, is_active: b.is_active }));

  return NextResponse.json({
    data: items ?? [],
    boxes: boxRows,
    prepValues,
    categories,
    doughTypes: pick('ITEMDOUGH'),
    shapes: pick('ITEMSHAPE'),
    packings: pick('ITEMPACKING'),
    prepGroups: pick('ITEMPREPGROUP'),
    units,
    weightUnits,
  });
}

export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return NextResponse.json({ error: 'Expected a JSON object' }, { status: 400 });
  }

  const payload = body as Record<string, unknown>;
  const tenantId = parseInteger(payload.tenant_id);
  if (tenantId === null) {
    return NextResponse.json({ error: 'Invalid tenant_id' }, { status: 400 });
  }

  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const itemNumber = asString(payload.item_number);
  const itemName = asString(payload.item_name);
  if (!itemNumber || !itemName) {
    return NextResponse.json({ error: 'Item No. and Item Description are required.' }, { status: 400 });
  }

  const allowedPrepOptions = prepCodes(payload, 'allowed');
  const defaultPrepOptions = prepCodes(payload, 'default').filter((code) => allowedPrepOptions.includes(code));
  const requiredPrepOptions = prepCodes(payload, 'required').filter((code) => allowedPrepOptions.includes(code));
  const itemId = parseInteger(payload.item_id);
  const supabase = await createClient();

  const { data, error } = await supabase.rpc('fnd_items_profile_save', {
    p_tenant_id:            tenantId,
    p_item_id:              itemId,
    p_item_number:          itemNumber,
    p_item_name:            itemName,
    p_item_description:     asString(payload.item_description),
    p_category:             asString(payload.category),
    p_unit_of_sale:         asString(payload.unit_of_sale) ?? 'PCS',
    p_item_weight:          parseNumber(payload.item_weight),
    p_weight_uom:           asString(payload.weight_uom),
    p_box_qty_per_box:      parseNumber(payload.box_qty_per_box),
    p_box_capacity_weight:  parseNumber(payload.box_capacity_weight),
    p_box_capacity_optimal: parseNumber(payload.box_capacity_optimal),
    p_sales_terms_apply:    payload.sales_terms_apply !== false,
    p_is_active:            payload.is_active !== false,
    p_allowed_prep_options: allowedPrepOptions,
    p_default_prep_options: defaultPrepOptions,
    p_required_prep_options: requiredPrepOptions,
    p_dough_type:           asString(payload.dough_type),
    p_shape:                asString(payload.shape),
    p_packing:              asString(payload.packing),
    p_machine_setting:      asString(payload.machine_setting),
    p_sheeter_setting:      asString(payload.sheeter_setting),
    p_weight_adjuster:      parseNumber(payload.weight_adjuster) ?? 0,
    p_scale_weight:         parseNumber(payload.scale_weight) ?? 0,
    p_scale_qty:            parseNumber(payload.scale_qty) ?? 0,
    p_item_type:            asString(payload.item_type) ?? 'BAKED',
    p_prep_group:           asString(payload.prep_group),
    p_box_id:               parseInteger(payload.box_id),
    // Specification Sheet fields (2026-11-30); the database checks and stores them
    p_spec: {
      spec_product_length:    parseNumber(payload.spec_product_length),
      spec_product_width:     parseNumber(payload.spec_product_width),
      spec_product_height:    parseNumber(payload.spec_product_height),
      spec_case_length:       parseNumber(payload.spec_case_length),
      spec_case_width:        parseNumber(payload.spec_case_width),
      spec_case_height:       parseNumber(payload.spec_case_height),
      spec_net_case_weight:   parseNumber(payload.spec_net_case_weight),
      spec_gross_case_weight: parseNumber(payload.spec_gross_case_weight),
      shelf_life_days:        parseInteger(payload.shelf_life_days),
      shelf_life_storage:     asString(payload.shelf_life_storage),
      spec_show_in_portal:    payload.spec_show_in_portal === true,
      spec_unit_weight:       parseNumber(payload.spec_unit_weight),
      spec_unit_weight_uom:   asString(payload.spec_unit_weight_uom),
      spec_case_pack:         parseInteger(payload.spec_case_pack),
    },
  });

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 400 });
  }

  const savedItemId = (data as { item_id?: number } | null)?.item_id;

  return NextResponse.json({
    data: {
      item_id: savedItemId,
      allowed_prep_options: allowedPrepOptions,
      default_prep_options: defaultPrepOptions,
      required_prep_options: requiredPrepOptions,
    },
  });
}
