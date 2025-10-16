import { NextRequest } from 'next/server';
import { readView } from '@/kenny-engine/store';
import { ViewKey } from '@/kenny-engine/types';
import { assertAuth } from '@/lib/kenny/auth';

export const runtime = 'nodejs';

export async function GET(req: NextRequest) {
  const unauth = await assertAuth(req);
  if (unauth) return unauth;
  const { searchParams } = new URL(req.url);
  const view = searchParams.get('view') as ViewKey | null;
  if (!view) return new Response('Missing view', { status: 400 });

  const filtersRaw = searchParams.get('filters');
  let filters: Record<string, any> | undefined;
  if (filtersRaw) {
    try {
      filters = JSON.parse(filtersRaw);
    } catch {
      return new Response('Invalid filters', { status: 400 });
    }
  }

  try {
    const rows = readView(view, filters);
    return Response.json({ ok: true, view, count: rows.length, rows });
  } catch (e: any) {
    console.error('[kenny/dataset] error', e);
    return Response.json({ ok: false, error: String(e?.message || e) }, { status: 500 });
  }
}
