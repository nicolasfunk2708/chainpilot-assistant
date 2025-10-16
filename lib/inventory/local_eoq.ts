// lib/inventory/local_eoq.ts
// Pure EOQ helpers shared between the EOQ page and the agent tooling.

export type Policy = 'EOQ_ROP' | 'FixedLot'

export type DailyOverrides = Map<string, number> | Record<string, number>

export interface EOQParams {
  horizonDays: number
  initialOnHand: number
  demandPerDay: number
  demandStdPerDay: number
  leadTimeDays: number
  serviceLevel: number
  unitCost: number
  holdingRate: number
  orderCost: number
  policy: Policy
  fixedOrderQty?: number
  moq?: number
  increment?: number
  safetyOverride?: number | null
  startDate?: string
  dailyOverrides?: DailyOverrides | null
}

export interface DayPoint {
  t: number
  date: string
  onHand: number
  demand: number
  issued: number
  received: number
  placedOrder: number
  stockout: boolean
}

export type EOQKPIs = {
  fillRate: number
  stockouts: number
  coverageDaysAvg: number
  capitalTiedAvg: number
  avgOnHand: number
  orders: number
  demandTotal: number
  servedTotal: number
}

export interface EOQSimResult {
  series: DayPoint[]
  kpis: EOQKPIs
  meta: {
    eoq: number
    safety: number
    rop: number
  }
}

export type EOQInputs = {
  demandMeanPerDay: number
  demandStdPerDay: number
  leadTimeDays: number
  serviceLevel: number
  orderCost: number
  unitCost: number
  holdingCostRate: number
  moq?: number
  increment?: number
  safetyOverride?: number | null
}

export type EOQComputation = {
  eoq: number
  eoqRounded: number
  safetyStock: number
  reorderPoint: number
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))
const ONE_DAY_MS = 24 * 60 * 60 * 1000

const toDate = (value: string | Date | number | undefined): Date => {
  if (value instanceof Date) return new Date(value.valueOf())
  if (typeof value === 'number') return new Date(value)
  if (typeof value === 'string') {
    const parsed = new Date(value)
    if (!Number.isNaN(parsed.getTime())) return parsed
  }
  return new Date()
}

export const addDays = (start: string | Date | number | undefined, offset: number): string => {
  const base = toDate(start)
  const next = new Date(base.valueOf() + Math.round(offset) * ONE_DAY_MS)
  return next.toISOString().slice(0, 10)
}

const asNumber = (value: unknown, fallback = 0) => {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string') {
    const normalized = value.replace(',', '.')
    const parsed = Number(normalized)
    if (Number.isFinite(parsed)) return parsed
  }
  return fallback
}

const baseEOQ = (dailyDemand: number, orderCost: number, holdingRate: number, unitCost: number) => {
  const D = Math.max(0, dailyDemand) * 365
  const H = Math.max(1e-9, holdingRate * Math.max(0, unitCost))
  const K = Math.max(0, orderCost)
  return Math.sqrt((2 * D * K) / H)
}

export function computeSafetyStock(dStdPerDay: number, leadTimeDays: number, serviceLevel: number) {
  const z = zFor(serviceLevel)
  return z * Math.max(0, dStdPerDay) * Math.sqrt(Math.max(0, leadTimeDays))
}

export function computeROP(dailyDemand: number, leadTimeDays: number, safetyStock: number) {
  return Math.max(0, dailyDemand) * Math.max(0, leadTimeDays) + Math.max(0, safetyStock)
}

export function zFor(serviceLevel: number) {
  const s = clamp(serviceLevel || 0.95, 0.5, 0.999)
  if (s >= 0.999) return 3.09
  if (s >= 0.995) return 2.58
  if (s >= 0.99) return 2.33
  if (s >= 0.98) return 2.05
  if (s >= 0.95) return 1.65
  if (s >= 0.9) return 1.28
  if (s >= 0.85) return 1.04
  if (s >= 0.8) return 0.84
  return 0.0
}

export function ceilToIncrement(qty: number, increment = 1) {
  const inc = Math.max(1, Math.floor(increment))
  return Math.ceil(Math.max(0, qty) / inc) * inc
}

export function computeEOQ(input: EOQInputs): EOQComputation
export function computeEOQ(dailyDemand: number, orderCost: number, holdingRate: number, unitCost: number): number
export function computeEOQ(...args: any[]): any {
  if (args.length === 1 && typeof args[0] === 'object') {
    const payload = args[0] as EOQInputs
    const mu = Math.max(0, payload.demandMeanPerDay)
    const sigma = Math.max(0, payload.demandStdPerDay)
    const holdingRate = payload.holdingCostRate
    const raw = baseEOQ(mu, payload.orderCost, holdingRate, payload.unitCost)
    const minEOQ = Math.max(raw, payload.moq ?? 0)
    const eoqRounded = ceilToIncrement(minEOQ, payload.increment ?? 1)
    const safetyStock =
      payload.safetyOverride != null
        ? Math.max(0, payload.safetyOverride)
        : computeSafetyStock(sigma, payload.leadTimeDays, payload.serviceLevel)
    const reorderPoint = computeROP(mu, payload.leadTimeDays, safetyStock)
    return { eoq: raw, eoqRounded, safetyStock, reorderPoint } satisfies EOQComputation
  }
  const [dailyDemand, orderCost, holdingRate, unitCost] = args as [number, number, number, number]
  return Math.round(baseEOQ(dailyDemand, orderCost, holdingRate, unitCost))
}

const resolveOverride = (overrides: DailyOverrides | null | undefined, dateKey: string): number | null => {
  if (!overrides) return null
  if (overrides instanceof Map) {
    const val = overrides.get(dateKey)
    return val != null ? Number(val) : null
  }
  const record = overrides as Record<string, number>
  if (Object.prototype.hasOwnProperty.call(record, dateKey)) {
    const val = record[dateKey]
    return val != null ? Number(val) : null
  }
  return null
}

export function runEOQSim(params: EOQParams): EOQSimResult {
  const horizon = clamp(Math.round(params.horizonDays || 90), 7, 180)
  const startDate = params.startDate ?? new Date().toISOString().slice(0, 10)

  const meta = computeEOQ({
    demandMeanPerDay: params.demandPerDay,
    demandStdPerDay: params.demandStdPerDay,
    leadTimeDays: params.leadTimeDays,
    serviceLevel: params.serviceLevel,
    orderCost: params.orderCost,
    unitCost: params.unitCost,
    holdingCostRate: params.holdingRate,
    moq: params.moq,
    increment: params.increment,
    safetyOverride: params.safetyOverride,
  }) as EOQComputation

  const orderQty =
    params.policy === 'FixedLot'
      ? Math.max(1, asNumber(params.fixedOrderQty, meta.eoqRounded))
      : meta.eoqRounded

  let onHand = Math.max(0, params.initialOnHand)
  let onOrder = 0
  const pipeline: Record<number, number> = {}
  const series: DayPoint[] = []

  let totalDemand = 0
  let totalServed = 0
  let stockoutDays = 0
  let sumOnHand = 0
  let coverageSum = 0
  let ordersPlaced = 0
  let capitalAccumulator = 0

  for (let t = 0; t < horizon; t += 1) {
    const date = addDays(startDate, t)
    const arrival = pipeline[t] ?? 0
    if (arrival > 0) {
      onHand += arrival
      onOrder -= arrival
    }

    const overrideDemand = resolveOverride(params.dailyOverrides, date)
    const demand = overrideDemand != null ? Math.max(0, overrideDemand) : params.demandPerDay
    const issued = Math.min(onHand, demand)
    onHand -= issued

    totalDemand += demand
    totalServed += issued
    sumOnHand += onHand
    capitalAccumulator += onHand * Math.max(0, params.unitCost)
    if (demand > 0) {
      coverageSum += onHand / demand
    }

    let placedOrder = 0
    const inventoryPosition = onHand + onOrder
    if (inventoryPosition <= meta.reorderPoint) {
      placedOrder = orderQty
      onOrder += placedOrder
      const eta = t + Math.max(1, Math.round(params.leadTimeDays))
      pipeline[eta] = (pipeline[eta] || 0) + placedOrder
      ordersPlaced += 1
    }

    const stockout = issued < demand
    if (stockout) stockoutDays += 1

    series.push({
      t,
      date,
      onHand,
      demand,
      issued,
      received: arrival,
      placedOrder,
      stockout,
    })
  }

  const avgOnHand = sumOnHand / horizon
  const coverageDaysAvg = totalDemand > 0 ? coverageSum / horizon : 0
  const capitalTiedAvg = capitalAccumulator / horizon

  return {
    series,
    kpis: {
      fillRate: totalDemand > 0 ? totalServed / totalDemand : 1,
      stockouts: stockoutDays,
      coverageDaysAvg,
      capitalTiedAvg,
      avgOnHand,
      orders: ordersPlaced,
      demandTotal: totalDemand,
      servedTotal: totalServed,
    },
    meta: {
      eoq: orderQty,
      safety: meta.safetyStock,
      rop: meta.reorderPoint,
    },
  }
}

export function simulateSkuInventory(params: EOQParams): EOQSimResult {
  return runEOQSim(params)
}

export function simulateAggregateInventory(items: EOQParams[]): EOQSimResult {
  if (!items.length) {
    return {
      series: [],
      kpis: {
        fillRate: 1,
        stockouts: 0,
        coverageDaysAvg: 0,
        capitalTiedAvg: 0,
        avgOnHand: 0,
        orders: 0,
        demandTotal: 0,
        servedTotal: 0,
      },
      meta: { eoq: 0, safety: 0, rop: 0 },
    }
  }

  const runs = items.map((item) => ({ item, result: runEOQSim(item) }))
  const horizon = Math.max(0, ...runs.map((r) => r.result.series.length))

  const series: DayPoint[] = []
  let totalDemand = 0
  let totalServed = 0
  let stockoutDays = 0
  let sumOnHand = 0
  let coverageSum = 0
  let ordersTotal = 0
  let capitalAccumulator = 0

  for (let t = 0; t < horizon; t += 1) {
    let onHand = 0
    let demand = 0
    let issued = 0
    let received = 0
    let placedOrder = 0
    let date = ''

    let eur = 0
    for (const { item, result } of runs) {
      const pt = result.series[t]
      if (!pt) continue
      if (!date) date = pt.date
      onHand += pt.onHand
      demand += pt.demand
      issued += pt.issued
      received += pt.received
      placedOrder += pt.placedOrder
      eur += pt.onHand * Math.max(0, item.unitCost)
    }

    totalDemand += demand
    totalServed += issued
    sumOnHand += onHand
    ordersTotal += placedOrder
    if (demand > 0) coverageSum += onHand / demand
    if (issued < demand) stockoutDays += 1
    capitalAccumulator += eur

    series.push({
      t,
      date: date || addDays(items[0]?.startDate ?? new Date().toISOString().slice(0, 10), t),
      onHand,
      demand,
      issued,
      received,
      placedOrder,
      stockout: issued < demand,
    })
  }

  const avgOnHand = horizon > 0 ? sumOnHand / horizon : 0
  const coverageDaysAvg = horizon > 0 ? coverageSum / horizon : 0

  const aggregateMeta = computeEOQ({
    demandMeanPerDay: items.reduce((s, item) => s + Math.max(0, item.demandPerDay), 0),
    demandStdPerDay: Math.sqrt(items.reduce((s, item) => s + Math.pow(Math.max(0, item.demandStdPerDay), 2), 0)),
    leadTimeDays: items.reduce((s, item) => s + Math.max(0, item.leadTimeDays), 0) / items.length,
    serviceLevel: items[0]?.serviceLevel ?? 0.95,
    orderCost: items[0]?.orderCost ?? 0,
    unitCost: averageUnitCost(items),
    holdingCostRate: items[0]?.holdingRate ?? 0.2,
  }) as EOQComputation

  return {
    series,
    kpis: {
      fillRate: totalDemand > 0 ? totalServed / totalDemand : 1,
      stockouts: stockoutDays,
      coverageDaysAvg,
      capitalTiedAvg: horizon > 0 ? capitalAccumulator / horizon : 0,
      avgOnHand,
      orders: ordersTotal,
      demandTotal: totalDemand,
      servedTotal: totalServed,
    },
    meta: {
      eoq: aggregateMeta.eoqRounded ?? orderAverage(items),
      safety: aggregateMeta.safetyStock,
      rop: aggregateMeta.reorderPoint,
    },
  }
}

const averageUnitCost = (items: EOQParams[]) => {
  if (!items.length) return 0
  const total = items.reduce((sum, item) => sum + Math.max(0, item.unitCost) * Math.max(0, item.initialOnHand), 0)
  const denom = items.reduce((sum, item) => sum + Math.max(0, item.initialOnHand), 0)
  if (denom <= 0) return items.reduce((s, item) => s + Math.max(0, item.unitCost), 0) / items.length
  return total / denom
}

const orderAverage = (items: EOQParams[]) => {
  if (!items.length) return 0
  return items.reduce((s, item) => s + (item.moq ?? 0), 0) / items.length
}
