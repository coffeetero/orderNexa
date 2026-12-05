export type UserRole = 'tenant' | 'customer';

export interface Customer {
  id: string;
  name: string;
  email: string;
  phone: string;
  address: string;
  city: string;
  accountNumber: string;
  status: 'active' | 'inactive' | 'suspended';
  balance: number;
  creditLimit: number;
  joinedAt: string;
  deliveryRoute?: string;
}

export interface Item {
  id: string;
  sku: string;
  name: string;
  category: string;
  unit: string;
  unitPrice: number;
  cost: number;
  stock: number;
  description?: string;
  isActive: boolean;
}

export interface OrderLine {
  id: string;
  itemId: string;
  itemName: string;
  sku: string;
  quantity: number;
  unitPrice: number;
  total: number;
}

export type OrderStatus =
  | 'pending'
  | 'confirmed'
  | 'in_production'
  | 'packed'
  | 'dispatched'
  | 'delivered'
  | 'cancelled';

export interface Order {
  id: string;
  orderNumber: string;
  customerId: string;
  customerName: string;
  status: OrderStatus;
  lines: OrderLine[];
  total: number;
  deliveryDate: string;
  createdAt: string;
  route?: string;
  notes?: string;
}

export interface Invoice {
  id: string;
  invoiceNumber: string;
  customerId: string;
  customerName: string;
  orderId: string;
  orderNumber: string;
  amount: number;
  balance: number;
  status: 'open' | 'partial' | 'paid' | 'overdue';
  issuedAt: string;
  dueAt: string;
}

export interface Payment {
  id: string;
  paymentNumber: string;
  customerId: string;
  customerName: string;
  invoiceId?: string;
  amount: number;
  method: 'bank_transfer' | 'credit_card' | 'cash' | 'cheque';
  reference: string;
  paidAt: string;
  notes?: string;
}

export interface DashboardMetric {
  label: string;
  value: string | number;
  change?: number;
  changeLabel?: string;
  prefix?: string;
  suffix?: string;
}

export interface CustomerDashboardMetrics {
  totalOrders: DashboardMetric;
  openInvoices: DashboardMetric;
  lastOrderDate: DashboardMetric;
  outstandingBalance: DashboardMetric;
}

export interface Product {
  id: string;
  name: string;
  description: string;
  category: string;
  imageUrl: string;
  price: number;
  isNew: boolean;
  isFeatured: boolean;
}

export interface NavItem {
  label: string;
  href: string;
  icon?: string;
  children?: NavItem[];
}

// ─── Order Entry ────────────────────────────────────────────────────────────

/** Returned by om_invoices_get / GET /api/orders/invoices. NULL when no invoice exists. */
export interface InvoiceLookupResult {
  invoice_number: string;
  orders: { order_id: number; order_number: string }[];
}

/** Production slot code stored in om_orders.production_code. Defined in om_production_codes (/api/production-codes). */
export type ProductionCode = string;

/** Header row from om_orders_get list mode — Enter Orders slot lookup + multi-order picker. */
export interface OrderHeaderListRow {
  order_id: number;
  order_number: string;
  po_number?: string | null;
  order_date?: string;
  production_date: string;
  production_code: string;
  department_event?: string;
  amount: number;
  total_quantity?: number;
  customer_id: number;
  customer_number?: string;
  customer_name?: string;
  top_customer_id?: number;
  top_customer_name?: string;
  /** Set for imported orders: IMPORTED / ISSUES (waiting for approval) or APPROVED. */
  import_status?: string | null;
  /** The invoice number once issued (om_order_invoice_get). */
  invoice_number?: string | null;
}

/** An item row returned by om_items_get, used in the Item combobox. */
export interface PrepOption {
  /** Prep group code (ITEMPREPGROUP): options of the same group exclude each other on a line. */
  group?: string | null;
  /** Always on this item (fnd_item_prep_options.is_required): added to every line and locked, $0 when it isn't priced or doesn't fit. */
  required?: boolean;
  /** The prep option item (an item in the Prep Options category); value is its item number, label its name. */
  item_id?: number;
  value: string;
  label: string;
  /** From om_items_get_v2: the customer's fee per unit (null = no price), its unit, and fee units in one unit of the item (null = does not apply). */
  unit?: string | null;
  fee?: number | null;
  factor?: number | null;
}

export interface OrderEntryItem {
  item_id: number;
  item_number: string;
  item_name: string;
  category: string | null;
  unit_of_sale: string;
  is_scoreable: boolean;
  /** Item preparation options copied to the order line when item is selected */
  allowed_prep_options: PrepOption[];
  default_prep_options: PrepOption[];
  default_scored: boolean;
  /** Effective unit price from the customer's pricing books for the delivery date; null when no book prices the item */
  unit_price: number | null;
  /** False when no eligible pricing book holds the item (staff are asked before adding it; customers cannot). Absent without a customer. */
  in_pricebook?: boolean;
  /** A prep option item (priced in pricing books): never offered in item search. */
  is_prep_option?: boolean;
}

/** A single line in the in-memory order entry draft. */
export interface OrderEntryLine {
  /** Client-side unique id (crypto.randomUUID or order_line_id stringified) */
  tempId: string;
  order_id?: number;
  order_line_id?: number;
  item_id: number;
  item_number: string;
  item_description: string;
  /** Preparation options available for this line and selected by the customer */
  allowed_prep_options: PrepOption[];
  prep_options: PrepOption[];
  is_scored: boolean;
  can_score: boolean;
  quantity: number;
  unit_price: number;
  unit_discount: number;
  /** Calculated: quantity * (unit_price - unit_discount) */
  extended_amount: number;
  /** The prep fee the database stored at the last save (the screen shows its own figure while the line changes), or the
   *  fee staff typed when prep_fee_typed. */
  prep_fee?: number;
  /** Staff typed this line's prep fee: it replaces the calculated one and stays when the quantity changes. */
  prep_fee_typed?: boolean;
  /** On screen only: the line came from Copy order; cleared when its quantity is changed. */
  copied?: boolean;
  /** On screen only: the line was filled in from the standing order; cleared on save or when its quantity or prep options change. */
  standing?: boolean;
  /** Marked as a sample (prospects only): priced at 0. */
  is_sample?: boolean;
}

/** The full in-memory draft held by useOrderEntryState. */
export interface OrderEntryDraft {
  order_id?: number;
  order_number: string;
  po_number: string;
  customer_id: number | null;
  customer_name: string;
  department_event: string;
  /** AR credit balance for display — stub until fnd_get_customer_credit is implemented */
  customer_credit: number;
  order_date: string;
  production_date: string;
  production_code: ProductionCode;
  delivery_amount: number;
  /** Calculated: sum of all line extended_amount values */
  total_amount: number;
  /** Customer's internal order reference / PO number (stored in snapshot_data.order_ref). */
  order_ref?: string;
  /** Read only, from om_order_invoice_get: the invoice number once issued, and ISSUED / DRAFT / NONE. */
  invoice_number?: string | null;
  invoice_status?: string;
  lines: OrderEntryLine[];
}

export interface OrderSavePayloadLine {
  client_temp_id?: string;
  order_line_id?: number;
  item_id: number;
  item_description: string;
  quantity: number;
  unit_price: number;
  unit_discount: number;
  prep_options: PrepOption[];
  is_scored: boolean;
  is_sample?: boolean;
  /** Staff typed the line's prep fee (prep_fee); otherwise the database works it out. */
  prep_fee_typed?: boolean;
  prep_fee?: number;
}

export interface OrderSavePayload {
  customer_id: number | null;
  order_number: string;
  po_number?: string;
  order_date: string;
  production_date: string;
  production_code: ProductionCode;
  department_event: string;
  delivery_amount: number;
  lines: OrderSavePayloadLine[];
  /** The lines were filled in from the customer's standing order (recorded so posting later only adds missing items). */
  from_standing_order?: boolean;
}

export interface OrderSaveResult {
  success: boolean;
  order_id: number;
  order_number: string | null;
  po_number?: string | null;
  department_event?: string | null;
  mode?: 'created' | 'updated';
  line_refs?: Array<{
    client_temp_id: string | null;
    order_line_id: number;
    /** As stored: prep options with their prep item ids, and the line's prep fee. */
    prep_options?: PrepOption[];
    prep_fee?: number;
    prep_fee_typed?: boolean;
  }>;
  deleted_lines?: number;
  message?: string;
}
