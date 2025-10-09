// =============================================
// app/service/page.tsx
// =============================================

// =============================================
// app/service/page.tsx — Service & NWC Dashboard
// - Setup-Gating: Service-Level (global & je ABC), DSO/DPO, Horizon, Preisfaktor
// - Filter: Supplier, ABC, SKU (Dropdown)
// - Datenquellen: cp.rows/cp.mapping (+ cp.abc.thresholds), cp.forecast.future/config
// - Charts: Aggregierte Bestände (Units/EUR/Coverage), NWC über Zeit (Inventory€, AR€, AP€, NWC€)
// - Trade-off: Service vs. Inventory (Szenario-Punkte)
// - Tabelle je SKU: Safety, Ø-Bestand, Coverage, NWC-Anteil, Fill-Rate
// =============================================

'use client'

import React, { useEffect, useMemo, useState } from 'react' // fix: remove unused useRef import
import {
  ResponsiveContainer,
  LineChart, Line, CartesianGrid, XAxis, YAxis, Tooltip, Legend,
  ComposedChart, Area, ScatterChart, Scatter, ZAxis // fix: drop unused ReferenceLine import
} from 'recharts'

// ---------------- Types ----------------
type AnyRow = Record<string, any>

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

type ForecastConfig = {
  method: 'ma' | 'hw' | 'autoets' | 'autosarima' | 'tsb'
  params?: { maWindow?: number; alpha?: number; beta?: number; gamma?: number; season?: number }
  aggregation?: 'daily'|'weekly'|'monthly'
  horizonDays?: number
  timestamp?: number
}

type DemandStats = Record<string, { muPerDay: number; sigmaPerDay: number }>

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
const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n))

function addDays(iso: string, n: number) {
  const d = new Date(iso + 'T00:00:00Z')
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0,10)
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
function computeDemandStatsFromFuture(fut: TimeseriesRow[]): DemandStats {
  const bySku = new Map<string, number[]>()
  for (const r of fut) {
    if (!bySku.has(r.sku)) bySku.set(r.sku, [])
    bySku.get(r.sku)!.push(Number(r.demand)||0)
  }
  const out: DemandStats = {}
  for (const [sku, arr] of bySku) {
    const mu = mean(arr)
    const sig = stddev(arr)
    out[sku] = { muPerDay: mu, sigmaPerDay: sig }
  }
  return out
}

// ---------------- Constants (neutrale Defaults für Reorder-Logik) ----------------
const DEFAULT_ORDER_COST = 100      // Admin-Kosten pro Bestellung (nur intern für EOQ-ähnliche Nachbestellung)
const DEFAULT_HOLDING_RATE = 0.25   // Lagerkostensatz p.a. (intern für EOQ)
const DEFAULT_ROUND_INC = 1

// =============================================
// Component
// =============================================
export default function ServiceNWCPage() {
  const hydrated = useHydrated()

  // ---- Forecast config (nur Anzeige)
  const [fcCfg, setFcCfg] = useState<ForecastConfig | null>(null)
  useEffect(() => {
    const load = () => setFcCfg(getForecastConfig())
    load()
    const onCfg = () => load()
    window.addEventListener('cp:forecast:config:changed', onCfg as any)
    window.addEventListener('storage', (e) => { if (e.key === 'cp.forecast.config') load() })
    return () => window.removeEventListener('cp:forecast:config:changed', onCfg as any)
  }, [])

  // ---- ABC Daten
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
  const skus = useMemo(() => abcRows.map(r => r.sku).sort(), [abcRows])

  // ---- Forecast Zukunft
  const [future, setFuture] = useState<TimeseriesRow[]>([])
  const [demandStats, setDemandStats] = useState<DemandStats>({})
  useEffect(() => {
    const refresh = () => {
      const fut = getForecastFuture()
      setFuture(fut)
      setDemandStats(computeDemandStatsFromFuture(fut))
    }
    refresh()
    const onStorage = (e: StorageEvent) => { if (e.key === 'cp.forecast.future') refresh() }
    window.addEventListener('storage', onStorage)
    window.addEventListener('cp:forecast:ready', refresh as any)
    return () => {
      window.removeEventListener('storage', onStorage)
      window.removeEventListener('cp:forecast:ready', refresh as any)
    }
  }, [])

  // ---------------- Setup (Gating) ----------------
  const [horizon, setHorizon] = useState<number>(() => readJSON<number>('cp.svcnwc.horizon') ?? 90)
  useEffect(()=> writeJSON('cp.svcnwc.horizon', horizon), [horizon])

  const [priceFactor, setPriceFactor] = useState<number>(() => readJSON<number>('cp.svcnwc.priceFactor') ?? 1.0)
  useEffect(()=> writeJSON('cp.svcnwc.priceFactor', priceFactor), [priceFactor])

  const [dso, setDSO] = useState<number>(() => readJSON<number>('cp.svcnwc.dso') ?? 30)
  const [dpo, setDPO] = useState<number>(() => readJSON<number>('cp.svcnwc.dpo') ?? 45)
  useEffect(()=> { writeJSON('cp.svcnwc.dso', dso); writeJSON('cp.svcnwc.dpo', dpo) }, [dso, dpo])

  const [serviceGlobalPct, setServiceGlobalPct] = useState<number>(() => readJSON<number>('cp.svcnwc.service.global') ?? 95)
  useEffect(()=> writeJSON('cp.svcnwc.service.global', serviceGlobalPct), [serviceGlobalPct])

  const [usePerClass, setUsePerClass] = useState<boolean>(() => readJSON<boolean>('cp.svcnwc.service.usePerClass') ?? false)
  useEffect(()=> writeJSON('cp.svcnwc.service.usePerClass', usePerClass), [usePerClass])

  const [svcA, setSvcA] = useState<number>(() => readJSON<number>('cp.svcnwc.service.A') ?? 97)
  const [svcB, setSvcB] = useState<number>(() => readJSON<number>('cp.svcnwc.service.B') ?? 95)
  const [svcC, setSvcC] = useState<number>(() => readJSON<number>('cp.svcnwc.service.C') ?? 90)
  useEffect(()=> { writeJSON('cp.svcnwc.service.A', svcA); writeJSON('cp.svcnwc.service.B', svcB); writeJSON('cp.svcnwc.service.C', svcC) }, [svcA, svcB, svcC])

  const [simStarted, setSimStarted] = useState<boolean>(() => readJSON<boolean>('cp.svcnwc.simStarted') ?? false)
  useEffect(()=> writeJSON('cp.svcnwc.simStarted', simStarted), [simStarted])

  // ---------------- Filter ----------------
  const [supplierFilter, setSupplierFilter] = useState<string>(() => readJSON<string>('cp.svcnwc.f.supplier') ?? '')
  const [abcFilter, setAbcFilter] = useState<string>(() => readJSON<string>('cp.svcnwc.f.abc') ?? '')
  const [skuFilter, setSkuFilter] = useState<string>(() => readJSON<string>('cp.svcnwc.f.sku') ?? '')
  useEffect(()=> { writeJSON('cp.svcnwc.f.supplier', supplierFilter); writeJSON('cp.svcnwc.f.abc', abcFilter); writeJSON('cp.svcnwc.f.sku', skuFilter) }, [supplierFilter, abcFilter, skuFilter])

  // ---- Hilfsfunktionen
  const effectiveSvcPctForSku = (sku: string): number => {
    if (usePerClass) {
      const cls = abcClassBySku[sku]
      if (cls === 'A') return svcA
      if (cls === 'B') return svcB
      if (cls === 'C') return svcC
    }
    return serviceGlobalPct
  }

  // ---- Future index per SKU (date → demand)
  const futureBySku = useMemo(() => {
    const m = new Map<string, Map<string, number>>()
    for (const r of future) {
      const d = String(r.date).slice(0,10)
      if (!m.has(r.sku)) m.set(r.sku, new Map())
      const mm = m.get(r.sku)!
      mm.set(d, (mm.get(d)||0) + (Number(r.demand) || 0))
    }
    return m
  }, [future])

  // ---- Simulation: Portfolio (aggregiert) + je SKU Summary
  type SimSKU = {
    sku: string
    supplier?: string
    abc?: 'A'|'B'|'C'
    avgInvUnits: number
    avgInvEUR: number
    safetyUnits: number
    safetyEUR: number
    fillRate: number
    avgCoverage: number | null
  }
  type SimResult = {
    axis: string[]
    daily: { date: string; units: number; eur: number; cov: number | null }[]
    // NWC-Chart: AR/AP konstant, NWC folgt Inventory
    dailyNWC: { date: string; invEUR: number; arEUR: number; apEUR: number; nwcEUR: number }[]
    kpis: { avgInvEUR: number; avgCOGSPerDay: number; avgSalesPerDay: number; DIO: number; C2C: number; NWCavg: number; fillRatePct: number }
    table: SimSKU[]
  }

  const runSimulation = useMemo<SimResult | null>(() => {
    if (!hydrated || !simStarted) return null
    // Filter SKUs upfront
    const selected = abcRows.filter(r => {
      if (supplierFilter && (r.supplier||'') !== supplierFilter) return false
      if (abcFilter && (r.cls||'') !== abcFilter) return false
      if (skuFilter && r.sku !== skuFilter) return false
      return true
    })
    if (!selected.length) return { axis: [], daily: [], dailyNWC: [], kpis: { avgInvEUR:0, avgCOGSPerDay:0, avgSalesPerDay:0, DIO:0, C2C: (dso - dpo), NWCavg:0, fillRatePct:0 }, table: [] }

    // Zeitleiste: ab min Future-Date oder heute
    let minDate: string | null = null
    for (const r of future) {
      const d = String(r.date).slice(0,10)
      if (!minDate || d < minDate) minDate = d
    }
    const start = minDate || new Date().toISOString().slice(0,10)
    const H = clamp(Math.round(horizon||90), 15, 180)
    const axis: string[] = []
    let cur = start
    for (let i=0;i<H;i++){ axis.push(cur); cur = addDays(cur, 1) }

    // Aggregation Arrays
    const totalUnits = Array(H).fill(0) as number[]
    const totalEUR   = Array(H).fill(0) as number[]
    const totalDem   = Array(H).fill(0) as number[]
    const totalServ  = Array(H).fill(0) as number[]
    const skuSums: Record<string, { invU:number; invE:number; dem:number; serv:number; days:number; safetyU:number; unitCost:number }> = {}

    for (const r of selected) {
      const sku = r.sku
      const unitCost = Number(r.price_unit)||0
      const lt = Math.max(1, Number(r.leadtime)||1)
      const moq = Number(r.moq)||0
      const inc = DEFAULT_ROUND_INC

      const stats = demandStats[sku] || { muPerDay: 0, sigmaPerDay: 0 }
      const mu = Math.max(0, stats.muPerDay || 0)
      const sigma = Math.max(0, stats.sigmaPerDay || 0)

      const svcPct = clamp(effectiveSvcPctForSku(sku), 50, 99.9) / 100
      const z = zFor(svcPct)

      // EOQ-ähnliches Q für Nachbestellung (intern, unabhängig von EOQ-Page)
      const h_rate = DEFAULT_HOLDING_RATE
      const D_annual = mu * 365
      const eoq = h_rate>0 ? Math.sqrt(Math.max(0,(2*D_annual*DEFAULT_ORDER_COST)/(h_rate*unitCost || 1e-9))) : 0
      const Q = Math.max(moq, Math.ceil(Math.max(0, eoq)/inc)*inc)

      const safety = z * sigma * Math.sqrt(lt)
      const ROP = mu * lt + safety

      let onHand = Number(r.stock)||0
      const fut = futureBySku.get(sku) || new Map<string, number>()
      const arrivals: Record<number, number> = {}
      let accInvU=0, accInvE=0, accDem=0, accServ=0

      for (let t=0;t<H;t++){
        if (arrivals[t]) onHand += arrivals[t]
        const day = axis[t]
        const dem = (fut.get(day) ?? mu)

        const shipped = Math.min(onHand, dem)
        onHand -= shipped

        // Nachbestellen wenn OnHand + OnOrder <= ROP
        let onOrder = 0
        for (const [k,v] of Object.entries(arrivals)) if (Number(k) > t) onOrder += v
        if (onHand + onOrder <= ROP && Q>0){
          const eta = t + lt
          if (eta < H) arrivals[eta] = (arrivals[eta] || 0) + Q
        }

        totalUnits[t] += Math.max(0, onHand)
        totalEUR[t]   += Math.max(0, onHand) * unitCost
        totalDem[t]   += Math.max(0, dem)
        totalServ[t]  += Math.max(0, shipped)

        accInvU += Math.max(0, onHand)
        accInvE += Math.max(0, onHand) * unitCost
        accDem  += Math.max(0, dem)
        accServ += Math.max(0, shipped)
      }

      skuSums[sku] = { invU: accInvU, invE: accInvE, dem: accDem, serv: accServ, days: H, safetyU: safety, unitCost }
    }

    // NWC Größen: Ø per Tag über Horizont
    const avgInvEUR = mean(totalEUR)
    const _avgDemPerDay = mean(totalDem) // fix: value kept for potential diagnostics
    const avgServedPerDay = mean(totalServ)
    const avgCOGSPerDay = avgServedPerDay * (selected.reduce((s, r) => s + (Number(r.price_unit)||0), 0) / Math.max(1, selected.length)) // grobe Annäherung
    const avgSalesPerDay = avgServedPerDay * (priceFactor * (selected.reduce((s,r)=> s + (Number(r.price_unit)||0),0) / Math.max(1, selected.length)))
    const AR = avgSalesPerDay * Math.max(0, dso)
    const AP = avgCOGSPerDay * Math.max(0, dpo)

    const daily = axis.map((date, i) => ({
      date,
      units: totalUnits[i],
      eur: totalEUR[i],
      cov: totalDem[i] > 0 ? totalUnits[i] / totalDem[i] : null,
    }))

    const dailyNWC = axis.map((date, i) => {
      const invEUR = totalEUR[i]
      const nwc = invEUR + AR - AP
      return { date, invEUR, arEUR: AR, apEUR: AP, nwcEUR: nwc }
    })

    const DIO = avgCOGSPerDay>0 ? (avgInvEUR / avgCOGSPerDay) : 0
    const C2C = DIO + dso - dpo
    const fillRatePct = (totalDem.reduce((s,_,i)=> s + (totalServ[i] || 0), 0) / Math.max(1, totalDem.reduce((s,v)=>s+v,0))) * 100

    const table: SimSKU[] = Object.keys(skuSums).sort().map(sku => {
      const s = skuSums[sku]
      const avgU = s.invU / Math.max(1, s.days)
      const avgE = s.invE / Math.max(1, s.days)
      const fr = s.dem>0 ? (s.serv/s.dem)*100 : 0
      const cov = (s.dem/s.days)>0 ? avgU / (s.dem/s.days) : null
      return {
        sku,
        supplier: abcRows.find(r=>r.sku===sku)?.supplier,
        abc: abcClassBySku[sku],
        avgInvUnits: avgU,
        avgInvEUR: avgE,
        safetyUnits: s.safetyU,
        safetyEUR: s.safetyU * s.unitCost,
        fillRate: fr,
        avgCoverage: cov
      }
    })

    return {
      axis,
      daily,
      dailyNWC,
      kpis: { avgInvEUR, avgCOGSPerDay, avgSalesPerDay, DIO, C2C, NWCavg: mean(dailyNWC.map(d=>d.nwcEUR)), fillRatePct },
      table
    }
  // deps inkl. Filter & Setup
  }, [hydrated, simStarted, abcRows, abcClassBySku, demandStats, futureBySku, supplierFilter, abcFilter, skuFilter, horizon, priceFactor, dso, dpo, serviceGlobalPct, usePerClass, svcA, svcB, svcC, effectiveSvcPctForSku]) // fix: include helper dependency

  // ---- Trade-off: Service vs Inventory (5 Punkte)
  const tradeoff = useMemo(() => {
    if (!runSimulation) return []
    const svcs = [80, 85, 90, 95, 98]
    const baseUsePerClass = usePerClass
    const baseA = svcA, baseB = svcB, baseC = svcC, _baseG = serviceGlobalPct // fix: mark unused global service baseline

    const selected = abcRows.filter(r => {
      if (supplierFilter && (r.supplier||'') !== supplierFilter) return false
      if (abcFilter && (r.cls||'') !== abcFilter) return false
      if (skuFilter && r.sku !== skuFilter) return false
      return true
    })
    if (!selected.length) return []

    // Quick&dirty: nur global variieren (per-class bleibt falls aktiviert)
    return svcs.map(sv => {
      const saveUsePerClass = baseUsePerClass
      const effSvc = (sku: string) => {
        if (saveUsePerClass) {
          const cls = abcClassBySku[sku]
          if (cls === 'A') return baseA
          if (cls === 'B') return baseB
          if (cls === 'C') return baseC
        }
        return sv
      }

      // Mini-Run: nur Inventory-Ø approximieren (ohne zweite Aggregation-Schleife)
      // => wir nutzen exakt gleiche Logik wie oben, aber ohne zweite Datenstruktur. Für Übersichtlichkeit hier kurz gehalten.
      // (Aus Performancegründen kleines H; wir nehmen gleiches H.)
      const H = clamp(Math.round(horizon||90), 15, 180)
      // MinDate
      let minDate: string | null = null
      for (const r of future) {
        const d = String(r.date).slice(0,10)
        if (!minDate || d < minDate) minDate = d
      }
      const start = minDate || new Date().toISOString().slice(0,10)
      const axis: string[] = []
      let cur = start
      for (let i=0;i<H;i++){ axis.push(cur); cur = addDays(cur, 1) }

      const totalEUR = Array(H).fill(0) as number[]

      for (const r of selected) {
        const sku = r.sku
        const unitCost = Number(r.price_unit)||0
        const lt = Math.max(1, Number(r.leadtime)||1)
        const moq = Number(r.moq)||0
        const inc = DEFAULT_ROUND_INC
        const stats = demandStats[sku] || { muPerDay: 0, sigmaPerDay: 0 }
        const mu = Math.max(0, stats.muPerDay || 0)
        const sigma = Math.max(0, stats.sigmaPerDay || 0)
        const z = zFor(clamp(effSvc(sku),50,99.9)/100)
        const h_rate = DEFAULT_HOLDING_RATE
        const D_annual = mu*365
        const eoq = h_rate>0 ? Math.sqrt(Math.max(0,(2*D_annual*DEFAULT_ORDER_COST)/(h_rate*unitCost || 1e-9))) : 0
        const Q = Math.max(moq, Math.ceil(Math.max(0,eoq)/inc)*inc)
        const safety = z * sigma * Math.sqrt(lt)
        const ROP = mu*lt + safety

        let onHand = Number(r.stock)||0
        const fut = futureBySku.get(sku) || new Map<string, number>()
        const arrivals: Record<number, number> = {}
        for (let t=0;t<H;t++){
          if (arrivals[t]) onHand += arrivals[t]
          const day = axis[t]
          const dem = (fut.get(day) ?? mu)
          const shipped = Math.min(onHand, dem)
          onHand -= shipped
          let onOrder = 0
          for (const [k,v] of Object.entries(arrivals)) if (Number(k) > t) onOrder += v
          if (onHand + onOrder <= ROP && Q>0){ const eta = t + lt; if (eta < H) arrivals[eta] = (arrivals[eta]||0)+Q }
          totalEUR[t] += Math.max(0,onHand) * unitCost
        }
      }
      const avgInvEUR = mean(totalEUR)
      return { svc: sv, avgInvEUR }
    })
  }, [runSimulation, abcRows, abcClassBySku, demandStats, futureBySku, supplierFilter, abcFilter, skuFilter, horizon, usePerClass, svcA, svcB, svcC, serviceGlobalPct, future]) // fix: cleaned up unused eslint-disable

  // ---------------- Render ----------------
  const k = runSimulation?.kpis

  return (
    <div className="px-6 pb-20 pt-4">
      {/* Header */}
      <div className="mb-6 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <h1 className="text-3xl font-extrabold tracking-tight text-transparent bg-clip-text bg-gradient-to-r from-white via-white to-[#8B5CF6]">
            Service & NWC
          </h1>
          {fcCfg?.timestamp && (
            <span className="inline-flex items-center rounded-full px-2.5 py-1 text-xs font-medium bg-white/10 text-white/70">
              Forecast-Stand: {new Date(fcCfg.timestamp).toLocaleString('de-DE')}
            </span>
          )}
        </div>
        <div className="text-sm text-white/70">
          {runSimulation ? (
            <>
              Ø Bestand: {fmtEuro(k?.avgInvEUR||0)} · NWC Ø: {fmtEuro(k?.NWCavg||0)} · C2C: {fmt(k?.C2C||0,1)} d · Fill-Rate: {fmt(k?.fillRatePct||0,1)}%
            </>
          ) : (
            <span>Setup wählen und „Simulation starten“</span>
          )}
        </div>
      </div>

      {/* Setup (Gating) */}
      <div className="rounded-3xl border border-white/10 bg-white/5 p-5 ring-1 ring-white/10 mb-6">
        <div className="flex items-center justify-between mb-3">
          <h3 className="text-lg font-semibold">Setup</h3>
          <div className="text-xs text-white/60">Zuerst Parameter setzen, dann Simulation starten.</div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          {/* Service-Level */}
          <div className="rounded-2xl border border-white/10 bg-white/5 p-4">
            <div className="text-sm font-medium mb-2">Ziel-Servicelevel</div>
            <label className="block text-xs text-white/60 mb-1">Global</label>
            <input type="range" min={80} max={99.5} step={0.5} value={serviceGlobalPct} onChange={(e)=> setServiceGlobalPct(Number(e.target.value))} className="w-full" />
            <div className="text-xs text-white/60 mb-3">{serviceGlobalPct.toFixed(1)}%</div>

            <label className="inline-flex items-center gap-2 text-xs text-white/80 mb-2">
              <input type="checkbox" checked={usePerClass} onChange={(e)=> setUsePerClass(e.target.checked)} />
              je ABC-Klasse überschreiben
            </label>

            <div className={`grid grid-cols-1 md:grid-cols-3 gap-3 ${usePerClass ? '' : 'opacity-50 pointer-events-none'}`}>
              <div>
                <div className="text-xs text-white/60 mb-1">A</div>
                <input type="range" min={80} max={99.9} step={0.5} value={svcA} onChange={(e)=> setSvcA(Number(e.target.value))} className="w-full" />
                <div className="text-xs text-white/60">{svcA.toFixed(1)}%</div>
              </div>
              <div>
                <div className="text-xs text-white/60 mb-1">B</div>
                <input type="range" min={80} max={99.9} step={0.5} value={svcB} onChange={(e)=> setSvcB(Number(e.target.value))} className="w-full" />
                <div className="text-xs text-white/60">{svcB.toFixed(1)}%</div>
              </div>
              <div>
                <div className="text-xs text-white/60 mb-1">C</div>
                <input type="range" min={80} max={99.9} step={0.5} value={svcC} onChange={(e)=> setSvcC(Number(e.target.value))} className="w-full" />
                <div className="text-xs text-white/60">{svcC.toFixed(1)}%</div>
              </div>
            </div>
          </div>

          {/* Finance */}
          <div className="rounded-2xl border border-white/10 bg-white/5 p-4">
            <div className="text-sm font-medium mb-2">Finanz-Parameter</div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-white/60 mb-1">DSO (Tage)</label>
                <input type="number" min={0} max={180} value={dso} onChange={(e)=> setDSO(Math.max(0, Number(e.target.value)||0))} className="w-full rounded-xl bg-white/10 text-white px-3 py-2 text-sm ring-1 ring-white/15" />
              </div>
              <div>
                <label className="block text-xs text-white/60 mb-1">DPO (Tage)</label>
                <input type="number" min={0} max={180} value={dpo} onChange={(e)=> setDPO(Math.max(0, Number(e.target.value)||0))} className="w-full rounded-xl bg-white/10 text-white px-3 py-2 text-sm ring-1 ring-white/15" />
              </div>
              <div>
                <label className="block text-xs text-white/60 mb-1">Preisfaktor (VK/Einstand)</label>
                <input type="number" step="0.1" min={0} max={5} value={priceFactor} onChange={(e)=> setPriceFactor(Math.max(0, Number(e.target.value)||0))} className="w-full rounded-xl bg-white/10 text-white px-3 py-2 text-sm ring-1 ring-white/15" />
              </div>
              <div>
                <label className="block text-xs text-white/60 mb-1">Horizont (Tage)</label>
                <div className="flex items-center gap-2">
                  {[30,60,90,120].map(h => (
                    <button key={h} onClick={()=> setHorizon(h)} className={'px-3 py-1.5 rounded-xl text-sm ' + (horizon===h? 'bg-gradient-to-r from-[#824DFF] to-[#AA7BFF] text-white shadow-[0_8px_24px_-10px_rgba(130,77,255,0.8)]':'bg-white/10 text-white/70')}>
                      {h}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>

          {/* Actions */}
          <div className="rounded-2xl border border-white/10 bg-white/5 p-4">
            <div className="text-sm font-medium mb-2">Aktion</div>
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={()=> setSimStarted(true)}
                className="inline-flex items-center rounded-xl px-4 py-2 text-sm font-semibold bg-gradient-to-r from-[#824DFF] to-[#AA7BFF] text-white shadow-[0_10px_30px_-10px_rgba(130,77,255,0.6)]"
              >
                Simulation starten
              </button>
              {simStarted && (
                <button
                  type="button"
                  onClick={()=> setSimStarted(false)}
                  className="inline-flex items-center rounded-xl px-4 py-2 text-sm font-semibold bg-white/10 text-white/80 ring-1 ring-white/15"
                >
                  Zurücksetzen
                </button>
              )}
            </div>
            <div className="text-xs text-white/60 mt-3">
              Hinweis: Filter unten wirken auf die Simulation. Bei Änderungen einfach erneut starten.
            </div>
          </div>
        </div>
      </div>

      {/* Filter */}
      <div className="rounded-3xl border border-white/10 bg-white/5 p-5 ring-1 ring-white/10 backdrop-blur-xl shadow-[0_0_40px_rgba(130,77,255,0.12)] mb-6">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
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
          <div>
            <label className="block text-xs text-white/60 mb-1">SKU</label>
            <select value={skuFilter} onChange={(e)=> setSkuFilter(e.target.value)} className="w-full rounded-xl bg-white/10 text-white px-3 py-2 text-sm ring-1 ring-white/15 focus:outline-none focus:ring-2 focus:ring-[#824DFF]">
              <option value="">Alle</option>
              {skus.map(s => <option key={s} value={s} className="bg-[#0b0b10] text-white">{s}</option>)}
            </select>
          </div>
        </div>
      </div>

      {/* Charts & Tabelle – nur wenn Simulation gestartet */}
      {simStarted && runSimulation && (
        <>
          {/* Chart 1: Aggregierte Bestände */}
          <div className="rounded-3xl border border-white/10 bg-white/5 p-5 ring-1 ring-white/10 backdrop-blur-xl shadow-[0_0_40px_rgba(130,77,255,0.12)] mb-6">
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-lg font-semibold">Bestandsentwicklung (aggregiert, gefilterte SKUs)</h3>
              <div className="text-xs text-white/60">Horizon: {horizon} Tage</div>
            </div>
            <div className="h-[340px] w-full">
              <ResponsiveContainer>
                <ComposedChart data={runSimulation.daily} margin={{ top: 10, right: 10, left: 0, bottom: 0 }}>
                  <defs>
                    <linearGradient id="invFill" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#8B5CF6" stopOpacity={0.25} />
                      <stop offset="100%" stopColor="#8B5CF6" stopOpacity={0.05} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" opacity={0.15} />
                  <XAxis dataKey="date" tick={{ fill: 'rgba(255,255,255,0.7)', fontSize: 12 }} minTickGap={24} />
                  <YAxis tick={{ fill: 'rgba(255,255,255,0.7)', fontSize: 12 }} allowDecimals />
                  <Tooltip
                    contentStyle={{ background: 'rgba(15,15,20,0.95)', border: '1px solid rgba(255,255,255,0.12)', borderRadius: 12, color: 'white' }}
                    labelFormatter={(v) => `Datum: ${fmtDateDE(String(v))}`}
                    formatter={(val: any, name: any, props: any) => {
                      const key = props.dataKey
                      if (key === 'eur') return [fmtEuro(Number(val)||0), 'Bestand (EUR)']
                      if (key === 'cov') return [Number.isFinite(Number(val)) ? `${Number(val).toLocaleString('de-DE',{maximumFractionDigits:1,minimumFractionDigits:1})} Tage` : '–', 'Coverage (Tage)']
                      return [fmt(Number(val)||0), 'Bestand (Units)']
                    }}
                  />
                  <Legend />
                  <Area type="monotone" dataKey="eur" name="Bestand (EUR)" stroke="#8B5CF6" fill="url(#invFill)" />
                  <Line type="monotone" dataKey="units" name="Bestand (Units)" dot={false} strokeWidth={2} />
                  <Line type="monotone" dataKey="cov" name="Coverage (Tage)" dot={false} strokeDasharray="6 6" />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Chart 2: NWC über Zeit */}
          <div className="rounded-3xl border border-white/10 bg-white/5 p-5 ring-1 ring-white/10 backdrop-blur-xl shadow-[0_0_40px_rgba(130,77,255,0.12)] mb-6">
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-lg font-semibold">Net Working Capital (über Zeit)</h3>
              <div className="text-xs text-white/60">AR/AP konstant aus Ø (DSO/DPO), NWC = Inventory + AR − AP</div>
            </div>
            <div className="h-[340px] w-full">
              <ResponsiveContainer>
                <LineChart data={runSimulation.dailyNWC} margin={{ top: 10, right: 10, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" opacity={0.15} />
                  <XAxis dataKey="date" tick={{ fill: 'rgba(255,255,255,0.7)', fontSize: 12 }} minTickGap={24} />
                  <YAxis tick={{ fill: 'rgba(255,255,255,0.7)', fontSize: 12 }} allowDecimals />
                  <Tooltip
                    contentStyle={{ background: 'rgba(15,15,20,0.95)', border: '1px solid rgba(255,255,255,0.12)', borderRadius: 12, color: 'white' }}
                    labelFormatter={(v) => `Datum: ${fmtDateDE(String(v))}`}
                    formatter={(val:any, name:any, _props:any) => [fmtEuro(Number(val)||0), name]} // fix: mark unused formatter argument
                  />
                  <Legend />
                  <Line type="monotone" dataKey="invEUR" name="Inventory (EUR)" dot={false} strokeWidth={2} />
                  <Line type="monotone" dataKey="arEUR"  name="AR (EUR)"        dot={false} strokeDasharray="6 6" />
                  <Line type="monotone" dataKey="apEUR"  name="AP (EUR)"        dot={false} strokeDasharray="6 6" />
                  <Line type="monotone" dataKey="nwcEUR" name="NWC (EUR)"       dot={false} strokeWidth={2} />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Trade-off: Service vs Inventory */}
          <div className="rounded-3xl border border-white/10 bg-white/5 p-5 ring-1 ring-white/10 backdrop-blur-xl shadow-[0_0_40px_rgba(130,77,255,0.12)] mb-6">
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-lg font-semibold">Trade-off: Service vs. Inventory</h3>
              <div className="text-xs text-white/60">Fünf Szenarien (80–98%)</div>
            </div>
            <div className="h-[280px] w-full">
              <ResponsiveContainer>
                <ScatterChart margin={{ top: 10, right: 20, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" opacity={0.15} />
                  <XAxis type="number" dataKey="svc" name="Service %" unit="%" domain={[78,100]} tick={{ fill: 'rgba(255,255,255,0.7)', fontSize: 12 }} />
                  <YAxis type="number" dataKey="avgInvEUR" name="Ø Inventory €" tick={{ fill: 'rgba(255,255,255,0.7)', fontSize: 12 }} />
                  <ZAxis range={[60,60]} />
                  <Tooltip cursor={{ strokeDasharray: '3 3' }} formatter={(val:any, name:any) => name==='svc' ? [`${Number(val).toFixed(0)} %`, 'Service'] : [fmtEuro(Number(val)||0), 'Ø Inventory']} />
                  <Scatter name="Szenarien" data={tradeoff} />
                </ScatterChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Tabelle je SKU */}
          <div className="rounded-3xl border border-white/10 bg-white/5 p-4 ring-1 ring-white/10 overflow-x-auto">
            <div className="max-h-[520px] overflow-y-auto">
              <table className="min-w-[1100px] w-full text-sm">
                <thead>
                  <tr className="text-white/70">
                    <Th>SKU</Th>
                    <Th>Supplier</Th>
                    <Th>ABC</Th>
                    <Th align="right">Safety (U)</Th>
                    <Th align="right">Safety (€)</Th>
                    <Th align="right">Ø Bestand (U)</Th>
                    <Th align="right">Ø Bestand (€)</Th>
                    <Th align="right">Ø Coverage (Tage)</Th>
                    <Th align="right">Fill-Rate (%)</Th>
                  </tr>
                </thead>
                <tbody>
                  {runSimulation.table.map(r => (
                    <tr key={r.sku} className="border-t border-white/10 hover:bg-white/5">
                      <Td>{r.sku}</Td>
                      <Td>{r.supplier || '–'}</Td>
                      <Td>{r.abc || '–'}</Td>
                      <Td align="right">{fmt(r.safetyUnits)}</Td>
                      <Td align="right">{fmtEuro(r.safetyEUR)}</Td>
                      <Td align="right">{fmt(r.avgInvUnits, 1)}</Td>
                      <Td align="right">{fmtEuro(r.avgInvEUR)}</Td>
                      <Td align="right">{r.avgCoverage==null? '–' : fmt(r.avgCoverage,1)}</Td>
                      <Td align="right">{fmt(r.fillRate,1)}</Td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {!runSimulation.table.length && (
              <div className="text-xs text-white/60 mt-2">Keine SKUs in der aktuellen Filterung.</div>
            )}
          </div>
        </>
      )}
    </div>
  )
}

// ---------------- Small UI bits ----------------
function Th({ children, align }: { children: React.ReactNode; align?: 'left'|'right'|'center' }) {
  return <th className={`px-2 py-2 text-xs font-semibold ${align==='right'?'text-right':'text-left'}`}>{children}</th>
}
function Td({ children, align }: { children: React.ReactNode; align?: 'left'|'right'|'center' }) {
  return <td className={`px-2 py-2 ${align==='right'?'text-right':''}`}>{children}</td>
}
