// components/KennyRenderOutlet.tsx
'use client'

import React from 'react'

// kleine Helfer
const fmt = (n: any, d=0) => Number(n||0).toLocaleString('de-DE',{maximumFractionDigits:d, minimumFractionDigits:d})
const fmtEUR = (n: any) => Number(n||0).toLocaleString('de-DE',{style:'currency', currency:'EUR', maximumFractionDigits:0})

type RenderSpec =
  | { kind:'message'; text:string; title?:string }
  | { kind:'table'; title?:string; columns:{key:string; label:string; align?:'left'|'right'}[]; rows:Record<string,any>[] }
  | { kind:'list'; title?:string; items:{label:string; value?:string}[] }
  | { kind:'query'; name:'topCoverage'|'reorderNow'|'abcMix'|'paretoTopN'; params?:Record<string,any>; title?:string }

export default function KennyRenderOutlet() {
  const [spec, setSpec] = React.useState<RenderSpec | null>(null)

  React.useEffect(() => {
    const onRender = (e: Event) => {
      const s = (e as CustomEvent).detail as RenderSpec
      setSpec(s)
      try { localStorage.setItem('cp.kenny.render', JSON.stringify(s)) } catch {}
    }
    window.addEventListener('cp:kenny:render', onRender as any)
    // restore last view
    try {
      const raw = localStorage.getItem('cp.kenny.render')
      if (raw) setSpec(JSON.parse(raw))
    } catch {}
    return () => window.removeEventListener('cp:kenny:render', onRender as any)
  }, [])

  // ---- Query-Auswertung im Browser (nutzt vorhandene LS-Daten) ----
  const resolved = React.useMemo<RenderSpec | null>(() => {
    if (!spec || spec.kind !== 'query') return spec
    const title = spec.title
    const name = spec.name
    const p = spec.params || {}

    if (name === 'topCoverage') {
      // nutzt EOQ-Ergebnisse (von EOQ-Page geschrieben): 'cp.eoq.results'
      let rows: any[] = []
      try { rows = JSON.parse(localStorage.getItem('cp.eoq.results') || '[]') } catch {}
      const withCov = rows
        .map(r => ({ sku: r.sku, supplier: r.supplier, coverDays: Number(r.coverDays ?? (r.muPerDay>0? (r.onHand/r.muPerDay): null)), onHand:r.onHand, unitCost:r.unitCost }))
        .filter(r => Number.isFinite(r.coverDays))
      const n = Math.max(1, Math.min(50, Number(p.n) || 5))
      const dir = (p.dir === 'asc' ? 'asc' : 'desc')
      withCov.sort((a,b) => dir==='asc' ? (a.coverDays - b.coverDays) : (b.coverDays - a.coverDays))
      const pick = withCov.slice(0, n)
      return {
        kind: 'table',
        title: title || `Top ${n} Coverage (Tage)`,
        columns: [
          { key:'sku', label:'SKU' },
          { key:'supplier', label:'Supplier' },
          { key:'coverDays', label:'Coverage (Tage)', align:'right' },
          { key:'onHand', label:'OnHand', align:'right' },
          { key:'stockValue', label:'Bestandswert', align:'right' },
        ],
        rows: pick.map(r => ({ ...r, stockValue: r.onHand * (r.unitCost||0) })),
      }
    }

    if (name === 'reorderNow') {
      let rows: any[] = []
      try { rows = JSON.parse(localStorage.getItem('cp.eoq.results') || '[]') } catch {}
      const only = rows.filter(r => r.reorderNow)
      const n = Math.max(1, Math.min(200, Number(p.n) || 50))
      const pick = only.slice(0, n)
      return {
        kind: 'table',
        title: title || `Jetzt bestellen (${pick.length})`,
        columns: [
          { key:'sku', label:'SKU' },
          { key:'supplier', label:'Supplier' },
          { key:'reorderPoint', label:'ROP', align:'right' },
          { key:'onHand', label:'OnHand', align:'right' },
          { key:'suggestedOrderQty', label:'Vorschlag', align:'right' },
        ],
        rows: pick,
      }
    }

    if (name === 'abcMix') {
      let sum: any = null
      try { sum = JSON.parse(localStorage.getItem('cp.abc.summary') || 'null') } catch {}
      const counts = sum?.mix ? sum.mix : { A:0, B:0, C:0 }
      return {
        kind: 'list',
        title: title || 'ABC Mix (Stückzahl)',
        items: [
          { label: 'A', value: fmt(counts.A) },
          { label: 'B', value: fmt(counts.B) },
          { label: 'C', value: fmt(counts.C) },
        ],
      }
    }

    // Fallback: zeige Info
    return { kind:'message', title, text:'(Kein Query-Resolver vorhanden)' }
  }, [spec])

  if (!resolved) return null

  return (
    <div className="mt-6 rounded-3xl border border-white/10 bg-white/5 p-5">
      {'title' in resolved && resolved.title ? (
        <div className="text-lg font-semibold mb-3">{resolved.title}</div>
      ) : null}

      {resolved.kind === 'message' && (
        <div className="text-white/80">{resolved.text}</div>
      )}

      {resolved.kind === 'list' && (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          {resolved.items.map((it, i) => (
            <div key={i} className="rounded-xl border border-white/10 bg-white/5 p-4">
              <div className="text-xs text-white/60">{it.label}</div>
              <div className="text-xl font-bold">{it.value}</div>
            </div>
          ))}
        </div>
      )}

      {resolved.kind === 'table' && (
        <div className="overflow-x-auto">
          <table className="min-w-[720px] w-full text-sm">
            <thead className="text-white/70">
              <tr>
                {resolved.columns.map(c => (
                  <th key={c.key} className={`py-2 pr-3 ${c.align==='right'?'text-right':'text-left'}`}>{c.label}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {resolved.rows.map((r, idx) => (
                <tr key={idx} className="border-t border-white/10 hover:bg-white/5">
                  {resolved.columns.map(c => {
                    const v = r[c.key]
                    const text =
                      typeof v === 'number' && c.align==='right'
                        ? (c.key.toLowerCase().includes('value') ? fmtEUR(v) : fmt(v, String(v).includes('.')?2:0))
                        : String(v ?? '–')
                    return (
                      <td key={c.key} className={`py-2 pr-3 ${c.align==='right'?'text-right':''}`}>{text}</td>
                    )
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
