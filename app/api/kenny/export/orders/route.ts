import { NextRequest } from 'next/server';
import { exportOrders } from '@/kenny-engine/api';
import { assertAuth } from '@/lib/kenny/auth';

export const runtime = 'nodejs';

export async function POST(req: NextRequest) {
  const unauth = await assertAuth(req);
  if (unauth) return unauth;
  try {
    const body = await req.json().catch(() => ({}));
    const todayOnly = !!body?.todayOnly;
    const result = await exportOrders(todayOnly);
    console.info('[kenny] export orders', { todayOnly });
    return Response.json({ ok: true, result });
  } catch (e: any) {
    console.error('[kenny/export/orders] error', e);
    return Response.json({ ok: false, error: String(e?.message || e) }, { status: 500 });
  }
}
