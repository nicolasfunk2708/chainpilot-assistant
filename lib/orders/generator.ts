'use client'

import { listInventoryRecords, type Filter } from '@/lib/data/selectors'
import { ensureForecastsReady } from '@/lib/data/manager'
import { normalizePolicy, type Policy } from '@/lib/policy/engine'
import { getWorldSignals, effectMap } from '@/lib/world/index'

export type OrderLine = {
  supplierId: string
  skuId: string
  orderQty: number
  unitCost: number
  totalCost: number
  deliveryDate: string
  policy?: Policy
  worldNotes?: string[]
  riskScore?: number
}

export type GenerateOrdersOptions = {
  filters?: Filter
  horizonDays?: number
}

const DEFAULT_HORIZON_DAYS = 14

function toISODate(date: Date) {
  return date.toISOString().slice(0, 10)
}

function addDays(base: Date, offset: number) {
  const copy = new Date(base.getTime())
  copy.setUTCDate(copy.getUTCDate() + Math.max(0, Math.round(offset)))
  return copy
}

function roundQty(value: number, increment = 1) {
  const inc = Math.max(1, Math.round(increment))
  return Math.ceil(Math.max(0, value) / inc) * inc
}

function computeSafetyStock(policy: Policy, muPerDay: number, sigmaPerDay: number, leadTimeDays: number) {
  const lt = Math.max(1, Number.isFinite(leadTimeDays) ? leadTimeDays : 1)
  const mean = Math.max(0, muPerDay)
  const sigma = Math.max(0, sigmaPerDay)
  const level = Math.max(0.5, Math.min(0.995, policy.serviceLevel ?? 0.95))

  if (policy.safetyStrategy === 'coverage') {
    const coverage = Math.max(1, policy.coverageDays ?? mean ? Math.min(60, (mean && lt ? lt : 21)) : 21)
    return mean * coverage
  }
  if (policy.safetyStrategy === 'leadtime_factor') {
    const factor = Math.max(0.1, policy.ltFactor ?? 1)
    return mean * lt * factor
  }

  // fixed: approximate via z-score
  const zTable: Record<number, number> = {
    80: 0.8416,
    85: 1.036,
    90: 1.2816,
    92: 1.4051,
    93: 1.4758,
    94: 1.5548,
    95: 1.6449,
    96: 1.751,
    97: 1.8808,
    98: 2.0537,
    99: 2.3263,
  }
  const pct = Math.round(level * 100)
  const z = zTable[pct as keyof typeof zTable] ?? 1.6449
  return z * sigma * Math.sqrt(lt)
}

function triggerDownload(content: string, filename: string) {
  const blob = new Blob([content], { type: 'text/csv;charset=utf-8;' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
  URL.revokeObjectURL(url)
}

/**
 * Generates order proposals for the supplied policy.
 */
export async function generateOrders(policy: Policy, options: GenerateOrdersOptions = {}): Promise<OrderLine[]> {
  const normalizedPolicy = normalizePolicy(policy)
  const records = listInventoryRecords(options.filters)
  if (!records.length) throw new Error('NO_DATA')

  const forecast = await ensureForecastsReady(options.filters)
  const bySku = new Map(forecast.profiles.map((p) => [p.sku, p]))
  const horizon = Math.max(1, Math.min(options.horizonDays ?? DEFAULT_HORIZON_DAYS, 120))
  const today = new Date()
  const signals = await getWorldSignals({
    supplierIds: options.filters?.supplierIds,
    skuIds: options.filters?.skuIds,
  })
  const worldEffects = effectMap(signals)

  const orders: OrderLine[] = []

  for (const record of records) {
    const skuProfile = bySku.get(record.sku)
    let muPerDay = skuProfile?.mean ?? 0
    let sigmaPerDay = skuProfile?.stddev ?? 0
    if (worldEffects.demandAdjPct) {
      muPerDay *= 1 + worldEffects.demandAdjPct
      sigmaPerDay *= 1 + Math.max(0, worldEffects.demandAdjPct)
    }
    if (muPerDay <= 0 && sigmaPerDay <= 0) continue

    const onHand = Math.max(0, Number(record.stock) || 0)
    const leadTimeDays = Math.max(1, (Number(record.leadTime) || 7) + worldEffects.leadTimeAdjDays)
    const moq = Math.max(0, Number(record.moq) || 0)
    const unitCost = Math.max(0, Number(record.unitCost) || 0)

    const safety = computeSafetyStock(normalizedPolicy, muPerDay, sigmaPerDay, leadTimeDays)
    const demandWindow = muPerDay * horizon
    const targetStock = demandWindow + safety
    const rawSuggestion = targetStock - onHand
    const suggestion = roundQty(Math.max(rawSuggestion, 0), 1)
    const adjusted = Math.max(suggestion, moq ? roundQty(moq, 1) : 0)

    if (adjusted <= 0) continue

    const deliveryDate = toISODate(addDays(today, leadTimeDays))
    const totalCost = unitCost > 0 ? adjusted * unitCost : 0

    orders.push({
      supplierId: record.supplier ?? '—',
      skuId: record.sku,
      orderQty: adjusted,
      unitCost,
      totalCost,
      deliveryDate,
      policy: normalizedPolicy,
      worldNotes: worldEffects.notes,
      riskScore: worldEffects.riskScoreDelta,
    })
  }

  return orders.sort((a, b) => {
    if (a.supplierId !== b.supplierId) return a.supplierId.localeCompare(b.supplierId, 'de-DE')
    return a.skuId.localeCompare(b.skuId, 'de-DE')
  })
}

/**
 * Exports order lines as CSV and triggers a download. Returns the CSV payload.
 */
export function exportOrdersCSV(orderLines: OrderLine[]): string {
  const header = ['supplierId', 'skuId', 'orderQty', 'unitCost', 'totalCost', 'deliveryDate']
  const csv = [
    header.join(','),
    ...orderLines.map((line) =>
      [
        line.supplierId,
        line.skuId,
        line.orderQty,
        line.unitCost.toFixed(4),
        line.totalCost.toFixed(2),
        line.deliveryDate,
      ].join(','),
    ),
  ].join('\n')

  if (typeof window !== 'undefined') {
    const now = new Date()
    const stamp = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}_${String(now.getHours()).padStart(2, '0')}${String(now.getMinutes()).padStart(2, '0')}`
    triggerDownload(csv, `order_proposals_${stamp}.csv`)
  }

  return csv
}

/**
 * Placeholder for connector dispatch – to be extended with ERP integrations.
 */
export async function sendOrdersToSuppliers(_orderLines: OrderLine[]): Promise<{ ok: boolean; message: string }> {
  return { ok: false, message: 'Direct dispatch not yet implemented. Please use CSV export.' }
}
