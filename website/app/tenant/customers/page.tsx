import { headers } from 'next/headers';
import { CustomerManagementPage } from '@/components/features/account/CustomerManagementPage';
import { createClient } from '@/lib/supabase/server';

type TenantOption = {
  tenant_id: number;
  tenant_name: string;
};

type CustomerRow = {
  customer_id: number;
  tenant_id: number;
  customer_parent_id: number | null;
  customer_name: string;
  customer_number: string | null;
  customer_type: string;
  legacy_id: number | null;
  level: number;
  sort_path: string;
  invoice_copy_count: number;
  is_standing_order: boolean;
  is_signature_required: boolean;
  is_active: boolean;
  is_label_required: boolean;
  is_invoice_required: boolean;
  is_cost_on_invoice: boolean;
  is_cost_on_bill_of_lading: boolean;
  is_returns_allowed: boolean;
  dept_event_own_codes: boolean;
  segment_code: string | null;
  billing_type: string | null;
  billing_period: string | null;
};

function toNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;

  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }

  return null;
}

function toBoolean(value: unknown, fallback = false): boolean {
  if (typeof value === 'boolean') return value;

  if (typeof value === 'string') {
    const normalized = value.toLowerCase();
    if (normalized === 'true') return true;
    if (normalized === 'false') return false;
  }

  return fallback;
}

function normalizeTenants(data: unknown): TenantOption[] {
  if (!Array.isArray(data)) return [];

  return data
    .map((tenant) => {
      const row = tenant as Partial<TenantOption>;
      const tenantId = toNumber(row.tenant_id);

      if (tenantId === null) return null;

      return {
        tenant_id: tenantId,
        tenant_name: row.tenant_name ?? `Tenant ${tenantId}`,
      };
    })
    .filter((tenant): tenant is TenantOption => tenant !== null);
}

function normalizeCustomers(data: unknown): CustomerRow[] {
  if (!Array.isArray(data)) return [];

  return data
    .map((customer) => {
      const row = customer as Partial<CustomerRow>;

      const customerId = toNumber(row.customer_id);
      const tenantId = toNumber(row.tenant_id);

      if (customerId === null || tenantId === null) return null;

      return {
        customer_id: customerId,
        tenant_id: tenantId,
        customer_parent_id: toNumber(row.customer_parent_id),
        customer_name: row.customer_name ?? '',
        customer_number: row.customer_number ?? null,
        customer_type: row.customer_type ?? 'ACCOUNT',
        legacy_id: toNumber(row.legacy_id),
        level: toNumber(row.level) ?? 0,
        sort_path: row.sort_path ?? '',
        invoice_copy_count: toNumber(row.invoice_copy_count) ?? 1,
        is_standing_order: toBoolean(row.is_standing_order),
        is_signature_required: toBoolean(row.is_signature_required),
        is_active: toBoolean(row.is_active, true),
        is_label_required: toBoolean(row.is_label_required),
        is_invoice_required: toBoolean(row.is_invoice_required),
        is_cost_on_invoice: toBoolean(row.is_cost_on_invoice),
        is_cost_on_bill_of_lading: toBoolean(row.is_cost_on_bill_of_lading),
        is_returns_allowed: toBoolean(row.is_returns_allowed, true),
        dept_event_own_codes: toBoolean(row.dept_event_own_codes),
        segment_code: typeof row.segment_code === 'string' ? row.segment_code : null,
        billing_type: typeof row.billing_type === 'string' ? row.billing_type : null,
        billing_period: typeof row.billing_period === 'string' ? row.billing_period : null,
      };
    })
    .filter((customer): customer is CustomerRow => customer !== null)
    .sort((a, b) => {
      const sortCompare = a.sort_path.localeCompare(b.sort_path);
      if (sortCompare !== 0) return sortCompare;
      return a.customer_name.localeCompare(b.customer_name);
    });
}

function getSearchParam(
  searchParams: { [key: string]: string | string[] | undefined },
  key: string,
): string | undefined {
  const value = searchParams[key];
  return Array.isArray(value) ? value[0] : value;
}

export default async function ManageCustomersPage(props: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const searchParams = await props.searchParams;
  const supabase = await createClient();

  const isDebug = getSearchParam(searchParams, 'debug') === 'true';
  const requestedTenantId = toNumber(getSearchParam(searchParams, 'tenantId'));

  let initialMessage: string | null = null;

  const { data: tenantData, error: tenantError } = await supabase.rpc('fnd_tenants_get');

  if (tenantError) {
    initialMessage = `Tenant RPC error: ${tenantError.message}`;
  }

  const tenants = normalizeTenants(tenantData);

  const initialTenantId =
    requestedTenantId ??
    (tenants.length > 0 ? tenants[0].tenant_id : null);

  let initialCustomers: CustomerRow[] = [];

  if (initialTenantId !== null) {
    const h = await headers();
    const host = h.get('host');
    const proto = h.get('x-forwarded-proto') ?? 'http';
    const cookie = h.get('cookie') ?? '';
    const apiUrl = `${proto}://${host}/api/customers?tenant_id=${initialTenantId}&hierarchy=true&active=true`;

    try {
      const response = await fetch(apiUrl, {
        headers: { cookie },
        cache: 'no-store',
      });

      const json = (await response.json().catch(() => ({}))) as {
        data?: unknown;
        error?: string;
      };

      if (!response.ok) {
        initialMessage = `Customer hierarchy API error: ${json.error ?? response.statusText}`;
      } else {
        initialCustomers = normalizeCustomers(json.data);
      }
    } catch (error) {
      initialMessage = `Customer hierarchy fetch failed: ${
        error instanceof Error ? error.message : 'unknown error'
      }`;
    }
  }

  // ?review=1 (Dashboard address warning): the customers whose addresses need review
  let reviewIds: number[] | null = null;
  if (initialTenantId !== null && getSearchParam(searchParams, 'review') === '1') {
    const { data } = await supabase.rpc('fnd_address_review_get', { p_tenant_id: initialTenantId });
    const ids = (data as { customer_ids?: unknown } | null)?.customer_ids;
    reviewIds = Array.isArray(ids) ? ids.map((v) => toNumber(v)).filter((v): v is number => v !== null) : [];
  }

  if (isDebug) {
    console.debug('[tenant/customers/page.tsx] data before return', {
      tenantCount: tenants.length,
      tenants,
      requestedTenantId,
      initialTenantId,
      customerCount: initialCustomers.length,
      initialCustomersSample: initialCustomers.slice(0, 10),
      initialMessage,
    });
  }

  return (
    <CustomerManagementPage
      tenants={tenants}
      initialTenantId={initialTenantId}
      initialCustomers={initialCustomers}
      initialMessage={initialMessage}
      isDebugActive={isDebug}
      reviewIds={reviewIds}
    />
  );
}