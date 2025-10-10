import { z } from '@/lib/utils/zod-server'

export const SimulationPolicies = ['EOQ_ROP', 'MIN_MAX', 'PERIODIC'] as const
export type InventoryPolicy = (typeof SimulationPolicies)[number]

export type DemandSeriesPoint = { date?: string; demand: number }

export type SimulationParams = {
  policy: InventoryPolicy
  horizonDays?: number
  serviceLevel: number
  demandMeanPerDay: number
  demandStdPerDay?: number
  demandSeries?: DemandSeriesPoint[]
  leadTimeDays: number
  initialStock: number
  unitCost: number
  holdingCostRate: number
  orderCost?: number
  orderQuantity?: number
  reorderPoint?: number
  minLevel?: number
  maxLevel?: number
  reviewPeriodDays?: number
  moq?: number
  lotSize?: number
  startDate?: string
}

export type SimulationSeriesPoint = {
  day: number
  date: string
  demand: number
  onHandStart: number
  receivedQty: number
  orderQty: number
  onHandEnd: number
  stockoutUnits: number
}

export type SimulationKPIs = {
  fillRate: number
  stockouts: number
  turns: number
  coverageDaysAvg: number
  capitalTiedAvg: number
  serviceLevelAchieved: number
  expectedBackorders: number
  safetyStock: number
  reorderPoint: number
  ordersPlaced: number
}

export type SimulationResult = {
  series: SimulationSeriesPoint[]
  kpis: SimulationKPIs
  meta: {
    policy: InventoryPolicy
    horizonDays: number
    orderQuantityUsed: number
    reorderPointUsed: number
    safetyStockUsed: number
    skuCount?: number
    supplierCount?: number
    avgLeadTime?: number
    avgMOQ?: number
    filtersUsed?: { supplierIds?: string[]; skuIds?: string[] } | { all: true }
  }
}

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value))

function invNormApprox(p: number) {
  const clamped = clamp(p, 1e-6, 1 - 1e-6)
  const a = [-39.69683028665376, 220.9460984245205, -275.9285104469687, 138.357751867269, -30.66479806614716, 2.506628277459239]
  const b = [-54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972, -13.28068155288572]
  const c = [-0.007784894002430293, -0.3223964580411365, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783]
  const d = [0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416]
  const pLow = 0.02425
  const pHigh = 1 - pLow

  if (clamped < pLow) {
    const q = Math.sqrt(-2 * Math.log(clamped))
    return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
      ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1)
  }
  if (clamped > pHigh) {
    const q = Math.sqrt(-2 * Math.log(1 - clamped))
    return -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
      ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1)
  }
  const q = clamped - 0.5
  const r = q * q
  return (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q /
    (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1)
}

function zScore(serviceLevel: number) {
  return invNormApprox(clamp(serviceLevel, 1e-4, 0.999))
}

function computeSafetyStock(serviceLevel: number, demandStdPerDay: number, leadTimeDays: number) {
  const sigmaL = Math.sqrt(Math.max(leadTimeDays, 0)) * Math.max(0, demandStdPerDay)
  if (sigmaL <= 0) return 0
  return zScore(serviceLevel) * sigmaL
}

function buildDemandArray(params: SimulationParams, horizon: number): number[] {
  const arr: number[] = []
  if (params.demandSeries && params.demandSeries.length) {
    for (let i = 0; i < horizon; i += 1) {
      const point = params.demandSeries[i] ?? params.demandSeries[params.demandSeries.length - 1]
      arr.push(Math.max(0, point?.demand ?? params.demandMeanPerDay))
    }
  } else {
    for (let i = 0; i < horizon; i += 1) {
      arr.push(Math.max(0, params.demandMeanPerDay))
    }
  }
  return arr
}

function dayToDate(startDate: Date, offset: number): string {
  const d = new Date(startDate)
  d.setUTCDate(d.getUTCDate() + offset)
  return d.toISOString().slice(0, 10)
}

export function simulateInventory(params: SimulationParams): SimulationResult {
  const policy = params.policy
  const horizon = Math.max(1, Math.round(params.horizonDays ?? 90))
  const leadTimeDays = Math.max(0, params.leadTimeDays)
  const arrivalOffset = Math.max(0, Math.round(leadTimeDays))
  const demandMean = Math.max(0, params.demandMeanPerDay)
  const demandStd = Math.max(0, params.demandStdPerDay ?? 0)
  const serviceLevel = clamp(params.serviceLevel, 0.5, 0.999)
  const initialStock = Math.max(0, params.initialStock)
  const unitCost = Math.max(0, params.unitCost)
  const holdingCostRate = params.holdingCostRate > 1 ? params.holdingCostRate / 100 : clamp(params.holdingCostRate, 0, 1)
  const moq = params.moq && params.moq > 0 ? params.moq : 0
  const lotSize = params.lotSize && params.lotSize > 0 ? params.lotSize : 1
  const orderCost = params.orderCost && params.orderCost > 0 ? params.orderCost : 100
  const safetyStock = computeSafetyStock(serviceLevel, demandStd, leadTimeDays)
  const reviewPeriod = params.reviewPeriodDays && params.reviewPeriodDays > 0 ? Math.round(params.reviewPeriodDays) : 7

  let baseOrderQty = params.orderQuantity && params.orderQuantity > 0 ? params.orderQuantity : 0
  if (policy === 'EOQ_ROP' && baseOrderQty <= 0 && demandMean > 0 && holdingCostRate > 0 && unitCost > 0) {
    const annualDemand = demandMean * 365
    const h = holdingCostRate * unitCost
    baseOrderQty = Math.sqrt((2 * annualDemand * orderCost) / Math.max(h, 1e-6))
  }
  if (baseOrderQty <= 0) baseOrderQty = Math.max(moq, lotSize)
  if (moq > 0 && baseOrderQty < moq) baseOrderQty = moq
  if (lotSize > 1) baseOrderQty = Math.ceil(baseOrderQty / lotSize) * lotSize

  const reorderPoint = params.reorderPoint && params.reorderPoint > 0 ? params.reorderPoint : demandMean * leadTimeDays + safetyStock
  const minLevel = params.minLevel ?? reorderPoint
  const maxLevel = params.maxLevel ?? (minLevel + baseOrderQty)

  const demandArr = buildDemandArray(params, horizon)
  const startDate = params.startDate ? new Date(params.startDate) : new Date()
  const inbound: Record<number, number> = {}

  let onHand = initialStock
  let totalDemand = 0
  let totalServed = 0
  let totalStockoutDays = 0
  let totalBackorders = 0
  let sumInventory = 0
  let sumCoverage = 0
  let coverageCount = 0
  let ordersPlaced = 0

  const series: SimulationSeriesPoint[] = []

  for (let day = 0; day < horizon; day += 1) {
    const date = dayToDate(startDate, day)
    const received = inbound[day] ?? 0
    if (received) {
      onHand += received
      delete inbound[day]
    }
    const demand = demandArr[day] ?? demandMean
    const onHandStart = onHand
    const served = Math.min(onHand, demand)
    const stockoutUnits = Math.max(0, demand - served)
    if (stockoutUnits > 0) {
      totalStockoutDays += 1
      totalBackorders += stockoutUnits
    }
    onHand -= served

    const pending = Object.values(inbound).reduce((sum, qty) => sum + qty, 0)
    let orderQty = 0

    if (policy === 'EOQ_ROP') {
      if (onHand + pending <= reorderPoint) {
        orderQty = baseOrderQty
      }
    } else if (policy === 'MIN_MAX') {
      if (onHand + pending <= minLevel) {
        orderQty = Math.max(0, maxLevel - (onHand + pending))
      }
    } else if (policy === 'PERIODIC') {
      if (day % reviewPeriod === 0) {
        const target = demandMean * (leadTimeDays + reviewPeriod) + safetyStock
        orderQty = Math.max(0, target - (onHand + pending))
      }
    }

    if (orderQty > 0) {
      if (moq > 0 && orderQty < moq) orderQty = moq
      if (lotSize > 1) orderQty = Math.ceil(orderQty / lotSize) * lotSize
      const arrivalDay = day + Math.max(1, arrivalOffset)
      inbound[arrivalDay] = (inbound[arrivalDay] ?? 0) + orderQty
      ordersPlaced += 1
    }

    const onHandEnd = onHand
    series.push({
      day,
      date,
      demand,
      onHandStart,
      receivedQty: received,
      orderQty,
      onHandEnd,
      stockoutUnits,
    })

    totalDemand += demand
    totalServed += served
    sumInventory += onHandStart
    if (demand > 0) {
      coverageCount += 1
      sumCoverage += onHandStart / demand
    }
  }

  const avgInventory = sumInventory / Math.max(series.length, 1)
  const fillRate = totalDemand > 0 ? totalServed / totalDemand : 1
  const turns = avgInventory > 0 ? (totalDemand / avgInventory) * (365 / Math.max(horizon, 1)) : 0
  const coverageDaysAvg = coverageCount > 0 ? sumCoverage / coverageCount : 0
  const capitalTiedAvg = avgInventory * unitCost
  const expectedBackorders = totalBackorders

  const kpis: SimulationKPIs = {
    fillRate,
    stockouts: totalStockoutDays,
    turns,
    coverageDaysAvg,
    capitalTiedAvg,
    serviceLevelAchieved: fillRate,
    expectedBackorders,
    safetyStock,
    reorderPoint,
    ordersPlaced,
  }

  return {
    series,
    kpis,
    meta: {
      policy,
      horizonDays: horizon,
      orderQuantityUsed: baseOrderQty,
      reorderPointUsed: reorderPoint,
      safetyStockUsed: safetyStock,
    },
  }
}

export const SimulationParamSchema = z.object({
  policy: z.string(),
  horizonDays: z.number().optional(),
  serviceLevel: z.number(),
  demandMeanPerDay: z.number(),
  demandStdPerDay: z.number().optional(),
  leadTimeDays: z.number(),
  initialStock: z.number(),
  unitCost: z.number(),
  holdingCostRate: z.number(),
  orderCost: z.number().optional(),
  orderQuantity: z.number().optional(),
  reorderPoint: z.number().optional(),
  minLevel: z.number().optional(),
  maxLevel: z.number().optional(),
  reviewPeriodDays: z.number().optional(),
  moq: z.number().optional(),
  lotSize: z.number().optional(),
})
