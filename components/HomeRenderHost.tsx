// =============================================
// components/HomeRenderHost.tsx — Render-Ziel für den ChainPilot Agent auf der Startseite
// - Hört auf das Event 'cp:agent:render' und zeigt Widgets/Tabellen/Listen/Charts
// - Queries nutzen LocalStorage (cp.eoq.results, cp.abc.summary, cp.eoq.projection.*)
// - stockProjection: nutzt bevorzugt vorkalkulierte EOQ-Serien (Konsistenz!)
// =============================================
'use client'

import React from 'react'
import {
  ResponsiveContainer,
  LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip,
  PieChart, Pie, Cell,
  BarChart, Bar
} from 'recharts'

type Spec =
  | { kind: 'message'; title?: string; text: string }
  | {
      kind: 'table'
      title?: string
      columns: { key: string; label: string; align?: 'left' | 'right' }[]
      rows: Record<string, any>[]
    }
  | { kind: 'list'; title?: string; items: { label: string; value?: string }[] }
  | { kind: 'chart'; title?: string; type: 'pie' | 'bar' | 'line'; data: any[]; xKey?: string; yKey?: string; footerNote?: string }
  | { kind: 'query'; name: 'topCoverage' | 'reorderNow' | 'abcMix' | 'paretoTopN' | 'stockProjection'; params?: any; title?: string }

function readJSON<T = any>(key: string, fallback: any = null): T {
  try {
    const raw = localStorage.getItem(key)
    return raw ? (JSON.parse(raw) as T) : fallback
  } catch {
    return fallback
  }
}

function formatNum(n: number, d = 0) {
  try { return new Intl.NumberFormat('de-DE', { maximumFractionDigits: d }).format(n || 0) } catch { return String(n) }
}
function formatEUR(n: number) {
  try { return new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 }).format(n || 0) } catch { return `${Math.round(n||0)} €` }
}

/** 🔎 Sucht vorkalkulierte EOQ-Zeitreihen im LocalStorage und normalisiert auf {day, stock}.
 *  Unterstützt mehrere Key-Varianten, damit wir kompatibel zu vorhandener EOQ-Page sind. */
function findPrecomputedSeries(opts: { sku?: string | null; days?: number }) {
  const sku = (opts.sku || '').toString().trim()
  const days = Math.max(1, Math.min(365, Number(opts.days ?? 90)))

  // Kandidaten-Schlüssel (häufige Varianten)
  const CAND_GLOBAL = [
    'cp.eoq.projection.global',
    'cp.eoq.series.global',
    'cp.eoq.line.global',
  ]
  const CAND_BYSKU_MAP = [
    'cp.eoq.projection.bySku',
    'cp.eoq.series.bySku',
  ]
  const keyForSku = (s: string) => [
    `cp.eoq.projection.sku:${s}`,
    `cp.eoq.series.sku:${s}`,
    `cp.eoq.line.sku:${s}`,
  ]

  // Normalisierung: erkenne typische Feldnamen
  const normalize = (arr: any[]): { day: number, stock: number }[] => {
    const out: { day: number; stock: number }[] = []
    for (let i = 0; i < arr.length; i++) {
      const p = arr[i] || {}
      // x/zeit
      const dayRaw = p.day ?? p.t ?? p.x ?? i
      // y/stock/value
      const stockRaw = p.stock ?? p.y ?? p.value ?? 0
      const day = typeof dayRaw === 'number' ? dayRaw : i
      const stock = Number(stockRaw) || 0
      out.push({ day, stock })
    }
    return out
  }

  // 1) SKU-spezifisch
  if (sku && sku !== 'ALL') {
    // 1a) bySku-Map
    for (const k of CAND_BYSKU_MAP) {
      const m = readJSON<Record<string, any[]>>(k, null)
      if (m && m[sku]) {
        const series = normalize(m[sku]).slice(0, days + 1)
        if (series.length) return { series, source: `EOQ (${k})` }
      }
    }
    // 1b) direkte SKU-Keys
    for (const k of keyForSku(sku)) {
      const s = readJSON<any[]>(k, null)
      if (Array.isArray(s) && s.length) {
        const series = normalize(s).slice(0, days + 1)
        if (series.length) return { series, source: `EOQ (${k})` }
      }
    }
  }

  // 2) Global (Gesamtbestand)
  for (const k of CAND_GLOBAL) {
    const g = readJSON<any[]>(k, null)
    if (Array.isArray(g) && g.length) {
      const series = normalize(g).slice(0, days + 1)
      if (series.length) return { series, source: `EOQ (${k})` }
    }
  }

  return null
}

// --- Fallback-Simulation (nur wenn keine vorkalkulierten Daten gefunden wurden) ---
function simulateSku(row: any, days: number) {
  const mu = Math.max(0, Number(row.muPerDay ?? 0))
  const lt = Math.max(0, Math.round(Number(row.leadTimeDays ?? 0)))
  const eoq = Math.max(0, Math.round(Number(row.eoqRounded ?? row.moq ?? 0)))
  let stock = Number(row.onHand ?? 0)

  const arrivals: Record<number, number> = {}
  const rop = mu * lt

  const points: { day: number; stock: number }[] = []
  for (let d = 0; d <= days; d++) {
    if (arrivals[d]) stock += arrivals[d]
    stock -= mu
    if (stock < 0) stock = 0
    if (eoq > 0 && stock <= rop) {
      const eta = d + lt
      arrivals[eta] = (arrivals[eta] || 0) + eoq
    }
    points.push({ day: d, stock })
  }
  return points
}

export default function HomeRenderHost() {
  const [cards, setCards] = React.useState<Spec[]>([])

  const runQuery = React.useCallback((q: Spec & { kind: 'query' }): Spec => {
    const eoqRows = readJSON<any[]>('cp.eoq.results', []) || []
    const abcSummary = readJSON<any>('cp.abc.summary', null)

    if (q.name === 'topCoverage') {
      const topN = Number(q.params?.topN ?? 5)
      const rows = [...eoqRows]
        .filter(r => r.coverDays != null)
        .sort((a,b) => (b.coverDays ?? 0) - (a.coverDays ?? 0))
        .slice(0, topN)
        .map(r => ({
          sku: r.sku,
          supplier: r.supplier || '—',
          cover: r.coverDays ?? 0,
          onHand: r.onHand ?? 0,
          mu: r.muPerDay ?? 0,
        }))
      return {
        kind: 'table',
        title: q.title || `Top ${topN} Bestandsreichweite`,
        columns: [
          { key: 'sku', label: 'SKU' },
          { key: 'supplier', label: 'Supplier' },
          { key: 'cover', label: 'Coverage (Tage)', align: 'right' },
          { key: 'onHand', label: 'On Hand', align: 'right' },
          { key: 'mu', label: 'μ / Tag', align: 'right' },
        ],
        rows,
      }
    }

    if (q.name === 'reorderNow') {
      const topN = Number(q.params?.topN ?? 20)
      const rows = [...eoqRows]
        .filter(r => !!r.reorderNow)
        .map(r => ({
          sku: r.sku,
          supplier: r.supplier || '—',
          onHand: r.onHand ?? 0,
          eoq: r.eoqRounded ?? 0,
          unitCost: r.unitCost ?? 0,
          value: (r.onHand ?? 0) * (r.unitCost ?? 0),
        }))
        .sort((a,b) => (b.value ?? 0) - (a.value ?? 0))
        .slice(0, topN)
      return {
        kind: 'table',
        title: q.title || `Jetzt bestellen – Top ${topN} nach Wert`,
        columns: [
          { key: 'sku', label: 'SKU' },
          { key: 'supplier', label: 'Supplier' },
          { key: 'onHand', label: 'On Hand', align: 'right' },
          { key: 'eoq', label: 'EOQ', align: 'right' },
          { key: 'unitCost', label: '€/Stk.', align: 'right' },
          { key: 'value', label: 'Wert', align: 'right' },
        ],
        rows,
      }
    }

    if (q.name === 'abcMix' && abcSummary?.mix) {
      const data = [
        { name: 'A', value: Number(abcSummary.mix.A || 0) },
        { name: 'B', value: Number(abcSummary.mix.B || 0) },
        { name: 'C', value: Number(abcSummary.mix.C || 0) },
      ]
      return {
        kind: 'chart',
        title: q.title || 'ABC-Verteilung (SKUs)',
        type: 'pie',
        data,
      }
    }

    // 🔵 Bestandsentwicklung — bevorzugt EOQ-Zeitreihe verwenden
    if (q.name === 'stockProjection') {
      const days = Math.max(1, Math.min(365, Number(q.params?.days ?? 90)))
      const sku = (q.params?.sku || '').toString().trim()
      const title = q.title || (sku && sku !== 'ALL'
        ? `Bestandsentwicklung ${sku} (${days} Tage)`
        : `Bestandsentwicklung (Gesamt) (${days} Tage)`)

      // 1) Versuch: vorkalkulierte Serie aus EOQ-Page holen
      const pre = findPrecomputedSeries({ sku, days })
      if (pre?.series?.length) {
        return {
          kind: 'chart',
          title,
          type: 'line',
          data: pre.series,
          xKey: 'day',
          yKey: 'stock',
          footerNote: `Quelle: ${pre.source}`,
        }
      }

      // 2) Fallback: lokale Mini-Simulation (nur wenn nichts gefunden)
      if (sku && sku !== 'ALL') {
        const row = eoqRows.find(r => String(r.sku).toLowerCase() === sku.toLowerCase())
        if (!row) {
          return { kind: 'message', title, text: `SKU "${sku}" nicht gefunden.` }
        }
        const series = simulateSku(row, days)
        return {
          kind: 'chart',
          title,
          type: 'line',
          data: series.map(p => ({ day: p.day, stock: p.stock })),
          xKey: 'day',
          yKey: 'stock',
          footerNote: 'Quelle: Simulation (Fallback)',
        }
      } else {
        const rows = eoqRows.slice(0, 200)
        const totals = new Array(days + 1).fill(0)
        for (const r of rows) {
          const s = simulateSku(r, days)
          for (let d = 0; d <= days; d++) totals[d] += s[d].stock
        }
        const series = totals.map((v, d) => ({ day: d, stock: v }))
        return {
          kind: 'chart',
          title,
          type: 'line',
          data: series,
          xKey: 'day',
          yKey: 'stock',
          footerNote: 'Quelle: Simulation (Fallback)',
        }
      }
    }

    return { kind: 'message', title: q.title || 'Hinweis', text: 'Die abgefragte Query ist aktuell nicht verfügbar.' }
  }, [])

  React.useEffect(() => {
    const handler = (e: Event) => {
      const spec: Spec = (e as CustomEvent).detail?.spec
      if (!spec) return
      const materialized = spec.kind === 'query' ? runQuery(spec) : spec
      setCards(prev => [materialized, ...prev].slice(0, 6))
    }
    window.addEventListener('cp:agent:render', handler as any)
    return () => window.removeEventListener('cp:agent:render', handler as any)
  }, [runQuery])

  if (!cards.length) return null

  const closeAt = (idx: number) => setCards(prev => prev.filter((_, i) => i !== idx))

  return (
    <div className="mt-0 grid grid-cols-1 gap-4">
      {cards.map((c, idx) => (
        <div
          key={idx}
          className={[
            'relative rounded-3xl',
            'border border-white/10 bg-white/[0.06] backdrop-blur-xl',
            'shadow-[0_20px_60px_rgba(0,0,0,0.45)]',
            'p-5 transition-all',
            'hover:border-white/20 hover:shadow-[0_24px_70px_rgba(0,0,0,0.55)]',
          ].join(' ')}
        >
          {/* Deko-Glow */}
          <div className="pointer-events-none absolute -inset-px rounded-3xl ring-1 ring-white/10" />
          <div className="pointer-events-none absolute -top-8 right-6 h-24 w-24 rounded-full bg-[#8B5CF6]/10 blur-3xl" />

          {/* Close */}
          <button
            onClick={() => closeAt(idx)}
            className="absolute right-3 top-3 inline-flex h-7 w-7 items-center justify-center rounded-lg bg-white/10 text-white/70 hover:bg-white/15 hover:text-white transition"
            aria-label="Karte schließen"
            title="Schließen"
          >
            ✕
          </button>

          {/* Titel */}
          {'title' in c && c.title ? (
            <div className="mb-3 pr-10">
              <div className="text-sm font-medium text-white">{c.title}</div>
              <div className="mt-1 h-px w-full bg-gradient-to-r from-white/10 via-white/5 to-transparent" />
            </div>
          ) : null}

          {/* Message */}
          {c.kind === 'message' && (
            <div className="text-[15px] leading-relaxed text-white/85">{c.text}</div>
          )}

          {/* List */}
          {c.kind === 'list' && (
            <ul className="text-sm text-white/85 space-y-1">
              {c.items.map((it, i) => (
                <li key={i} className="flex justify-between">
                  <span className="text-white/60">{it.label}</span>
                  <span className="font-semibold">{it.value}</span>
                </li>
              ))}
            </ul>
          )}

          {/* Table */}
          {c.kind === 'table' && (
            <div className="overflow-auto rounded-2xl ring-1 ring-white/10">
              <table className="min-w-full text-sm">
                <thead className="bg-white/[0.04] text-white/60">
                  <tr>
                    {c.columns.map(col => (
                      <th
                        key={col.key}
                        className={`py-2.5 px-3 ${col.align==='right'?'text-right':'text-left'} font-medium`}
                      >
                        {col.label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {c.rows.map((r, i) => (
                    <tr key={i} className="border-t border-white/10 even:bg-white/[0.02] hover:bg-white/[0.06]">
                      {c.columns.map(col => {
                        const v = r[col.key]
                        const content =
                          col.key === 'value' ? formatEUR(v) :
                          typeof v === 'number' ? formatNum(v, 2) : (v ?? '—')
                        return (
                          <td key={col.key} className={`py-2.5 px-3 ${col.align==='right'?'text-right':''} text-white/90`}>
                            {content}
                          </td>
                        )
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {/* Charts */}
          {c.kind === 'chart' && (
            <>
              <div className="rounded-2xl ring-1 ring-white/10" style={{ width: '100%', height: 280 }}>
                <ResponsiveContainer>
                  {c.type === 'pie' ? (
                    <PieChart>
                      <Pie
                        data={c.data}
                        dataKey="value"
                        nameKey="name"
                        innerRadius={60}
                        outerRadius={110}
                        paddingAngle={2}
                        stroke="rgba(0,0,0,0.25)"
                      >
                        {c.data.map((_: any, i: number) => (
                          <Cell key={i} fill={['#FFD166','#7BE495','#8D92FF'][i % 3]} />
                        ))}
                      </Pie>
                      <Tooltip contentStyle={{ background: 'rgba(20,20,28,0.95)', border: '1px solid rgba(255,255,255,0.1)', color: '#fff' }} />
                    </PieChart>
                  ) : c.type === 'bar' ? (
                    <BarChart data={c.data}>
                      <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.1)" />
                      <XAxis dataKey={c.xKey || 'name'} tick={{ fill: 'white' }} />
                      <YAxis tick={{ fill: 'white' }} />
                      <Tooltip contentStyle={{ background: 'rgba(20,20,28,0.95)', border: '1px solid rgba(255,255,255,0.1)', color: '#fff' }} />
                      <Bar dataKey={c.yKey || 'value'} />
                    </BarChart>
                  ) : (
                    <LineChart data={c.data}>
                      <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.1)" />
                      <XAxis dataKey={c.xKey || 'day'} tick={{ fill: 'white' }} />
                      <YAxis tick={{ fill: 'white' }} />
                      <Tooltip contentStyle={{ background: 'rgba(20,20,28,0.95)', border: '1px solid rgba(255,255,255,0.1)', color: '#fff' }} />
                      <Line type="monotone" dataKey={c.yKey || 'stock'} dot={false} />
                    </LineChart>
                  )}
                </ResponsiveContainer>
              </div>
              {c.footerNote && (
                <div className="mt-2 text-[11px] text-white/55">{c.footerNote}</div>
              )}
            </>
          )}
        </div>
      ))}
    </div>
  )
}
