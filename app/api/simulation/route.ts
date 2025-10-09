import { NextRequest, NextResponse } from 'next/server'
import { z } from '@/lib/utils/zod'
import { getInventoryAggregate } from '@/lib/data/selectors'
import { simulateInventory, SimulationInput, SimulationResult } from '@/lib/simulation/simulation'

type RawFilters = { supplierIds?: unknown; skuIds?: unknown }

const DEFAULT_SERVICE_LEVEL = 0.95
const serviceLevelSchema = z.number().min(1e-4).max(0.999)

const filtersSchema = z.object({
  supplierIds: z.array(z.string().min(1)).optional(),
  skuIds: z.array(z.string().min(1)).optional(),
})

const overridesSchema = z.object({
  serviceLevel: serviceLevelSchema.optional(),
  demandMeanPerDay: z.number().min(0).optional(),
  demandStdPerDay: z.number().min(0).optional(),
  leadTimeDays: z.number().min(0).optional(),
  unitCost: z.number().min(0).optional(),
  holdingCostRate: z.number().min(0).optional(),
  availableStock: z.number().min(0).optional(),
  moq: z.number().min(0).optional(),
})

const scenarioSchema = z.object({
  serviceLevel: serviceLevelSchema.optional(),
})

const requestSchema = z.object({
  serviceLevel: serviceLevelSchema.optional(),
  filters: filtersSchema.optional(),
  overrides: overridesSchema.optional(),
  scenario: scenarioSchema.optional(),
})

function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value))
}

function sanitizeFilters(raw: RawFilters | null | undefined) {
  if (!raw || typeof raw !== 'object') return undefined
  const normalize = (value: unknown) => {
    if (!Array.isArray(value)) return undefined
    const list = value
      .map((item) => (typeof item === 'string' ? item : typeof item === 'number' ? String(item) : null))
      .filter((item): item is string => !!item && item.trim().length > 0)
    return list.length ? list : undefined
  }
  const candidate = {
    supplierIds: normalize(raw.supplierIds),
    skuIds: normalize(raw.skuIds),
  }
  const parsed = filtersSchema.safeParse(candidate)
  if (!parsed.success) return undefined
  const data = parsed.data
  if (!data.supplierIds && !data.skuIds) return undefined
  return data
}

function sanitizeOverrides(raw: unknown) {
  if (!raw || typeof raw !== 'object') return undefined
  const coerceNumber = (value: unknown) => {
    if (typeof value === 'number' && Number.isFinite(value)) return value
    if (typeof value === 'string') {
      const parsed = Number(value)
      if (Number.isFinite(parsed)) return parsed
    }
    return undefined
  }
  const intermediate: Record<string, number | undefined> = {}
  for (const key of Object.keys(raw as Record<string, unknown>)) {
    const value = coerceNumber((raw as Record<string, unknown>)[key])
    if (value !== undefined) intermediate[key] = value
  }
  if (intermediate.serviceLevel !== undefined) {
    const normalized = normalizeServiceLevel(intermediate.serviceLevel)
    if (normalized !== undefined) intermediate.serviceLevel = normalized
  }
  const parsed = overridesSchema.safeParse(intermediate)
  return parsed.success ? parsed.data : undefined
}

function normalizeServiceLevel(value: unknown) {
  const num = Number(value)
  if (!Number.isFinite(num)) return undefined
  const normalized = num > 1 ? num / 100 : num
  return normalized
}

function normalizeRequestPayload(payload: Record<string, any>) {
  const normalizedServiceLevel = normalizeServiceLevel(payload.service_level ?? payload.serviceLevel)
  if (normalizedServiceLevel !== undefined) payload.serviceLevel = normalizedServiceLevel
  if (payload.filters && typeof payload.filters === 'object') {
    const filters = payload.filters as Record<string, unknown>
    if (filters.supplier_ids && filters.supplierIds === undefined) filters.supplierIds = filters.supplier_ids
    if (filters.sku_ids && filters.skuIds === undefined) filters.skuIds = filters.sku_ids
  }
  if (payload.overrides && typeof payload.overrides === 'object') {
    const overrides = payload.overrides as Record<string, unknown>
    const mapping: Record<string, string> = {
      service_level: 'serviceLevel',
      demand_mean_per_day: 'demandMeanPerDay',
      demand_std_per_day: 'demandStdPerDay',
      lead_time_days: 'leadTimeDays',
      unit_cost: 'unitCost',
      holding_cost_rate: 'holdingCostRate',
      available_stock: 'availableStock',
      moq: 'moq',
    }
    for (const [legacy, target] of Object.entries(mapping)) {
      if (overrides[legacy] !== undefined && overrides[target] === undefined) {
        overrides[target] = overrides[legacy]
      }
    }
  }
  if (payload.scenario && typeof payload.scenario === 'object') {
    const scenario = payload.scenario as Record<string, unknown>
    const normalizedScenarioLevel = normalizeServiceLevel(scenario.service_level ?? scenario.serviceLevel)
    if (normalizedScenarioLevel !== undefined) scenario.serviceLevel = normalizedScenarioLevel
  }
}

function applyOverrides(base: SimulationInput, overrides?: z.infer<typeof overridesSchema>): SimulationInput {
  if (!overrides) return base
  const next = { ...base }
  if (overrides.serviceLevel !== undefined) next.serviceLevel = clamp(overrides.serviceLevel, 1e-4, 0.999)
  if (overrides.demandMeanPerDay !== undefined) next.demandMeanPerDay = Math.max(0, overrides.demandMeanPerDay)
  if (overrides.demandStdPerDay !== undefined) next.demandStdPerDay = Math.max(0, overrides.demandStdPerDay)
  if (overrides.leadTimeDays !== undefined) next.leadTimeDays = Math.max(0, overrides.leadTimeDays)
  if (overrides.unitCost !== undefined) next.unitCost = Math.max(0, overrides.unitCost)
  if (overrides.holdingCostRate !== undefined) {
    const rate = overrides.holdingCostRate > 1 ? overrides.holdingCostRate / 100 : overrides.holdingCostRate
    next.holdingCostRate = clamp(rate, 0, 1)
  }
  if (overrides.availableStock !== undefined) next.availableStock = Math.max(0, overrides.availableStock)
  if (overrides.moq !== undefined) next.moq = Math.max(0, overrides.moq)
  return next
}

function buildSimulationInput(agg: ReturnType<typeof getInventoryAggregate>, serviceLevel: number): SimulationInput {
  return {
    serviceLevel: clamp(serviceLevel, 1e-4, 0.999),
    demandMeanPerDay: Math.max(0, agg.demandMeanPerDay),
    demandStdPerDay: Math.max(0, agg.demandStdPerDay),
    leadTimeDays: Math.max(0, agg.leadTimeDays),
    unitCost: Math.max(0, agg.unitCost),
    holdingCostRate: clamp(agg.holdingCostRate ?? 0.2, 0, 1),
    availableStock: Math.max(0, agg.availableStock),
    moq: agg.moq,
  }
}

function buildMeta(baseline: SimulationResult, agg: ReturnType<typeof getInventoryAggregate>, filters?: { supplierIds?: string[]; skuIds?: string[] }) {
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
    const filters = sanitizeFilters((rawPayload as any).filters)
    const overrides = sanitizeOverrides((rawPayload as any).overrides)
    const scenarioCandidate = (rawPayload as any).scenario && typeof (rawPayload as any).scenario === 'object'
      ? { serviceLevel: normalizeServiceLevel((rawPayload as any).scenario.serviceLevel) }
      : undefined

    const parsed = requestSchema.safeParse({
      serviceLevel: normalizeServiceLevel((rawPayload as any).serviceLevel),
      filters,
      overrides,
      scenario: scenarioCandidate,
    })

    if (!parsed.success) {
      return NextResponse.json(
        { ok: false, error: 'Invalid payload', details: parsed.error.format() },
        { status: 400 },
      )
    }

    const { serviceLevel, filters: parsedFilters, overrides: parsedOverrides, scenario } = parsed.data
    const agg = getInventoryAggregate(parsedFilters)
    const baseInput = applyOverrides(buildSimulationInput(agg, serviceLevel ?? DEFAULT_SERVICE_LEVEL), parsedOverrides)
    const baseline = simulateInventory(baseInput)

    let scenarioResult: SimulationResult | null = null
    let scenarioInput: SimulationInput | null = null
    if (scenario?.serviceLevel !== undefined) {
      scenarioInput = { ...baseInput, serviceLevel: clamp(scenario.serviceLevel, 1e-4, 0.999) }
      scenarioResult = simulateInventory(scenarioInput)
    }

    const meta = buildMeta(baseline, agg, parsedFilters)

    return NextResponse.json({
      ok: true,
      baseline,
      scenario: scenarioResult,
      inputs: baseInput,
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
    const supValues = search.getAll('sup').flatMap((entry) => entry.split(',')).map((s) => s.trim()).filter(Boolean)
    const skuValues = search.getAll('sku').flatMap((entry) => entry.split(',')).map((s) => s.trim()).filter(Boolean)
    const filters = sanitizeFilters({
      supplierIds: supValues.length ? supValues : undefined,
      skuIds: skuValues.length ? skuValues : undefined,
    })

    const slRaw = search.get('sl') ?? search.get('serviceLevel')
    let serviceLevel = DEFAULT_SERVICE_LEVEL
    if (slRaw) {
      const normalized = normalizeServiceLevel(slRaw)
      const parsedLevel = serviceLevelSchema.safeParse(normalized)
      if (!parsedLevel.success) {
        return NextResponse.json({ ok: false, error: 'Invalid serviceLevel' }, { status: 400 })
      }
      serviceLevel = parsedLevel.data
    }

    const agg = getInventoryAggregate(filters)
    const baseInput = buildSimulationInput(agg, serviceLevel)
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
