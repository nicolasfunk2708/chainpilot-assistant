// =============================================
// app/eoq/page.tsx – EOQ-Tabelle + SKU-Simulation + Global-Chart
// - Liest Forecast-Übergabe (cp.forecast.config + cp.forecast.future)
// - Liest ABC-Daten (cp.rows + cp.mapping) & Thresholds (cp.abc.thresholds)
// - EOQ/ROP pro SKU mit Leadtime aus ABC-Daten (kein Default-LT-Input!)
// - Filter: Supplier, ABC-Klasse, SKU, "Jetzt bestellen"
// - Servicelevel-Regler jetzt in Setup-Kachel
// - Tabelle: ~15 Zeilen scrollbar, ABC-Klasse-Spalte
// - SKU-Modal: Simulation (Units/EUR/Coverage) mit wählbarem Zeitraum
// - Globales Simulations-Chart (aggregierte Bestände), filter-synchron
// - Setup: Admin Cost per Order / Storage Cost (%) + Start
// - Mindest-Coverage pro ABC-Klasse (Coverage-Tage ODER LT-Faktor) ersetzt Standard-Safety
// =============================================

'use client'

import React, { useEffect, useMemo, useState } from 'react' // fix: drop unused useRef import
import { readSharedParams, writeSharedParams, subscribeSharedParams } from '@/lib/sharedParams'
import {
  ResponsiveContainer,
  LineChart, Line, CartesianGrid, XAxis, YAxis, Tooltip, Legend, ReferenceLine,
} from 'recharts'



// ---------------- Types ----------------
type AnyRow = Record<string, any>

// ABC-Mapping wie auf der ABC-Page
type ABCMapping = {
  sku?: string
  stock?: string
  demand?: string
  price_unit?: string
  supplier?: string
  leadtime?: string
  moq?: string
}

type CanonRow = {
  sku: string
  stock: number
  demand: number
  price_unit: number
  supplier?: string
  leadtime?: number
  moq?: number
  acv: number
  stock_value: number
  cls?: 'A' | 'B' | 'C'
  cumPct?: number
  rank?: number
}

type TimeseriesRow = { sku: string; date: string; demand: number }

type FcstMethod = 'ma' | 'hw' | 'autoets' | 'autosarima' | 'tsb'
type ForecastConfig = {
  method: FcstMethod
  params?: { maWindow?: number; alpha?: number; beta?: number; gamma?: number; season?: number }
  aggregation?: 'daily'|'weekly'|'monthly'
  horizonDays?: number
  timestamp?: number
}

type DemandStats = Record<string, { muPerDay: number; sigmaPerDay: number; lastDate?: string }>

// ---------------- LocalStorage helpers ----------------
const readJSON = <T,>(key: string): T | null => {
  try { const raw = localStorage.getItem(key); return raw ? (JSON.parse(raw) as T) : null } catch { return null }
}
const writeJSON = (key: string, val: any) => { try { localStorage.setItem(key, JSON.stringify(val)) } catch {} }

// ---------------- Hydration helper ----------------
function useHydrated() {
  const [h, setH] = useState(false)
  useEffect(() => setH(true), [])
  return h
}

// ---------------- Utils ----------------
const toNum = (v: unknown): number => {
  if (v == null) return 0
  if (typeof v === 'number' && Number.isFinite(v)) return v
  const s = String(v).replace(/[^0-9,.-]/g, '')
  if (!s) return 0
  const norm = s.indexOf(',') > -1 && s.indexOf('.') === -1 ? s.replace(',', '.') : s.replace(/,/g, '')
  const n = Number(norm)
  return Number.isFinite(n) ? n : 0
}

const fmt = (v: any, d = 0) => {
  if (v == null || Number.isNaN(Number(v))) return '–'
  const n = Number(v)
  return n.toLocaleString('de-DE', { maximumFractionDigits: d, minimumFractionDigits: d })
}
const fmtEuro = (n: number) => Number(n||0).toLocaleString('de-DE',{style:'currency',currency:'EUR', maximumFractionDigits:0})
const fmtDateDE = (iso?: string) => {
  if (!iso) return '–'
  const s = String(iso).slice(0,10); const [y,m,d] = s.split('-'); return `${d}.${m}.${y}`
}

const _median = (arr: number[]) => { // fix: mark helper as intentionally unused for lint
  const a = arr.filter(Number.isFinite).sort((x,y)=>x-y)
  if (!a.length) return 0
  const m = Math.floor(a.length/2)
  return a.length%2 ? a[m] : (a[m-1]+a[m])/2
}
const mean = (arr: number[]) => arr.length ? (arr.reduce((s,x)=>s+x,0)/arr.length) : 0
const stddev = (arr: number[]) => { const m = mean(arr); return Math.sqrt(mean(arr.map(x=> (x-m)*(x-m)))) }

function zFor(serviceLevel: number) {
  const table: Record<string, number> = { '0.80':0.8416, '0.85':1.036, '0.90':1.2816, '0.95':1.6449, '0.97':1.8808, '0.98':2.0537, '0.99':2.3263 }
  const key = serviceLevel.toFixed(2)
  if (table[key] != null) return table[key]
  const keys = Object.keys(table).map(Number).sort((a,b)=>a-b)
  const p = Math.min(0.999, Math.max(0.5, serviceLevel))
  for (let i=1;i<keys.length;i++){ const lo = keys[i-1], hi = keys[i]; if (p>=lo && p<=hi){ const zl = table[lo.toFixed(2)], zh = table[hi.toFixed(2)]; const t=(p-lo)/(hi-lo); return zl + t*(zh-zl) }}
  return table['0.95']
}

const ceilToIncrement = (qty: number, inc: number) => {
  const i = Math.max(1, Math.round(inc||1))
  return Math.ceil(Math.max(0, qty) / i) * i
}

// Date helpers
function addDays(iso: string, n: number) {
  const d = new Date(iso + 'T00:00:00Z')
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0,10)
}
function diffDays(aISO: string, bISO: string) {
  const a = Date.parse(aISO + 'T00:00:00Z')
  const b = Date.parse(bISO + 'T00:00:00Z')
  return Math.max(1, Math.round((b - a) / (24*3600*1000)))
}

// ---------------- ABC helpers ----------------
const STORAGE_KEYS_ROWS = ['cp.rows', 'chainpilot.dataset', 'chainpilot:rows', 'uploadRows']
const STORAGE_KEYS_MAP  = ['cp.mapping', 'chainpilot.mapping', 'mapping']

function pickABCSource() {
  let rows: AnyRow[] = []
  let map: ABCMapping | null = null
  for (const k of STORAGE_KEYS_ROWS) {
    const r = readJSON<AnyRow[]>(k)
    if (r?.length) { rows = r; break }
  }
  for (const k of STORAGE_KEYS_MAP) {
    const m = readJSON<ABCMapping>(k)
    if (m && m.sku && m.stock && m.demand && (m as any).price_unit) { map = m; break }
  }
  return { rows, map }
}

function mapRows(raw: AnyRow[], map: ABCMapping): CanonRow[] {
  const out: CanonRow[] = []
  for (const r of raw) {
    const sku = String(r[map.sku ?? 'sku'] ?? '').trim()
    if (!sku) continue
    const stock = toNum(r[map.stock ?? 'stock'])
    const demand = toNum(r[map.demand ?? 'demand'])
    const price_unit = toNum(r[map.price_unit ?? ('price_unit' as any)] ?? r['price'] ?? r['ppu'])
    const supplier = map.supplier ? String(r[map.supplier] ?? '').trim() : undefined
    const leadtime = map.leadtime ? toNum(r[map.leadtime]) : undefined
    const moq = map.moq ? toNum(r[map.moq]) : undefined
    const acv = Math.max(0, demand) * Math.max(0, price_unit) * 365
    const stock_value = Math.max(0, stock) * Math.max(0, price_unit)
    out.push({ sku, stock, demand, price_unit, supplier, leadtime, moq, acv, stock_value })
  }
  return out
}

function computeABC(rows: CanonRow[], A=80, B=95): CanonRow[] {
  const arr = [...rows].sort((a,b)=> b.acv - a.acv)
  const total = arr.reduce((s,r)=> s + r.acv, 0)
  let cum = 0
  for (let i=0;i<arr.length;i++){
    const r = arr[i]
    cum += r.acv
    const pct = total>0 ? (cum/total)*100 : 0
    r.cumPct = pct
    r.rank = i+1
    r.cls = pct <= A ? 'A' : pct <= B ? 'B' : 'C'
  }
  return arr
}

// ---------------- Forecast helpers ----------------
function getForecastConfig(): ForecastConfig | null {
  return readJSON<ForecastConfig>('cp.forecast.config') || null
}
function getForecastFuture(): TimeseriesRow[] {
  const fut = readJSON<TimeseriesRow[]>('cp.forecast.future') || []
  return fut.map(x => ({ sku: String((x as any).sku), date: String((x as any).date).slice(0,10), demand: Number((x as any).demand) || 0 }))
}

// --- Zukunftsreihe -> tägliche Reihe pro SKU ausrollen ---
function groupFutureBySku(fut: TimeseriesRow[]) {
  const bySku = new Map<string, Map<string, number>>() // date->sum
  for (const r of fut) {
    const sku = String(r.sku)
    const d = String(r.date).slice(0,10)
    if (!bySku.has(sku)) bySku.set(sku, new Map())
    const m = bySku.get(sku)!
    m.set(d, (m.get(d) || 0) + (Number(r.demand) || 0))
  }
  const steps = new Map<string, { date: string; qty: number }[]>()
  for (const [sku, m] of bySku) {
    const arr = Array.from(m.entries()).map(([date, qty]) => ({ date, qty }))
      .sort((a,b)=> a.date.localeCompare(b.date))
    steps.set(sku, arr)
  }
  return steps
}
function defaultGapForAgg(agg?: ForecastConfig['aggregation']) {
  if (agg === 'weekly') return 7
  if (agg === 'monthly') return 30
  return 1
}
function buildDailyDemandBySku(fut: TimeseriesRow[], agg?: ForecastConfig['aggregation']) {
  const stepsBySku = groupFutureBySku(fut)
  const out = new Map<string, Map<string, number>>() // sku -> (date -> daily qty)
  const fallbackGap = defaultGapForAgg(agg)

  for (const [sku, steps] of stepsBySku) {
    const daily = new Map<string, number>()
    if (steps.length === 0) { out.set(sku, daily); continue }

    for (let i = 0; i < steps.length; i++) {
      const cur = steps[i]
      const nextStart = steps[i+1]?.date ?? addDays(cur.date, fallbackGap)
      const span = Math.max(1, diffDays(cur.date, nextStart))
      const perDay = (Number(cur.qty) || 0) / span
      for (let d = 0; d < span; d++) {
        const day = addDays(cur.date, d)
        daily.set(day, (daily.get(day) || 0) + perDay)
      }
    }
    out.set(sku, daily)
  }
  return out
}
function computeDemandStatsFromDaily(dailyBySku: Map<string, Map<string, number>>): DemandStats {
  const out: DemandStats = {}
  for (const [sku, m] of dailyBySku) {
    const vals = Array.from(m.values())
    const dates = Array.from(m.keys()).sort()
    out[sku] = {
      muPerDay: mean(vals),
      sigmaPerDay: stddev(vals),
      lastDate: dates.at(-1)
    }
  }
  return out
}

// ---------------- Defaults ----------------
const DEFAULT_ROUND_INC = 1

// =============================================
// Component
// =============================================
export default function EOQPage() {
  const hydrated = useHydrated()

  // ---- Forecast config tile
  const [fcCfg, setFcCfg] = useState<ForecastConfig | null>(null)
  useEffect(() => {
    const load = () => setFcCfg(getForecastConfig())
    load()
    const onCfg = () => load()
    window.addEventListener('cp:forecast:config:changed', onCfg as any)
    window.addEventListener('storage', (e) => {
      if (e.key === 'cp.forecast.config') load()
    })
    return () => window.removeEventListener('cp:forecast:config:changed', onCfg as any)
  }, [])

  // ---- ABC data
  const [abcRows, setAbcRows] = useState<CanonRow[]>([])
  const [abcClassBySku, setAbcClassBySku] = useState<Record<string,'A'|'B'|'C'|undefined>>({})
  useEffect(() => {
    const refresh = () => {
      const { rows, map } = pickABCSource()
      if (!rows?.length || !map) { setAbcRows([]); setAbcClassBySku({}); return }
      const canon = mapRows(rows, map)
      const thr = readJSON<{A:number;B:number}>('cp.abc.thresholds') || { A:80, B:95 }
      const ranked = computeABC(canon, thr.A ?? 80, thr.B ?? 95)
      setAbcRows(ranked)
      const cls: Record<string,'A'|'B'|'C'|undefined> = {}
      for (const r of ranked) cls[r.sku] = r.cls
      setAbcClassBySku(cls)
    }
    refresh()
    const onStorage = (e: StorageEvent) => {
      if (!e.key) return
      if (STORAGE_KEYS_ROWS.includes(e.key) || STORAGE_KEYS_MAP.includes(e.key) || e.key === 'cp.abc.thresholds') refresh()
    }
    window.addEventListener('storage', onStorage)
    window.addEventListener('cp:analysis:ready', refresh as any)
    window.addEventListener('cp:upload:cleared', refresh as any)
    return () => {
      window.removeEventListener('storage', onStorage)
      window.removeEventListener('cp:analysis:ready', refresh as any)
      window.removeEventListener('cp:upload:cleared', refresh as any)
    }
  }, [])

  const suppliers = useMemo(() => {
    const set = new Set<string>()
    for (const r of abcRows) if (r.supplier) set.add(r.supplier)
    return Array.from(set).sort()
  }, [abcRows])

  // NEU: SKU-Liste für Dropdown
  const skus = useMemo(() => {
    const set = new Set<string>()
    for (const r of abcRows) set.add(r.sku)
    return Array.from(set).sort((a,b)=> a.localeCompare(b))
  }, [abcRows])

  // ---- Forecast future + daily maps + demand stats
  const [future, setFuture] = useState<TimeseriesRow[]>([])
  const [dailyBySku, setDailyBySku] = useState<Map<string, Map<string, number>>>(new Map())
  const [demandStats, setDemandStats] = useState<DemandStats>({})
  useEffect(() => {
    const refresh = () => setFuture(getForecastFuture())
    refresh()
    const onStorage = (e: StorageEvent) => { if (e.key === 'cp.forecast.future') refresh() }
    window.addEventListener('storage', onStorage)
    window.addEventListener('cp:forecast:ready', refresh as any)
    return () => {
      window.removeEventListener('storage', onStorage)
      window.removeEventListener('cp:forecast:ready', refresh as any)
    }
  }, [])
  useEffect(() => {
    const daily = buildDailyDemandBySku(future, fcCfg?.aggregation)
    setDailyBySku(daily)
    setDemandStats(computeDemandStatsFromDaily(daily))
  }, [future, fcCfg?.aggregation])

  // ---- Filter state (SKU jetzt Dropdown)
  const [supplierFilter, setSupplierFilter] = useState<string>('')
  const [abcFilter, setAbcFilter] = useState<string>('') // 'A'|'B'|'C'|''
  const [skuFilter, setSkuFilter] = useState<string>('') // jetzt exakter Dropdown-Wert
  const [onlyReorderNow, setOnlyReorderNow] = useState<boolean>(false)
  const [sharedHydrated, setSharedHydrated] = useState(false)
    // Initial: Filter aus LS übernehmen, falls die Bridge bereits geschrieben hat
  useEffect(() => {
    const f = readJSON<any>('cp.eoq.filters')
    if (!f) return
    if (Array.isArray(f.abc) && f.abc.length) setAbcFilter(String(f.abc[0]))  // wir unterstützen 1 ABC derzeit
    if (typeof f.sku === 'string') setSkuFilter(f.sku)
    if (typeof f.topN === 'number') { /* aktuell nicht genutzt */ }
    if (typeof f.coverageMin === 'number') { /* aktuell nicht in UI */ }
    if (typeof f.coverageMax === 'number') { /* aktuell nicht in UI */ }
    if (typeof f.orderNow === 'boolean') setOnlyReorderNow(!!f.orderNow)
  }, [])
  // Listener: reagiert auf Agent-Bridge (cp:kenny:setFilter -> cp:filters:changed)
  useEffect(() => {
    const handler = (e: Event) => {
      const f = (e as CustomEvent).detail || {}
      if (Array.isArray(f.abc) && f.abc.length) setAbcFilter(String(f.abc[0]))
      if (typeof f.sku === 'string') setSkuFilter(f.sku)
      if (typeof f.orderNow === 'boolean') setOnlyReorderNow(!!f.orderNow)
      // optional: supplier, coverageMin/Max, topN etc., sobald du sie im Agent nutzt
      if (typeof f.supplier === 'string') setSupplierFilter(f.supplier)
    }
    window.addEventListener('cp:filters:changed', handler as any)
    return () => window.removeEventListener('cp:filters:changed', handler as any)
  }, [])

  useEffect(() => {
    if (typeof window === 'undefined') return
    const shared = readSharedParams()
    if (typeof shared.serviceLevel === 'number') {
      const nextPct = shared.serviceLevel * 100
      setServiceLevelPct((prev) => (prev === nextPct ? prev : nextPct))
    }
    if (shared.supplier !== undefined) {
      const nextSupplier = shared.supplier ?? ''
      setSupplierFilter((prev) => (prev === nextSupplier ? prev : nextSupplier))
    }
    if (shared.abcFilter !== undefined) {
      const nextAbc = (shared.abcFilter as string | null) ?? ''
      setAbcFilter((prev) => (prev === nextAbc ? prev : nextAbc))
    }
    setSharedHydrated(true)
    const unsubscribe = subscribeSharedParams((next) => {
      if (typeof next.serviceLevel === 'number') {
        const pct = next.serviceLevel * 100
        setServiceLevelPct((prev) => (prev === pct ? prev : pct))
      } else if (next.serviceLevel === null) {
        setServiceLevelPct((prev) => (prev === 95 ? prev : 95))
      }
      if (next.supplier !== undefined) {
        const supplierValue = next.supplier ?? ''
        setSupplierFilter((prev) => (prev === supplierValue ? prev : supplierValue))
      }
      if (next.abcFilter !== undefined) {
        const filterValue = (next.abcFilter as string | null) ?? ''
        setAbcFilter((prev) => (prev === filterValue ? prev : filterValue))
      }
    })
    return unsubscribe
  }, [])


  // ---- Servicelevel (in Setup-Kachel)
const [serviceLevelPct, setServiceLevelPct] = useState<number>(() => {
  const saved = readJSON<number>('cp.eoq.serviceLevelPct')
  return Number.isFinite(saved as any) ? (saved as number) : 95
})
useEffect(() => { writeJSON('cp.eoq.serviceLevelPct', serviceLevelPct) }, [serviceLevelPct])

useEffect(() => {
  if (!sharedHydrated) return
  writeSharedParams({
    serviceLevel: serviceLevelPct / 100,
    supplier: supplierFilter ? supplierFilter : null,
    abcFilter: abcFilter ? (abcFilter as 'A' | 'B' | 'C') : null,
  })
}, [serviceLevelPct, supplierFilter, abcFilter, sharedHydrated])

  // ------- Global-Chart Controls -------
  const [globalMode, setGlobalMode] = useState<'units' | 'eur' | 'coverage'>('units')
  const [globalHorizon, setGlobalHorizon] = useState<number>(90)

  // ---- Setup-Parameter + Start-Flag
  const [orderCost, setOrderCost] = useState<number>(() => {
    const v = readJSON<number>('cp.eoq.adminCost'); return Number.isFinite(v as any) ? (v as number) : 100
  })
  const [storageCostPct, setStorageCostPct] = useState<number>(() => {
    const v = readJSON<number>('cp.eoq.storageCostPct'); return Number.isFinite(v as any) ? (v as number) : 25
  })
  const [simStarted, setSimStarted] = useState<boolean>(() => {
    const v = readJSON<boolean>('cp.eoq.simStarted'); return Boolean(v)
  })
  useEffect(() => { writeJSON('cp.eoq.adminCost', orderCost) }, [orderCost])
  useEffect(() => { writeJSON('cp.eoq.storageCostPct', storageCostPct) }, [storageCostPct])
  useEffect(() => { writeJSON('cp.eoq.simStarted', simStarted) }, [simStarted])

  // --- Bridge-/Storage-Änderungen der EOQ-Parameter live übernehmen
  useEffect(() => {
    const load = () => {
      try {
        // Admin-Kosten aus LS einlesen (falls von Kenny gesetzt)
        const vAdmin = readJSON<number>('cp.eoq.adminCost')
        if (Number.isFinite(vAdmin as any)) setOrderCost(Number(vAdmin))

        // Servicelevel aus LS einlesen (falls von Kenny gesetzt)
        const vSL = readJSON<number>('cp.eoq.serviceLevelPct')
        if (Number.isFinite(vSL as any)) setServiceLevelPct(Number(vSL))

        // NEU: Storage Cost (%) live übernehmen
        const vStoragePct = readJSON<number>('cp.eoq.storageCostPct')
        if (Number.isFinite(vStoragePct as any)) setStorageCostPct(Number(vStoragePct))

        // NEU: Mindest-Coverage-Policy live übernehmen
        const vMode = readJSON<'coverage'|'ltfactor'>('cp.eoq.minCov.mode')
        if (vMode === 'coverage' || vMode === 'ltfactor') setMinCovMode(vMode)

        const vA = readJSON<number>('cp.eoq.minCov.A')
        if (Number.isFinite(vA as any)) setMinCovA(Number(vA))

        const vB = readJSON<number>('cp.eoq.minCov.B')
        if (Number.isFinite(vB as any)) setMinCovB(Number(vB))

        const vC = readJSON<number>('cp.eoq.minCov.C')
        if (Number.isFinite(vC as any)) setMinCovC(Number(vC))

        // Optional: Simulation remote starten/stoppen
        const vStart = readJSON<boolean>('cp.eoq.simStarted')
        if (typeof vStart === 'boolean') setSimStarted(!!vStart)
      } catch {}
    }

    // 1) eigenes Event der Bridge (AppKennyEventBridge feuert 'cp:eoq:param:changed')
    const onParam = () => load()
    window.addEventListener('cp:eoq:param:changed', onParam as any)

    // 2) Fallback: storage-Event (z. B. anderer Tab)
    const onStorage = (e: StorageEvent) => {
      if (!e.key) return
      if (
        e.key === 'cp.eoq.adminCost' ||
        e.key === 'cp.eoq.serviceLevelPct' ||
        e.key === 'cp.eoq.storageCostPct' ||
        e.key === 'cp.eoq.minCov.mode' ||
        e.key === 'cp.eoq.minCov.A' ||
        e.key === 'cp.eoq.minCov.B' ||
        e.key === 'cp.eoq.minCov.C' ||
        e.key === 'cp.eoq.simStarted'
      ) load()
    }
    window.addEventListener('storage', onStorage)

    // Erstes Einlesen (falls Bridge unmittelbar davor geschrieben hat)
    load()

    return () => {
      window.removeEventListener('cp:eoq:param:changed', onParam as any)
      window.removeEventListener('storage', onStorage)
    }
  }, [])


  const storageRate = Math.max(0, (storageCostPct || 0) / 100)
  
  // ---- Mindest-Coverage-Policy (je ABC)
  type MinCovMode = 'coverage' | 'ltfactor'
  const [minCovMode, setMinCovMode] = useState<MinCovMode>(() => (readJSON<MinCovMode>('cp.eoq.minCov.mode') || 'coverage'))
  const [minCovA, setMinCovA] = useState<number>(() => Number(readJSON<number>('cp.eoq.minCov.A') ?? 0))
  const [minCovB, setMinCovB] = useState<number>(() => Number(readJSON<number>('cp.eoq.minCov.B') ?? 0))
  const [minCovC, setMinCovC] = useState<number>(() => Number(readJSON<number>('cp.eoq.minCov.C') ?? 0))
  useEffect(()=>{ writeJSON('cp.eoq.minCov.mode', minCovMode) }, [minCovMode])
  useEffect(()=>{ writeJSON('cp.eoq.minCov.A', minCovA) }, [minCovA])
  useEffect(()=>{ writeJSON('cp.eoq.minCov.B', minCovB) }, [minCovB])
  useEffect(()=>{ writeJSON('cp.eoq.minCov.C', minCovC) }, [minCovC])

  const classValue = (abc?: 'A'|'B'|'C') => abc === 'A' ? minCovA : abc === 'B' ? minCovB : abc === 'C' ? minCovC : 0
  const overrideSafety = (abc: 'A'|'B'|'C'|undefined, mu: number, lt: number) => {
    const v = classValue(abc)
    if (!(v > 0)) return null
    if (minCovMode === 'coverage') return mu * v            // v = Tage
    return mu * lt * v                                     // v = Faktor*LT
  }

  // ---- Tabelle kalkulieren
  type RowOut = {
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

  const rows: RowOut[] = useMemo(() => {
    if (!abcRows.length || !simStarted) return []
    const z = zFor((serviceLevelPct/100))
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

      const h = Math.max(0, storageRate) * unitCost
      const D = mu * 365
      const eoq = h > 0 ? Math.sqrt(Math.max(0, (2 * D * K) / h)) : 0
      const eoqRounded = ceilToIncrement(Math.max(eoq, moq), inc)

      // --- Safety: override pro Klasse (falls >0), sonst Standard
      const abc = abcClassBySku[sku]
      const safetyOverride = overrideSafety(abc, mu, ltDays)
      const safety = safetyOverride != null ? safetyOverride : (z * sigma * Math.sqrt(ltDays))
      const rop = mu * ltDays + safety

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
  }, [abcRows, supplierFilter, abcFilter, skuFilter, onlyReorderNow, demandStats, serviceLevelPct, abcClassBySku, simStarted, orderCost, storageRate, minCovMode, minCovA, minCovB, minCovC, overrideSafety]) // fix: include overrideSafety so memo stays in sync

  // KPI
  const totals = useMemo(() => {
    const totalSuggested = rows.reduce((s,r)=> s + (r.suggestedOrderQty||0), 0)
    const totalStock = rows.reduce((s,r)=> s + (r.onHand||0), 0)
    const totalValue = rows.reduce((s,r)=> s + ((r.onHand||0) * (r.unitCost||0)), 0)
    return { totalSuggested, totalStock, totalValue, skuCount: rows.length }
  }, [rows])

  useEffect(() => { if (rows.length) writeJSON('cp.eoq.results', rows) }, [rows])

  // ------- Global aggregated simulation (nutzt gleiche Safety-Logik) -------
  const globalSim = useMemo(() => {
    if (!hydrated || rows.length === 0) return { axis: [] as string[], data: [] as any[] }

    let minDate: string | null = null
    for (const r of rows) {
      const m = dailyBySku.get(r.sku)
      if (!m) continue
      const first = Array.from(m.keys()).sort()[0]
      if (first && (!minDate || first < minDate)) minDate = first
    }
    const start = minDate || new Date().toISOString().slice(0, 10)

    const H = Math.max(1, Math.min(120, globalHorizon))
    const axis: string[] = []
    let cur = start
    for (let i = 0; i < H; i++) { axis.push(cur); cur = addDays(cur, 1) }

    const z = zFor(serviceLevelPct / 100)
    const totalUnits = Array(H).fill(0) as number[]
    const totalEUR   = Array(H).fill(0) as number[]
    const totalDem   = Array(H).fill(0) as number[]

    for (const r of rows) {
      let onHand = r.onHand
      const lt = Math.max(1, r.leadTimeDays)
      const eoqQ = Math.max(0, r.eoqRounded || 0)
      const unitCost = Number(r.unitCost) || 0
      const mu = Math.max(0, r.muPerDay || 0)
      const sigma = Math.max(0, r.sigmaPerDay || 0)

      const safetyOverride = overrideSafety(r.abc, mu, lt)
      const safety = safetyOverride != null ? safetyOverride : (z * sigma * Math.sqrt(lt))
      const rop = mu * lt + safety

      const daily = dailyBySku.get(r.sku) || new Map<string, number>()
      const arrivals: Record<number, number> = {}

      for (let t = 0; t < H; t++) {
        if (arrivals[t]) onHand += arrivals[t]
        const day = axis[t]
        const dem = (daily.get(day) ?? mu)

        const shipped = Math.min(onHand, dem)
        onHand -= shipped

        let onOrder = 0
        for (const [k, v] of Object.entries(arrivals)) if (Number(k) > t) onOrder += v

        if (onHand + onOrder <= rop && eoqQ > 0) {
          const eta = t + lt
          if (eta < H) arrivals[eta] = (arrivals[eta] || 0) + eoqQ
        }

        totalUnits[t] += Math.max(0, onHand)
        totalEUR[t]   += Math.max(0, onHand) * unitCost
        totalDem[t]   += Math.max(0, dem)
      }
    }

    const data = axis.map((date, i) => ({
      date,
      units: totalUnits[i],
      eur: totalEUR[i],
      cov: totalDem[i] > 0 ? totalUnits[i] / totalDem[i] : null,
    }))

    return { axis, data }
  }, [hydrated, rows, dailyBySku, serviceLevelPct, globalHorizon, minCovMode, minCovA, minCovB, minCovC, overrideSafety]) // fix: include overrideSafety dependency

  // SKU Modal
  const [skuModal, setSkuModal] = useState<{ open: boolean; sku: string | null }>({ open: false, sku: null })
  const openSkuModal = (sku: string) => setSkuModal({ open: true, sku })
  const closeSkuModal = () => setSkuModal({ open: false, sku: null })

  const methodLabel: Record<FcstMethod,string> = { ma:'Moving Average', hw:'Holt-Winters', autoets:'Auto-ETS', autosarima:'AutoSARIMA', tsb:'TSB' }
  const fcParamsText = useMemo(() => {
    if (!fcCfg) return '–'
    const p = fcCfg.params || {}
    if (fcCfg.method === 'ma') return `Fenster=${p.maWindow ?? '–'}`
    if (fcCfg.method === 'hw') return `α=${p.alpha?.toFixed?.(2) ?? '–'} · β=${p.beta?.toFixed?.(2) ?? '–'} · γ=${p.gamma?.toFixed?.(2) ?? '–'}`
    if (fcCfg.method === 'tsb') return `α=${p.alpha?.toFixed?.(2) ?? '–'} · β=${p.beta?.toFixed?.(2) ?? '–'}`
    return 'Auto-Params'
  }, [fcCfg])

  return (
    <div className="px-6 pb-20 pt-4">
      {/* Header */}
      <div className="mb-6 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <h1 className="text-3xl font-extrabold tracking-tight text-transparent bg-clip-text bg-gradient-to-r from-white via-white to-[#8B5CF6]">EOQ & Reorder</h1>
          <span suppressHydrationWarning className="inline-flex items-center rounded-full px-2.5 py-1 text-xs font-medium bg-white/10 text-white/70">
            Service Level: {(((hydrated ? serviceLevelPct : 95))).toFixed(1)}%
          </span>
        </div>
        <div className="text-sm text-white/70">
          SKUs: {totals.skuCount.toLocaleString('de-DE')} · Bestand ges.: {totals.totalStock.toLocaleString('de-DE')} · Vorschlag: {totals.totalSuggested.toLocaleString('de-DE')} · Wert: {totals.totalValue.toLocaleString('de-DE',{style:'currency',currency:'EUR'})}
        </div>
      </div>

      {/* Forecast-Parameter (aktiv) */}
      <div className="rounded-3xl border border-white/10 bg-white/5 p-5 ring-1 ring-white/10 mb-6">
        <div className="flex items-center justify-between">
          <h3 className="text-lg font-semibold">Forecast-Parameter (aktiv)</h3>
          <div className="text-xs text-white/60">{fcCfg?.timestamp ? `Stand: ${new Date(fcCfg.timestamp).toLocaleString('de-DE')}` : '—'}</div>
        </div>
        <div className="mt-2 grid grid-cols-1 md:grid-cols-4 gap-3 text-sm">
          <InfoRow label="Methode" value={fcCfg ? methodLabel[fcCfg.method] : '—'} />
          <InfoRow label="Parameter" value={fcParamsText} />
          <InfoRow label="Aggregation" value={fcCfg?.aggregation ?? '—'} />
          <InfoRow label="Horizont" value={fcCfg?.horizonDays ? `${fcCfg.horizonDays} Tage` : '—'} />
        </div>
      </div>

      {/* Setup-Kachel + Servicelevel + Mindest-Coverage je ABC */}
      <div className="rounded-3xl border border-white/10 bg-white/5 p-5 ring-1 ring-white/10 backdrop-blur-xl shadow-[0_0_40px_rgba(130,77,255,0.12)] mb-6">
        <h3 className="text-lg font-semibold mb-4">Setup</h3>
        <div className="grid grid-cols-1 md:grid-cols-4 gap-4 items-end">
          <div>
            <label className="block text-xs text-white/60 mb-1">Admin Cost per Order (€)</label>
            <input
              type="number" min={0}
              value={hydrated ? orderCost : 100}
              onChange={(e)=> setOrderCost(Math.max(0, Number(e.target.value) || 0))}
              suppressHydrationWarning
              className="w-full rounded-xl bg-white/10 text-white px-3 py-2 text-sm ring-1 ring-white/15 focus:outline-none focus:ring-2 focus:ring-[#824DFF]"
            />
          </div>
          <div>
            <label className="block text-xs text-white/60 mb-1">Storage Cost (%)</label>
            <input
              type="number" min={0} max={100} step={0.5}
              value={hydrated ? storageCostPct : 25}
              onChange={(e)=> setStorageCostPct(Math.min(100, Math.max(0, Number(e.target.value) || 0)))}
              suppressHydrationWarning
              className="w-full rounded-xl bg-white/10 text-white px-3 py-2 text-sm ring-1 ring-white/15 focus:outline-none focus:ring-2 focus:ring-[#824DFF]"
            />
          </div>
          {/* Servicelevel-Regler – in Setup */}
          <div>
            <label className="block text-xs text-white/60 mb-1">Ziel-Servicelevel</label>
            <input
              type="range"
              min={80}
              max={99.5}
              step={0.5}
              value={serviceLevelPct}
              onChange={(e)=> setServiceLevelPct(Number(e.target.value))}
              className="w-full"
            />
            <div className="text-xs text-white/60 mt-1" suppressHydrationWarning>{(hydrated ? serviceLevelPct : 95).toFixed(1)}%</div>
          </div>
          <div className="flex items-end justify-end gap-3">
          <button
  type="button"
  disabled={!future.length}
  onClick={() => setSimStarted(true)}
  className="rounded-xl px-3 py-1.5 text-sm font-semibold bg-gradient-to-r from-[#824DFF] to-[#AA7BFF] text-white shadow-[0_10px_30px_-10px_rgba(130,77,255,0.6)]"
  title={future.length ? undefined : "Erst Forecast-Daten übergeben"}
>
  <span suppressHydrationWarning>
    {hydrated ? (simStarted ? 'Neu berechnen' : 'Simulation starten') : 'Simulation starten'}
  </span>
</button>

          </div>
        </div>

        {/* Mindest-Coverage-Policy (Slider) */}
        <div className="mt-5 rounded-2xl border border-white/10 p-4">
          <div className="flex items-center justify-between mb-3">
            <div className="text-sm font-medium">Mindest-Coverage je ABC-Klasse</div>
            <select
              value={minCovMode}
              onChange={(e)=> setMinCovMode(e.target.value as any)}
              className="rounded-xl bg-white/10 text-white px-3 py-1.5 text-sm ring-1 ring-white/15 focus:outline-none focus:ring-2 focus:ring-[#824DFF]"
            >
              <option value="coverage"  className="bg-[#0b0b10] text-white">Coverage (Tage)</option>
              <option value="ltfactor"  className="bg-[#0b0b10] text-white">Leadtime-Faktor</option>
            </select>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {/* A-Klasse */}
            <div>
              <label className="block text-xs text-white/60 mb-1">
                A-Klasse ({minCovMode==='coverage' ? 'Tage' : '× LT'}) ·
                <span className="ml-1 text-white/80">
                  {minCovMode==='coverage'
                    ? (hydrated ? Math.round(Math.max(0, Math.min(50, minCovA))) : 0)
                    : (hydrated ? Math.max(0, Math.min(3.5, minCovA)).toFixed(1) : '0.0')}
                </span>
              </label>
              <input
                type="range"
                min={0}
                max={minCovMode==='coverage' ? 50 : 3.5}
                step={minCovMode==='coverage' ? 1 : 0.1}
                value={hydrated ? Math.max(0, Math.min(minCovMode==='coverage' ? 50 : 3.5, minCovA)) : 0}
                onChange={(e)=> setMinCovA(Math.max(0, Number(e.target.value) || 0))}
                suppressHydrationWarning
                className="w-full accent-[#824DFF]"
              />
            </div>

            {/* B-Klasse */}
            <div>
              <label className="block text-xs text-white/60 mb-1">
                B-Klasse ({minCovMode==='coverage' ? 'Tage' : '× LT'}) ·
                <span className="ml-1 text-white/80">
                  {minCovMode==='coverage'
                    ? (hydrated ? Math.round(Math.max(0, Math.min(50, minCovB))) : 0)
                    : (hydrated ? Math.max(0, Math.min(3.5, minCovB)).toFixed(1) : '0.0')}
                </span>
              </label>
              <input
                type="range"
                min={0}
                max={minCovMode==='coverage' ? 50 : 3.5}
                step={minCovMode==='coverage' ? 1 : 0.1}
                value={hydrated ? Math.max(0, Math.min(minCovMode==='coverage' ? 50 : 3.5, minCovB)) : 0}
                onChange={(e)=> setMinCovB(Math.max(0, Number(e.target.value) || 0))}
                suppressHydrationWarning
                className="w-full accent-[#824DFF]"
              />
            </div>

            {/* C-Klasse */}
            <div>
              <label className="block text-xs text-white/60 mb-1">
                C-Klasse ({minCovMode==='coverage' ? 'Tage' : '× LT'}) ·
                <span className="ml-1 text-white/80">
                  {minCovMode==='coverage'
                    ? (hydrated ? Math.round(Math.max(0, Math.min(50, minCovC))) : 0)
                    : (hydrated ? Math.max(0, Math.min(3.5, minCovC)).toFixed(1) : '0.0')}
                </span>
              </label>
              <input
                type="range"
                min={0}
                max={minCovMode==='coverage' ? 50 : 3.5}
                step={minCovMode==='coverage' ? 1 : 0.1}
                value={hydrated ? Math.max(0, Math.min(minCovMode==='coverage' ? 50 : 3.5, minCovC)) : 0}
                onChange={(e)=> setMinCovC(Math.max(0, Number(e.target.value) || 0))}
                suppressHydrationWarning
                className="w-full accent-[#824DFF]"
              />
            </div>
          </div>

          <div className="text-xs text-white/60 mt-2">
            Hinweis: Werte &gt; 0 ersetzen das Standard-Safety (z·σ·√LT) für die jeweilige Klasse.
          </div>
        </div>
      </div>

      {/* Filter-Kachel inkl. Supplier, ABC, SKU (Dropdown) + Jetzt-Bestellen */}
      <div className="rounded-3xl border border-white/10 bg-white/5 p-5 ring-1 ring-white/10 backdrop-blur-xl shadow-[0_0_40px_rgba(130,77,255,0.12)] mb-6">
        <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
          <div>
            <label className="block text-xs text-white/60 mb-1">Supplier</label>
            <select value={supplierFilter} onChange={(e)=> setSupplierFilter(e.target.value)} className="w-full rounded-xl bg-white/10 text-white px-3 py-2 text-sm ring-1 ring-white/15 focus:outline-none focus:ring-2 focus:ring-[#824DFF]">
              <option value="">Alle</option>
              {suppliers.map(s => <option key={s} value={s} className="bg-[#0b0b10] text-white">{s}</option>)}
            </select>
          </div>
          <div>
            <label className="block text-xs text-white/60 mb-1">ABC-Klasse</label>
            <select value={abcFilter} onChange={(e)=> setAbcFilter(e.target.value)} className="w-full rounded-xl bg-white/10 text-white px-3 py-2 text-sm ring-1 ring-white/15 focus:outline-none focus:ring-2 focus:ring-[#824DFF]">
              <option value="">Alle</option>
              <option value="A" className="bg-[#0b0b10] text-white">A</option>
              <option value="B" className="bg-[#0b0b10] text-white">B</option>
              <option value="C" className="bg-[#0b0b10] text-white">C</option>
            </select>
          </div>
          {/* NEU: SKU-Filter als Dropdown */}
          <div>
            <label className="block text-xs text-white/60 mb-1">SKU</label>
            <select
              value={skuFilter}
              onChange={(e)=> setSkuFilter(e.target.value)}
              className="w-full rounded-xl bg-white/10 text-white px-3 py-2 text-sm ring-1 ring-white/15 focus:outline-none focus:ring-2 focus:ring-[#824DFF]"
            >
              <option value="">Alle</option>
              {skus.map(sku => (
                <option key={sku} value={sku} className="bg-[#0b0b10] text-white">
                  {sku}
                </option>
              ))}
            </select>
          </div>
          {/* Jetzt bestellen daneben */}
          <div className="flex items-end">
            <label className="inline-flex items-center gap-2 text-sm text-white/80">
              <input type="checkbox" checked={onlyReorderNow} onChange={e=> setOnlyReorderNow(e.target.checked)} /> Nur „Jetzt bestellen“
            </label>
          </div>
        </div>
      </div>

      {/* ======= Globales Bestands-Simulations-Chart (aggregiert) ======= */}
      {hydrated && simStarted && (
        <div className="rounded-3xl border border-white/10 bg-white/5 p-5 ring-1 ring-white/10 backdrop-blur-xl shadow-[0_0_40px_rgba(130,77,255,0.12)] mb-6">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-lg font-semibold">Bestandsentwicklung (aggregiert, gefilterte SKUs)</h3>
            <div className="flex items-center gap-3">
              {[15, 30, 60, 90, 120].map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => setGlobalHorizon(p)}
                  className={
                    'px-3 py-1.5 rounded-xl text-sm font-medium transition ' +
                    (globalHorizon === p
                      ? 'bg-gradient-to-r from-[#824DFF] to-[#AA7BFF] text-white shadow-[0_8px_24px_-10px_rgba(130,77,255,0.8)]'
                      : 'bg-white/10 text-white/70 hover:bg-white/15')
                  }
                >
                  {p} Tage
                </button>
              ))}

              <select
                value={globalMode}
                onChange={(e) => setGlobalMode(e.target.value as any)}
                className="rounded-xl bg-white/10 text-white px-3 py-1.5 text-sm ring-1 ring-white/15 focus:outline-none focus:ring-2 focus:ring-[#824DFF]"
              >
                <option value="units" className="bg-[#0b0b10] text-white">Bestand (Units)</option>
                <option value="eur"   className="bg-[#0b0b10] text-white">Bestand (EUR)</option>
                <option value="coverage" className="bg-[#0b0b10] text-white">Coverage (Tage)</option>
              </select>
            </div>
          </div>

          <div className="h-[340px] w-full">
            <ResponsiveContainer>
              <LineChart data={globalSim.data} margin={{ top: 10, right: 10, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" opacity={0.15} />
                <XAxis dataKey="date" tick={{ fill: 'rgba(255,255,255,0.7)', fontSize: 12 }} minTickGap={24} />
                <YAxis
                  tick={{ fill: 'rgba(255,255,255,0.7)', fontSize: 12 }}
                  allowDecimals
                  domain={globalMode === 'coverage' ? [0, 'auto'] : [0, 'auto']}
                />
                <Tooltip
                  contentStyle={{ background: 'rgba(15,15,20,0.95)', border: '1px solid rgba(255,255,255,0.12)', borderRadius: 12, color: 'white' }}
                  labelFormatter={(v) => `Datum: ${fmtDateDE(String(v))}`}
                  formatter={(val: any) => {
                    const n = Number(val)
                    if (globalMode === 'eur') return [fmtEuro(n), 'Bestand (EUR)']
                    if (globalMode === 'coverage') return [
                      Number.isFinite(n) ? `${n.toLocaleString('de-DE',{maximumFractionDigits:1,minimumFractionDigits:1})} Tage` : '–',
                      'Coverage (Tage)'
                    ]
                    return [fmt(n), 'Bestand (Units)']
                  }}
                />
                <Legend />
                {globalMode === 'units'    && <Line type="monotone" dataKey="units" name="Bestand (Units)" dot={false} strokeWidth={2} />}
                {globalMode === 'eur'      && <Line type="monotone" dataKey="eur"   name="Bestand (EUR)"   dot={false} strokeWidth={2} />}
                {globalMode === 'coverage' && <Line type="monotone" dataKey="cov"   name="Coverage (Tage)" dot={false} strokeWidth={2} />}
              </LineChart>
            </ResponsiveContainer>
          </div>

          {globalSim.data.length === 0 && (
            <div className="text-sm text-white/60 mt-3">Keine Daten für die aktuelle Filterung.</div>
          )}
        </div>
      )}

      {/* Tabelle – nur nach Start */}
      {hydrated && simStarted && (
        <div className="rounded-3xl border border-white/10 bg-white/5 p-4 ring-1 ring-white/10 overflow-x-auto">
          <div className="max-h-[520px] overflow-y-auto">
            <table className="min-w-[1200px] w-full text-sm">
              <thead>
                <tr className="text-white/70">
                  <Th>SKU</Th>
                  <Th>Supplier</Th>
                  <Th>ABC</Th>
                  <Th align="right">OnHand</Th>
                  <Th align="right">µ/Tag</Th>
                  <Th align="right">σ/Tag</Th>
                  <Th align="right">LT (Tage)</Th>
                  <Th align="right">Safety</Th>
                  <Th align="right">ROP</Th>
                  <Th align="right">EOQ</Th>
                  <Th align="right">MOQ</Th>
                  <Th align="right">Inkrement</Th>
                  <Th align="right">Vorschlag</Th>
                  <Th align="right">Cover (Tage)</Th>
                  <Th>Letzte Nachfrage</Th>
                  <Th>Jetzt bestellen?</Th>
                </tr>
              </thead>
              <tbody>
                {rows.map(r => (
                  <tr key={r.sku} className="border-top border-white/10 hover:bg-white/5">
                    <Td><button onClick={()=> openSkuModal(r.sku)} className="text-[#A78BFA] hover:underline">{r.sku}</button></Td>
                    <Td>{r.supplier || '–'}</Td>
                    <Td>{r.abc || '–'}</Td>
                    <Td align="right">{fmt(r.onHand)}</Td>
                    <Td align="right">{fmt(r.muPerDay, 2)}</Td>
                    <Td align="right">{fmt(r.sigmaPerDay, 2)}</Td>
                    <Td align="right">{fmt(r.leadTimeDays)}</Td>
                    <Td align="right">{fmt(r.safetyStock, 0)}</Td>
                    <Td align="right">{fmt(r.reorderPoint, 0)}</Td>
                    <Td align="right">{fmt(r.eoqRounded)}</Td>
                    <Td align="right">{fmt(r.moq)}</Td>
                    <Td align="right">{fmt(r.increment)}</Td>
                    <Td align="right" className={r.suggestedOrderQty>0? 'text-white':'text-white/50'}>{fmt(r.suggestedOrderQty)}</Td>
                    <Td align="right">{r.coverDays==null? '–' : r.coverDays===Infinity? '∞' : fmt(r.coverDays,1)}</Td>
                    <Td>{r.lastDate || '–'}</Td>
                    <Td>{r.reorderNow ? <span className="px-2 py-0.5 rounded bg-[#ef4444]/20 text-[#ef4444]">JA</span> : <span className="px-2 py-0.5 rounded bg-white/10 text-white/70">nein</span>}</Td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {rows.length > 15 && (
            <div className="text-xs text-white/60 mt-2">Gesamt: {rows.length.toLocaleString('de-DE')} SKUs – scrollen, um alle zu sehen.</div>
          )}
        </div>
      )}

      {hydrated && !simStarted && (
        <div className="rounded-3xl border border-white/10 bg-white/5 p-6 text-white/70">
          Noch keine Ergebnisse. Setze oben die Parameter und klicke „Simulation starten“. Du kannst die Filter bereits jetzt einstellen.
        </div>
      )}

      {/* SKU Modal */}
      {simStarted && skuModal.open && skuModal.sku && (
        <SkuModal
          sku={skuModal.sku}
          onClose={closeSkuModal}
          canonRow={abcRows.find(r => r.sku === skuModal.sku) || null}
          lastStats={demandStats[skuModal.sku] || { muPerDay:0, sigmaPerDay:0 }}
          daily={dailyBySku.get(skuModal.sku) || new Map()}
          serviceLevel={serviceLevelPct/100}
          orderCost={orderCost}
          storageRate={storageRate}
          minCovMode={minCovMode}
          minCovA={minCovA}
          minCovB={minCovB}
          minCovC={minCovC}
        />
      )}
    </div>
  )
}

// ---------------- Small UI bits ----------------
function Th({ children, align }: { children: React.ReactNode; align?: 'left'|'right'|'center' }) {
  return <th className={`px-2 py-2 text-xs font-semibold ${align==='right'?'text-right':'text-left'}`}>{children}</th>
}
function Td({ children, align, className }: { children: React.ReactNode; align?: 'left'|'right'|'center'; className?: string }) {
  const base = `px-2 py-2 ${align==='right' ? 'text-right' : ''}`;
  return <td className={`${base} ${className ?? ''}`.trim()}>{children}</td> // fix: allow optional className passthrough
}
function InfoRow({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="rounded-xl border border-white/10 bg-white/5 p-3 ring-1 ring-white/10">
      <div className="text-[11px] text-white/60">{label}</div>
      <div className="text-sm text-white/90 mt-1">{value}</div>
    </div>
  )
}

// ---------------- SKU Modal (Simulation mit Zeitraumwahl) ----------------
function SkuModal({
  sku, onClose, canonRow, lastStats, daily, serviceLevel, orderCost, storageRate,
  minCovMode, minCovA, minCovB, minCovC
}: {
  sku: string
  onClose: () => void
  canonRow: CanonRow | null
  lastStats: { muPerDay: number; sigmaPerDay: number }
  daily: Map<string, number>
  serviceLevel: number
  orderCost: number
  storageRate: number
  minCovMode: 'coverage'|'ltfactor'
  minCovA: number
  minCovB: number
  minCovC: number
}) {
  const [mode, setMode] = useState<'units'|'eur'|'coverage'>('units')
  const [period, setPeriod] = useState<number>(90)

  const abc = canonRow?.cls
  const unitCost = Number(canonRow?.price_unit) || 0
  const onHand0 = Number(canonRow?.stock) || 0
  const ltDays  = Math.max(1, Number(canonRow?.leadtime) || 1)
  const moq     = Number(canonRow?.moq) || 0
  const inc     = 1

  const z = zFor(serviceLevel)
  const h = Math.max(0, storageRate) * unitCost
  const D = (lastStats.muPerDay || 0) * 365
  const eoq = h > 0 ? Math.sqrt(Math.max(0, (2 * D * Math.max(0, orderCost)) / h)) : 0
  const eoqRounded = ceilToIncrement(Math.max(eoq, moq), Math.max(1, inc || 1))

  const classVal = abc==='A'?minCovA:abc==='B'?minCovB:abc==='C'?minCovC:0
  const safetyOverride = classVal>0
    ? (minCovMode==='coverage' ? (lastStats.muPerDay||0) * classVal : (lastStats.muPerDay||0) * ltDays * classVal)
    : null
  const safety = safetyOverride != null ? safetyOverride : (z * Math.max(0,lastStats.sigmaPerDay||0) * Math.sqrt(ltDays))

  // Axis ab frühestem Datum der täglichen Reihe
  const axis = useMemo(() => {
    let min: string | null = null
    for (const d of daily.keys()) if (!min || d < min) min = d
    const start = min || new Date().toISOString().slice(0,10)
    const H = Math.max(15, Math.min(120, period))
    const out: string[] = []
    let cur = start
    for (let i=0;i<H;i++){ out.push(cur); cur = addDays(cur, 1) }
    return out
  }, [daily, period])

  const ropRef = (lastStats.muPerDay || 0) * ltDays + safety

  // Simulation
  const series = useMemo(() => {
    let onHand = onHand0
    const arrivals: Record<number, number> = {}
    const out: { date: string; inv: number; eur: number; cov: number | null }[] = []

    for (let t=0; t<axis.length; t++){
      if (arrivals[t]) onHand += arrivals[t]
      const day = axis[t]
      const dem = (daily.get(day) ?? (lastStats.muPerDay || 0))

      const shipped = Math.min(onHand, dem)
      onHand -= shipped

      const rop = (lastStats.muPerDay || 0) * ltDays + safety
      const onOrder = Object.entries(arrivals).reduce((s,[k,v]) => (Number(k) > t ? s + v : s), 0)
      let invPos = onHand + onOrder

      if (invPos <= rop) {
        const qty = eoqRounded
        const eta = t + ltDays
        invPos += qty
        arrivals[eta] = (arrivals[eta] || 0) + qty
      }

      out.push({
        date: day,
        inv: Math.max(0, onHand),
        eur: Math.max(0, onHand * unitCost),
        cov: dem > 0 ? Math.max(0, onHand) / dem : null,
      })
    }
    return out
  }, [axis, daily, onHand0, ltDays, safety, eoqRounded, unitCost, lastStats.muPerDay])

  return (
    <div className="fixed inset-0 z-[100] bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-4xl rounded-2xl border border-white/10 bg-[#0b0b10] p-5 ring-1 ring-white/10">
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-xl font-semibold">Simulation – {sku}</h3>
          <div className="flex items-center gap-2">
            <select value={period} onChange={e=> setPeriod(Number(e.target.value))} className="rounded-lg bg-white/10 text-white px-3 py-1.5 text-sm ring-1 ring-white/15">
              {[30,60,90,120].map(p => <option key={p} value={p} className="bg-[#0b0b10] text-white">{p} Tage</option>)}
            </select>
            <select value={mode} onChange={e=> setMode(e.target.value as any)} className="rounded-lg bg-white/10 text-white px-3 py-1.5 text-sm ring-1 ring-white/15">
              <option value="units"    className="bg-[#0b0b10] text-white">Bestand (Units)</option>
              <option value="eur"      className="bg-[#0b0b10] text-white">Bestand (EUR)</option>
              <option value="coverage" className="bg-[#0b0b10] text-white">Coverage (Tage)</option>
            </select>
            <button onClick={onClose} className="rounded-lg bg-white/10 px-3 py-1.5 text-sm hover:bg-white/15">Schließen</button>
          </div>
        </div>
        <div className="text-sm text-white/70 mb-3">
          Startbestand: {fmt(onHand0)} · LT: {ltDays} Tage · Ø Nachfrage/Tag: {fmt(lastStats.muPerDay,2)} ·
          &nbsp;EOQ: {fmt(eoqRounded)} · ROP (Ref): {fmt(ropRef,0)} ·
          &nbsp;Unit-Cost: {fmtEuro(unitCost)}
        </div>
        <div className="h-[320px] w-full">
          <ResponsiveContainer>
            <LineChart data={series} margin={{ top: 10, right: 10, left: 0, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" opacity={0.15} />
              <XAxis dataKey="date" tick={{ fill: 'rgba(255,255,255,0.7)', fontSize: 12 }} minTickGap={24} />
              <YAxis tick={{ fill: 'rgba(255,255,255,0.7)', fontSize: 12 }} allowDecimals />
              <Tooltip
                contentStyle={{ background: 'rgba(15,15,20,0.95)', border: '1px solid rgba(255,255,255,0.12)', borderRadius: 12, color: 'white' }}
                labelFormatter={(v) => `Datum: ${fmtDateDE(v as string)}`}
                formatter={(val:any) => {
                  if (mode==='units') return [fmt(Number(val)), 'Bestand (Units)']
                  if (mode==='eur') return [`${Number(val).toLocaleString('de-DE',{ style:'currency', currency:'EUR'})}`, 'Bestand (EUR)']
                  const n = Number(val)
                  return [Number.isFinite(n) ? `${n.toLocaleString('de-DE',{maximumFractionDigits:1,minimumFractionDigits:1})} Tage` : '–', 'Coverage (Tage)']
                }}
              />
              <Legend />
              <ReferenceLine y={ropRef} stroke="rgba(239,68,68,0.6)" strokeDasharray="6 6" label={{ value: 'ROP', position: 'insideTopRight', fill: 'rgba(239,68,68,0.8)' }} />
              {mode==='units' && <Line type="monotone" dataKey="inv" name="Bestand (Units)" dot={false} strokeWidth={2} />}
              {mode==='eur'   && <Line type="monotone" dataKey="eur" name="Bestand (EUR)" dot={false} strokeWidth={2} />}
              {mode==='coverage' && <Line type="monotone" dataKey="cov" name="Coverage (Tage)" dot={false} strokeWidth={2} />}
            </LineChart>
          </ResponsiveContainer>
        </div>
      </div>
    </div>
  )
}
