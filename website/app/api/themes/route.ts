import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { requireStaff } from '@/lib/api/nav';
import { getCurrentTenantId } from '@/lib/supabase/tenant';
import { readLibrary } from '@/lib/theme/prefs';
import { cleanLabel, readTheme } from '@/lib/theme/themes';

export const dynamic = 'force-dynamic';

/**
 * The themes table (fnd_themes; Admin › Themes):
 * GET    /api/themes                       → { themes: LibraryTheme[], can_edit }  company themes and the caller's own (fnd_themes_list)
 * POST   /api/themes  { theme, company }   → same  adds or changes one theme (fnd_themes_save; colours re-validated here)
 * DELETE /api/themes?id=<theme id>         → same  (fnd_themes_delete; protected themes are refused)
 */
async function tenant() {
  const auth = await requireStaff();
  if (!auth.ok) return { error: auth.response };
  const tenantId = await getCurrentTenantId();
  if (tenantId === null) return { error: NextResponse.json({ error: 'No company found for this user.' }, { status: 400 }) };
  return { tenantId };
}
const out = (data: unknown) => {
  const d = (data ?? {}) as { themes?: unknown; can_edit?: unknown };
  return NextResponse.json({ themes: readLibrary(d.themes), can_edit: d.can_edit === true });
};

export async function GET() {
  const t = await tenant();
  if ('error' in t) return t.error;
  const { data, error } = await (await createClient()).rpc('fnd_themes_list', { p_tenant_id: t.tenantId });
  if (error) return NextResponse.json({ error: error.message }, { status: 400 });
  return out(data);
}

export async function POST(request: Request) {
  let body: unknown;
  try { body = await request.json(); } catch { return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 }); }
  const b = body && typeof body === 'object' ? (body as Record<string, unknown>) : {};
  const theme = readTheme(b.theme);
  const label = theme ? cleanLabel(theme.label) : '';
  if (!theme || !label) return NextResponse.json({ error: 'The theme is not valid.' }, { status: 400 });
  const t = await tenant();
  if ('error' in t) return t.error;
  const { id, label: _label, ...definition } = theme;
  void _label;
  const { data, error } = await (await createClient()).rpc('fnd_themes_save', {
    p_tenant_id: t.tenantId, p_code: id, p_label: label, p_definition: definition, p_company: b.company === true,
  });
  if (error) return NextResponse.json({ error: error.message }, { status: 400 });
  return out(data);
}

export async function DELETE(request: Request) {
  const id = new URL(request.url).searchParams.get('id') ?? '';
  if (!id) return NextResponse.json({ error: 'id is required' }, { status: 400 });
  const t = await tenant();
  if ('error' in t) return t.error;
  const { data, error } = await (await createClient()).rpc('fnd_themes_delete', { p_tenant_id: t.tenantId, p_code: id });
  if (error) return NextResponse.json({ error: error.message }, { status: 400 });
  return out(data);
}
