import { getInventoryAggregate, listInventoryRecords, getForecastStatsMap, getForecastSeriesMap, type Filter, type Aggregate, type InventoryRecord } from '@/lib/data/selectors'

export type SimulationSkuDetail = {
  skuId: string
  supplierId?: string
  demandMeanPerDay: number
  demandStdPerDay: number
  leadTimeDays: number
  unitCost: number
  holdingCostRate: number
  availableStock: number
  moq?: number
  forecast: Array<{ date: string; demand: number }>
}

export type SimulationDataset = {
  aggregate: Aggregate
  items: SimulationSkuDetail[]
}

function resolveLeadTime(record: InventoryRecord, fallback: number) {
  if (record.leadTime && record.leadTime > 0) return record.leadTime
  return fallback > 0 ? fallback : 1
}

function resolveUnitCost(record: InventoryRecord, fallback: number) {
  if (record.unitCost && record.unitCost > 0) return record.unitCost
  return fallback > 0 ? fallback : 0
}

function resolveHoldingRate(record: InventoryRecord, fallback: number) {
  if (typeof record.holdingCostRate === 'number' && Number.isFinite(record.holdingCostRate)) {
    return record.holdingCostRate
  }
  return fallback
}

export function loadSimulationDataset(filters?: Filter): SimulationDataset {
  const aggregate = getInventoryAggregate(filters)
  const records = listInventoryRecords(filters)
  const statsMap = getForecastStatsMap()
  const seriesMap = getForecastSeriesMap()
  const defaultHolding = aggregate.holdingCostRate ?? 0.2

  const items: SimulationSkuDetail[] = []
  for (const record of records) {
    const stats = statsMap.get(record.sku)
    const future = seriesMap.get(record.sku) ?? []
    const demandMeanPerDay = stats?.mu ?? 0
    const demandStdPerDay = stats?.sigma ?? 0
    items.push({
      skuId: record.sku,
      supplierId: record.supplier,
      demandMeanPerDay,
      demandStdPerDay,
      leadTimeDays: resolveLeadTime(record, aggregate.leadTimeDays),
      unitCost: resolveUnitCost(record, aggregate.unitCost),
      holdingCostRate: resolveHoldingRate(record, defaultHolding),
      availableStock: record.stock,
      moq: record.moq,
      forecast: future,
    })
  }

  return { aggregate, items }
}
