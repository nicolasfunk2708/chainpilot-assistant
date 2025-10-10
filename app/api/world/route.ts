import { NextRequest, NextResponse } from 'next/server'
import { effectMap, getWorldSignals, type WorldSignalFilters } from '@/lib/world/index'

export const runtime = 'nodejs'

export async function GET(req: NextRequest) {
  const params = req.nextUrl.searchParams
  const filters: WorldSignalFilters = {}
  const region = params.get('region')
  if (region) filters.region = region
  const suppliers = params.get('suppliers')
  if (suppliers) filters.supplierIds = suppliers.split(',').map((s) => s.trim()).filter(Boolean)
  const skus = params.get('skus')
  if (skus) filters.skuIds = skus.split(',').map((s) => s.trim()).filter(Boolean)
  const from = params.get('from')
  const to = params.get('to')
  if (from) filters.from = from
  if (to) filters.to = to

  const signals = await getWorldSignals(filters)
  const effects = effectMap(signals)
  return NextResponse.json({ signals, effects })
}
