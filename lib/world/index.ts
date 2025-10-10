export type WorldSignalKind =
  | 'holiday'
  | 'weather'
  | 'macro'
  | 'fx'
  | 'freight'
  | 'port'
  | 'promo'
  | 'strike'
  | 'custom'

export type WorldSignal = {
  id: string
  kind: WorldSignalKind
  region?: string
  supplierId?: string
  skuId?: string
  from: string
  to?: string
  tz?: string
  magnitude?: number
  units?: string
  meta?: Record<string, any>
  source: string
  updatedAt: string
  notes?: string
}

export type WorldSignalFilters = {
  region?: string
  supplierIds?: string[]
  skuIds?: string[]
  from?: string
  to?: string
}

export type WorldEffects = {
  demandAdjPct: number
  leadTimeAdjDays: number
  holdingCostAdjPct: number
  riskScoreDelta: number
  notes: string[]
}

const STATIC_SIGNALS: WorldSignal[] = [
  {
    id: 'holiday-black-friday-2025',
    kind: 'holiday',
    region: 'DE',
    from: '2025-11-28',
    to: '2025-11-29',
    magnitude: 0.15,
    units: 'relative',
    source: 'calendar',
    updatedAt: '2025-01-01T00:00:00Z',
    notes: 'Black Friday Nachfrageanstieg',
  },
  {
    id: 'port-rotterdam-congestion-2025',
    kind: 'port',
    region: 'EU',
    supplierId: 'SP02',
    from: '2025-12-01',
    to: '2025-12-10',
    magnitude: 0.6,
    units: 'index',
    source: 'ops',
    updatedAt: '2025-10-12T08:00:00Z',
    notes: 'Rotterdam congestion index',
  },
  {
    id: 'weather-snow-de-2025',
    kind: 'weather',
    region: 'DE',
    from: '2025-12-10',
    to: '2025-12-15',
    magnitude: 0.3,
    units: 'index',
    source: 'dwd',
    updatedAt: '2025-11-02T09:00:00Z',
    notes: 'Starker Schneefall erwartet',
  },
]

function normalizeDate(input?: string) {
  if (!input) return null
  return input.slice(0, 10)
}

function isWithinRange(signal: WorldSignal, filters?: WorldSignalFilters) {
  if (!filters) return true
  if (filters.region && signal.region && signal.region !== filters.region) return false
  if (filters.supplierIds && filters.supplierIds.length) {
    if (signal.supplierId && !filters.supplierIds.includes(signal.supplierId)) return false
    if (!signal.supplierId && filters.supplierIds.length) return false
  }
  if (filters.skuIds && filters.skuIds.length) {
    if (signal.skuId && !filters.skuIds.includes(signal.skuId)) return false
    if (!signal.skuId && filters.skuIds.length) return false
  }
  if (filters.from) {
    const from = normalizeDate(signal.to ?? signal.from)
    if (from && from < filters.from) return false
  }
  if (filters.to) {
    const to = normalizeDate(signal.from)
    if (to && to > filters.to) return false
  }
  return true
}

function readCustomSignals(): WorldSignal[] {
  if (typeof localStorage === 'undefined') return []
  try {
    const raw = localStorage.getItem('cp.world.signals')
    if (!raw) return []
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter((item) => item && item.id && item.kind)
  } catch {
    return []
  }
}

export function getWorldSignalsSync(filters?: WorldSignalFilters): WorldSignal[] {
  const custom = readCustomSignals()
  const merged = [...STATIC_SIGNALS, ...custom]
  return merged.filter((signal) => isWithinRange(signal, filters))
}

export async function getWorldSignals(filters?: WorldSignalFilters): Promise<WorldSignal[]> {
  return getWorldSignalsSync(filters)
}

function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value))
}

export function effectMap(signals: WorldSignal[]): WorldEffects {
  let demandAdj = 0
  let leadAdj = 0
  let holdingAdj = 0
  let risk = 0
  const notes: string[] = []

  for (const signal of signals) {
    const magnitude = signal.magnitude ?? 0
    switch (signal.kind) {
      case 'promo':
        demandAdj += magnitude || 0.12
        risk += 0.05
        notes.push(`Promo-Effekt ${Math.round((magnitude || 0.12) * 100)} % (${signal.source})`)
        break
      case 'holiday':
        demandAdj += magnitude || 0.08
        leadAdj += 1
        notes.push(`Feiertag ${signal.notes ?? ''}`.trim())
        break
      case 'weather':
        demandAdj += magnitude * 0.6
        leadAdj += 0.5
        risk += 0.08
        notes.push(`Wetterwarnung ${signal.notes ?? ''}`.trim())
        break
      case 'port':
        leadAdj += 2 + magnitude * 2
        risk += 0.1 + magnitude * 0.2
        notes.push(`Hafenstau ${signal.source} (${magnitude})`)
        break
      case 'freight':
      case 'macro':
      case 'fx':
        holdingAdj += magnitude * 0.05
        notes.push(`Kostenimpuls (${signal.kind})`)
        break
      case 'strike':
        leadAdj += 3 + magnitude
        risk += 0.2
        notes.push(`Streikrisiko ${signal.notes ?? ''}`.trim())
        break
      default:
        notes.push(signal.notes ?? `${signal.kind} Impact`)
        break
    }
  }

  return {
    demandAdjPct: clamp(demandAdj, -0.4, 0.6),
    leadTimeAdjDays: clamp(leadAdj, -2, 15),
    holdingCostAdjPct: clamp(holdingAdj, -0.05, 0.08),
    riskScoreDelta: clamp(risk, 0, 1),
    notes,
  }
}
