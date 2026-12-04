'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Plus, CornerUpLeft } from 'lucide-react';
import { cn } from '@/lib/utils';
import { EntityComboBox } from '@/components/bps/EntityComboBox';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { CustomerRoutes } from '@/components/features/account/CustomerRoutes';
import { DocumentsList } from '@/components/features/financials/DocumentsList';
import type { CustomerContactsTabHandle } from '@/components/features/account/CustomerContactsTab';
import { CustomerContactRecords } from '@/components/features/account/CustomerContactRecords';
import { CustomerNotesTab, CustomerNotesTabHandle } from '@/components/features/account/CustomerNotesTab';
import { CustomerPricebooksTab, CustomerPricebooksTabHandle } from '@/components/features/account/CustomerPricebooksTab';
import { SaveChangesDialog } from '@/components/features/account/SaveChangesDialog';
import { useCurrentRecord, useNav, useNavGuard } from '@/components/layout/nav-context';
import { AccountsWithOrdersPanel, type AccountWithOrders } from '@/components/bps/AccountsWithOrdersPanel';
import { useDeepLinkId } from '@/lib/use-deep-link';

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
  /** CUSTOMERSEGMENT value set on accounts; null = Unassigned */
  segment_code: string | null;
  /** BLNGTYPE / BLNGPRD lookup codes (Account / COD; Daily, Weekly, …); null = not set */
  billing_type: string | null;
  billing_period: string | null;
};

type CustomerFormState = {
  customer_id: number | null;
  tenant_id: number;
  customer_parent_id: number | null;
  customer_name: string;
  customer_number: string;
  customer_type: string;
  legacy_id: string;
  invoice_copy_count: string;
  is_standing_order: boolean;
  is_signature_required: boolean;
  is_active: boolean;
  is_label_required: boolean;
  is_invoice_required: boolean;
  is_cost_on_invoice: boolean;
  is_cost_on_bill_of_lading: boolean;
  is_returns_allowed: boolean;
  dept_event_own_codes: boolean;
  segment_code: string;
  billing_type: string;
  billing_period: string;
};

type SetCustomerResult = {
  success?: boolean;
  customer_id?: number;
  message?: string;
};

type CustomerManagementPageProps = {
  tenants: TenantOption[];
  initialTenantId: number | null;
  initialCustomers: CustomerRow[];
  initialMessage?: string | null;
  isDebugActive?: boolean;
  /** From the Dashboard's address warning (?review=1): only these customers are listed until "Show all". */
  reviewIds?: number[] | null;
};

const CUSTOMER_TYPES = ['ACCOUNT', 'SITE', 'DEPARTMENT'] as const;

function normalizeCustomerType(value: string | null | undefined): string {
  const customerType = value?.trim().toUpperCase() || 'ACCOUNT';
  return customerType === 'LOCATION' ? 'DEPARTMENT' : customerType;
}

/** Focus first text/select control in the visible tab panel (for post–customer-select navigation). */
function focusFirstEditableInActiveTabPanel() {
  window.setTimeout(() => {
    requestAnimationFrame(() => {
      const panel = document.querySelector('[role="tabpanel"][data-state="active"]');
      if (!panel) return;
      const el = panel.querySelector<HTMLElement>(
        'input:not([disabled]):not([type="hidden"]), textarea:not([disabled]), button[role="combobox"]:not([disabled]), select:not([disabled])'
      );
      el?.focus();
    });
  }, 0);
}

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
    if (value.toLowerCase() === 'true') return true;
    if (value.toLowerCase() === 'false') return false;
  }
  return fallback;
}

function emptyForm(tenantId: number): CustomerFormState {
  return {
    customer_id: null,
    tenant_id: tenantId,
    customer_parent_id: null,
    customer_name: '',
    customer_number: '',
    customer_type: 'ACCOUNT',
    legacy_id: '',
    invoice_copy_count: '1',
    is_standing_order: false,
    is_signature_required: false,
    is_active: true,
    is_label_required: false,
    is_invoice_required: false,
    is_cost_on_invoice: false,
    is_cost_on_bill_of_lading: false,
    is_returns_allowed: true,
    dept_event_own_codes: false,
    segment_code: '',
    billing_type: '',
    billing_period: '',
  };
}

function toFormState(customer: CustomerRow): CustomerFormState {
  return {
    customer_id: customer.customer_id,
    tenant_id: customer.tenant_id,
    customer_parent_id: customer.customer_parent_id,
    customer_name: customer.customer_name,
    customer_number: customer.customer_number ?? '',
    customer_type: normalizeCustomerType(customer.customer_type),
    legacy_id: customer.legacy_id === null ? '' : String(customer.legacy_id),
    invoice_copy_count: String(customer.invoice_copy_count),
    is_standing_order: customer.is_standing_order,
    is_signature_required: customer.is_signature_required,
    is_active: customer.is_active,
    is_label_required: customer.is_label_required,
    is_invoice_required: customer.is_invoice_required,
    is_cost_on_invoice: customer.is_cost_on_invoice,
    is_cost_on_bill_of_lading: customer.is_cost_on_bill_of_lading,
    is_returns_allowed: customer.is_returns_allowed,
    dept_event_own_codes: customer.dept_event_own_codes,
    segment_code: customer.segment_code ?? '',
    billing_type: customer.billing_type ?? '',
    billing_period: customer.billing_period ?? '',
  };
}

/** Merge full `fnd_customers` row JSON from `fnd_customers_get` with hierarchy row (level / sort_path). */
function mergeFullCustomerJson(hier: CustomerRow, full: unknown): CustomerRow {
  if (!full || typeof full !== 'object' || Array.isArray(full)) {
    return hier;
  }
  const o = full as Record<string, unknown>;
  if (Object.keys(o).length === 0) {
    return hier;
  }

  return {
    customer_id: toNumber(o.customer_id) ?? hier.customer_id,
    tenant_id: toNumber(o.tenant_id) ?? hier.tenant_id,
    customer_parent_id: toNumber(o.customer_parent_id) ?? hier.customer_parent_id,
    customer_name: String(o.customer_name ?? hier.customer_name),
    customer_number:
      o.customer_number === null || o.customer_number === undefined
        ? null
        : String(o.customer_number),
    customer_type: normalizeCustomerType(String(o.customer_type ?? hier.customer_type)),
    legacy_id: toNumber(o.legacy_id),
    level: hier.level,
    sort_path: hier.sort_path,
    invoice_copy_count: toNumber(o.invoice_copy_count) ?? 1,
    is_standing_order: toBoolean(o.is_standing_order, false),
    is_signature_required: toBoolean(o.is_signature_required, false),
    is_active: toBoolean(o.is_active, true),
    is_label_required: toBoolean(o.is_label_required, false),
    is_invoice_required: toBoolean(o.is_invoice_required, false),
    is_cost_on_invoice: toBoolean(o.is_cost_on_invoice, false),
    is_cost_on_bill_of_lading: toBoolean(o.is_cost_on_bill_of_lading, false),
    is_returns_allowed: toBoolean(o.is_returns_allowed, true),
    dept_event_own_codes: toBoolean(o.dept_event_own_codes),
    segment_code: o.segment_code ? String(o.segment_code) : null,
    billing_type: o.billing_type ? String(o.billing_type) : null,
    billing_period: o.billing_period ? String(o.billing_period) : null,
  };
}

function normalizeCustomerRows(rows: unknown[]): CustomerRow[] {
  return rows
    .map((row) => {
      const candidate = row as Partial<CustomerRow>;
      const customerId = toNumber(candidate.customer_id);
      const tenantId = toNumber(candidate.tenant_id);
      if (customerId === null || tenantId === null) {
        return null;
      }

      return {
        customer_id: customerId,
        tenant_id: tenantId,
        customer_parent_id: toNumber(candidate.customer_parent_id),
        customer_name: candidate.customer_name ?? '',
        customer_number: candidate.customer_number ?? null,
        customer_type: normalizeCustomerType(candidate.customer_type),
        legacy_id: toNumber(candidate.legacy_id),
        level: toNumber(candidate.level) ?? 0,
        sort_path: candidate.sort_path ?? '',
        invoice_copy_count: toNumber(candidate.invoice_copy_count) ?? 1,
        is_standing_order: toBoolean(candidate.is_standing_order, false),
        is_signature_required: toBoolean(candidate.is_signature_required, false),
        is_active: toBoolean(candidate.is_active, true),
        is_label_required: toBoolean(candidate.is_label_required, false),
        is_invoice_required: toBoolean(candidate.is_invoice_required, false),
        is_cost_on_invoice: toBoolean(candidate.is_cost_on_invoice, false),
        is_cost_on_bill_of_lading: toBoolean(candidate.is_cost_on_bill_of_lading, false),
        is_returns_allowed: toBoolean(candidate.is_returns_allowed, true),
        dept_event_own_codes: toBoolean(candidate.dept_event_own_codes),
        segment_code: candidate.segment_code ?? null,
        billing_type: candidate.billing_type ?? null,
        billing_period: candidate.billing_period ?? null,
      };
    })
    .filter((row): row is CustomerRow => row !== null)
    .sort((a, b) => a.sort_path.localeCompare(b.sort_path));
}

export function CustomerManagementPage({
  tenants,
  initialTenantId,
  initialCustomers,
  initialMessage = null,
  isDebugActive = false,
  reviewIds = null,
}: CustomerManagementPageProps) {
  const [tenantId, setTenantId] = useState<number | null>(initialTenantId);
  const [customers, setCustomers] = useState<CustomerRow[]>(initialCustomers);
  const [reviewOnly, setReviewOnly] = useState(!!reviewIds);
  // review list: the customers needing address review, with their parents so the tree still reads
  const listedCustomers = useMemo(() => {
    if (!reviewOnly || !reviewIds) return customers;
    const byId = new Map(customers.map((c) => [c.customer_id, c]));
    const keep = new Set<number>();
    for (const id of reviewIds) {
      let c = byId.get(id);
      while (c && !keep.has(c.customer_id)) { keep.add(c.customer_id); c = c.customer_parent_id ? byId.get(c.customer_parent_id) : undefined; }
    }
    return customers.filter((c) => keep.has(c.customer_id));
  }, [customers, reviewOnly, reviewIds]);
  const [selectedCustomerId, setSelectedCustomerId] = useState<number | null>(null);
  // Each ?customer=ID link (Health Checks, Recent Customers, Contacts…) re-creates the search box with its list closed,
  // so the customer shows instead of the open search list over it, also when the page is already open.
  // The customer loads after the new box is in place (linkRow), so the box shows its name.
  const [linkOpens, setLinkOpens] = useState(0);
  const [linkRow, setLinkRow] = useState<CustomerRow | null>(null);
  const [selectedOriginal, setSelectedOriginal] = useState<CustomerRow | null>(null);
  const [formState, setFormState] = useState<CustomerFormState>(() =>
    emptyForm(initialTenantId ?? tenants[0]?.tenant_id ?? 0)
  );
  const [isSaving, setIsSaving] = useState(false);
  const [isLoadingCustomers, setIsLoadingCustomers] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(initialMessage);
  const [activeTab, setActiveTab] = useState('profile');
  const [pendingTab, setPendingTab] = useState<string | null>(null);
  const [pendingCustomer, setPendingCustomer] = useState<CustomerRow | null>(null);
  const [showSaveDialog, setShowSaveDialog] = useState(false);
  const [contactsIsDirty, setContactsIsDirty] = useState(false);
  const [pricingIsDirty, setPricingIsDirty] = useState(false);
  const [notesIsDirty, setNotesIsDirty] = useState(false);
  const [segments, setSegments] = useState<{ value: string; label: string }[]>([]);
  const [billingTypes, setBillingTypes] = useState<{ value: string; label: string }[]>([]);
  const [billingPeriods, setBillingPeriods] = useState<{ value: string; label: string }[]>([]);

  // Billing Type / Billing Period pickers (BLNGTYPE / BLNGPRD lookup codes, Admin › Lookup Codes)
  useEffect(() => {
    if (tenantId === null) return;
    let live = true;
    const load = (code: string, set: (v: { value: string; label: string }[]) => void) =>
      fetch(`/api/valuesets?tenant_id=${tenantId}&code=${code}`, { credentials: 'same-origin' })
        .then((r) => r.json())
        .then((j: { data?: { value: string; label: string; is_disabled?: boolean }[] }) => {
          if (live) set((j.data ?? []).filter((v) => !v.is_disabled).map((v) => ({ value: v.value, label: v.label })));
        })
        .catch(() => {});
    void load('BLNGTYPE', setBillingTypes);
    void load('BLNGPRD', setBillingPeriods);
    return () => { live = false; };
  }, [tenantId]);

  // Segment list (CUSTOMERSEGMENT value set) for the account's Segment picker
  useEffect(() => {
    if (tenantId === null) return;
    let live = true;
    fetch(`/api/valuesets?tenant_id=${tenantId}&code=CUSTOMERSEGMENT`, { credentials: 'same-origin' })
      .then((r) => r.json())
      .then((j: { data?: { value: string; label: string; is_disabled?: boolean }[] }) => {
        if (live) setSegments((j.data ?? []).filter((v) => !v.is_disabled).map((v) => ({ value: v.value, label: v.label })));
      })
      .catch(() => {});
    return () => { live = false; };
  }, [tenantId]);
  const contactsTabRef = useRef<CustomerContactsTabHandle>(null);
  const notesTabRef = useRef<CustomerNotesTabHandle>(null);
  const pricingTabRef = useRef<CustomerPricebooksTabHandle>(null);
  const didRetryInitialCustomersRef = useRef(false);

  useEffect(() => {
    if (!isDebugActive) return;
    console.debug('[CustomerManagementPage] initial props', {
      tenantCount: tenants.length,
      initialTenantId,
      initialCustomerCount: initialCustomers.length,
      initialMessage,
    });
  }, [initialCustomers.length, initialMessage, initialTenantId, isDebugActive, tenants.length]);

  const fetchCustomers = useCallback(
    async (nextTenantId: number) => {
      setIsLoadingCustomers(true);
      setStatusMessage(null);

      let response: Response;
      try {
        response = await fetch(
          `/api/customers?tenant_id=${nextTenantId}&hierarchy=true&active=true`,
          { credentials: 'same-origin' }
        );
      } catch {
        setCustomers([]);
        setStatusMessage('Network error while loading customers.');
        setIsLoadingCustomers(false);
        return [] as CustomerRow[];
      }

      const json = (await response.json().catch(() => ({}))) as {
        data?: unknown;
        error?: string;
      };

      if (!response.ok) {
        setCustomers([]);
        setStatusMessage(json.error ?? response.statusText);
        setIsLoadingCustomers(false);
        return [] as CustomerRow[];
      }

      const normalized = normalizeCustomerRows(Array.isArray(json.data) ? json.data : []);
      setCustomers(normalized);
      setSelectedCustomerId(null);
      setSelectedOriginal(null);
      setFormState(emptyForm(nextTenantId));
      setIsLoadingCustomers(false);
      return normalized;
    },
    []
  );

  useEffect(() => {
    if (!tenantId) return;
    setFormState((prev) => ({ ...prev, tenant_id: tenantId }));
  }, [tenantId]);

  const handleTenantChange = async (value: string) => {
    const parsed = Number(value);
    if (!Number.isInteger(parsed)) return;
    setTenantId(parsed);
    await fetchCustomers(parsed);
  };

  useEffect(() => {
    if (didRetryInitialCustomersRef.current) return;
    if (!tenantId || initialCustomers.length > 0 || customers.length > 0) return;

    didRetryInitialCustomersRef.current = true;
    void fetchCustomers(tenantId);
  }, [customers.length, fetchCustomers, initialCustomers.length, tenantId]);

  const loadCustomerIntoForm = useCallback(
    async (hierRow: CustomerRow) => {
      setSelectedCustomerId(hierRow.customer_id);
      setStatusMessage(null);

      let response: Response;
      try {
        response = await fetch(
          `/api/customers?tenant_id=${hierRow.tenant_id}&customer_id=${hierRow.customer_id}&hierarchy=false&active=false`,
          { credentials: 'same-origin' }
        );
      } catch {
        setStatusMessage('Network error while loading customer.');
        setSelectedOriginal(hierRow);
        setFormState(toFormState(hierRow));
        return;
      }

      const json = (await response.json().catch(() => ({}))) as {
        data?: unknown;
        error?: string;
      };

      if (!response.ok) {
        setStatusMessage(json.error ?? response.statusText);
        setSelectedOriginal(hierRow);
        setFormState(toFormState(hierRow));
        return;
      }

      const merged = mergeFullCustomerJson(hierRow, json.data);
      setSelectedOriginal(merged);
      setFormState(toFormState(merged));
    },
    []
  );

  const handleCreateClick = () => {
    if (!tenantId) return;
    setSelectedCustomerId(null);
    setSelectedOriginal(null);
    setFormState(emptyForm(tenantId));
    setStatusMessage('Creating a new customer.');
  };

  const toggleField = (field: keyof CustomerFormState, checked: boolean) => {
    setFormState((prev) => ({ ...prev, [field]: checked }));
  };

  const updateField = (field: keyof CustomerFormState, value: string | number | null) => {
    setFormState((prev) => ({ ...prev, [field]: value }));
  };

  const handleSave = async () => {
    if (!tenantId) {
      setStatusMessage('Select a company first.');
      return;
    }

    if (!formState.customer_name.trim()) {
      setStatusMessage('Customer name is required.');
      return;
    }

    if (!formState.customer_type.trim()) {
      setStatusMessage('Customer type is required.');
      return;
    }

    const isCreate = selectedCustomerId === null;
    const payload: Record<string, unknown> = {
      customer_name: formState.customer_name.trim(),
      customer_number: formState.customer_number.trim() || null,
      customer_type: formState.customer_type.trim(),
      customer_parent_id: formState.customer_parent_id,
      legacy_id: formState.legacy_id.trim() ? Number(formState.legacy_id) : null,
      invoice_copy_count: Number(formState.invoice_copy_count || 1),
      is_standing_order: formState.is_standing_order,
      is_signature_required: formState.is_signature_required,
      is_active: formState.is_active,
      is_label_required: formState.is_label_required,
      is_invoice_required: formState.is_invoice_required,
      is_cost_on_invoice: formState.is_cost_on_invoice,
      is_cost_on_bill_of_lading: formState.is_cost_on_bill_of_lading,
      is_returns_allowed: formState.is_returns_allowed,
      dept_event_own_codes: formState.dept_event_own_codes,
      segment_code: formState.segment_code || null,
      billing_type: formState.billing_type || null,
      billing_period: formState.billing_period || null,
    };

    const updatePayload = isCreate
      ? payload
      : Object.fromEntries(
          Object.entries(payload).filter(([key, value]) => {
            if (!selectedOriginal) return true;
            const oldValue = (selectedOriginal as unknown as Record<string, unknown>)[key];
            return oldValue !== value;
          })
        );

    setIsSaving(true);
    setStatusMessage(null);

    let saveResponse: Response;
    try {
      saveResponse = await fetch('/api/customers/save', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          p_tenant_id: tenantId,
          p_customer_id: selectedCustomerId,
          p_action: isCreate ? 'create' : 'update',
          p_payload: updatePayload,
        }),
      });
    } catch {
      setStatusMessage('Network error while saving.');
      setIsSaving(false);
      return;
    }

    let saveJson: { data?: unknown; error?: string };
    try {
      saveJson = (await saveResponse.json()) as { data?: unknown; error?: string };
    } catch {
      setStatusMessage('Invalid response from server.');
      setIsSaving(false);
      return;
    }

    if (!saveResponse.ok) {
      setStatusMessage(saveJson.error ?? saveResponse.statusText);
      setIsSaving(false);
      return;
    }

    const result = (saveJson.data ?? {}) as SetCustomerResult;
    const nextSelectedId = typeof result.customer_id === 'number' ? result.customer_id : null;

    const refreshedCustomers = await fetchCustomers(tenantId);

    if (nextSelectedId !== null) {
      const selected = refreshedCustomers.find((customer) => customer.customer_id === nextSelectedId);
      if (selected) {
        void loadCustomerIntoForm(selected);
      }
    }

    setStatusMessage(result.message ?? 'Saved successfully.');
    setIsSaving(false);
  };

  const isDepartment = formState.customer_type === 'DEPARTMENT';
  const isAccount    = formState.customer_type === 'ACCOUNT';

  useEffect(() => {
    if (isDepartment) {
      setActiveTab('profile');
      setContactsIsDirty(false);
      setPricingIsDirty(false);
      setNotesIsDirty(false);
      focusFirstEditableInActiveTabPanel();
    }
  }, [isDepartment]);

  useEffect(() => {
    if (!isAccount) {
      if (activeTab === 'pricing' || activeTab === 'documents') setActiveTab('contacts');
      setPricingIsDirty(false);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAccount]);

  const profileIsDirty = selectedOriginal
    ? JSON.stringify(formState) !== JSON.stringify(toFormState(selectedOriginal))
    : formState.customer_name.trim() !== '' || formState.customer_number.trim() !== '';

  const currentTabIsDirty =
    activeTab === 'profile'  ? profileIsDirty  :
    activeTab === 'contacts' ? contactsIsDirty :
    activeTab === 'pricing'  ? pricingIsDirty  :
    activeTab === 'notes'    ? notesIsDirty    : false;

  // Sidebar / breadcrumb integration: the open customer, unsaved-changes guard, and ?customer=ID deep links.
  const navLabel = selectedOriginal
    ? [selectedOriginal.customer_number, selectedOriginal.customer_name].filter(Boolean).join(' · ')
    : '';
  useCurrentRecord(
    selectedCustomerId !== null && navLabel
      ? { type: 'customer', key: String(selectedCustomerId), label: navLabel }
      : null,
  );
  useNavGuard(profileIsDirty || contactsIsDirty || pricingIsDirty || notesIsDirty);
  useEffect(() => {
    if (!linkRow) return;
    setLinkRow(null);
    void loadCustomerIntoForm(linkRow);
  }, [linkRow, loadCustomerIntoForm]);
  useDeepLinkId('customer', customers.length > 0, (id) => {
    const row = customers.find((c) => c.customer_id === id);
    if (row) { setSelectedCustomerId(null); setLinkOpens((n) => n + 1); setLinkRow(row); }
    else setStatusMessage('That customer is not available.');
  });

  // Accounts w/Orders in the docked sidebar (owner request 2026-12-04): clicking an account opens it, like a ?customer= link.
  const { sidebarSlot, confirmLeave } = useNav();
  const openAccount = (account: AccountWithOrders) => {
    const open = () => {
      const row = customers.find((c) => c.customer_id === account.customer_id);
      if (row) { setSelectedCustomerId(null); setLinkOpens((n) => n + 1); setLinkRow(row); }
      else setStatusMessage('That customer is not available.');
    };
    if (confirmLeave(open)) open();
  };

  const handleTabChange = (newTab: string) => {
    if (currentTabIsDirty) {
      setPendingTab(newTab);
      setShowSaveDialog(true);
    } else {
      setActiveTab(newTab);
    }
  };

  const handleDialogYes = async () => {
    setShowSaveDialog(false);
    if (activeTab === 'profile')       await handleSave();
    else if (activeTab === 'contacts') await contactsTabRef.current?.save();
    else if (activeTab === 'pricing')  await pricingTabRef.current?.save();
    else if (activeTab === 'notes')    await notesTabRef.current?.save();
    if (pendingTab) { setActiveTab(pendingTab); setPendingTab(null); }
    if (pendingCustomer) { void loadCustomerIntoForm(pendingCustomer); setPendingCustomer(null); }
  };

  const handleDialogNo = () => {
    setShowSaveDialog(false);
    if (pendingTab) { setActiveTab(pendingTab); setPendingTab(null); }
    if (pendingCustomer) { void loadCustomerIntoForm(pendingCustomer); setPendingCustomer(null); }
  };

  const handleProfileCancel = () => {
    if (selectedOriginal) {
      setFormState(toFormState(selectedOriginal));
    } else if (tenantId) {
      setFormState(emptyForm(tenantId));
    }
    setStatusMessage(null);
  };

  const handleCreateChild = (type: 'SITE' | 'DEPARTMENT') => {
    if (!tenantId || !selectedCustomerId) return;
    const parentName = formState.customer_name.trim() || 'this customer';
    setSelectedCustomerId(null);
    setSelectedOriginal(null);
    setFormState({
      ...emptyForm(tenantId),
      customer_type: type,
      customer_parent_id: selectedCustomerId,
    });
    setStatusMessage(`New ${type === 'SITE' ? 'site' : 'department'} under ${parentName}.`);
  };

  const tenantSelectHidden = tenants.length <= 1;
  const titleNumber = formState.customer_number.trim();
  const titleName = formState.customer_name.trim();
  const formTitle =
    titleNumber || titleName
      ? `${titleNumber || 'New'} - ${titleName || 'Customer'}`
      : 'Customer Form';
  const selectedCustomerLabel = titleNumber || titleName ? formTitle : 'No customer selected';

  return (
    <div className="space-y-6">
      {sidebarSlot && tenantId !== null && createPortal(
        <AccountsWithOrdersPanel tenantId={tenantId} selectedId={selectedCustomerId} onOpen={openAccount} />,
        sidebarSlot,
      )}
      <div className={`grid gap-6 ${tenantSelectHidden ? 'lg:grid-cols-1' : 'lg:grid-cols-[300px_1fr]'}`}>
        {!tenantSelectHidden ? (
          <Card className="border-border/60 lg:h-[calc(100vh-12rem)]">
            <CardContent className="flex h-full flex-col gap-[6px] p-4">
              <div className="space-y-1.5">
                <Label htmlFor="tenant">Company</Label>
                <Select value={tenantId === null ? '' : String(tenantId)} onValueChange={handleTenantChange}>
                  <SelectTrigger id="tenant">
                    <SelectValue placeholder="Select company" />
                  </SelectTrigger>
                  <SelectContent>
                    {tenants.map((tenant) => (
                      <SelectItem key={tenant.tenant_id} value={String(tenant.tenant_id)}>
                        {tenant.tenant_name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </CardContent>
          </Card>
        ) : null}

        <div className="flex min-h-0 flex-1 flex-col gap-4">
          <div className="grid grid-cols-3 gap-3 items-start">
            <div className="col-span-2 flex min-h-0 flex-col gap-1.5">
              <Label htmlFor="customer-combobox">Search Customer</Label>
              {reviewOnly && reviewIds && (
                <p className="flex flex-wrap items-center gap-2 rounded-md border border-warning/40 bg-warning-soft/40 px-2.5 py-1 text-data leading-4 text-warning">
                  Showing the {reviewIds.length} customers whose addresses need review. Open a customer&apos;s Contacts tab to fix them.
                  <button type="button" className="font-medium text-foreground underline" onClick={() => setReviewOnly(false)}>Show all customers</button>
                </p>
              )}
              <EntityComboBox<CustomerRow>
                key={linkOpens}
                alwaysOpen
                collapseOnSelect
                initialListCollapsed={linkOpens > 0}
                triggerId="customer-combobox"
                items={listedCustomers}
                value={selectedCustomerId}
                onChange={(customer) => {
                  if (customer) {
                    void loadCustomerIntoForm(customer);
                  } else {
                    setSelectedCustomerId(null);
                    setSelectedOriginal(null);
                    if (tenantId) {
                      setFormState(emptyForm(tenantId));
                    }
                    setStatusMessage(null);
                  }
                }}
                onAfterSelect={() => {
                  focusFirstEditableInActiveTabPanel();
                }}
                getId={(c) => c.customer_id}
                getLabel={(c) => `${c.customer_number ?? ''} - ${c.customer_name}`}
                getItemWeight={(c) => {
                  const t = normalizeCustomerType(c.customer_type);
                  if (t === 'ACCOUNT')    return 'bold';
                  if (t === 'SITE')       return 'regular';
                  if (t === 'DEPARTMENT') return 'muted';
                  return undefined;
                }}
                getSearchText={(c) =>
                  `${c.customer_number ?? ''} ${c.customer_name}`.trim()
                }
                getParentId={(c) => c.customer_parent_id}
                getSortKey={(c) => c.sort_path}
                placeholder="Search number or name"
                disabled={!tenantId}
                loading={isLoadingCustomers}
                emptyText={tenantId ? 'No customers found.' : 'Select a company first.'}
                className="w-full"
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-6">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleCreateClick}
                disabled={!tenantId}
              >
                <Plus className="mr-1 h-3.5 w-3.5" />
                Customer
              </Button>
            </div>
          </div>

          <Tabs value={activeTab} onValueChange={handleTabChange} className="space-y-0">
            <TabsList className="relative z-0 h-auto w-fit justify-start gap-0.5 rounded-none bg-transparent p-0">
              <TabsTrigger
                value="profile"
                className="relative z-0 -mb-px rounded-b-none rounded-t-lg border border-muted bg-muted/70 px-4 py-1.5 data-[state=active]:z-10 data-[state=active]:translate-y-[1px] data-[state=active]:border-border/60 data-[state=active]:border-b-transparent data-[state=active]:bg-card data-[state=active]:font-semibold data-[state=active]:text-title"
              >
                Profile
              </TabsTrigger>
              {!isDepartment && (<>
              <TabsTrigger
                value="contacts"
                className="relative z-0 -mb-px rounded-b-none rounded-t-lg border border-muted bg-muted/70 px-4 py-1.5 data-[state=active]:z-10 data-[state=active]:translate-y-[1px] data-[state=active]:border-border/60 data-[state=active]:border-b-transparent data-[state=active]:bg-card data-[state=active]:font-semibold data-[state=active]:text-title"
              >
                Contacts
              </TabsTrigger>
              {isAccount && (
              <TabsTrigger
                value="pricing"
                className="relative z-0 -mb-px rounded-b-none rounded-t-lg border border-muted bg-muted/70 px-4 py-1.5 data-[state=active]:z-10 data-[state=active]:translate-y-[1px] data-[state=active]:border-border/60 data-[state=active]:border-b-transparent data-[state=active]:bg-card data-[state=active]:font-semibold data-[state=active]:text-title"
              >
                Pricing
              </TabsTrigger>
              )}
              <TabsTrigger
                value="notes"
                className="relative z-0 -mb-px rounded-b-none rounded-t-lg border border-muted bg-muted/70 px-4 py-1.5 data-[state=active]:z-10 data-[state=active]:translate-y-[1px] data-[state=active]:border-border/60 data-[state=active]:border-b-transparent data-[state=active]:bg-card data-[state=active]:font-semibold data-[state=active]:text-title"
              >
                Notes
              </TabsTrigger>
              {isAccount && (
              <TabsTrigger
                value="documents"
                className="relative z-0 -mb-px rounded-b-none rounded-t-lg border border-muted bg-muted/70 px-4 py-1.5 data-[state=active]:z-10 data-[state=active]:translate-y-[1px] data-[state=active]:border-border/60 data-[state=active]:border-b-transparent data-[state=active]:bg-card data-[state=active]:font-semibold data-[state=active]:text-title"
              >
                Documents
              </TabsTrigger>
              )}
              <TabsTrigger
                value="settings"
                className="relative z-0 -mb-px rounded-b-none rounded-t-lg border border-muted bg-muted/70 px-4 py-1.5 data-[state=active]:z-10 data-[state=active]:translate-y-[1px] data-[state=active]:border-border/60 data-[state=active]:border-b-transparent data-[state=active]:bg-card data-[state=active]:font-semibold data-[state=active]:text-title"
              >
                Settings
              </TabsTrigger>
              </>)}
            </TabsList>

            <Card className="rounded-b-lg border border-border/60 border-t-0">
              <CardContent className="px-[10px] py-[3px]">
<TabsContent value="profile" className="space-y-4">
                <div className="flex flex-wrap justify-end items-center gap-2">
                  {(selectedOriginal?.customer_type === 'ACCOUNT' || selectedOriginal?.customer_type === 'SITE') && (
                    <Button type="button" variant="ghost" size="sm" onClick={() => handleCreateChild('DEPARTMENT')} className="h-7">
                      <Plus className="mr-1 h-3.5 w-3.5" />Dept
                    </Button>
                  )}
                  {selectedOriginal?.customer_type === 'ACCOUNT' && (
                    <Button type="button" variant="outline" size="sm" onClick={() => handleCreateChild('SITE')} className="h-7">
                      <Plus className="mr-1 h-3.5 w-3.5" />Site
                    </Button>
                  )}
                  <Button type="button" variant="outline" size="sm" onClick={handleProfileCancel} disabled={!profileIsDirty} className="h-7">
                    Cancel
                  </Button>
                  <Button type="button" size="sm" onClick={handleSave} disabled={isSaving || !profileIsDirty} className="h-7">
                    {isSaving ? 'Saving…' : 'Save'}
                  </Button>
                </div>
                <div className="space-y-6">
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="customer_number">Customer Number</Label>
                    <Input
                      id="customer_number"
                      value={formState.customer_number}
                      onChange={(event) => updateField('customer_number', event.target.value)}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="customer_name">Customer Name</Label>
                    <Input
                      id="customer_name"
                      value={formState.customer_name}
                      onChange={(event) => updateField('customer_name', event.target.value)}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label>Customer Type</Label>
                    <div className="flex h-9 items-center rounded-md border border-input bg-muted/30 px-3 text-data text-muted-foreground">
                      {formState.customer_type || <span className="italic opacity-50">None</span>}
                    </div>
                  </div>
                  {formState.customer_type === 'ACCOUNT' && (
                    <div className="space-y-1.5">
                      <Label htmlFor="segment_code">Segment</Label>
                      <Select value={formState.segment_code || '__none'} onValueChange={(v) => updateField('segment_code', v === '__none' ? '' : v)}>
                        <SelectTrigger id="segment_code" className="h-9"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="__none">Unassigned</SelectItem>
                          {segments.map((sg) => <SelectItem key={sg.value} value={sg.value}>{sg.label}</SelectItem>)}
                        </SelectContent>
                      </Select>
                    </div>
                  )}
                  <div className="space-y-1.5">
                    <Label>Parent Customer</Label>
                    {(() => {
                      const parent = customers.find(c => c.customer_id === formState.customer_parent_id);
                      const label = parent
                        ? [parent.customer_number, parent.customer_name].filter(Boolean).join(' – ')
                        : formState.customer_parent_id
                        ? String(formState.customer_parent_id)
                        : '';
                      return (
                        <div className="flex gap-1.5">
                          <div className="flex h-9 flex-1 items-center rounded-md border border-input bg-muted/30 px-3 text-data text-muted-foreground">
                            {label || <span className="italic opacity-50">None</span>}
                          </div>
                          {parent && (
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              className="h-9 px-2.5"
                              title="Go to parent customer"
                              onClick={() => {
                                if (currentTabIsDirty) {
                                  setPendingCustomer(parent);
                                  setShowSaveDialog(true);
                                } else {
                                  void loadCustomerIntoForm(parent);
                                }
                              }}
                            >
                              <CornerUpLeft className="h-3.5 w-3.5" />
                            </Button>
                          )}
                        </div>
                      );
                    })()}
                  </div>
                  <div className="space-y-1.5">
                    <Label>Legacy ID</Label>
                    <div className="flex h-9 items-center rounded-md border border-input bg-muted/30 px-3 text-data text-muted-foreground">
                      {formState.legacy_id || <span className="italic opacity-50">None</span>}
                    </div>
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="invoice_copy_count">Invoice Copy Count</Label>
                    <Input
                      id="invoice_copy_count"
                      type="number"
                      min={1}
                      value={formState.invoice_copy_count}
                      onChange={(event) => updateField('invoice_copy_count', event.target.value)}
                      disabled={isDepartment}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="billing_type">Billing Type</Label>
                    <Select value={formState.billing_type || '__none'} disabled={isDepartment}
                      onValueChange={(v) => updateField('billing_type', v === '__none' ? '' : v)}>
                      <SelectTrigger id="billing_type" className="h-9"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="__none">Not set</SelectItem>
                        {billingTypes.map((b) => <SelectItem key={b.value} value={b.value}>{b.label}</SelectItem>)}
                        {formState.billing_type && !billingTypes.some((b) => b.value === formState.billing_type) && (
                          <SelectItem value={formState.billing_type}>{formState.billing_type}</SelectItem>
                        )}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="billing_period">Billing Period</Label>
                    <Select value={formState.billing_period || '__none'} disabled={isDepartment}
                      onValueChange={(v) => updateField('billing_period', v === '__none' ? '' : v)}>
                      <SelectTrigger id="billing_period" className="h-9"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="__none">Not set</SelectItem>
                        {billingPeriods.map((b) => <SelectItem key={b.value} value={b.value}>{b.label}</SelectItem>)}
                        {formState.billing_period && !billingPeriods.some((b) => b.value === formState.billing_period) && (
                          <SelectItem value={formState.billing_period}>{formState.billing_period}</SelectItem>
                        )}
                      </SelectContent>
                    </Select>
                  </div>
                </div>

                <div className="h-2 !mt-[12px] leading-[12px]" />

                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="flex items-center gap-2 text-nav">
                    <Checkbox
                      checked={formState.is_active}
                      onCheckedChange={(checked) => toggleField('is_active', checked === true)}
                    />
                    Active
                  </label>
                  <label className="flex items-center gap-2 text-nav">
                    <Checkbox
                      checked={formState.is_standing_order}
                      onCheckedChange={(checked) => toggleField('is_standing_order', checked === true)}
                    />
                    Standing Order
                  </label>
                  <label className={cn('flex items-center gap-2 text-nav', isDepartment && 'cursor-not-allowed opacity-50')}>
                    <Checkbox
                      checked={formState.is_signature_required}
                      onCheckedChange={(checked) => toggleField('is_signature_required', checked === true)}
                      disabled={isDepartment}
                    />
                    Signature Required
                  </label>
                  <label className={cn('flex items-center gap-2 text-nav', isDepartment && 'cursor-not-allowed opacity-50')}>
                    <Checkbox
                      checked={formState.is_label_required}
                      onCheckedChange={(checked) => toggleField('is_label_required', checked === true)}
                      disabled={isDepartment}
                    />
                    Label Required
                  </label>
                  <label className={cn('flex items-center gap-2 text-nav', isDepartment && 'cursor-not-allowed opacity-50')}>
                    <Checkbox
                      checked={formState.is_invoice_required}
                      onCheckedChange={(checked) => toggleField('is_invoice_required', checked === true)}
                      disabled={isDepartment}
                    />
                    Invoice Required
                  </label>
                  <label className={cn('flex items-center gap-2 text-nav', isDepartment && 'cursor-not-allowed opacity-50')}>
                    <Checkbox
                      checked={formState.is_cost_on_invoice}
                      onCheckedChange={(checked) => toggleField('is_cost_on_invoice', checked === true)}
                      disabled={isDepartment}
                    />
                    Cost On Invoice
                  </label>
                  <label className={cn('flex items-center gap-2 text-nav', isDepartment && 'cursor-not-allowed opacity-50')}>
                    <Checkbox
                      checked={formState.is_cost_on_bill_of_lading}
                      onCheckedChange={(checked) => toggleField('is_cost_on_bill_of_lading', checked === true)}
                      disabled={isDepartment}
                    />
                    Cost On Bill Of Lading
                  </label>
                  <label className={cn('flex items-center gap-2 text-nav', isDepartment && 'cursor-not-allowed opacity-50')}>
                    <Checkbox
                      checked={formState.is_returns_allowed}
                      onCheckedChange={(checked) => toggleField('is_returns_allowed', checked === true)}
                      disabled={isDepartment}
                    />
                    Returns Allowed
                  </label>
                  <label className={cn('flex items-center gap-2 text-nav', !isAccount && 'cursor-not-allowed opacity-50')}
                    title="Order files: a Dept/Event that is not one of this account's departments is kept as the order's event without a warning">
                    <Checkbox
                      checked={formState.dept_event_own_codes}
                      onCheckedChange={(checked) => toggleField('dept_event_own_codes', checked === true)}
                      disabled={!isAccount}
                    />
                    Dept/Event holds the customer&rsquo;s own codes
                  </label>
                </div>

                <CustomerRoutes tenantId={tenantId ?? 0} customerId={selectedCustomerId} />

                {/* departments have no Contacts tab: their addresses (their own, or their account's) show here */}
                {isDepartment && selectedCustomerId && tenantId ? <CustomerContactRecords tenantId={tenantId} customerId={selectedCustomerId} /> : null}

                {statusMessage && <p className="text-data leading-4 text-muted-foreground">{statusMessage}</p>}
                </div>
              </TabsContent>

                {!isDepartment && (<>
                <TabsContent value="contacts" forceMount className="data-[state=inactive]:hidden">
                  {selectedCustomerId && tenantId ? (
                    <CustomerContactRecords ref={contactsTabRef} tenantId={tenantId} customerId={selectedCustomerId} onDirtyChange={setContactsIsDirty} />
                  ) : <p className="py-4 text-nav text-muted-foreground">Select a customer to view contacts.</p>}
                </TabsContent>

                {isAccount && (
                <TabsContent value="pricing" forceMount className="data-[state=inactive]:hidden">
                  <CustomerPricebooksTab
                    ref={pricingTabRef}
                    tenantId={tenantId ?? 0}
                    customerId={selectedCustomerId}
                    onDirtyChange={setPricingIsDirty}
                  />
                </TabsContent>
                )}

                <TabsContent value="notes" forceMount className="data-[state=inactive]:hidden">
                  <CustomerNotesTab
                    ref={notesTabRef}
                    tenantId={tenantId ?? 0}
                    customerId={selectedCustomerId}
                    onDirtyChange={setNotesIsDirty}
                  />
                </TabsContent>

                {isAccount && (
                <TabsContent value="documents">
                  <DocumentsList tenantId={tenantId ?? 0} customerId={selectedCustomerId} canCreateInvoices />
                </TabsContent>
                )}

                <TabsContent value="settings">
                  <div className="rounded-md border border-dashed border-border p-4 text-nav text-muted-foreground">
                    Customer settings will be added here for <span className="font-medium">{selectedCustomerLabel}</span>.
                  </div>
                </TabsContent>
                </>)}
              </CardContent>
            </Card>
          </Tabs>
        </div>
      </div>

      <SaveChangesDialog
        open={showSaveDialog}
        onYes={handleDialogYes}
        onNo={handleDialogNo}
      />
    </div>
  );
}

