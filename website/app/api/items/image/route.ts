import { NextResponse } from 'next/server';
import { createClient, getSessionUser } from '@/lib/supabase/server';
import { createServiceClient } from '@/lib/supabase/service';
import { requireStaff, toInt } from '@/lib/api/nav';
import { IMAGE_BUCKET, IMAGE_MAX_BYTES, IMAGE_TYPES, loadImage, loadSpecSheet } from '@/lib/api/spec-sheet';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const fail = (message: string, status = 400) => NextResponse.json({ error: message }, { status });

/** GET /api/items/image?tenant_id&item_id[&customer_id] → the item picture. Same access as the spec sheet. */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const tenantId = toInt(url.searchParams.get('tenant_id'));
  const itemId = toInt(url.searchParams.get('item_id'));
  if (tenantId === null || itemId === null) return fail('tenant_id and item_id are required');
  if (!(await getSessionUser())) return fail('Unauthorized', 401);
  const loaded = await loadSpecSheet(await createClient(), tenantId, itemId, toInt(url.searchParams.get('customer_id')));
  if ('error' in loaded) return fail(loaded.error ?? 'Not available');
  const image = await loadImage(loaded.sheet.image_path);
  if (!image) return fail('No picture', 404);
  return new Response(new Uint8Array(image.bytes), {
    headers: { 'Content-Type': image.type === 'png' ? 'image/png' : 'image/jpeg', 'Cache-Control': 'private, max-age=300' },
  });
}

/** POST /api/items/image (multipart: tenant_id, item_id, file) → uploads a JPG or PNG up to 5 MB, replacing the old picture. */
export async function POST(request: Request) {
  let form: FormData;
  try { form = await request.formData(); } catch { return fail('Expected a file upload'); }
  const tenantId = toInt(form.get('tenant_id'));
  const itemId = toInt(form.get('item_id'));
  const file = form.get('file');
  if (tenantId === null || itemId === null) return fail('tenant_id and item_id are required');
  if (!(file instanceof File)) return fail('Choose a picture');
  const ext = IMAGE_TYPES[file.type];
  if (!ext) return fail('The picture must be a JPG or PNG');
  if (file.size > IMAGE_MAX_BYTES) return fail('The picture must be 5 MB or smaller');

  const auth = await requireStaff();
  if (!auth.ok) return auth.response;
  const supabase = await createClient();
  const path = `${tenantId}/${itemId}-${Date.now()}.${ext}`;
  // the database checks access and the path before anything is stored
  const check = await supabase.rpc('fnd_item_image_set', { p_tenant_id: tenantId, p_item_id: itemId, p_path: path, p_check_only: true });
  if (check.error) return fail(check.error.message);

  const storage = createServiceClient().storage.from(IMAGE_BUCKET);
  const up = await storage.upload(path, new Uint8Array(await file.arrayBuffer()), { contentType: file.type, upsert: false });
  if (up.error) return fail(`The picture was not saved: ${up.error.message}`);
  const { data, error } = await supabase.rpc('fnd_item_image_set', { p_tenant_id: tenantId, p_item_id: itemId, p_path: path });
  if (error) {
    await storage.remove([path]);
    return fail(error.message);
  }
  const result = data as { old_path: string | null; image_updated_at: string };
  if (result.old_path && result.old_path !== path) await storage.remove([result.old_path]);
  return NextResponse.json({ data: { has_image: true, image_updated_at: result.image_updated_at } });
}

/** DELETE /api/items/image?tenant_id&item_id → removes the picture. */
export async function DELETE(request: Request) {
  const url = new URL(request.url);
  const tenantId = toInt(url.searchParams.get('tenant_id'));
  const itemId = toInt(url.searchParams.get('item_id'));
  if (tenantId === null || itemId === null) return fail('tenant_id and item_id are required');
  const auth = await requireStaff();
  if (!auth.ok) return auth.response;
  const { data, error } = await (await createClient()).rpc('fnd_item_image_set', { p_tenant_id: tenantId, p_item_id: itemId, p_path: null });
  if (error) return fail(error.message);
  const old = (data as { old_path: string | null }).old_path;
  if (old) await createServiceClient().storage.from(IMAGE_BUCKET).remove([old]);
  return NextResponse.json({ data: { has_image: false } });
}
