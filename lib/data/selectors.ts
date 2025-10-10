type InventoryRow = {
  sku?: string | null
  supplier?: string | null
  muPerDay?: number | null
  sigmaPerDay?: number | null
  leadTimeDays?: number | null
  unitCost?: number | null
  onHand?: number | null
  moq?: number | null
}

type ForecastPoint = { sku?: string | null; date?: string | null; demand?: number | null }

export type Filter = {
  supplierIds?: string[]
  skuIds?: string[]
}

export type Aggregate = {
  demandMeanPerDay: number
  demandStdPerDay: number
  leadTimeDays: number
  moq: number
  unitCost: number
  holdingCostRate: number
  availableStock: number
  skuCount: number
  supplierCount: number
}

type SupplierOption = { id: string; name: string; skuCount: number }
type SkuOption = { id: string; name: string; supplierId?: string }

const EOQ_STORAGE_KEY = 'cp.eoq.results'
const FORECAST_STORAGE_KEY = 'cp.forecast.future'
const HOLDING_COST_KEY = 'cp.eoq.storageCostPct'
const GLOBAL_STORE_KEYS = ['__CHAINPILOT_STORAGE__', '__CHAINPILOT_DATA__', '__CHAINPILOT_DATASET__']

function decodeEnvKey(key: string) {
  return key
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .toUpperCase()
}

function readFromEnv(key: string) {
  if (typeof process === 'undefined' || !process?.env) return null
  const envKey = `CHAINPILOT_${decodeEnvKey(key)}`
  const raw = process.env[envKey]
  if (!raw) return null
  try { return JSON.parse(raw) } catch { return null }
}

function readFromGlobalStores(key: string) {
  const g = globalThis as any
  if (!g || typeof g !== 'object') return null
  for (const storeKey of GLOBAL_STORE_KEYS) {
    const store = g?.[storeKey]
    if (store && typeof store === 'object' && key in store) {
      return store[key]
    }
  }
  return null
}

function readStorage<T = unknown>(key: string): T | null {
  if (typeof window !== 'undefined' && window?.localStorage) {
    try {
      const raw = window.localStorage.getItem(key)
      if (raw) return JSON.parse(raw) as T
    } catch {/* ignore */}
  }
  const fallback = readFromGlobalStores(key)
  if (fallback != null) return fallback as T
  const envValue = readFromEnv(key)
  if (envValue != null) return envValue as T
  return null
}

function ensureArray<T>(value: unknown): T[] {
  if (!value) return []
  if (Array.isArray(value)) return value as T[]
  return []
}

function readRows(): InventoryRow[] {
  return ensureArray<InventoryRow>(readStorage(EOQ_STORAGE_KEY))
}

function readForecast(): ForecastPoint[] {
  return ensureArray<ForecastPoint>(readStorage(FORECAST_STORAGE_KEY))
}

function readHoldingCostRate(): number {
  const raw = readStorage<number | null>(HOLDING_COST_KEY)
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    const rate = raw > 1 ? raw / 100 : raw
    if (rate >= 0 && rate <= 1) return rate
    if (rate > 1) return 1
  }
  return 0.20
}

function filterRows(rows: InventoryRow[], filters?: Filter) {
  if (!filters) return rows
  const supplierSet = filters.supplierIds && filters.supplierIds.length > 0 ? new Set(filters.supplierIds) : null
  const skuSet = filters.skuIds && filters.skuIds.length > 0 ? new Set(filters.skuIds) : null
  return rows.filter((row) => {
    const supplier = (row.supplier ?? '').toString()
    const sku = (row.sku ?? '').toString()
    const supplierOk = !supplierSet || (supplier && supplierSet.has(supplier))
    const skuOk = !skuSet || (sku && skuSet.has(sku))
    return supplierOk && skuOk
  })
}

function mean(values: number[]) {
  const list = values.filter((v) => Number.isFinite(v))
  if (!list.length) return 0
  return list.reduce((sum, v) => sum + v, 0) / list.length
}

function stddev(values: number[]) {
  const list = values.filter((v) => Number.isFinite(v))
  if (!list.length) return 0
  const m = mean(list)
  const variance = list.reduce((acc, v) => acc + (v - m) * (v - m), 0) / list.length
  return Math.sqrt(Math.max(variance, 0))
}

function median(values: number[], fallback = 0) {
  const sorted = values.filter((v) => Number.isFinite(v)).sort((a, b) => a - b)
  if (!sorted.length) return fallback
  const mid = Math.floor(sorted.length / 2)
  if (sorted.length % 2 === 0) return (sorted[mid - 1] + sorted[mid]) / 2
  return sorted[mid]
}

function buildForecastStats(points: ForecastPoint[]) {
  const bySku = new Map<string, number[]>()
  for (const pt of points) {
    const sku = (pt.sku ?? '').toString()
    if (!sku) continue
    const demand = Number(pt.demand)
    if (!Number.isFinite(demand)) continue
    if (!bySku.has(sku)) bySku.set(sku, [])
    bySku.get(sku)!.push(Math.max(0, demand))
  }
  const stats = new Map<string, { mu: number; sigma: number }>()
  for (const [sku, arr] of bySku.entries()) {
    const mu = mean(arr)
    const sigma = stddev(arr)
    stats.set(sku, { mu, sigma })
  }
  return stats
}

/** Aggregiert Forecast- und EOQ-Daten für Simulationen. */
export function getInventoryAggregate(filters?: Filter): Aggregate {
  const allRows = readRows()
  if (!allRows.length) throw new Error('No EOQ data available')
  const rows = filterRows(allRows, filters)
  if (!rows.length) throw new Error('No data for filters')

  const forecastStats = buildForecastStats(readForecast())
  const holdingCostRate = readHoldingCostRate()

  let demandMeanPerDay = 0
  let sigmaSquares = 0
  let availableStock = 0

  const leadWeighted: Array<{ value: number; weight: number }> = []
  const leadValues: number[] = []
  const unitWeighted: Array<{ value: number; weight: number }> = []
  const unitValues: number[] = []
  const moqWeighted: Array<{ value: number; weight: number }> = []
  const moqValues: number[] = []

  const uniqueSkus = new Set<string>()
  const uniqueSuppliers = new Set<string>()

  for (const row of rows) {
    const sku = (row.sku ?? '').toString()
    if (sku) uniqueSkus.add(sku)
    const supplier = (row.supplier ?? '').toString()
    if (supplier) uniqueSuppliers.add(supplier)

    const forecast = sku ? forecastStats.get(sku) : undefined
    const mu = Math.max(0, Number(forecast?.mu ?? row.muPerDay ?? 0) || 0)
    const sigma = Math.max(0, Number(forecast?.sigma ?? row.sigmaPerDay ?? 0) || 0)
    const stock = Math.max(0, Number(row.onHand ?? 0) || 0)
    const unitCost = Math.max(0, Number(row.unitCost ?? 0) || 0)
    const leadTime = Math.max(0, Number(row.leadTimeDays ?? 0) || 0)
    const moq = Math.max(0, Number(row.moq ?? 0) || 0)

    demandMeanPerDay += mu
    sigmaSquares += sigma * sigma
    availableStock += stock

    if (leadTime > 0) {
      leadWeighted.push({ value: leadTime, weight: mu > 0 ? mu : 1 })
      leadValues.push(leadTime)
    }
    if (unitCost > 0) {
      const valueWeight = stock > 0 ? stock * unitCost : unitCost
      unitWeighted.push({ value: unitCost, weight: valueWeight })
      unitValues.push(unitCost)
    }
    if (moq > 0) {
      moqWeighted.push({ value: moq, weight: mu > 0 ? mu : 1 })
      moqValues.push(moq)
    }
  }

  const demandStdPerDay = Math.sqrt(Math.max(0, sigmaSquares))

  const leadTimeDays = (() => {
    let numerator = 0
    let denominator = 0
    for (const sample of leadWeighted) {
      if (!Number.isFinite(sample.value) || !Number.isFinite(sample.weight) || sample.weight <= 0) continue
      numerator += sample.value * sample.weight
      denominator += sample.weight
    }
    if (denominator > 0) return numerator / denominator
    return median(leadValues, 0)
  })()

  const unitCost = (() => {
    let numerator = 0
    let denominator = 0
    for (const sample of unitWeighted) {
      if (!Number.isFinite(sample.value) || !Number.isFinite(sample.weight) || sample.weight <= 0) continue
      numerator += sample.value * sample.weight
      denominator += sample.weight
    }
    if (denominator > 0) return numerator / denominator
    return median(unitValues, 0)
  })()

  const moq = (() => {
    let numerator = 0
    let denominator = 0
    for (const sample of moqWeighted) {
      if (!Number.isFinite(sample.value) || !Number.isFinite(sample.weight) || sample.weight <= 0) continue
      numerator += sample.value * sample.weight
      denominator += sample.weight
    }
    if (denominator > 0) return numerator / denominator
    return median(moqValues, 0)
  })()

  return {
    demandMeanPerDay,
    demandStdPerDay,
    leadTimeDays,
    moq,
    unitCost,
    holdingCostRate,
    availableStock,
    skuCount: uniqueSkus.size,
    supplierCount: uniqueSuppliers.size,
  }
}

/** Liefert Supplier- und SKU-Auswahllisten für das What-If Studio. */
export function getOptions(): {
  suppliers: Array<{ id: string; name: string; skuCount: number }>
  skus: Array<{ id: string; name: string; supplierId?: string }>
} {
  const rows = readRows()
  const supplierMap = new Map<string, { name: string; skuCount: number }>()
  const skus: SkuOption[] = []

  for (const row of rows) {
    const sku = (row.sku ?? '').toString()
    if (!sku) continue
    const supplier = (row.supplier ?? '—').toString() || '—'
    skus.push({ id: sku, name: sku, supplierId: supplier })
    const current = supplierMap.get(supplier)
    if (current) current.skuCount += 1
    else supplierMap.set(supplier, { name: supplier, skuCount: 1 })
  }

  const suppliers: SupplierOption[] = Array.from(supplierMap.entries()).map(([id, info]) => ({
    id,
    name: info.name,
    skuCount: info.skuCount,
  }))

  suppliers.sort((a, b) => a.name.localeCompare(b.name, 'de-DE'))
  skus.sort((a, b) => a.name.localeCompare(b.name, 'de-DE'))

  return { suppliers, skus }
}
