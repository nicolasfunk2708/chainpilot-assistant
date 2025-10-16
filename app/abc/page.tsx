// ================================
// app/abc/page.tsx  (with EOQ publish + ABC summary)
// ================================

'use client'

import React, { useEffect, useMemo, useRef, useState } from 'react'
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  Line,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
  Legend,
  PieChart,
  Pie,
  Cell,
} from 'recharts'
import { readSharedParams, writeSharedParams, subscribeSharedParams } from '@/lib/sharedParams'
import { mirrorIngest, trackParam } from '@/lib/kenny/mirror'
import { onCommand } from '@/lib/agent/bus'

type RawRow = Record<string, any>
export type Mapping = {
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

const STORAGE_KEYS_ROWS = ['cp.rows', 'chainpilot.dataset', 'chainpilot:rows', 'uploadRows']
const STORAGE_KEYS_MAP = ['cp.mapping', 'chainpilot.mapping', 'mapping']
const STORAGE_KEYS_THRESH = ['cp.abc.thresholds']

// 👉 Keys für EOQ/Agent
const EOQ_ROWS_KEY = 'cp.abc.rows'
const EOQ_MAP_KEY = 'cp.abc.mapping'
const ABC_SUMMARY_KEY = 'cp.abc.summary'

const SSR_APCT = 80
const SSR_BPCT = 95
const POLL_MS = 1500 // 🔁 Selbstheilungs-Intervall

const TABLE_ROW_H = 40 // ≈ Zeilenhöhe
const TABLE_HEAD_H = 44 // ≈ Kopfzeile

// Coverage-Sparkbar Bins
const COV_LABELS = ['0–15 d', '15–30 d', '30–60 d', '>60 d'] as const

const toNum = (v: unknown): number => {
  if (v == null) return 0
  if (typeof v === 'number' && Number.isFinite(v)) return v
  const s = String(v).replace(/[^0-9,.-]/g, '')
  if (!s) return 0
  const norm = s.indexOf(',') > -1 && s.indexOf('.') === -1 ? s.replace(',', '.') : s.replace(/,/g, '')
  const n = Number(norm)
  return Number.isFinite(n) ? n : 0
}

function readJSON<T = any>(keys: string[]): T | null {
  if (typeof window === 'undefined') return null
  for (const k of keys) {
    try {
      const raw = window.localStorage.getItem(k)
      if (!raw) continue
      const val = JSON.parse(raw)
      if (val) return val as T
    } catch (_) {}
  }
  return null
}

function hasReadyFlag(): boolean {
  try {
    return !!window.localStorage.getItem('cp.analysis.ready')
  } catch {
    return false
  }
}

function saveJSON(key: string, val: any) {
  try {
    window.localStorage.setItem(key, JSON.stringify(val))
  } catch (_) {}
}

function mapRows(raw: RawRow[], map: Mapping): CanonRow[] {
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

function computeABC(rows: CanonRow[], A = 80, B = 95): CanonRow[] {
  const arr = [...rows].sort((a, b) => b.acv - a.acv)
  const total = arr.reduce((s, r) => s + r.acv, 0)
  let cum = 0
  for (let i = 0; i < arr.length; i++) {
    const r = arr[i]
    cum += r.acv
    const pct = total > 0 ? (cum / total) * 100 : 0
    r.cumPct = pct
    r.rank = i + 1
    r.cls = pct <= A ? 'A' : pct <= B ? 'B' : 'C'
  }
  return arr
}

function fmtEuro(n: number): string {
  try {
    return new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 }).format(n || 0)
  } catch {
    return `${Math.round(n || 0)} €`
  }
}
function fmtNum(n: number, d = 0) {
  try {
    return new Intl.NumberFormat('de-DE', { maximumFractionDigits: d }).format(n || 0)
  } catch {
    return String(n)
  }
}

function quote(s: string) {
  if (s.indexOf(';') >= 0 || s.indexOf('"') >= 0) {
    return '"' + s.replace(/\"/g, '""') + '"'
  }
  return s
}

function downloadCSV(rows: CanonRow[]) {
  const headers = ['rank', 'class', 'sku', 'demand', 'price_unit', 'ACV', 'stock', 'stock_value', 'supplier', 'leadtime', 'moq', 'cum_pct']
  const lines = [headers.join(';')]
  for (const r of rows) {
    const line = [
      r.rank ?? '',
      r.cls ?? '',
      quote(r.sku),
      String(r.demand).replace('.', ','),
      String(r.price_unit).replace('.', ','),
      String(Math.round(r.acv)).replace('.', ','),
      String(r.stock).replace('.', ','),
      String(Math.round(r.stock_value)).replace('.', ','),
      quote(r.supplier ?? ''),
      r.leadtime ?? '',
      r.moq ?? '',
      r.cumPct?.toFixed(2).replace('.', ',') ?? '',
    ].join(';')
    lines.push(line)
  }
  const lf = String.fromCharCode(10)
  const blob = new Blob([lines.join(lf)], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = 'abc_analysis.csv'
  a.click()
  URL.revokeObjectURL(url)
}

// 👉 Build + publish EOQ-kompatible Daten
function buildEOQExport(abcRows: CanonRow[], mapping: Mapping) {
  const rows = abcRows.map((r) => ({
    sku: r.sku,
    stock: r.stock,
    price_unit: r.price_unit,
    supplier: r.supplier ?? '',
    leadtime: r.leadtime ?? '',
    moq: r.moq ?? '',
    // keep original class AND alias as 'abc'
    cls: r.cls ?? null,
    abc: r.cls ?? null,
    // optional hints
    acv: r.acv,
    stock_value: r.stock_value,
  }))

  const map = {
    sku: 'sku',
    stock: 'stock',
    unitCost: 'price_unit',
    supplier: mapping.supplier ? 'supplier' : undefined,
    leadtime: mapping.leadtime ? 'leadtime' : undefined,
    moq: mapping.moq ? 'moq' : undefined,
    pack: undefined,
    increment: undefined,
  } as any

  return { rows, map }
}

function useTrackParamChange<T>(page: string, param: string, value: T) {
  const prevRef = useRef<T>(value)
  useEffect(() => {
    const prev = prevRef.current
    if (Object.is(prev, value)) return
    trackParam(page, param, prev, value)
    prevRef.current = value
  }, [page, param, value])
}

export default function ABCPage() {
  const [rawRows, setRawRows] = useState<RawRow[]>([])
  const [mapping, setMapping] = useState<Mapping | null>(null)
  const [aPct, setAPct] = useState<number>(() => {
    const s = readJSON<{ A: number; B: number }>(STORAGE_KEYS_THRESH)
    return s?.A ?? SSR_APCT
  })
  const [bPct, setBPct] = useState<number>(() => {
    const s = readJSON<{ A: number; B: number }>(STORAGE_KEYS_THRESH)
    return s?.B ?? SSR_BPCT
  })
  const [isHydrated, setIsHydrated] = useState(false)
  const [readyFlag, setReadyFlag] = useState<boolean>(() => (typeof window !== 'undefined' ? hasReadyFlag() : false))

  useTrackParamChange('abc', 'thresholdA', aPct)
  useTrackParamChange('abc', 'thresholdB', bPct)

  const containerRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => setIsHydrated(true), [])

  function refreshFromStorage() {
    let flag: any = null
    try {
      flag = JSON.parse(window.localStorage.getItem('cp.analysis.ready') || 'null')
    } catch {}

    const rows = readJSON<any[]>(STORAGE_KEYS_ROWS) || []
    const map = readJSON<Mapping>(STORAGE_KEYS_MAP)

    const validRows = Array.isArray(rows) && rows.length > 0
    const validMap = !!(map && typeof map === 'object' && (map as any).sku && (map as any).stock && (map as any).demand && (map as any).price_unit)

    const isReady = !!flag && validRows && validMap

    if (!isReady) {
      try {
        window.localStorage.removeItem('cp.analysis.ready')
      } catch {}
      setReadyFlag(false)
      setRawRows([])
      setMapping(null)
      return
    }
    setReadyFlag(true)
    setRawRows(rows)
    setMapping(map as Mapping)
  }

  // Initial lesen
  useEffect(() => {
    refreshFromStorage()
  }, [])

  // Reagiere auf Events aus Upload/Mapping
  useEffect(() => {
    const onCleared = () => {
      setReadyFlag(false)
      setRawRows([])
      setMapping(null)
    }
    const onReady = () => {
      refreshFromStorage()
    }
    const onUploadCleared = () => {
      setReadyFlag(false)
      setRawRows([])
      setMapping(null)
    }

    window.addEventListener('cp:analysis:cleared', onCleared as EventListener)
    window.addEventListener('cp:analysis:ready', onReady as EventListener)
    window.addEventListener('cp:upload:cleared', onUploadCleared as EventListener)

    const onStorage = (e: StorageEvent) => {
      if (!e.key) return
      if (e.key === 'cp.analysis.ready') {
        refreshFromStorage()
        return
      }
      if ([...STORAGE_KEYS_ROWS, ...STORAGE_KEYS_MAP].includes(e.key)) {
        refreshFromStorage()
      }
    }
    window.addEventListener('storage', onStorage)
    return () => {
      window.removeEventListener('cp:analysis:cleared', onCleared as EventListener)
      window.removeEventListener('cp:analysis:ready', onReady as EventListener)
      window.removeEventListener('cp:upload:cleared', onUploadCleared as EventListener)
      window.removeEventListener('storage', onStorage)
    }
  }, [])

  // 🔁 Selbstheilung
  useEffect(() => {
    const id = setInterval(() => {
      try {
        refreshFromStorage()
      } catch {}
    }, POLL_MS)
    return () => clearInterval(id)
  }, [])

  const canon = useMemo(() => (!readyFlag || !mapping || rawRows.length === 0 ? [] : mapRows(rawRows, mapping)), [rawRows, mapping, readyFlag])
  const abcRows = useMemo(() => computeABC(canon, aPct, bPct), [canon, aPct, bPct])

  // 👉 Publish ABC → EOQ on every change
  useEffect(() => {
    if (!readyFlag || !mapping) return
    const { rows, map } = buildEOQExport(abcRows, mapping)
    saveJSON(EOQ_ROWS_KEY, rows)
    saveJSON(EOQ_MAP_KEY, map)
    try {
      window.dispatchEvent(new Event('cp:abc:ready'))
    } catch {}
  }, [abcRows, mapping, readyFlag])

  // KPIs / Statistiken
  const totalACV = useMemo(() => abcRows.reduce((s, r) => s + r.acv, 0), [abcRows])
  const totalStockValue = useMemo(() => abcRows.reduce((s, r) => s + r.stock_value, 0), [abcRows])
  const counts = useMemo(() => {
    const c = { A: 0, B: 0, C: 0 } as any
    for (const r of abcRows) {
      if (r.cls === 'A') c.A++
      else if (r.cls === 'B') c.B++
      else c.C++
    }
    return c
  }, [abcRows])

  const paretoData = useMemo(
    () => abcRows.map((r) => ({ sku: r.sku, acv: Math.round(r.acv), cum: Number((r.cumPct || 0).toFixed(2)) })),
    [abcRows]
  )

  // Coverage-Stats je Klasse
  const covStats = useMemo(() => {
    type Key = 'A' | 'B' | 'C'
    const init = () => ({ sumStock: 0, sumDemand: 0, stockValue: 0, bins: [0, 0, 0, 0] as number[] })
    const g: Record<Key, ReturnType<typeof init>> = { A: init(), B: init(), C: init() }

    for (const r of abcRows) {
      const cls = (r.cls ?? 'C') as Key
      const d = Number(r.demand) || 0
      const s = Number(r.stock) || 0
      const sv = Number(r.stock_value) || 0
      g[cls].stockValue += sv
      if (d > 0) {
        const cov = s / d
        g[cls].sumStock += s
        g[cls].sumDemand += d
        const idx = cov <= 15 ? 0 : cov <= 30 ? 1 : cov <= 60 ? 2 : 3
        g[cls].bins[idx] += 1
      }
    }

    const mk = (k: Key) => {
      const o = g[k]
      const avg = o.sumDemand > 0 ? o.sumStock / o.sumDemand : null
      const domIdx = o.bins.indexOf(Math.max(...o.bins))
      return { avg, stockValue: o.stockValue, bins: o.bins, dominant: COV_LABELS[Math.max(0, domIdx)] }
    }
    return { A: mk('A'), B: mk('B'), C: mk('C') }
  }, [abcRows])

  const coverageRows = useMemo(
    () =>
      abcRows.map((r) => {
        const demand = Number(r.demand) || 0
        const stock = Number(r.stock) || 0
        const coverage = demand > 0 ? stock / demand : 0
        return { sku: r.sku, coverage_days: coverage }
      }),
    [abcRows]
  )

  useEffect(() => {
    void mirrorIngest('abc', readyFlag ? abcRows : [])
  }, [abcRows, readyFlag])

  useEffect(() => {
    void mirrorIngest('coverage', readyFlag ? coverageRows : [])
  }, [coverageRows, readyFlag])

  // 👉 Maschinenlesbare ABC-Zusammenfassung für den ChainPilot Agent
  useEffect(() => {
    if (!mapping || !readyFlag || abcRows.length === 0) return
    const summary = {
      updatedAt: Date.now(),
      thresholds: { A: aPct, B: bPct },
      totals: { skus: abcRows.length, acv: totalACV, stockValue: totalStockValue },
      mix: { A: counts.A, B: counts.B, C: counts.C },
      coverage: {
        A: { avgDays: covStats.A.avg, stockValue: covStats.A.stockValue, dominantBin: covStats.A.dominant },
        B: { avgDays: covStats.B.avg, stockValue: covStats.B.stockValue, dominantBin: covStats.B.dominant },
        C: { avgDays: covStats.C.avg, stockValue: covStats.C.stockValue, dominantBin: covStats.C.dominant },
      },
    }
    saveJSON(ABC_SUMMARY_KEY, summary)
    try {
      window.dispatchEvent(new CustomEvent('cp:abc:summary', { detail: summary }))
    } catch {}
  }, [abcRows, mapping, readyFlag, aPct, bPct, totalACV, totalStockValue, counts, covStats])

  // Flags & UI-State
  const hasData = readyFlag && !!mapping && abcRows.length > 0
  const [filterClass, setFilterClass] = useState<'A' | 'B' | 'C' | null>(null)
  const [sharedHydrated, setSharedHydrated] = useState(false)
  const toggleFilter = (c: 'A' | 'B' | 'C') => setFilterClass((prev) => (prev === c ? null : c))
  const [hoverIdxA, setHoverIdxA] = useState<number | null>(null)
  const [hoverIdxB, setHoverIdxB] = useState<number | null>(null)
  const [hoverIdxC, setHoverIdxC] = useState<number | null>(null)

  useTrackParamChange('abc', 'classFilter', filterClass)

  const displayRows = useMemo(() => (filterClass ? abcRows.filter((r) => r.cls === filterClass) : abcRows), [abcRows, filterClass])

  const coerceAbc = (value: unknown): 'A' | 'B' | 'C' | null => {
    return value === 'A' || value === 'B' || value === 'C' ? value : null
  }

  useEffect(() => {
    if (typeof window === 'undefined') return
    const shared = readSharedParams()
    if (shared.abcFilter !== undefined) {
      const next = coerceAbc(shared.abcFilter)
      setFilterClass((prev) => (prev === next ? prev : next))
    }
    setSharedHydrated(true)
    const unsubscribe = subscribeSharedParams((params) => {
      if (params.abcFilter !== undefined) {
        const next = coerceAbc(params.abcFilter)
        setFilterClass((prev) => (prev === next ? prev : next))
      }
    })
    return unsubscribe
  }, [])

  useEffect(() => {
    if (!sharedHydrated) return
    writeSharedParams({ abcFilter: filterClass ?? null })
  }, [filterClass, sharedHydrated])

  useEffect(() => {
    return onCommand(evt => {
      if (evt.type === 'setFilter' && evt.page === 'abc') {
        if (evt.filter?.abc) setFilterClass(evt.filter.abc)
      }
      if (evt.type === 'selectSKU' && evt.page === 'abc') {
        setFilterClass(null)
      }
    })
  }, [])

  function storeThresholds() {
    saveJSON('cp.abc.thresholds', { A: aPct, B: bPct })
  }

  // Pie-Daten für ABC Mix
  const pieData = useMemo(
    () => [
      { name: 'A', value: counts.A },
      { name: 'B', value: counts.B },
      { name: 'C', value: counts.C },
    ],
    [counts]
  )
  const pieColors = ['url(#gradA)', 'url(#gradB)', 'url(#gradC)']

  return (
    <div ref={containerRef} className="min-h-screen px-6 py-10 md:px-10 bg-[#0b0b10] text-white">
      <div className="max-w-7xl mx-auto">
        <header className="mb-8">
          <h1 className="text-3xl font-bold">ABC-Analyse</h1>
          <p className="text-white/60 mt-1">Pareto-basierte Klassifikation nach jährlichem Verbrauchswert (ACV).</p>
        </header>

        <section className="rounded-3xl border border-white/10 bg-white/5 backdrop-blur-xl p-5 mb-8">
          <div className="grid grid-cols-1 md:grid-cols-4 gap-4 items-end">
            <div>
              <label className="block text-sm text-white/70 mb-1">A-Grenze (%)</label>
              <input
                type="number"
                value={isHydrated ? aPct : SSR_APCT}
                min={50}
                max={99}
                onChange={(e) => setAPct(Math.max(1, Math.min(99, Number(e.target.value) || 0)))}
                suppressHydrationWarning
                className="w-full rounded-xl bg-white/10 text-white ring-1 ring-white/15 px-3 py-2 border-0 focus:outline-none focus:ring-2 focus:ring-[#824DFF]"
              />
            </div>
            <div>
              <label className="block text-sm text-white/70 mb-1">B-Grenze (%)</label>
              <input
                type="number"
                value={isHydrated ? bPct : SSR_BPCT}
                min={isHydrated ? aPct + 1 : SSR_APCT + 1}
                max={100}
                onChange={(e) => setBPct(Math.max(aPct + 1, Math.min(100, Number(e.target.value) || 0)))}
                suppressHydrationWarning
                className="w-full rounded-xl bg-white/10 text-white ring-1 ring-white/15 px-3 py-2 border-0 focus:outline-none focus:ring-2 focus:ring-[#824DFF]"
              />
            </div>
            <div className="text-sm text-white/70">
              <div className="mb-1">
                Pflichtfelder: <span className="text-white">SKU, Stock, Demand, Price per Unit</span>
              </div>
              <div>Optional: Supplier, Leadtime, MOQ</div>
            </div>
            <div className="flex gap-3 justify-end">
              <button
                onClick={storeThresholds}
                className="px-4 py-2 rounded-xl bg-gradient-to-r from-[#824DFF] to-[#AA7BFF] font-semibold shadow-[0_10px_30px_-10px_rgba(130,77,255,0.8)]"
              >
                Schwellen speichern
              </button>
              {hasData && (
                <button onClick={() => downloadCSV(abcRows)} className="px-4 py-2 rounded-xl bg-white/10 ring-1 ring-white/15">
                  CSV exportieren
                </button>
              )}
            </div>
          </div>
        </section>

        {!hasData && (
          <div className="rounded-3xl border border-amber-400/20 bg-amber-400/5 p-6 text-amber-200 mb-8">
            <div className="font-semibold mb-1">Keine Daten gefunden</div>
            <div className="text-sm opacity-90">
              Lade bitte ein Dataset hoch und führe das Mapping durch. Sobald die Analyse bereit ist, meldet sich der ChainPilot Agent (oder öffne sie über die
              Sidebar).
            </div>
          </div>
        )}

        {hasData && (
          <>
            <section className="grid grid-cols-1 md:grid-cols-4 gap-4 mb-8">
              <Kpi title="Gesamt ACV" value={fmtEuro(totalACV)} subtitle="Jährlicher Verbrauchswert" />
              <Kpi title="Bestandswert" value={fmtEuro(totalStockValue)} subtitle="aktueller Lagerwert" />
              <Kpi title="SKUs" value={fmtNum(abcRows.length)} subtitle={`A:${counts.A} • B:${counts.B} • C:${counts.C}`} />
              <Kpi title="A-Anteil" value={`${fmtNum((counts.A / Math.max(1, abcRows.length)) * 100, 1)} %`} subtitle={`Grenzen A≤${aPct}%, B≤${bPct}%`} />
            </section>

            {/* Charts: Pareto (links) + Pie (rechts) */}
            <section className="grid grid-cols-1 xl:grid-cols-2 gap-4 mb-8">
              {/* Pareto */}
              <div className="rounded-3xl border border-white/10 bg-white/5 backdrop-blur-xl p-5">
                <div className="flex items-center justify-between mb-4">
                  <h3 className="text-lg font-semibold">Pareto nach ACV</h3>
                  <div className="text-xs text-white/60">Balken: ACV · Linie: kumulative %</div>
                </div>
                <div style={{ width: '100%', height: 360 }}>
                  <ResponsiveContainer>
                    <BarChart data={paretoData}>
                      <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.1)" />
                      <XAxis dataKey="sku" hide />
                      <YAxis yAxisId="left" tick={{ fill: 'white' }} />
                      <YAxis yAxisId="right" orientation="right" tick={{ fill: 'white' }} domain={[0, 100]} />
                      <Tooltip
                        contentStyle={{ background: 'rgba(20,20,28,0.95)', border: '1px solid rgba(255,255,255,0.1)', color: '#fff' }}
                      />
                      <Legend />
                      <Bar yAxisId="left" dataKey="acv" name="ACV" />
                      <Line yAxisId="right" type="monotone" dataKey="cum" name="Kumuliert %" dot={false} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>

              {/* Pie + Stats rechts */}
              <div className="rounded-3xl border border-white/10 bg-white/5 backdrop-blur-xl p-5">
                <div className="flex items-center justify-between mb-4">
                  <h3 className="text-lg font-semibold">ABC Mix (SKUs)</h3>
                  <div className="text-xs text-white/60">Anteile A/B/C nach Stückzahl</div>
                </div>
                <div style={{ width: '100%', height: 360 }} className="relative">
                  <ResponsiveContainer>
                    <PieChart>
                      <defs>
                        <linearGradient id="gradA" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor="#FFD166" />
                          <stop offset="100%" stopColor="#E8B64B" />
                        </linearGradient>
                        <linearGradient id="gradB" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor="#7BE495" />
                          <stop offset="100%" stopColor="#53C77A" />
                        </linearGradient>
                        <linearGradient id="gradC" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor="#B0B4FF" />
                          <stop offset="100%" stopColor="#8D92FF" />
                        </linearGradient>
                      </defs>
                      <Pie data={pieData} dataKey="value" nameKey="name" innerRadius={70} outerRadius={120} paddingAngle={3} cornerRadius={6} stroke="rgba(0,0,0,0.2)">
                        {pieData.map((_, idx) => (
                          <Cell key={`slice-${idx}`} fill={pieColors[idx % pieColors.length]} />
                        ))}
                      </Pie>
                    </PieChart>
                  </ResponsiveContainer>

                  {/* Right-rail Stats */}
                  <div className="pointer-events-none absolute right-4 top-1/2 -translate-y-1/2 text-right space-y-3">
                    <div>
                      <div className="text-xs text-white/60">Total</div>
                      <div className="text-3xl font-bold">{fmtNum(abcRows.length)}</div>
                      <div className="text-xs text-white/60">SKUs</div>
                    </div>
                    <div className="mt-2 space-y-1.5 text-sm">
                      <div className="flex items-center gap-2 justify-end">
                        <span className="inline-block w-3 h-3 rounded-full" style={{ background: 'linear-gradient(180deg,#FFD166,#E8B64B)' }} />
                        <span className="text-white/80">A</span>
                        <span className="text-white/60">
                          {fmtNum(counts.A)} • {fmtNum((counts.A / Math.max(1, abcRows.length)) * 100, 1)}%
                        </span>
                      </div>
                      <div className="flex items-center gap-2 justify-end">
                        <span className="inline-block w-3 h-3 rounded-full" style={{ background: 'linear-gradient(180deg,#7BE495,#53C77A)' }} />
                        <span className="text-white/80">B</span>
                        <span className="text-white/60">
                          {fmtNum(counts.B)} • {fmtNum((counts.B / Math.max(1, abcRows.length)) * 100, 1)}%
                        </span>
                      </div>
                      <div className="flex items-center gap-2 justify-end">
                        <span className="inline-block w-3 h-3 rounded-full" style={{ background: 'linear-gradient(180deg,#B0B4FF,#8D92FF)' }} />
                        <span className="text-white/80">C</span>
                        <span className="text-white/60">
                          {fmtNum(counts.C)} • {fmtNum((counts.C / Math.max(1, abcRows.length)) * 100, 1)}%
                        </span>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </section>

            {/* Coverage Dashboard – 3 Tiles (A,B,C) */}
            <section className="mb-8">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                {/* Class A */}
                <div
                  onClick={() => toggleFilter('A')}
                  title="Klick: Tabelle nach Class A filtern"
                  className={`rounded-3xl border border-white/10 bg-white/5 backdrop-blur-xl p-5 cursor-pointer transition ${
                    filterClass === 'A' ? 'ring-2 ring-[#FFD166]/60 shadow-[0_0_40px_rgba(255,209,102,0.25)]' : ''
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <h3 className="text-base font-semibold">Class A</h3>
                    <div className="text-xs text-white/60">Stock Value</div>
                  </div>
                  <div className="mt-1 flex items-baseline gap-2">
                    <div className="text-2xl font-bold">{covStats.A.avg != null ? `${fmtNum(covStats.A.avg, 1)} d` : '–'}</div>
                    <div className="text-xs text-white/60">Avg Coverage</div>
                  </div>
                  <div className="text-sm text-white/70">{fmtEuro(covStats.A.stockValue)}</div>
                  <div style={{ width: '100%', height: 88 }} className="mt-3">
                    <ResponsiveContainer>
                      <BarChart
                        data={COV_LABELS.map((label, i) => ({ label, count: (covStats.A.bins as number[])[i] || 0 }))}
                        margin={{ top: 0, right: 0, left: 0, bottom: 0 }}
                      >
                        <defs>
                          <linearGradient id="covA" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="0%" stopColor="#FFD166" />
                            <stop offset="100%" stopColor="#E8B64B" />
                          </linearGradient>
                        </defs>
                        <Bar
                          dataKey="count"
                          fill="url(#covA)"
                          radius={[6, 6, 0, 0]}
                          isAnimationActive
                          animationDuration={700}
                          onMouseEnter={(_, idx: any) => setHoverIdxA(idx)}
                          onMouseLeave={() => setHoverIdxA(null)}
                        >
                          {COV_LABELS.map((_, i) => (
                            <Cell key={`Acell-${i}`} opacity={hoverIdxA == null ? 0.9 : hoverIdxA === i ? 1 : 0.35} />
                          ))}
                        </Bar>
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                  <div className="mt-1 flex justify-between text-[11px] text-white/60">
                    {COV_LABELS.map((lbl) => (
                      <span key={`A-${lbl}`}>{lbl}</span>
                    ))}
                  </div>
                  <div className="text-[11px] text-white/60 mt-1">meist in {covStats.A.dominant}</div>
                </div>

                {/* Class B */}
                <div
                  onClick={() => toggleFilter('B')}
                  title="Klick: Tabelle nach Class B filtern"
                  className={`rounded-3xl border border-white/10 bg-white/5 backdrop-blur-xl p-5 cursor-pointer transition ${
                    filterClass === 'B' ? 'ring-2 ring-[#53C77A]/60 shadow-[0_0_40px_rgba(83,199,122,0.25)]' : ''
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <h3 className="text-base font-semibold">Class B</h3>
                    <div className="text-xs text-white/60">Stock Value</div>
                  </div>
                  <div className="mt-1 flex items-baseline gap-2">
                    <div className="text-2xl font-bold">{covStats.B.avg != null ? `${fmtNum(covStats.B.avg, 1)} d` : '–'}</div>
                    <div className="text-xs text-white/60">Avg Coverage</div>
                  </div>
                  <div className="text-sm text-white/70">{fmtEuro(covStats.B.stockValue)}</div>
                  <div style={{ width: '100%', height: 88 }} className="mt-3">
                    <ResponsiveContainer>
                      <BarChart
                        data={COV_LABELS.map((label, i) => ({ label, count: (covStats.B.bins as number[])[i] || 0 }))}
                        margin={{ top: 0, right: 0, left: 0, bottom: 0 }}
                      >
                        <defs>
                          <linearGradient id="covB" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="0%" stopColor="#7BE495" />
                            <stop offset="100%" stopColor="#53C77A" />
                          </linearGradient>
                        </defs>
                        <Bar
                          dataKey="count"
                          fill="url(#covB)"
                          radius={[6, 6, 0, 0]}
                          isAnimationActive
                          animationDuration={700}
                          onMouseEnter={(_, idx: any) => setHoverIdxB(idx)}
                          onMouseLeave={() => setHoverIdxB(null)}
                        >
                          {COV_LABELS.map((_, i) => (
                            <Cell key={`Bcell-${i}`} opacity={hoverIdxB == null ? 0.9 : hoverIdxB === i ? 1 : 0.35} />
                          ))}
                        </Bar>
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                  <div className="mt-1 flex justify-between text-[11px] text-white/60">
                    {COV_LABELS.map((lbl) => (
                      <span key={`B-${lbl}`}>{lbl}</span>
                    ))}
                  </div>
                  <div className="text-[11px] text-white/60 mt-1">meist in {covStats.B.dominant}</div>
                </div>

                {/* Class C */}
                <div
                  onClick={() => toggleFilter('C')}
                  title="Klick: Tabelle nach Class C filtern"
                  className={`rounded-3xl border border-white/10 bg-white/5 backdrop-blur-xl p-5 cursor-pointer transition ${
                    filterClass === 'C' ? 'ring-2 ring-[#8D92FF]/60 shadow-[0_0_40px_rgba(141,146,255,0.25)]' : ''
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <h3 className="text-base font-semibold">Class C</h3>
                    <div className="text-xs text-white/60">Stock Value</div>
                  </div>
                  <div className="mt-1 flex items-baseline gap-2">
                    <div className="text-2xl font-bold">{covStats.C.avg != null ? `${fmtNum(covStats.C.avg, 1)} d` : '–'}</div>
                    <div className="text-xs text-white/60">Avg Coverage</div>
                  </div>
                  <div className="text-sm text-white/70">{fmtEuro(covStats.C.stockValue)}</div>
                  <div style={{ width: '100%', height: 88 }} className="mt-3">
                    <ResponsiveContainer>
                      <BarChart
                        data={COV_LABELS.map((label, i) => ({ label, count: (covStats.C.bins as number[])[i] || 0 }))}
                        margin={{ top: 0, right: 0, left: 0, bottom: 0 }}
                      >
                        <defs>
                          <linearGradient id="covC" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="0%" stopColor="#B0B4FF" />
                            <stop offset="100%" stopColor="#8D92FF" />
                          </linearGradient>
                        </defs>
                        <Bar
                          dataKey="count"
                          fill="url(#covC)"
                          radius={[6, 6, 0, 0]}
                          isAnimationActive
                          animationDuration={700}
                          onMouseEnter={(_, idx: any) => setHoverIdxC(idx)}
                          onMouseLeave={() => setHoverIdxC(null)}
                        >
                          {COV_LABELS.map((_, i) => (
                            <Cell key={`Ccell-${i}`} opacity={hoverIdxC == null ? 0.9 : hoverIdxC === i ? 1 : 0.35} />
                          ))}
                        </Bar>
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                  <div className="mt-1 flex justify-between text-[11px] text-white/60">
                    {COV_LABELS.map((lbl) => (
                      <span key={`C-${lbl}`}>{lbl}</span>
                    ))}
                  </div>
                  <div className="text-[11px] text-white/60 mt-1">meist in {covStats.C.dominant}</div>
                </div>
              </div>
            </section>

            {/* Tabelle */}
            <section className="rounded-3xl border border-white/10 bg-white/5 backdrop-blur-xl p-5">
              <div className="flex items-center justify-between mb-4">
                <h3 className="text-lg font-semibold">SKU-Tabelle (ABC)</h3>
                <div className="flex items-center gap-3 text-xs text-white/60">
                  <span>ACV = Demand · 365 · Price per Unit</span>
                  {filterClass && (
                    <button
                      onClick={() => setFilterClass(null)}
                      className="rounded-full px-2 py-1 bg-white/10 ring-1 ring-white/15 text-white/80 hover:bg-white/15"
                    >
                      Filter: Class {filterClass} · zurücksetzen
                    </button>
                  )}
                </div>
              </div>

              {/* ⤵️ Auf 10 Zeilen limitiert + scrollbar */}
              <div className="overflow-auto" style={{ maxHeight: `calc(${TABLE_HEAD_H}px + ${TABLE_ROW_H}px *10)` }}>
                <table className="min-w-full text-sm">
                  <thead className="text-white/70">
                    <tr>
                      <th className="text-left py-2 pr-4">#</th>
                      <th className="text-left py-2 pr-4">Class</th>
                      <th className="text-left py-2 pr-4">SKU</th>
                      <th className="text-right py-2 pr-4">Demand</th>
                      <th className="text-right py-2 pr-4">Price/Unit</th>
                      <th className="text-right py-2 pr-4">ACV</th>
                      <th className="text-right py-2 pr-4">Stock</th>
                      <th className="text-right py-2 pr-4">Stock Value</th>
                      <th className="text-left py-2 pr-4">Supplier</th>
                      <th className="text-right py-2 pr-4">Leadtime</th>
                      <th className="text-right py-2 pr-4">MOQ</th>
                      <th className="text-right py-2 pr-4">Cum %</th>
                    </tr>
                  </thead>
                  <tbody>
                    {displayRows.map((r) => (
                      <tr key={r.sku} className="border-t border-white/10 hover:bg-white/5">
                        <td className="py-2 pr-4">{r.rank}</td>
                        <td className="py-2 pr-4 font-semibold">
                          {r.cls === 'A' ? <span className="text-[#FFD166]">A</span> : r.cls === 'B' ? <span className="text-[#7BE495]">B</span> : <span className="text-[#B0B4FF]">C</span>}
                        </td>
                        <td className="py-2 pr-4">{r.sku}</td>
                        <td className="py-2 pr-4 text-right">{fmtNum(r.demand, 2)}</td>
                        <td className="py-2 pr-4 text-right">{fmtEuro(r.price_unit)}</td>
                        <td className="py-2 pr-4 text-right">{fmtEuro(r.acv)}</td>
                        <td className="py-2 pr-4 text-right">{fmtNum(r.stock)}</td>
                        <td className="py-2 pr-4 text-right">{fmtEuro(r.stock_value)}</td>
                        <td className="py-2 pr-4">{r.supplier ?? ''}</td>
                        <td className="py-2 pr-4 text-right">{r.leadtime ?? ''}</td>
                        <td className="py-2 pr-4 text-right">{r.moq ?? ''}</td>
                        <td className="py-2 pr-4 text-right">{(r.cumPct ?? 0).toFixed(2)}%</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          </>
        )}
      </div>
    </div>
  )
}

function Kpi({ title, value, subtitle }: { title: string; value: string; subtitle?: string }) {
  return (
    <div className="rounded-3xl border border-white/10 bg-white/5 backdrop-blur-xl p-5 shadow-[0_0_40px_rgba(130,77,255,0.12)]">
      <div className="text-xs text-white/60 mb-1">{title}</div>
      <div className="text-2xl font-bold">{value}</div>
      {subtitle && <div className="text-xs text-white/50 mt-1">{subtitle}</div>}
    </div>
  )
}
