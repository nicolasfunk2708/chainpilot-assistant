import { NextRequest } from 'next/server';
import { simulate } from '@/kenny-engine/api';
import { normalizeSimInput } from '@/kenny-engine/validate';
import { assertAuth } from '@/lib/kenny/auth';

export const runtime = 'nodejs';

export async function POST(req: NextRequest) {
  const unauth = await assertAuth(req);
  if (unauth) return unauth;
  try {
    const body = await req.json().catch(() => null);
    const input = normalizeSimInput(body);
    if (!input) {
      return Response.json({ ok: false, error: 'Invalid or unsupported input' }, { status: 400 });
    }
    const result = await simulate(input);
    console.info('[kenny] simulate', { kind: input.kind });
    return Response.json({ ok: true, result }, { status: 200 });
  } catch (e: any) {
    console.error('[kenny/simulate] error', e);
    return Response.json({ ok: false, error: String(e?.message || e) }, { status: 500 });
  }
}
