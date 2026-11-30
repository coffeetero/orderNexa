import { NextResponse } from 'next/server';
import { createClient, getSessionUser } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

/**
 * GET  /api/profile → { user_type, time_zone, language, number_format, currency_format, date_format, time_format }
 * POST /api/profile { time_zone, language, number_format, currency_format, date_format, time_format } → the saved profile
 * The signed-in user's own profile preferences (fnd_user_profile_get / fnd_user_profile_save); only those six fields can
 * be changed here.
 */
export async function GET() {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const { data, error } = await (await createClient()).rpc('fnd_user_profile_get');
  if (error) return NextResponse.json({ error: error.message }, { status: 400 });
  return NextResponse.json({ data });
}

export async function POST(request: Request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }
  const keys = ['time_zone', 'language', 'number_format', 'currency_format', 'date_format', 'time_format'] as const;
  const prefs = Object.fromEntries(keys.map((k) => [k, typeof body[k] === 'string' ? body[k] : null]));
  const { data, error } = await (await createClient()).rpc('fnd_user_profile_save', { p_prefs: prefs });
  if (error) return NextResponse.json({ error: error.message }, { status: 400 });
  return NextResponse.json({ data });
}
