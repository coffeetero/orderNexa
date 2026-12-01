import type { SupabaseClient } from '@supabase/supabase-js';
import { createServiceClient } from '@/lib/supabase/service';
import { specSheetPdf, type SpecImage, type SpecSheetData } from '@/lib/pdf/spec-sheet';

/**
 * Item pictures live in the private Storage bucket item-images, which has no storage policies: only this server (service
 * role) touches it, and only after a database function has checked the caller (fnd_item_image_set to change a picture,
 * fnd_item_spec_sheet_get to read one). This is Storage, not a table: no database rows are read here.
 */
export const IMAGE_BUCKET = 'item-images';
export const IMAGE_MAX_BYTES = 5 * 1024 * 1024;
export const IMAGE_TYPES: Record<string, 'png' | 'jpg'> = { 'image/png': 'png', 'image/jpeg': 'jpg' };

export type SpecSheetRow = SpecSheetData & { item_id: number; image_path: string | null; image_updated_at: string | null; nutrition_status: string | null };

/** The sheet's values, checked by fnd_item_spec_sheet_get (staff, or a customer for p_customer_id). */
export async function loadSpecSheet(supabase: SupabaseClient<any, any, any>, tenantId: number, itemId: number, customerId: number | null) {
  const { data, error } = await supabase.rpc('fnd_item_spec_sheet_get', { p_tenant_id: tenantId, p_item_id: itemId, p_customer_id: customerId });
  if (error) return { error: error.message } as const;
  return { sheet: data as SpecSheetRow } as const;
}

/** The picture at a path the database handed back; null when there is none or it cannot be read. */
export async function loadImage(path: string | null): Promise<SpecImage | null> {
  if (!path) return null;
  const { data, error } = await createServiceClient().storage.from(IMAGE_BUCKET).download(path);
  if (error || !data) return null;
  const type = IMAGE_TYPES[data.type] ?? (path.toLowerCase().endsWith('.png') ? 'png' : 'jpg');
  return { bytes: new Uint8Array(await data.arrayBuffer()), type };
}

export async function buildSpecSheetPdf(sheet: SpecSheetRow): Promise<Uint8Array> {
  return specSheetPdf(sheet, await loadImage(sheet.image_path));
}

/** "Spec Sheet - 11674 Brioche Barbie # 5.pdf" */
export function specSheetFilename(sheet: SpecSheetRow): string {
  const name = `${sheet.item_number ?? ''} ${sheet.item_name}`.replace(/[^A-Za-z0-9 #'&().,-]/g, '').replace(/\s+/g, ' ').trim().slice(0, 80);
  return `Spec Sheet - ${name || sheet.item_id}.pdf`;
}
