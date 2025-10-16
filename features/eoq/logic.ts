import { computeEOQ, ceilToIncrement } from '@/lib/inventory/local_eoq'
import { simulateInventory, type SimulationParams } from '@/lib/inventory/core'
import { runMonteCarlo } from '@/lib/inventory/montecarlo'

/**
 * EXTRACTED VERBATIM FROM app/eoq/page.tsx:485–550
 */

export type RowOut = {
  sku: string
  supplier?: string
  abc?: 'A'|'B'|'C'
  onHand: number
  muPerDay: number
  sigmaPerDay: number
  leadTimeDays: number
  unitCost: number
  safetyStock: number
  reorderPoint: number
  eoqRounded: number
  moq: number
  increment: number
  suggestedOrderQty: number
  reorderNow: boolean
  coverDays: number | null
  lastDate?: string
}

type DemandStats = Record<string, { muPerDay: number; sigmaPerDay: number; lastDate?: string }>
type ABCClassBySku = Record<string, 'A'|'B'|'C'|undefined>
type CanonRow = {
  sku: string
  stock: number
  price_unit: number
  supplier?: string
  leadtime?: number
  moq?: number
}

type OrdersComputationContext = {
  abcRows: CanonRow[]
  simStarted: boolean
  orderCost: number
  supplierFilter: string
  abcFilter: string
  skuFilter: string
  abcClassBySku: ABCClassBySku
  demandStats: DemandStats
  serviceLevelPct: number
  storageRate: number
  overrideSafety: (abc: 'A'|'B'|'C'|undefined, mu: number, lt: number) => number | null
  onlyReorderNow: boolean
}

const DEFAULT_ROUND_INC = 1

let currentContext: OrdersComputationContext | null = null

export function setOrdersComputationContext(ctx: OrdersComputationContext | null) {
  currentContext = ctx
}

export function computeOrdersTableRows(ctx: OrdersComputationContext): RowOut[] {
  const {
    abcRows,
    simStarted,
    orderCost,
    supplierFilter,
    abcFilter,
    skuFilter,
    abcClassBySku,
    demandStats,
    serviceLevelPct,
    storageRate,
    overrideSafety,
    onlyReorderNow,
  } = ctx

  if (!abcRows.length || !simStarted) return []
  const K = Math.max(0, Number(orderCost) || 0)
  const rowsOut: RowOut[] = []

  for (const r of abcRows) {
    if (supplierFilter && (r.supplier || '') !== supplierFilter) continue
    if (abcFilter && (abcClassBySku[r.sku] || '') !== abcFilter) continue
    if (skuFilter && r.sku !== skuFilter) continue   // Dropdown = exakte Auswahl

    const sku = r.sku
    const onHand = Number(r.stock) || 0
    const unitCost = Number(r.price_unit) || 0
    const ltDays = Math.max(1, Number(r.leadtime) || 1)
    const moq = Number(r.moq) || 0
    const inc = DEFAULT_ROUND_INC

    const mu = Math.max(0, demandStats[sku]?.muPerDay || 0)
    const sigma = Math.max(0, demandStats[sku]?.sigmaPerDay || 0)

    // --- Safety: override pro Klasse (falls >0), sonst Standard
    const abc = abcClassBySku[sku]
    const safetyOverride = overrideSafety(abc, mu, ltDays)
    const { eoqRounded, safetyStock: safety, reorderPoint: rop } = computeEOQ({
      demandMeanPerDay: mu,
      demandStdPerDay: sigma,
      leadTimeDays: ltDays,
      serviceLevel: serviceLevelPct / 100,
      orderCost: K,
      unitCost,
      holdingCostRate: storageRate,
      moq,
      increment: inc,
      safetyOverride,
    })

    const target = rop + eoqRounded
    const roqRaw = Math.max(0, target - onHand)
    const roqMOQ = Math.max(roqRaw, moq)
    const roq = ceilToIncrement(roqMOQ, inc)

    const reorderNow = onHand <= rop
    // FIX: strikter Filter – nur echte "Jetzt bestellen"-Fälle
    if (onlyReorderNow && !reorderNow) continue

    rowsOut.push({
      sku,
      supplier: r.supplier,
      abc,
      onHand,
      muPerDay: mu,
      sigmaPerDay: sigma,
      leadTimeDays: ltDays,
      unitCost,
      safetyStock: safety,
      reorderPoint: rop,
      eoqRounded,
      moq,
      increment: inc,
      suggestedOrderQty: reorderNow ? roq : 0,
      reorderNow,
      coverDays: mu > 0 ? onHand / mu : null,
      lastDate: demandStats[sku]?.lastDate,
    })
  }
  return rowsOut.sort((a,b)=> a.sku.localeCompare(b.sku))
}

export function getOrdersTableRows(): RowOut[] {
  if (!currentContext) return []
  return computeOrdersTableRows(currentContext)
}

export function getOrdersDueToday(): RowOut[] {
  return getOrdersTableRows().filter((row) => row.reorderNow)
}

type SimulateOosArgs = {
  sku: string
  horizonDays: number
  runs: number
  lostSales?: boolean
}

export function simulateOosRisk(args: SimulateOosArgs) {
  const { sku, horizonDays, runs, lostSales = true } = args
  if (!currentContext) return null

  const {
    abcRows,
    demandStats,
    serviceLevelPct,
    storageRate,
    orderCost,
    abcClassBySku,
    overrideSafety,
  } = currentContext

  const row = abcRows.find((r) => r.sku === sku)
  if (!row) return null

  const stats = demandStats[sku] || { muPerDay: 0, sigmaPerDay: 0 }
  const mu = Math.max(0, stats.muPerDay || 0)
  const sigma = Math.max(0, stats.sigmaPerDay || 0)
  const ltDays = Math.max(1, Number(row.leadtime) || 1)
  const moq = Number(row.moq) || 0
  const unitCost = Number(row.price_unit) || 0
  const onHand = Number(row.stock) || 0
  const inc = DEFAULT_ROUND_INC
  const serviceLevel = Math.max(0, serviceLevelPct || 0) / 100

  const abc = abcClassBySku[sku]
  const safetyOverride = overrideSafety(abc, mu, ltDays)
  const eoqResult = computeEOQ({
    demandMeanPerDay: mu,
    demandStdPerDay: sigma,
    leadTimeDays: ltDays,
    serviceLevel,
    orderCost: Math.max(0, Number(orderCost) || 0),
    unitCost,
    holdingCostRate: storageRate,
    moq,
    increment: inc,
    safetyOverride,
  }) as { eoq: number; eoqRounded: number; safetyStock: number; reorderPoint: number }

  const simParams: SimulationParams = {
    policy: 'EOQ_ROP',
    horizonDays: Math.max(1, Math.round(horizonDays || 1)),
    serviceLevel,
    demandMeanPerDay: mu,
    demandStdPerDay: sigma,
    leadTimeDays: ltDays,
    initialStock: onHand,
    unitCost,
    holdingCostRate: storageRate,
    orderCost: Math.max(0, Number(orderCost) || 0),
    orderQuantity: eoqResult.eoqRounded > 0 ? eoqResult.eoqRounded : undefined,
    reorderPoint: eoqResult.reorderPoint > 0 ? eoqResult.reorderPoint : undefined,
    moq: moq > 0 ? moq : undefined,
    startDate: new Date().toISOString().slice(0, 10),
  }

  const baseResult = simulateInventory(simParams)
  const mc = runMonteCarlo(simParams, runs)

  return {
    sku,
    runs,
    horizon_days: simParams.horizonDays,
    service_level: serviceLevel,
    avg_daily_demand: mu,
    fill_rate_mean: mc.fillRateMean,
    capital_mean: mc.capitalMean,
    stockout_probability: mc.stockoutProbability,
    safety_stock_used: baseResult.meta.safetyStockUsed,
    reorder_point_used: baseResult.meta.reorderPointUsed,
    lost_sales: lostSales,
    order_quantity_used: baseResult.meta.orderQuantityUsed,
  }
}
