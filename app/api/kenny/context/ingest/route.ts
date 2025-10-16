import { NextRequest } from 'next/server';
import { addInsight } from '@/kenny-engine/store';
import { validateInsight } from '@/kenny-engine/validate';
import { assertAuth } from '@/lib/kenny/auth';

export const runtime = 'nodejs';

export async function POST(req: NextRequest) {
  const unauth = await assertAuth(req);
  if (unauth) return unauth;
  try {
    const body = await req.json().catch(() => null);
    const insight = body?.insight;
    if (!validateInsight(insight)) {
      return Response.json({ ok: false, error: 'Invalid Insight' }, { status: 400 });
    }
    addInsight(insight);
    console.info('[kenny] insight', { tag: insight.tag, sku: insight.sku });
    return Response.json({ ok: true });
  } catch (e: any) {
    console.error('[kenny/context/ingest] error', e);
    return Response.json({ ok: false, error: String(e?.message || e) }, { status: 500 });
  }
}
