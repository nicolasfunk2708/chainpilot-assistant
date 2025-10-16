import { NextRequest } from 'next/server';
import { upsertView } from '@/kenny-engine/store';
import { ViewKey } from '@/kenny-engine/types';
import { assertAuth } from '@/lib/kenny/auth';

export const runtime = 'nodejs';

export async function POST(req: NextRequest) {
  const unauth = await assertAuth(req);
  if (unauth) return unauth;
  try {
    const body = await req.json();
    const key = body?.key as ViewKey;
    const rows = body?.rows as any[];

    if (!key || !Array.isArray(rows)) {
      return Response.json({ ok: false, error: 'Invalid payload' }, { status: 400 });
    }
    const res = upsertView(key, rows);
    console.info('[kenny] ingest', { key, saved: res.saved });
    return Response.json({ ok: true, key, saved: res.saved });
  } catch (e: any) {
    console.error('[kenny/ingest] error', e);
    return Response.json({ ok: false, error: String(e?.message || e) }, { status: 500 });
  }
}
