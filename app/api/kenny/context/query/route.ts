import { NextRequest } from 'next/server';
import { listInsights } from '@/kenny-engine/store';
import { assertAuth } from '@/lib/kenny/auth';

export const runtime = 'nodejs';

export async function GET(req: NextRequest) {
  const unauth = await assertAuth(req);
  if (unauth) return unauth;
  const { searchParams } = new URL(req.url);
  const sku = searchParams.get('sku') || undefined;
  const tag = searchParams.get('tag') || undefined;
  const since = searchParams.get('since') || undefined;
  const insights = listInsights({ sku, tag, since });
  return Response.json({ ok: true, count: insights.length, insights });
}
