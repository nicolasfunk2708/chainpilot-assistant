import { NextRequest } from 'next/server';
import { readView, getParameterHistory, listInsights, listRunSnapshots } from '@/kenny-engine/store';
import { assertAuth } from '@/lib/kenny/auth';

export const runtime = 'nodejs';

export async function GET(req: NextRequest) {
  const unauth = await assertAuth(req);
  if (unauth) return unauth;
  try {
    const upload = readView('upload').length;
    const forecast = readView('forecast').length;
    const abc = readView('abc').length;
    const coverage = readView('coverage').length;
    const eoq = readView('eoq').length;
    const params = getParameterHistory().length;
    const insights = listInsights().length;
    const runs = listRunSnapshots().length;

    return Response.json({
      ok: true,
      views: { upload, forecast, abc, coverage, eoq },
      params,
      insights,
      runs,
    });
  } catch (e: any) {
    return Response.json({ ok: false, error: String(e?.message || e) }, { status: 500 });
  }
}
