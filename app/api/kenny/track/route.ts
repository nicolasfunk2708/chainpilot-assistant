import { NextRequest } from 'next/server';
import { logParameterChange } from '@/kenny-engine/store';
import { validateParamChange } from '@/kenny-engine/validate';
import { assertAuth } from '@/lib/kenny/auth';

export const runtime = 'nodejs';

export async function POST(req: NextRequest) {
  const unauth = await assertAuth(req);
  if (unauth) return unauth;
  try {
    const change = await req.json().catch(() => null);
    if (!validateParamChange(change)) {
      return Response.json({ ok: false, error: 'Invalid ParameterChange' }, { status: 400 });
    }
    logParameterChange(change);
    console.info('[kenny] track', { page: change.page, param: change.param });
    return Response.json({ ok: true });
  } catch (e: any) {
    console.error('[kenny/track] error', e);
    return Response.json({ ok: false, error: String(e?.message || e) }, { status: 500 });
  }
}
