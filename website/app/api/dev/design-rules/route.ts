import { readFile } from 'fs/promises';
import path from 'path';
import { NextResponse } from 'next/server';
import { requireStaff } from '@/lib/api/nav';
import { parseDesignRules } from '@/lib/design-rules';

export const dynamic = 'force-dynamic';

/**
 * GET /api/dev/design-rules → { sections: DesignRuleSection[] }
 * Admin › Themes › Design Rules: the UI/UX rules read from docs/design/BPS-UI-UX-GUIDELINES.md. Local development only (404 elsewhere):
 * the doc is not deployed with the website.
 */
export async function GET() {
  if (process.env.NODE_ENV !== 'development') return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const auth = await requireStaff();
  if (!auth.ok) return auth.response;
  try {
    const md = await readFile(path.join(process.cwd(), '..', 'docs', 'design', 'BPS-UI-UX-GUIDELINES.md'), 'utf8');
    return NextResponse.json({ sections: parseDesignRules(md) });
  } catch {
    return NextResponse.json({ error: 'docs/design/BPS-UI-UX-GUIDELINES.md could not be read.' }, { status: 500 });
  }
}
