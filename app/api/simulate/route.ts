import { NextRequest, NextResponse } from 'next/server'
import type { Filter } from '@/lib/data/selectors'
import { loadSimulationDataset } from '@/lib/simulation/dataset'
import { simulateInventory, SimulationPolicies, type InventoryPolicy, type SimulationParams } from '@/lib/inventory/core'
import { z } from '@/lib/utils/zod-server'

const Num = z.preprocess((value) => {
  if (typeof value === 'string') {
    const normalized = value.trim().replace(',', '.').replace(/%$/, '')
    const parsed = parseFloat(normalized)
    return Number.isFinite(parsed) ? parsed : value
  }
  return value
}, z.number().finite())

const DemandPointSchema = z.object({
  date: z.string().optional(),
  demand: Num.min(0),
})

const FiltersSchema = z
  .object({
    supplierIds: z.array(z.string()).optional(),
    skuIds: z.array(z.string()).optional(),
  })
  .optional()

const SimSchema = z.object({
  policy: z.string(),
  skuId: z.string().optional(),
  filters: FiltersSchema,
  horizonDays: Num.min(1).optional(),
  serviceLevel: Num.min(0).max(1).optional(),
  demandMeanPerDay: Num.min(0).optional(),
  demandStdPerDay: Num.min(0).optional(),
  demandSeries: z.array(DemandPointSchema).optional(),
  leadTimeDays: Num.min(0).optional(),
  initialStock: Num.min(0).optional(),
  unitCost: Num.min(0).optional(),
  holdingCostRate: Num.min(0).optional(),
  orderCost: Num.min(0).optional(),
  orderQuantity: Num.min(0).optional(),
  reorderPoint: Num.min(0).optional(),
  minLevel: Num.min(0).optional(),
  maxLevel: Num.min(0).optional(),
  reviewPeriodDays: Num.min(1).optional(),
  moq: Num.min(0).optional(),
  lotSize: Num.min(0).optional(),
})

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value))

function pickPolicy(value: string): InventoryPolicy | null {
  return (SimulationPolicies as readonly string[]).includes(value) ? (value as InventoryPolicy) : null
}

function chooseSource(dataset: ReturnType<typeof loadSimulationDataset>, skuId?: string) {
  if (skuId) {
    const item = dataset.items.find((it) => it.skuId === skuId)
    if (!item) return null
    return { kind: 'sku' as const, item }
  }
  return { kind: 'aggregate' as const, aggregate: dataset.aggregate }
}

export async function POST(req: NextRequest) {
  const payload = await req.json().catch(() => null)
  const parsed = SimSchema.safeParse(payload ?? {})
  if (!parsed.success) {
    return NextResponse.json({ error: 'BAD_REQUEST', issues: parsed.error.issues }, { status: 400 })
  }
  const body = parsed.data
  const policy = pickPolicy(body.policy)
  if (!policy) {
    return NextResponse.json({ error: 'INVALID_POLICY', hint: `policy must be one of ${SimulationPolicies.join(', ')}` }, { status: 400 })
  }

  let dataset
  try {
    dataset = loadSimulationDataset(body.filters as Filter | undefined)
  } catch (error: any) {
    if (error instanceof Error && error.message === 'NO_DATA') {
      return NextResponse.json({ error: 'NO_DATA', hint: 'Upload dataset or enable forecast.' }, { status: 400 })
    }
    return NextResponse.json({ error: 'SIMULATION_ERROR', hint: String(error) }, { status: 500 })
  }

  const source = chooseSource(dataset, body.skuId)
  if (!source) {
    return NextResponse.json({ error: 'SKU_NOT_FOUND', hint: `Unknown skuId ${body.skuId}` }, { status: 404 })
  }

  const getBase = () => {
    if (source.kind === 'sku') {
      return {
        demandMeanPerDay: source.item.demandMeanPerDay,
        demandStdPerDay: source.item.demandStdPerDay,
        leadTimeDays: source.item.leadTimeDays,
        initialStock: source.item.availableStock,
        unitCost: source.item.unitCost,
        holdingCostRate: source.item.holdingCostRate,
        moq: source.item.moq,
        demandSeries: source.item.forecast,
      }
    }
    const agg = dataset.aggregate
    return {
      demandMeanPerDay: agg.demandMeanPerDay,
      demandStdPerDay: agg.demandStdPerDay,
      leadTimeDays: agg.leadTimeDays,
      initialStock: agg.availableStock,
      unitCost: agg.unitCost,
      holdingCostRate: agg.holdingCostRate ?? 0.2,
      moq: agg.moq,
      demandSeries: undefined,
    }
  }

  const base = getBase()

  const params: SimulationParams = {
    policy,
    horizonDays: body.horizonDays ? Math.round(body.horizonDays) : undefined,
    serviceLevel: clamp(body.serviceLevel ?? 0.95, 0.5, 0.999),
    demandMeanPerDay: body.demandMeanPerDay ?? base.demandMeanPerDay ?? 0,
    demandStdPerDay: body.demandStdPerDay ?? base.demandStdPerDay ?? 0,
    demandSeries: body.demandSeries
      ? body.demandSeries.map((pt) => ({ date: pt.date, demand: pt.demand }))
      : base.demandSeries,
    leadTimeDays: body.leadTimeDays ?? base.leadTimeDays ?? 0,
    initialStock: body.initialStock ?? base.initialStock ?? 0,
    unitCost: body.unitCost ?? base.unitCost ?? 0,
    holdingCostRate: body.holdingCostRate ?? base.holdingCostRate ?? 0.2,
    orderCost: body.orderCost,
    orderQuantity: body.orderQuantity,
    reorderPoint: body.reorderPoint,
    minLevel: body.minLevel,
    maxLevel: body.maxLevel,
    reviewPeriodDays: body.reviewPeriodDays,
    moq: body.moq ?? base.moq,
    lotSize: body.lotSize,
    startDate: body.demandSeries?.[0]?.date ?? base.demandSeries?.[0]?.date,
  }

  try {
    const result = simulateInventory(params)
    return NextResponse.json({
      series: result.series,
      kpis: result.kpis,
      meta: result.meta,
      params,
      source: source.kind === 'sku'
        ? { skuId: source.item.skuId, supplierId: source.item.supplierId }
        : { aggregate: true },
    })
  } catch (error: any) {
    return NextResponse.json({ error: 'SIMULATION_ERROR', hint: String(error) }, { status: 500 })
  }
}
