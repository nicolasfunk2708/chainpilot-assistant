import { NextRequest, NextResponse } from 'next/server'
import { getInventoryAggregate, type Filter } from '@/lib/data/selectors'
import { simulateInventory, type SimulationInput, type SimulationResult } from '@/lib/simulation/simulation'
import { z } from '@/lib/utils/zod-server'

const DEFAULT_SERVICE_LEVEL = 0.95

const FiltersSchema = z.object({
  supplierIds: z.array(z.string()).optional(),
  skuIds: z.array(z.string()).optional(),
})

const OverridesSchema = z.object({
  demandMeanPerDay: z.number().positive().optional(),
  demandStdPerDay: z.number().min(0).optional(),
  leadTimeDays: z.number().positive().optional(),
  unitCost: z.number().min(0).optional(),
  holdingCostRate: z.number().min(0).max(1).optional(),
  availableStock: z.number().min(0).optional(),
  moq: z.number().min(0).optional(),
})

const ScenarioSchema = z.object({
  serviceLevel: z.number().min(0.5).max(0.999).optional(),
})

const BodySchema = z.object({
  serviceLevel: z.number().min(0.5).max(0.999).optional(),
  filters: FiltersSchema.optional(),
  overrides: OverridesSchema.optional(),
  scenario: ScenarioSchema.optional(),
})

function normalizeServiceLevel(value: unknown) {
  const num = Number(value)
  if (!Number.isFinite(num)) return undefined
  return num > 1 ? num / 100 : num
}

function normalizeRate(value: unknown) {
  const num = Number(value)
  if (!Number.isFinite(num)) return undefined
  return num > 1 ? num / 100 : num
}

function normalizeRequestPayload(payload: Record<string, any>) {
  const normalizedServiceLevel = normalizeServiceLevel(payload.service_level ?? payload.serviceLevel)
  if (normalizedServiceLevel !== undefined) payload.serviceLevel = normalizedServiceLevel

  if (payload.scenario && typeof payload.scenario === 'object') {
    const scenario = payload.scenario as Record<string, unknown>
    const normalizedScenarioLevel = normalizeServiceLevel(scenario.service_level ?? scenario.serviceLevel)
    if (normalizedScenarioLevel !== undefined) scenario.serviceLevel = normalizedScenarioLevel
  }

  if (payload.overrides && typeof payload.overrides === 'object') {
    const overrides = payload.overrides as Record<string, unknown>
    const mapping: Record<string, string> = {
      demand_mean_per_day: 'demandMeanPerDay',
      demand_std_per_day: 'demandStdPerDay',
      lead_time_days: 'leadTimeDays',
      unit_cost: 'unitCost',
      holding_cost_rate: 'holdingCostRate',
      available_stock: 'availableStock',
    }
    for (const [legacy, target] of Object.entries(mapping)) {
      if (overrides[legacy] !== undefined && overrides[target] === undefined) {
        overrides[target] = overrides[legacy]
      }
    }
    const rate = normalizeRate(overrides.holdingCostRate)
    if (rate !== undefined) overrides.holdingCostRate = rate
  }

  if (payload.filters && typeof payload.filters === 'object') {
    const filters = payload.filters as Record<string, unknown>
    if (filters.supplier_ids && filters.supplierIds === undefined) filters.supplierIds = filters.supplier_ids
    if (filters.sku_ids && filters.skuIds === undefined) filters.skuIds = filters.sku_ids
  }
}

function buildSimulationInput(agg: ReturnType<typeof getInventoryAggregate>, serviceLevel: number): SimulationInput {
  return {
    serviceLevel,
    demandMeanPerDay: agg.demandMeanPerDay,
    demandStdPerDay: agg.demandStdPerDay,
    leadTimeDays: agg.leadTimeDays,
    unitCost: agg.unitCost,
    holdingCostRate: agg.holdingCostRate ?? 0.2,
    availableStock: agg.availableStock,
    moq: agg.moq,
  }
}

function buildMeta(baseline: SimulationResult, agg: ReturnType<typeof getInventoryAggregate>, filters?: Filter) {
  const valueAtRisk = baseline.inventoryValue * (1 - baseline.fillRate)
  return {
    skuCount: agg.skuCount,
    supplierCount: agg.supplierCount,
    avgLeadTime: agg.leadTimeDays,
    avgMOQ: agg.moq,
    forecastHorizon: 30,
    valueAtRisk,
    filtersUsed: filters ?? { all: true },
  }
}

export async function POST(req: NextRequest) {
  try {
    const rawPayload = await req.json().catch(() => ({}))
    if (!rawPayload || typeof rawPayload !== 'object') {
      return NextResponse.json({ ok: false, error: 'Invalid payload' }, { status: 400 })
    }

    normalizeRequestPayload(rawPayload as Record<string, any>)
    const parsed = BodySchema.safeParse(rawPayload)
    if (!parsed.success) {
      return NextResponse.json(
        { ok: false, error: 'Invalid payload', details: parsed.error.issues },
        { status: 400 },
      )
    }

    const body = parsed.data
    const filters = body.filters as Filter | undefined
    let agg: ReturnType<typeof getInventoryAggregate>
    try {
      agg = getInventoryAggregate(filters)
    } catch (error: any) {
      if (error instanceof Error && error.message === 'NO_DATA') {
        return NextResponse.json({ ok: false, error: 'NO_DATA', hint: 'Upload dataset or enable forecast.' }, { status: 400 })
      }
      throw error
    }

    const base: SimulationInput = buildSimulationInput(agg, body.serviceLevel ?? DEFAULT_SERVICE_LEVEL)
    const overrides = (body.overrides ?? {}) as Partial<SimulationInput>
    const input: SimulationInput = {
      ...base,
      ...overrides,
    }
    if (overrides.holdingCostRate === undefined) {
      input.holdingCostRate = base.holdingCostRate
    }
    const baseline = simulateInventory(input)

    let scenarioResult: SimulationResult | null = null
    let scenarioInput: SimulationInput | null = null
    if (body.scenario?.serviceLevel !== undefined) {
      scenarioInput = { ...input, serviceLevel: body.scenario.serviceLevel }
      scenarioResult = simulateInventory(scenarioInput)
    }

    const meta = buildMeta(baseline, agg, filters)

    return NextResponse.json({
      ok: true,
      baseline,
      scenario: scenarioResult,
      inputs: input,
      scenarioInputs: scenarioInput,
      meta,
    })
  } catch (error: any) {
    const message = error instanceof Error ? error.message : 'Simulation failed'
    return NextResponse.json({ ok: false, error: message }, { status: 400 })
  }
}

export async function GET(req: NextRequest) {
  try {
    const search = req.nextUrl.searchParams
    const supplierIds = search.getAll('sup').flatMap((entry) => entry.split(',')).map((s) => s.trim()).filter(Boolean)
    const skuIds = search.getAll('sku').flatMap((entry) => entry.split(',')).map((s) => s.trim()).filter(Boolean)
    const filtersInput = {
      supplierIds: supplierIds.length ? supplierIds : undefined,
      skuIds: skuIds.length ? skuIds : undefined,
    }
    const filtersResult = FiltersSchema.safeParse(filtersInput)
    if (!filtersResult.success) {
      return NextResponse.json({ ok: false, error: 'Invalid filters', details: filtersResult.error.issues }, { status: 400 })
    }
    const filters = filtersResult.data as Filter | undefined

    const slRaw = search.get('sl') ?? search.get('serviceLevel')
    const normalizedLevel = slRaw != null ? normalizeServiceLevel(slRaw) : undefined
    const levelResult = z.number().min(0.5).max(0.999).safeParse(normalizedLevel ?? DEFAULT_SERVICE_LEVEL)
    if (!levelResult.success) {
      return NextResponse.json({ ok: false, error: 'Invalid serviceLevel', details: levelResult.error.issues }, { status: 400 })
    }

    let agg: ReturnType<typeof getInventoryAggregate>
    try {
      agg = getInventoryAggregate(filters)
    } catch (error: any) {
      if (error instanceof Error && error.message === 'NO_DATA') {
        return NextResponse.json({ ok: false, error: 'NO_DATA', hint: 'Upload dataset or enable forecast.' }, { status: 400 })
      }
      throw error
    }
    const baseInput = buildSimulationInput(agg, levelResult.data)
    const baseline = simulateInventory(baseInput)
    const meta = buildMeta(baseline, agg, filters)

    return NextResponse.json({
      ok: true,
      baseline,
      scenario: null,
      inputs: baseInput,
      meta,
    })
  } catch (error: any) {
    const message = error instanceof Error ? error.message : 'Simulation failed'
    return NextResponse.json({ ok: false, error: message }, { status: 400 })
  }
}
