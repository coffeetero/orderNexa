import { PDFDocument } from 'pdf-lib';
import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { requireStaff, toInt } from '@/lib/api/nav';
import { bakersPdf, type BakersData } from '@/lib/pdf/bakers';
import { itemPackingPdf, type ItemPackingData } from '@/lib/pdf/item-packing';
import { packingManagerPdf, type PackingManagerData } from '@/lib/pdf/packing-manager';
import { categoryPackingPdf, type CategoryPackingData } from '@/lib/pdf/category-packing';
import { boxLabelsPdf, isLabelStock, type BoxLabelsData } from '@/lib/pdf/box-labels';
import { deliveryPdf, type DeliveryData } from '@/lib/pdf/delivery';
import { packagingPdf, type PackagingData } from '@/lib/pdf/packaging';
import { invoicesPdf, type InvoicesData } from '@/lib/pdf/invoices';
import { billOfLadingPdf, type BillOfLadingData } from '@/lib/pdf/bill-of-lading';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const isDate = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);

/** Sends the PDF with its file name, and sets the PDF's title to the same name (viewers show it and use it when saving). */
async function pdfResponse(bytes: Uint8Array, filename: string): Promise<Response> {
  const doc = await PDFDocument.load(bytes);
  doc.setTitle(filename.replace(/\.pdf$/i, ''), { showInWindowTitleBar: true });
  const out = await doc.save();
  return new Response(new Uint8Array(out), {
    headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="${filename}"`, 'Cache-Control': 'no-store' },
  });
}

const fail = (message: string, status = 400) => NextResponse.json({ error: message }, { status });

/**
 * POST /api/reports/run { report: 'bakers'|'box_labels'|'packaging'|'invoices'|'delivery'|…, tenant_id, from, to, production_code?, customer_ids? }
 * → application/pdf. The data and every total come from the database functions (om_report_*); this route only draws them.
 * Labels, Packaging and Invoices need customer_ids. Invoices prints the invoices, drafts marked DRAFT (ar_invoices_print_get), and records the print.
 * Printing records the print time on the runs; Packaging also numbers the invoices.
 */
export async function POST(request: Request) {
  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return fail('Invalid JSON body');
  }
  const report = typeof body.report === 'string' ? body.report : '';
  const tenantId = toInt(body.tenant_id);
  if (!['bakers', 'packaging', 'invoices', 'delivery', 'item_packing', 'packing_manager', 'category_packing', 'box_labels', 'bill_of_lading'].includes(report) || tenantId === null || !isDate(body.from) || !isDate(body.to)) {
    return fail('report, tenant_id, from and to (YYYY-MM-DD) are required');
  }
  const code = typeof body.production_code === 'string' && body.production_code.trim() !== '' ? body.production_code : null;
  const ids = Array.isArray(body.customer_ids) ? body.customer_ids.map(toInt).filter((n): n is number => n !== null) : [];
  if ((report === 'box_labels' || report === 'packaging' || report === 'invoices' || report === 'bill_of_lading') && ids.length === 0) return fail('Select at least one customer');

  const auth = await requireStaff();
  if (!auth.ok) return auth.response;

  const supabase = await createClient();
  const args = { p_tenant_id: tenantId, p_from: body.from, p_to: body.to, p_production_code: code };
  const label = `${body.from}${body.from === body.to ? '' : ` to ${body.to}`}${code ? ` ${code}` : ''}`;
  // file name: "<report name> - <date>.pdf" (owner request 2026-11-29), e.g. "Packing Labels - 2026-11-23.pdf"
  const reportName = (typeof body.report_name === 'string' ? body.report_name : report).replace(/[^A-Za-z0-9 #'&().,-]/g, '').trim().slice(0, 60) || report;
  const name = `${reportName} - ${body.from}${body.from === body.to ? '' : ` to ${body.to}`}.pdf`;

  if (report === 'bakers') {
    const list = body.list === 2 ? 2 : 1;
    const { data, error } = await supabase.rpc('om_report_bakers_get', { ...args, p_list: list });
    if (error) return fail(error.message);
    const d = data as BakersData;
    if (!d.doughs.length) return fail('No orders found for these dates.');
    const bytes = await bakersPdf(d);
    await supabase.rpc('om_production_runs_mark_printed', { ...args, p_report: 'BAKER' });
    return pdfResponse(bytes, name);
  }
  if (report === 'item_packing') {
    const { data, error } = await supabase.rpc('om_report_item_packing_get', args);
    if (error) return fail(error.message);
    const d = data as ItemPackingData;
    if (!d.cards.length) return fail('No orders found for these dates.');
    return pdfResponse(await itemPackingPdf(d), name);
  }
  if (report === 'packing_manager') {
    const { data, error } = await supabase.rpc('om_report_packing_manager_get', args);
    if (error) return fail(error.message);
    const d = data as PackingManagerData;
    if (!d.groups.length) return fail('No bags or boxes to prepare for these dates.');
    return pdfResponse(await packingManagerPdf(d), name);
  }
  if (report === 'box_labels') {
    // label ranges per customer: { "<customer_id>": [first, last] } (to reprint some labels)
    const ranges: Record<string, [number, number]> = {};
    if (body.ranges && typeof body.ranges === 'object') {
      for (const [k, v] of Object.entries(body.ranges as Record<string, unknown>)) {
        const id = toInt(k);
        if (id !== null && Array.isArray(v)) ranges[String(id)] = [toInt(v[0]) ?? 1, toInt(v[1]) ?? 9999];
      }
    }
    const { data, error } = await supabase.rpc('om_report_box_labels_get', { ...args, p_customer_ids: ids, p_ranges: Object.keys(ranges).length ? ranges : null });
    if (error) return fail(error.message);
    const d = data as BoxLabelsData;
    if (!d.labels.length) return fail('No labels for the selected customers and label numbers.');
    const stock = typeof body.label_stock === 'string' && isLabelStock(body.label_stock) ? body.label_stock : 'AVERY_5160';
    const bytes = await boxLabelsPdf(d, stock);
    await supabase.rpc('om_production_runs_mark_printed', { ...args, p_report: 'LABELS' });   // Packing Labels print stamp
    return pdfResponse(bytes, name);
  }
  if (report === 'category_packing') {
    const { data, error } = await supabase.rpc('om_report_category_packing_get', args);
    if (error) return fail(error.message);
    const d = data as CategoryPackingData;
    if (!d.customers.length) return fail('No orders found for these dates.');
    return pdfResponse(await categoryPackingPdf(d), name);
  }
  if (report === 'packaging') {
    const { data, error } = await supabase.rpc('om_report_packaging_issue', { ...args, p_customer_ids: ids });
    if (error) return fail(error.message);
    return pdfResponse(await packagingPdf(data as PackagingData, label), name);
  }
  if (report === 'bill_of_lading') {
    const { data, error } = await supabase.rpc('om_report_bill_of_lading_get', { ...args, p_customer_ids: ids });
    if (error) return fail(error.message);
    const d = data as BillOfLadingData;
    if (!d.documents.length) return fail('No orders for the selected customers and dates.');
    return pdfResponse(await billOfLadingPdf(d), name);
  }
  if (report === 'invoices') {
    const { data, error } = await supabase.rpc('ar_invoices_print_get', { ...args, p_customer_ids: ids });
    if (error) return fail(error.message);
    const d = data as InvoicesData;
    if (!d.invoices.length) return fail('No invoices for the selected customers and dates.');
    const bytes = await invoicesPdf(d);
    await supabase.rpc('ar_invoices_mark_printed', { p_tenant_id: args.p_tenant_id, p_ar_transaction_ids: d.invoices.map((i) => i.ar_transaction_id) });
    return pdfResponse(bytes, name);
  }
  const { data, error } = await supabase.rpc('om_report_delivery_get', args);
  if (error) return fail(error.message);
  const d = data as DeliveryData;
  if (!d.stops.length) return fail('No deliveries found. Post the orders to production first.');
  const bytes = await deliveryPdf(d, label);
  await supabase.rpc('om_production_runs_mark_printed', { ...args, p_report: 'DELIVERY' });
  return pdfResponse(bytes, name);
}
