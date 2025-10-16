import { NextRequest } from 'next/server';
import { readView, getParameterHistory, listInsights, listRunSnapshots } from '@/kenny-engine/store';
import { assertAuth } from '@/lib/kenny/auth';

export const runtime = 'nodejs';

export async function GET(req: NextRequest) {
  const unauth = await assertAuth(req);
  if (unauth) return unauth;
  const { searchParams } = new URL(req.url);
  const view = searchParams.get('view');
  try {
    if (!view) return Response.json({ ok: false, error: 'Missing view' }, { status: 400 });
    if (view === 'params') return Response.json({ ok: true, data: getParameterHistory() });
    if (view === 'insights') return Response.json({ ok: true, data: listInsights() });
    if (view === 'runs') return Response.json({ ok: true, data: listRunSnapshots() });
    const rows = readView(view as any);
    return Response.json({ ok: true, count: rows.length, rows });
  } catch (e: any) {
    return Response.json({ ok: false, error: String(e?.message || e) }, { status: 500 });
  }
}
