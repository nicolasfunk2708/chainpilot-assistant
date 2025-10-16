import { addDays as addDaysUTC } from '@/lib/inventory/local_eoq'

type TimeseriesRow = { sku: string; date: string | Date; demand: number }
type ForecastAggregation = 'daily' | 'weekly' | 'monthly'

let lastDailyDemandBySku: Map<string, Map<string, number>> = new Map()

function diffDays(aISO: string, bISO: string) {
  const a = Date.parse(aISO + 'T00:00:00Z')
  const b = Date.parse(bISO + 'T00:00:00Z')
  return Math.max(1, Math.round((b - a) / (24 * 3600 * 1000)))
}

function groupFutureBySku(fut: TimeseriesRow[]) {
  const bySku = new Map<string, Map<string, number>>() // date->sum
  for (const r of fut) {
    const sku = String(r.sku)
    const d = String(r.date).slice(0, 10)
    if (!bySku.has(sku)) bySku.set(sku, new Map())
    const m = bySku.get(sku)!
    m.set(d, (m.get(d) || 0) + (Number(r.demand) || 0))
  }
  const steps = new Map<string, { date: string; qty: number }[]>()
  for (const [sku, m] of bySku) {
    const arr = Array.from(m.entries())
      .map(([date, qty]) => ({ date, qty }))
      .sort((a, b) => a.date.localeCompare(b.date))
    steps.set(sku, arr)
  }
  return steps
}

function defaultGapForAgg(agg?: ForecastAggregation) {
  if (agg === 'weekly') return 7
  if (agg === 'monthly') return 30
  return 1
}

export function buildDailyDemandBySku(fut: TimeseriesRow[], agg?: ForecastAggregation) {
  const stepsBySku = groupFutureBySku(fut)
  const out = new Map<string, Map<string, number>>() // sku -> (date -> daily qty)
  const fallbackGap = defaultGapForAgg(agg)

  for (const [sku, steps] of stepsBySku) {
    const daily = new Map<string, number>()
    if (steps.length === 0) {
      out.set(sku, daily)
      continue
    }

    for (let i = 0; i < steps.length; i++) {
      const cur = steps[i]
      const curDate = String(cur.date).slice(0, 10)
      const nextStartRaw = steps[i + 1]?.date ?? addDaysUTC(curDate, fallbackGap)
      const nextStart = typeof nextStartRaw === 'string' ? nextStartRaw : String(nextStartRaw).slice(0, 10)
      const span = Math.max(1, diffDays(curDate, nextStart))
      const perDay = (Number(cur.qty) || 0) / span
      for (let d = 0; d < span; d++) {
        const day = addDaysUTC(curDate, d)
        daily.set(day, (daily.get(day) || 0) + perDay)
      }
    }
    out.set(sku, daily)
  }

  lastDailyDemandBySku = out
  return out
}

export function getForecastForSku(sku: string, days: number): Array<{ date: string; demand: number }> {
  const series = lastDailyDemandBySku.get(sku)
  if (!series) return []
  const entries = Array.from(series.entries())
  const limit = Number.isFinite(days) && days > 0 ? Math.min(entries.length, Math.floor(days)) : entries.length
  return entries.slice(0, limit).map(([date, demand]) => ({ date: String(date).slice(0, 10), demand }))
}
