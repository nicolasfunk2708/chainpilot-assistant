type AnyRow = Record<string, any>

const DATASET_KEYS = ['cp.analysis.rows', 'cp.abc.rows', 'cp.rows', 'chainpilot.dataset', 'chainpilot:rows', 'uploadRows']
const MAPPING_KEYS = ['cp.analysis.mapping', 'cp.abc.mapping', 'cp.mapping', 'chainpilot.mapping', 'mapping']
const FORECAST_KEY = 'cp.forecast.future'
const HOLDING_RATE_KEY = 'cp.eoq.storageCostPct'
const EOQ_RESULTS_KEY = 'cp.eoq.results'

const SKU_ALIASES = ['sku', 'SKU', 'item', 'article', 'product']
const SUPPLIER_ALIASES = ['supplier', 'Supplier', 'vendor', 'lieferant']
const STOCK_ALIASES = ['stock', 'onHand', 'onhand', 'inventory', 'availableStock']
const UNIT_COST_ALIASES = ['unitCost', 'price_unit', 'pricePerUnit', 'price', 'cost', 'unit_cost']
const LEADTIME_ALIASES = ['leadtime', 'leadTime', 'leadTimeDays', 'lt', 'lead_time']
const MOQ_ALIASES = ['moq', 'MOQ', 'minOrderQty', 'minOrderQuantity']
const HOLDING_RATE_ALIASES = ['holdingCostRate', 'holding_rate', 'holdingRate', 'storageCostPct', 'storageCost', 'holding_cost_rate', 'holding_cost', 'carryingCostRate']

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

export type ForecastPoint = { sku?: string | null; date?: string | null; demand?: number | null }
export type ForecastStats = Map<string, { mu: number; sigma: number }>

export type InventoryRecord = {
  sku: string
  supplier?: string
  stock: number
  unitCost?: number
  leadTime?: number
  moq?: number
  holdingCostRate?: number
}

function readStorage<T = unknown>(key: string): T | null {
  if (typeof window !== 'undefined' && window?.localStorage) {
    try {
      const raw = window.localStorage.getItem(key)
      if (raw) return JSON.parse(raw) as T
    } catch {
      /* ignore */
    }
  }
  const g = globalThis as any
  if (g && typeof g === 'object') {
    const stores = ['__CHAINPILOT_STORAGE__', '__CHAINPILOT_DATA__', '__CHAINPILOT_DATASET__']
    for (const storeKey of stores) {
      const store = g?.[storeKey]
      if (store && typeof store === 'object' && key in store) {
        return store[key] as T
      }
    }
  }
  return null
}

function ensureArray<T>(value: unknown): T[] {
  if (!value) return []
  if (Array.isArray(value)) return value as T[]
  return []
}

function toNumber(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string') {
    const cleaned = value.replace(/[^0-9,.-]/g, '').replace(',', '.')
    const parsed = Number(cleaned)
    if (Number.isFinite(parsed)) return parsed
  }
  return 0
}

function clampRate(value: number | undefined) {
  if (typeof value !== 'number' || Number.isNaN(value)) return undefined
  const normalized = value > 1 ? value / 100 : value
  return Math.min(1, Math.max(0, normalized))
}

function pickDataset() {
  let rows: AnyRow[] = []
  let mapping: Record<string, string> | null = null
  for (const key of DATASET_KEYS) {
    const maybe = ensureArray<AnyRow>(readStorage(key))
    if (maybe.length) { rows = maybe; break }
  }
  for (const key of MAPPING_KEYS) {
    const map = readStorage<Record<string, string>>(key)
    if (map) { mapping = map; break }
  }
  return { rows, mapping }
}

function fieldValue(row: AnyRow, mapping: Record<string, string> | null, aliases: string[]): any {
  for (const alias of aliases) {
    if (!alias) continue
    const column = mapping?.[alias] ?? alias
    if (column && row[column] !== undefined) return row[column]
  }
  return undefined
}

function loadInventoryRecords(filters?: Filter) {
  const { rows, mapping } = pickDataset()
  if (!rows.length || !mapping) throw new Error('NO_DATA')

  const supplierFilter = filters?.supplierIds ? new Set(filters.supplierIds) : null
  const skuFilter = filters?.skuIds ? new Set(filters.skuIds) : null

  const records: InventoryRecord[] = []

  for (const row of rows) {
    const skuRaw = fieldValue(row, mapping, [mapping.sku, ...SKU_ALIASES])
    const sku = String(skuRaw ?? '').trim()
    if (!sku) continue
    if (skuFilter && !skuFilter.has(sku)) continue

    const supplierRaw = fieldValue(row, mapping, [mapping.supplier, ...SUPPLIER_ALIASES])
    const supplier = supplierRaw != null ? String(supplierRaw).trim() : undefined
    if (supplierFilter && supplier && !supplierFilter.has(supplier)) continue

    const stock = Math.max(0, toNumber(fieldValue(row, mapping, [mapping.stock, mapping.onHand, mapping.onhand, ...STOCK_ALIASES])))
    const unitCostVal = fieldValue(row, mapping, [mapping.unitCost, mapping.price_unit, ...UNIT_COST_ALIASES])
    const unitCost = toNumber(unitCostVal)
    const leadTime = toNumber(fieldValue(row, mapping, [mapping.leadtime, ...LEADTIME_ALIASES]))
    const moq = toNumber(fieldValue(row, mapping, [mapping.moq, ...MOQ_ALIASES]))
    const rateRaw = fieldValue(row, mapping, [mapping.holdingCostRate, ...HOLDING_RATE_ALIASES])
    const holdingCostRate = clampRate(toNumber(rateRaw || undefined))

    records.push({
      sku,
      supplier,
      stock,
      unitCost: unitCost > 0 ? unitCost : undefined,
      leadTime: leadTime > 0 ? leadTime : undefined,
      moq: moq > 0 ? moq : undefined,
      holdingCostRate,
    })
  }

  if (!records.length) throw new Error('NO_DATA')
  return records
}

function readForecastStats(): ForecastStats {
  const points = ensureArray<ForecastPoint>(readStorage(FORECAST_KEY))
  const bySku = new Map<string, number[]>()
  for (const pt of points) {
    const sku = String(pt?.sku ?? '').trim()
    if (!sku) continue
    const demand = Number(pt?.demand ?? 0)
    if (!Number.isFinite(demand)) continue
    if (!bySku.has(sku)) bySku.set(sku, [])
    bySku.get(sku)!.push(Math.max(0, demand))
  }
  const stats: ForecastStats = new Map()
  bySku.forEach((arr, sku) => {
    const mu = mean(arr)
    const sigma = stddev(arr)
    stats.set(sku, { mu, sigma })
  })
  return stats
}

/** Liefert Forecast-Zeitreihen (zukünftige Nachfragepunkte) je SKU. */
export function getForecastSeriesMap(limit = 180): Map<string, Array<{ date: string; demand: number }>> {
  const points = ensureArray<ForecastPoint>(readStorage(FORECAST_KEY))
  const series = new Map<string, Array<{ date: string; demand: number }>>()
  for (const pt of points) {
    const sku = String(pt?.sku ?? '').trim()
    if (!sku) continue
    const rawDate = typeof pt?.date === 'string' ? pt.date.slice(0, 10) : null
    if (!rawDate) continue
    const demand = Number(pt?.demand ?? 0)
    if (!Number.isFinite(demand)) continue
    if (!series.has(sku)) series.set(sku, [])
    series.get(sku)!.push({ date: rawDate, demand: Math.max(0, demand) })
  }
  series.forEach((arr, key) => {
    arr.sort((a, b) => a.date.localeCompare(b.date))
    if (limit > 0 && arr.length > limit) {
      series.set(key, arr.slice(0, limit))
    }
  })
  return series
}

function readGlobalHoldingRate() {
  const raw = readStorage<number | null>(HOLDING_RATE_KEY)
  return clampRate(raw ?? undefined) ?? 0.20
}

function readEoqSnapshots() {
  const rows = ensureArray<any>(readStorage(EOQ_RESULTS_KEY))
  const map = new Map<string, { leadTimeDays?: number; unitCost?: number; onHand?: number; holdingCostRate?: number; moq?: number }>()
  for (const r of rows) {
    const sku = String(r?.sku ?? '').trim()
    if (!sku) continue
    map.set(sku, {
      leadTimeDays: Number(r?.leadTimeDays),
      unitCost: Number(r?.unitCost),
      onHand: Number(r?.onHand),
      holdingCostRate: r?.holdingCostRate != null ? Number(r.holdingCostRate) : Number(r?.storageCostPct),
      moq: Number(r?.moq),
    })
  }
  return map
}

function mean(values: number[]) {
  const valid = values.filter((v) => Number.isFinite(v))
  if (!valid.length) return 0
  return valid.reduce((sum, value) => sum + value, 0) / valid.length
}

function stddev(values: number[]) {
  const valid = values.filter((v) => Number.isFinite(v))
  if (!valid.length) return 0
  const m = mean(valid)
  const variance = valid.reduce((sum, value) => sum + (value - m) * (value - m), 0) / valid.length
  return Math.sqrt(Math.max(variance, 0))
}

/** Aggregiert Forecast- und Inventardaten für Simulationen. */
export function getInventoryAggregate(filters?: Filter): Aggregate {
  const records = loadInventoryRecords(filters)
  const forecastStats = readForecastStats()
  const eoqMap = readEoqSnapshots()

  let demandMeanPerDay = 0
  let sigmaSquares = 0
  let availableStock = 0

  let leadNumerator = 0
  let leadDenominator = 0
  const leadValues: number[] = []

  let unitNumerator = 0
  let unitDenominator = 0
  const unitValues: number[] = []

  let holdingNumerator = 0
  let holdingDenominator = 0
  const holdingValues: number[] = []

  let moqNumerator = 0
  let moqDenominator = 0
  const moqValues: number[] = []

  const uniqueSkus = new Set<string>()
  const uniqueSuppliers = new Set<string>()

  for (const record of records) {
    const stats = forecastStats.get(record.sku)
    if (!stats) continue

    const eoq = eoqMap.get(record.sku)
    const stock = record.stock > 0 ? record.stock : Math.max(0, Number(eoq?.onHand) || 0)
    const unitCost = record.unitCost ?? (eoq?.unitCost && Number(eoq.unitCost) > 0 ? Number(eoq.unitCost) : undefined)
    const leadTime = record.leadTime ?? (eoq?.leadTimeDays && Number(eoq.leadTimeDays) > 0 ? Number(eoq.leadTimeDays) : undefined)
    const moq = record.moq ?? (eoq?.moq && Number(eoq.moq) > 0 ? Number(eoq.moq) : undefined)
    const holdingRateCandidate = record.holdingCostRate ?? clampRate(eoq?.holdingCostRate)

    const mu = Math.max(0, stats.mu)
    const sigma = Math.max(0, stats.sigma)

    demandMeanPerDay += mu
    sigmaSquares += sigma * sigma
    availableStock += stock

    const leadWeight = mu > 0 ? mu : (stock > 0 ? stock : 1)
    if (leadTime && leadTime > 0) {
      leadNumerator += leadTime * leadWeight
      leadDenominator += leadWeight
      leadValues.push(leadTime)
    }

    const stockValue = unitCost && unitCost > 0 ? stock * unitCost : 0
    const unitWeight = stockValue > 0 ? stockValue : (unitCost && unitCost > 0 ? unitCost : 0)
    if (unitCost && unitCost > 0) {
      unitNumerator += unitCost * (unitWeight > 0 ? unitWeight : 1)
      unitDenominator += unitWeight > 0 ? unitWeight : 1
      unitValues.push(unitCost)
    }

    const holdingRate = holdingRateCandidate
    if (holdingRate !== undefined) {
      const holdingWeight = stockValue > 0 ? stockValue : 1
      holdingNumerator += holdingRate * holdingWeight
      holdingDenominator += holdingWeight
      holdingValues.push(holdingRate)
    }

    const moqWeight = mu > 0 ? mu : 1
    if (moq !== undefined && moq > 0) {
      moqNumerator += moq * moqWeight
      moqDenominator += moqWeight
      moqValues.push(moq)
    }

    uniqueSkus.add(record.sku)
    if (record.supplier) uniqueSuppliers.add(record.supplier)
  }

  if (!uniqueSkus.size) throw new Error('NO_DATA')

  const holdingCostRate =
    holdingDenominator > 0
      ? holdingNumerator / holdingDenominator
      : (holdingValues.length ? mean(holdingValues) : readGlobalHoldingRate())

  const moq =
    moqDenominator > 0
      ? moqNumerator / moqDenominator
      : (moqValues.length ? mean(moqValues) : 0)

  const unitCost =
    unitDenominator > 0
      ? unitNumerator / unitDenominator
      : (unitValues.length ? mean(unitValues) : 0)

  const leadTimeDays =
    leadDenominator > 0
      ? leadNumerator / leadDenominator
      : (leadValues.length ? mean(leadValues) : 0)

  return {
    demandMeanPerDay,
    demandStdPerDay: Math.sqrt(Math.max(0, sigmaSquares)),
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
  const { rows, mapping } = pickDataset()
  if (!rows.length || !mapping) return { suppliers: [], skus: [] }

  const supplierMap = new Map<string, { name: string; skuCount: number }>()
  const skus: SkuOption[] = []

  for (const row of rows) {
    const skuRaw = fieldValue(row, mapping, [mapping.sku, ...SKU_ALIASES])
    const sku = String(skuRaw ?? '').trim()
    if (!sku) continue

    const supplierRaw = fieldValue(row, mapping, [mapping.supplier, ...SUPPLIER_ALIASES])
    const supplier = supplierRaw != null ? String(supplierRaw).trim() : '—'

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

/** Gibt die aufbereiteten Inventardatensätze inkl. Mapping zurück. */
export function listInventoryRecords(filters?: Filter): InventoryRecord[] {
  return loadInventoryRecords(filters)
}

/** Liefert Forecast-Mu/Sigma je SKU, basierend auf cp.forecast.future. */
export function getForecastStatsMap(): ForecastStats {
  return readForecastStats()
}
