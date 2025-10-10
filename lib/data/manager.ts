'use client'

import { getInventoryAggregate, listInventoryRecords, type Filter, type InventoryRecord } from '@/lib/data/selectors'
import { getWorldSignals, getWorldSignalsSync, effectMap, type WorldEffects } from '@/lib/world/index'

const FORECAST_META_KEY = 'cp.agent.forecastMeta'
const FORECAST_FUTURE_KEY = 'cp.forecast.future'
const FORECAST_CONFIG_KEY = 'cp.forecast.config'
const STALENESS_MS = 30 * 60 * 1000
const MAX_HISTORY_DAYS = 365
const MAX_FORECAST_HORIZON = 120

type TimeseriesEntry = { sku: string; date: string; demand: number }

export type ForecastMetrics = {
  mape: number
  smape: number
  mase: number
}

export type ForecastProfile = {
  sku: string
  supplierId?: string
  bestModel: string
  metrics: ForecastMetrics
  historyCount: number
  mean: number
  stddev: number
  horizonDays: number
  forecast: Array<{ date: string; demand: number }>
}

export type ForecastBatchResult = {
  ready: boolean
  updatedAt?: number
  horizonDays: number
  profiles: ForecastProfile[]
  warnings?: string[]
  worldEffects?: WorldEffects
}

export type InventorySnapshot = {
  skuCount: number
  supplierCount: number
  demandMeanPerDay: number
  demandStdPerDay: number
  leadTimeDays: number
  availableStock: number
  unitCost: number
  inventoryValue: number
  holdingCostRate: number
  moq: number
  worldEffects?: WorldEffects
}

let inMemoryForecast: ForecastBatchResult | null = null

function isBrowser() {
  return typeof window !== 'undefined' && typeof window.localStorage !== 'undefined'
}

function readJSON<T>(key: string): T | null {
  if (!isBrowser()) return null
  try {
    const raw = window.localStorage.getItem(key)
    return raw ? (JSON.parse(raw) as T) : null
  } catch {
    return null
  }
}

function writeJSON(key: string, value: unknown) {
  if (!isBrowser()) return
  try {
    window.localStorage.setItem(key, JSON.stringify(value))
  } catch {
    /* ignore */
  }
}

function addDaysISO(iso: string, offset: number) {
  const date = new Date(`${iso}T00:00:00Z`)
  date.setUTCDate(date.getUTCDate() + offset)
  return date.toISOString().slice(0, 10)
}

function buildDailySeries(entries: TimeseriesEntry[]): { dates: string[]; values: number[] } {
  if (!entries.length) return { dates: [], values: [] }
  const sorted = [...entries].sort((a, b) => a.date.localeCompare(b.date))
  const start = sorted[0].date
  const end = sorted[sorted.length - 1].date
  const dayMap = new Map<string, number>()
  for (const entry of sorted) {
    const key = entry.date
    dayMap.set(key, (dayMap.get(key) || 0) + Math.max(0, Number(entry.demand) || 0))
  }

  const dates: string[] = []
  const values: number[] = []
  let cursor = start
  let safety = 0
  while (cursor <= end && safety < MAX_HISTORY_DAYS) {
    dates.push(cursor)
    values.push(dayMap.get(cursor) ?? 0)
    cursor = addDaysISO(cursor, 1)
    safety += 1
  }
  return { dates, values }
}

type CandidateModel = {
  name: string
  label: string
  params?: Record<string, number>
  forecastOne(history: number[]): number
  forecastHorizon(history: number[], horizon: number): number[]
}

function movingAverage(window: number): CandidateModel {
  return {
    name: window >= 14 ? 'autosarima' : 'ma',
    label: `MA-${window}`,
    params: { window },
    forecastOne(history) {
      const slice = history.slice(-window)
      if (!slice.length) return history.at(-1) ?? 0
      return slice.reduce((sum, val) => sum + val, 0) / slice.length
    },
    forecastHorizon(history, horizon) {
      const point = this.forecastOne(history)
      return Array.from({ length: horizon }, () => Math.max(0, point))
    },
  }
}

function exponentialSmoothing(alpha: number): CandidateModel {
  return {
    name: 'autoets',
    label: `SES α=${alpha}`,
    params: { alpha },
    forecastOne(history) {
      if (!history.length) return 0
      let level = history[0]
      for (let i = 1; i < history.length; i += 1) {
        level = alpha * history[i] + (1 - alpha) * level
      }
      return level
    },
    forecastHorizon(history, horizon) {
      const point = this.forecastOne(history)
      return Array.from({ length: horizon }, () => Math.max(0, point))
    },
  }
}

function tsb(alpha = 0.3, beta = 0.1): CandidateModel {
  return {
    name: 'tsb',
    label: `TSB α=${alpha},β=${beta}`,
    params: { alpha, beta },
    forecastOne(history) {
      if (!history.length) return 0
      let demand = history[0] || 0
      let prob = history[0] > 0 ? 1 : 0.2
      for (let i = 1; i < history.length; i += 1) {
        const y = Math.max(0, history[i])
        const occurrence = y > 0 ? 1 : 0
        prob = prob + alpha * (occurrence - prob)
        demand = demand + beta * (y - demand)
      }
      return Math.max(0, prob * demand)
    },
    forecastHorizon(history, horizon) {
      const point = this.forecastOne(history)
      return Array.from({ length: horizon }, () => Math.max(0, point))
    },
  }
}

const CANDIDATES: CandidateModel[] = [
  movingAverage(7),
  movingAverage(14),
  exponentialSmoothing(0.35),
  exponentialSmoothing(0.55),
  tsb(0.3, 0.2),
]

function evaluateModel(history: number[], model: CandidateModel) {
  const n = history.length
  if (n < 6) return { mape: Number.POSITIVE_INFINITY, smape: Number.POSITIVE_INFINITY, mase: Number.POSITIVE_INFINITY }

  const holdout = Math.max(3, Math.min(14, Math.floor(n * 0.2)))
  const start = n - holdout
  const actuals: number[] = []
  const forecasts: number[] = []

  for (let i = start; i < n; i += 1) {
    const train = history.slice(0, i)
    const forecast = model.forecastOne(train)
    actuals.push(history[i])
    forecasts.push(forecast)
  }

  let sumA = 0
  let sumSM = 0
  let sumSErr = 0
  let sumNaive = 0
  for (let i = 0; i < actuals.length; i += 1) {
    const a = Math.max(0, actuals[i])
    const f = Math.max(0, forecasts[i])
    if (a > 1e-6) {
      sumA += Math.abs(a - f) / Math.max(a, 1e-6)
    }
    const denom = (Math.abs(a) + Math.abs(f)) / 2 || 1
    sumSM += Math.abs(a - f) / denom
    sumSErr += Math.abs(a - f)
    if (i > 0) {
      sumNaive += Math.abs(actuals[i] - actuals[i - 1])
    }
  }

  const mape = (sumA / actuals.length) * 100
  const smape = (sumSM / actuals.length) * 100
  const mase = sumNaive > 0 ? sumSErr / (sumNaive / Math.max(1, actuals.length - 1)) : Number.POSITIVE_INFINITY
  return { mape, smape, mase }
}

function mean(values: number[]) {
  if (!values.length) return 0
  return values.reduce((sum, value) => sum + value, 0) / values.length
}

function stddev(values: number[]) {
  if (values.length < 2) return 0
  const m = mean(values)
  const variance = values.reduce((sum, value) => sum + (value - m) ** 2, 0) / (values.length - 1)
  return Math.sqrt(Math.max(variance, 0))
}

function buildSupplierMap(records: InventoryRecord[]) {
  const map = new Map<string, string | undefined>()
  for (const record of records) {
    map.set(record.sku, record.supplier)
  }
  return map
}

function gatherTimeseries(): TimeseriesEntry[] {
  const raw = readJSON<TimeseriesEntry[]>('cp.forecast.timeseries') || []
  return raw.map((entry) => ({
    sku: String(entry?.sku ?? '').trim(),
    date: String(entry?.date ?? '').slice(0, 10),
    demand: Number(entry?.demand ?? 0) || 0,
  })).filter((entry) => entry.sku && entry.date)
}

function ensureConfig(horizonDays: number) {
  const existing = readJSON<Record<string, any>>(FORECAST_CONFIG_KEY) || {}
  const timestamp = Date.now()
  const next = {
    method: existing.method ?? 'autoets',
    aggregation: existing.aggregation ?? 'daily',
    horizonDays,
    timestamp,
  }
  writeJSON(FORECAST_CONFIG_KEY, next)
}

function persistForecast(result: ForecastBatchResult) {
  if (!isBrowser()) return
  writeJSON(FORECAST_META_KEY, result)
  const allPoints = result.profiles.flatMap((profile) =>
    profile.forecast.map((point) => ({
      sku: profile.sku,
      date: point.date,
      demand: point.demand,
    })),
  )
  writeJSON(FORECAST_FUTURE_KEY, allPoints)
  ensureConfig(result.horizonDays)
  try {
    window.dispatchEvent(new Event('cp:forecast:ready'))
  } catch {
    /* ignore */
  }
}

async function computeForecastBatch(records: InventoryRecord[]): Promise<ForecastBatchResult> {
  const entries = gatherTimeseries()
  if (!entries.length) {
    return { ready: false, horizonDays: MAX_FORECAST_HORIZON, profiles: [], warnings: ['NO_TIMESERIES'] }
  }

  const supplierMap = buildSupplierMap(records)
  const bySku = new Map<string, TimeseriesEntry[]>()
  for (const entry of entries) {
    if (!bySku.has(entry.sku)) bySku.set(entry.sku, [])
    bySku.get(entry.sku)!.push(entry)
  }

  const profiles: ForecastProfile[] = []
  const horizonDays = MAX_FORECAST_HORIZON
  const updatedAt = Date.now()

  bySku.forEach((skuEntries, sku) => {
    const { dates, values } = buildDailySeries(skuEntries)
    if (!values.length) return
    const history = values.slice(-MAX_HISTORY_DAYS)

    let best = { model: CANDIDATES[0], metrics: evaluateModel(history, CANDIDATES[0]) }
    for (let i = 1; i < CANDIDATES.length; i += 1) {
      const candidate = CANDIDATES[i]
      const metrics = evaluateModel(history, candidate)
      const better =
        metrics.smape < best.metrics.smape - 0.1 ||
        (Math.abs(metrics.smape - best.metrics.smape) <= 0.1 && metrics.mape < best.metrics.mape) ||
        (Math.abs(metrics.smape - best.metrics.smape) <= 0.1 && Math.abs(metrics.mape - best.metrics.mape) <= 0.1 && metrics.mase < best.metrics.mase)
      if (better) best = { model: candidate, metrics }
    }

    const forecastValues = best.model.forecastHorizon(history, horizonDays).map((value) => Math.max(0, Number.isFinite(value) ? value : 0))
    const future: Array<{ date: string; demand: number }> = []
    const lastDate = dates.length ? dates[dates.length - 1] : new Date().toISOString().slice(0, 10)
    for (let i = 0; i < forecastValues.length; i += 1) {
      future.push({ date: addDaysISO(lastDate, i + 1), demand: forecastValues[i] })
    }

    profiles.push({
      sku,
      supplierId: supplierMap.get(sku),
      bestModel: best.model.name,
      metrics: best.metrics,
      historyCount: history.length,
      mean: mean(history.slice(-90)),
      stddev: stddev(history.slice(-90)),
      horizonDays,
      forecast: future,
    })
  })

  const result: ForecastBatchResult = { ready: profiles.length > 0, horizonDays, profiles, updatedAt }
  return result
}

async function applyWorldAdjustments(result: ForecastBatchResult, filters?: Filter): Promise<ForecastBatchResult> {
  const signals = await getWorldSignals({
    supplierIds: filters?.supplierIds,
    skuIds: filters?.skuIds,
  })
  const worldEffects = effectMap(signals)
  if (worldEffects.demandAdjPct !== 0) {
    result = {
      ...result,
      profiles: result.profiles.map((profile) => ({
        ...profile,
        mean: profile.mean * (1 + worldEffects.demandAdjPct),
        forecast: profile.forecast.map((entry) => ({
          ...entry,
          demand: Math.max(0, entry.demand * (1 + worldEffects.demandAdjPct)),
        })),
      })),
    }
  }
  return { ...result, worldEffects }
}

async function filterProfiles(result: ForecastBatchResult, filters?: Filter): Promise<ForecastBatchResult> {
  if (!filters || (!filters.skuIds && !filters.supplierIds)) {
    return applyWorldAdjustments(result, filters)
  }
  const skuSet = filters.skuIds ? new Set(filters.skuIds) : null
  const supplierSet = filters.supplierIds ? new Set(filters.supplierIds) : null
  const profiles = result.profiles.filter((profile) => {
    if (skuSet && !skuSet.has(profile.sku)) return false
    if (supplierSet && profile.supplierId && !supplierSet.has(profile.supplierId)) return false
    if (supplierSet && !profile.supplierId) return false
    return true
  })
  return applyWorldAdjustments({ ...result, profiles }, filters)
}

/**
 * Ensures forecast batches are available and fresh. Generates forecasts if the cache is cold.
 */
export async function ensureForecastsReady(filters?: Filter): Promise<ForecastBatchResult> {
  if (!isBrowser()) throw new Error('Forecasting requires a browser runtime.')

  const records = (() => {
    try {
      return listInventoryRecords()
    } catch {
      return []
    }
  })()

  const cached = inMemoryForecast ?? readJSON<ForecastBatchResult>(FORECAST_META_KEY)
  const isFresh = cached && cached.updatedAt && Date.now() - cached.updatedAt < STALENESS_MS

  let baseResult: ForecastBatchResult
  if (cached && isFresh) {
    baseResult = cached
  } else {
    baseResult = await computeForecastBatch(records)
    inMemoryForecast = baseResult
    if (baseResult.ready) persistForecast(baseResult)
  }

  return filterProfiles(baseResult, filters)
}

/**
 * Aggregates current inventory KPIs based on uploaded datasets.
 */
export function getInventorySnapshot(filters?: Filter): InventorySnapshot | null {
  try {
    const agg = getInventoryAggregate(filters)
    const inventoryValue = agg.availableStock * agg.unitCost
    const signals = readWorldSync({
      supplierIds: filters?.supplierIds,
      skuIds: filters?.skuIds,
    })
    const effects = effectMap(signals)
    const adjDemand = agg.demandMeanPerDay * (1 + effects.demandAdjPct)
    const adjStd = agg.demandStdPerDay * (1 + Math.max(0, effects.demandAdjPct))
    const adjLead = agg.leadTimeDays + effects.leadTimeAdjDays
    const adjHolding = agg.holdingCostRate + effects.holdingCostAdjPct
    return {
      skuCount: agg.skuCount,
      supplierCount: agg.supplierCount,
      demandMeanPerDay: Math.max(0, adjDemand),
      demandStdPerDay: Math.max(0, adjStd),
      leadTimeDays: Math.max(0, adjLead),
      availableStock: agg.availableStock,
      unitCost: agg.unitCost,
      inventoryValue,
      holdingCostRate: adjHolding,
      moq: agg.moq,
      worldEffects: effects,
    }
  } catch (error: any) {
    if (error instanceof Error && error.message === 'NO_DATA') return null
    throw error
  }
}

/**
 * Checks whether a dataset is currently available.
 */
export function hasDataset(): boolean {
  try {
    const records = listInventoryRecords()
    return records.length > 0
  } catch {
    return false
  }
}
function readWorldSync(filters?: Filter) {
  return getWorldSignalsSync({
    supplierIds: filters?.supplierIds,
    skuIds: filters?.skuIds,
  })
}
