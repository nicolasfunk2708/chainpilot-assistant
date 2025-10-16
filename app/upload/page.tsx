// =============================================================
// app/upload/page.tsx — Multi-Upload (ABC + Forecast)
// ABC-Alias-Bridge (price_unit) + doppelte Ready-Events + UI-Gadgets
// =============================================================

'use client'

import React, { useCallback, useMemo, useRef, useState, useEffect } from 'react'
import { readSharedParams, subscribeSharedParams } from '@/lib/sharedParams'
import { mirrorIngest } from '@/lib/kenny/mirror'

// ---------------- LocalStorage utils ----------------
const writeJSON = (k: string, v: any) => { try { localStorage.setItem(k, JSON.stringify(v)) } catch {} }
const removeKey = (k: string) => { try { localStorage.removeItem(k) } catch {} }

// ---------------- CSV parser ----------------
function sniffSep(sample: string): string {
  const lines = sample.split(/\r?\n/).filter(Boolean).slice(0, 5)
  for (const l of lines) {
    const sc = (l.match(/;/g) || []).length
    const cc = (l.match(/,/g) || []).length
    if (sc > cc) return ';'
    if (cc > sc) return ','
  }
  return ';'
}
function parseCSV(text: string) {
  const sep = sniffSep(text)
  const rows: any[] = []
  const lines = text.replace(/^\ufeff/, '').split(/\r?\n/)
  if (!lines.length) return { rows, sep, headers: [] as string[] }
  const split = (s: string) => s.split(sep).map(x => x.trim())
  const header = split(lines[0])
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i]
    if (!line || !line.trim()) continue
    const parts = split(line)
    const obj: Record<string, any> = {}
    for (let j = 0; j < header.length; j++) obj[header[j]] = parts[j] ?? ''
    rows.push(obj)
  }
  return { rows, sep, headers: header }
}

// ---------------- header helpers ----------------
type AnyRow = Record<string, any>
const norm = (s: string) => String(s || '').replace(/^\ufeff/, '').trim().toLowerCase()
const compact = (s: string) => norm(s).replace(/[^a-z0-9]+/g, '')
const buildKeyMap = (obj: AnyRow) => { const m: Record<string,string> = {}; Object.keys(obj||{}).forEach(k=> m[norm(k)] = k); return m }
function resolveKey(map: Record<string,string>, prefer: string | null | undefined, syn: string[]) {
  const entries = Object.entries(map)
  const comp = new Map<string,string>(); for (const [n,o] of entries) comp.set(compact(n), o)
  if (prefer) { const nm = norm(prefer); if (map[nm]) return map[nm]; const cm = compact(prefer); if (comp.has(cm)) return comp.get(cm)! }
  for (const s of syn) { const ns = norm(s); if (map[ns]) return map[ns]; const cs = compact(s); if (comp.has(cs)) return comp.get(cs)! }
  const synSet = new Set(syn.map(norm))
  for (const [n,o] of entries) { const tokens = n.split(/[^a-z0-9]+/).filter(Boolean); if (tokens.some(t=> synSet.has(t))) return o }
  for (const [n,o] of entries) { if (syn.some(s => n.includes(norm(s)))) return o }
  return null
}

// ---------------- number/date helpers ----------------
const isExcelSerial = (n: number) => n > 59 && n < 60000
const excelSerialToISO = (n: number) => {
  const base = Date.UTC(1899, 11, 30)
  const ms = Math.round(n * 86400000)
  return new Date(base + ms).toISOString().slice(0,10)
}
function toISOFlex(v: any): string | null {
  if (v == null || v === '') return null
  if (v instanceof Date && !isNaN(+v)) return v.toISOString().slice(0,10)
  if (typeof v === 'number' && isFinite(v)) {
    if (isExcelSerial(v)) return excelSerialToISO(v)
    if (v > 1e12) return new Date(v).toISOString().slice(0,10)
    return null
  }
  const s = String(v).trim()
  if (!s) return null
  let m: RegExpMatchArray | null
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s
  m = s.match(/^(\d{4}-\d{2}-\d{2})\b/); if (m) return m[1]
  m = s.match(/^([0-3]?\d)\.([01]?\d)\.(\d{2}|\d{4})$/); if (m) { const d=+m[1], mo=+m[2]-1, y=+m[3]; const Y = y<100?2000+y:y; return new Date(Date.UTC(Y,mo,d)).toISOString().slice(0,10) }
  m = s.match(/^([0-3]?\d)\/([01]?\d)\/(\d{4})$/); if (m) { const d=+m[1], mo=+m[2]-1, y=+m[3]; return new Date(Date.UTC(y,mo,d)).toISOString().slice(0,10) }
  m = s.match(/^([01]?\d)\/([0-3]?\d)\/(\d{4})$/); if (m) { const mo=+m[1]-1, d=+m[2], y=+m[3]; return new Date(Date.UTC(y,mo,d)).toISOString().slice(0,10) }
  m = s.match(/^(\d{4})\/([01]?\d)\/([0-3]?\d)$/); if (m) { const y=+m[1], mo=+m[2]-1, d=+m[3]; return new Date(Date.UTC(y,mo,d)).toISOString().slice(0,10) }
  return null
}
function toNumberFlex(v: any): number | null {
  if (v == null || v === '') return null
  if (typeof v === 'number' && isFinite(v)) return v
  const s = String(v).trim()
  if (!s) return null
  const n = Number(s.replace(/\s/g,'').replace(/\.(?=\d{3}(\D|$))/g,'').replace(',','.'))
  return Number.isFinite(n) ? n : null
}

// ---------------- types ----------------
type FileKind = 'auto'|'abc'|'forecast'
type ABCMapping = {
  sku?: string
  stock?: string
  demand?: string
  price?: string
  supplier?: string
  leadtime?: string
  moq?: string
}
type FcstMapping = { sku?: string; date?: string; demand?: string }

type UploadItem = {
  id: string
  name: string
  headers: string[]
  rows: AnyRow[]
  kindGuess: 'abc'|'forecast'|null
  kindChosen: FileKind
  abcMapping: ABCMapping
  fcstMapping: FcstMapping
  scoreABC: number
  scoreForecast: number
}

// ---------------- classifier ----------------
const SKU_SYN = ['sku','artikel','item','product','product_id','id']
const DATE_SYN = ['date','datum','period','day','tag','doc duedate','docduedate','eta','next eta','receipt','last receipt']
const QTY_SYN  = ['demand','qty','quantity','absatz','sales','units','volume','consumption','usage']
const MOQ_SYN  = ['moq','minimumorderqty','minorder','lot','lotsize','multiple']
const LT_SYN   = ['leadtime','lead_time','lead','lt','lead days','leadtime_days','lt_days']
const STOCK_SYN= ['stock','onhand','on_hand','qoh','inventory','avail','available']
const COST_SYN = ['price','price per unit','unit price','unit_price','unitprice','unitcost','cost','std_cost','avg_cost','unitvalue','value']
const SUPPLIER_SYN = ['supplier','lieferant','vendor','vendorname','manufacturer','brand','supplier_name','lieferantname']

function classify(rows: AnyRow[]): { kind: 'abc'|'forecast'|null; scoreABC: number; scoreForecast: number; abcMap: ABCMapping; fcstMap: FcstMapping } {
  const first = rows.find(r=> r && typeof r === 'object') || {}
  const km = buildKeyMap(first)

  const skuK  = resolveKey(km, null, SKU_SYN)
  const dateK = resolveKey(km, null, DATE_SYN)
  const qtyK  = resolveKey(km, null, QTY_SYN)
  const moqK  = resolveKey(km, null, MOQ_SYN)
  const ltK   = resolveKey(km, null, LT_SYN)
  const stK   = resolveKey(km, null, STOCK_SYN)
  const priceK= resolveKey(km, null, COST_SYN)
  const supK  = resolveKey(km, null, SUPPLIER_SYN)

  // Forecast score
  let validDates = 0
  const uniqDates = new Set<string>() // fix: set reference is never reassigned
  if (skuK && dateK && qtyK) {
    const lim = Math.min(rows.length, 300)
    for (let i=0;i<lim;i++){
      const iso = toISOFlex(rows[i]?.[dateK])
      if (iso) { validDates++; uniqDates.add(iso) }
    }
  }
  const scoreForecast = (skuK?1:0) + (dateK?2:0) + (qtyK?2:0) + Math.min(3, Math.floor(validDates/10)) + Math.min(2, uniqDates.size > 3 ? 2 : uniqDates.size>1 ? 1 : 0)

  // ABC score
  const scoreABC = (skuK?2:0) + (stK?2:0) + (qtyK?3:0) + (priceK?3:0) + (ltK?1:0) + (moqK?1:0) + (supK?1:0)

  let kind: 'abc'|'forecast'|null = null
  if (scoreForecast >= scoreABC && scoreForecast >= 4) kind = 'forecast'
  else if (scoreABC > scoreForecast && scoreABC >= 6) kind = 'abc'

  return {
    kind,
    scoreABC, scoreForecast,
    abcMap: { sku: skuK || undefined, stock: stK || undefined, demand: qtyK || undefined, price: priceK || undefined, supplier: supK || undefined, leadtime: ltK || undefined, moq: moqK || undefined },
    fcstMap:{ sku: skuK || undefined, date: dateK || undefined, demand: qtyK || undefined }
  }
}

// ---------------- gadgets ----------------
function uniq<T>(arr: T[]) { return Array.from(new Set(arr)) }
function fmtDE(n: number, d = 0) { return n.toLocaleString('de-DE', { minimumFractionDigits: d, maximumFractionDigits: d }) }
function collectSKUsABC(item: UploadItem): string[] {
  const k = item.abcMapping.sku
  if (!k) return []
  const lim = Math.min(item.rows.length, 5000)
  const arr: string[] = []
  for (let i=0;i<lim;i++){ const v = item.rows[i]?.[k]; if (v!=null) arr.push(String(v).trim()) }
  return uniq(arr).filter(Boolean)
}
function collectSKUsFC(item: UploadItem): string[] {
  const k = item.fcstMapping.sku, dk = item.fcstMapping.date, qk = item.fcstMapping.demand
  if (!k || !dk || !qk) return []
  const lim = Math.min(item.rows.length, 5000)
  const arr: string[] = []
  for (let i=0;i<lim;i++){
    const r = item.rows[i]; const s = String(r?.[k] ?? '').trim(); const iso = toISOFlex(r?.[dk]); const q = toNumberFlex(r?.[qk])
    if (s && iso && q!=null) arr.push(s)
  }
  return uniq(arr)
}
function dateRangeAndGranularity(item: UploadItem) {
  const dk = item.fcstMapping.date; const sk = item.fcstMapping.sku; const qk = item.fcstMapping.demand
  if (!dk || !sk || !qk) return { min: null as string | null, max: null as string | null, gran: '—' }
  const lim = Math.min(item.rows.length, 4000)
  const dates: string[] = []
  for (let i=0;i<lim;i++){ const iso = toISOFlex(item.rows[i]?.[dk]); const s = String(item.rows[i]?.[sk]??'').trim(); const q=toNumberFlex(item.rows[i]?.[qk]); if (s && iso && q!=null) dates.push(iso) }
  const u = uniq(dates).sort()
  if (!u.length) return { min: null, max: null, gran: '—' }
  const gaps: number[] = []
  for (let i=1;i<u.length;i++){ const a=Date.parse(u[i-1]+'T00:00:00Z'), b=Date.parse(u[i]+'T00:00:00Z'); gaps.push(Math.max(1, Math.round((b-a)/86400000))) }
  const med = gaps.sort((x,y)=>x-y)[Math.floor(gaps.length/2)] || 1
  const gran = med >= 25 ? 'monthly' : (med>=6 && med<=10 ? 'weekly' : 'daily')
  return { min: u[0], max: u[u.length-1], gran }
}
function fillRatesABC(item: UploadItem) {
  const m = item.abcMapping; const keys = { lt: m.leadtime, st: m.stock, price: m.price, dem: m.demand, moq: m.moq }
  const lim = Math.min(item.rows.length, 3000)
  const cnt: Record<string, number> = { lt:0, st:0, price:0, dem:0, moq:0 }
  const denom = lim || 1
  for (let i=0;i<lim;i++){
    if (keys.lt && item.rows[i]?.[keys.lt] != null && String(item.rows[i][keys.lt]).trim()!=='') cnt.lt++
    if (keys.st && item.rows[i]?.[keys.st] != null && String(item.rows[i][keys.st]).trim()!=='') cnt.st++
    if (keys.price && item.rows[i]?.[keys.price] != null && String(item.rows[i][keys.price]).trim()!=='') cnt.price++
    if (keys.dem && item.rows[i]?.[keys.dem] != null && String(item.rows[i][keys.dem]).trim()!=='') cnt.dem++
    if (keys.moq && item.rows[i]?.[keys.moq] != null && String(item.rows[i][keys.moq]).trim()!=='') cnt.moq++
  }
  return {
    lt: Math.round((cnt.lt/denom)*100),
    st: Math.round((cnt.st/denom)*100),
    price: Math.round((cnt.price/denom)*100),
    dem: Math.round((cnt.dem/denom)*100),
    moq: Math.round((cnt.moq/denom)*100),
  }
}

function validateUploadItem(item: UploadItem) {
  const errors: string[] = []
  if (item.kindChosen === 'auto') {
    errors.push('Bitte Dateityp auswählen (ABC oder Forecast).')
  }
  if (item.kindChosen === 'abc') {
    const required = [
      { key: 'sku', label: 'SKU' },
      { key: 'stock', label: 'Stock / On Hand' },
      { key: 'demand', label: 'Demand' },
      { key: 'price', label: 'Price per Unit' },
    ] as const
    required.forEach(({ key, label }) => {
      const value = (item.abcMapping as Record<string, string | undefined>)[key]
      if (!value) errors.push(`${label} im Mapping fehlt.`)
    })
  }
  if (item.kindChosen === 'forecast') {
    const required = [
      { key: 'sku', label: 'SKU' },
      { key: 'date', label: 'Date' },
      { key: 'demand', label: 'Demand/Qty' },
    ] as const
    required.forEach(({ key, label }) => {
      const value = (item.fcstMapping as Record<string, string | undefined>)[key]
      if (!value) errors.push(`${label} im Mapping fehlt.`)
    })
  }
  return { valid: errors.length === 0, errors }
}

// ---------------- component ----------------
export default function UploadPage() {
  const sharedParamsRef = useRef(readSharedParams())
  useEffect(() => {
    const unsubscribe = subscribeSharedParams((next) => {
      sharedParamsRef.current = next
    })
    return unsubscribe
  }, [])
  const [items, setItems] = useState<UploadItem[]>([])
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<string>('')

  const onFiles = useCallback(async (files: FileList | null) => {
    if (!files || !files.length) return
    const next: UploadItem[] = []
    for (const f of Array.from(files)) {
      const text = await f.text()
      const { rows, headers } = parseCSV(text)
      if (!rows.length) continue
      const cls = classify(rows)
      next.push({
        id: `${f.name}-${Date.now()}-${Math.random().toString(36).slice(2,7)}`,
        name: f.name,
        headers,
        rows,
        kindGuess: cls.kind,
        kindChosen: (cls.kind ?? 'auto'),
        abcMapping: cls.abcMap,
        fcstMapping: cls.fcstMap,
        scoreABC: cls.scoreABC,
        scoreForecast: cls.scoreForecast
      })
    }
    setItems(prev => [...prev, ...next])
    setMsg(`${next.length} Datei(en) geladen.`)
  }, [])

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault()
    onFiles(e.dataTransfer.files)
  }

  const fireReady = (name: string) => {
    window.dispatchEvent(new Event(name))
    setTimeout(() => window.dispatchEvent(new Event(name)), 0)
  }

  const saveOne = (it: UploadItem) => {
    const now = Date.now()
    const validation = validateUploadItem(it)
    if (!validation.valid) {
      const combined = validation.errors.join(' ')
      setMsg(combined)
      try {
        window.dispatchEvent(new CustomEvent('cp:upload:error', { detail: { id: it.id, errors: validation.errors } }))
      } catch {}
      fireReady('cp:upload:error')
      return
    }

    if (it.kindChosen === 'abc') {
      // Basis → 'price_unit' MUSS gesetzt sein (ABC-Page erwartet das)
      const base = {
        sku: it.abcMapping.sku!,
        stock: it.abcMapping.stock!,
        demand: it.abcMapping.demand!,
        price_unit: it.abcMapping.price!,   // <-- entscheidend
        supplier: it.abcMapping.supplier,
        leadtime: it.abcMapping.leadtime,
        moq: it.abcMapping.moq,
      }

      // Aliasse (Kompatibilität)
      const mapWithAliases = {
        ...base,
        price: base.price_unit,
        pricePerUnit: base.price_unit,
        unitCost: base.price_unit,
        cost: base.price_unit,
        qty: base.demand,
        quantity: base.demand,
        sales: base.demand,
        onHand: base.stock,
        onhand: base.stock,
      }

      // Speichern (ABC + analysis + Legacy)
      writeJSON('cp.abc.rows', it.rows)
      writeJSON('cp.abc.mapping', mapWithAliases)
      writeJSON('cp.abc.featureMeta', { at: now, rows: it.rows.length, required: ['sku','stock','demand','price_unit'], columns: mapWithAliases })
      writeJSON('cp.abc.ready', { at: now, rows: it.rows.length })

      writeJSON('cp.analysis.rows', it.rows)
      writeJSON('cp.analysis.mapping', mapWithAliases)
      writeJSON('cp.analysis.featureMeta', { at: now, rows: it.rows.length, required: ['sku','stock','demand','price_unit'], columns: mapWithAliases })
      writeJSON('cp.analysis.ready', { at: now, rows: it.rows.length })

      // Legacy-Fallback (ABC-Page liest u.a. cp.rows/cp.mapping)
      writeJSON('cp.rows', it.rows)
      writeJSON('cp.mapping', mapWithAliases)

      // Events (doppelt)
      fireReady('cp:abc:ready')
      fireReady('cp:analysis:ready')

      void mirrorIngest('upload', it.rows)

      setMsg(`ABC gespeichert: ${it.name} → cp.abc.*, cp.analysis.*, cp.rows/cp.mapping (inkl. price_unit)`)
      return
    }

    if (it.kindChosen === 'forecast') {
      writeJSON('cp.forecast.rows', it.rows)
      writeJSON('cp.forecast.mapping', it.fcstMapping)

      const { sku, date, demand } = it.fcstMapping
      if (sku && date && demand) {
        const ts: { sku: string; date: string; demand: number }[] = []
        const lim = Math.min(it.rows.length, 100000)
        for (let i=0;i<lim;i++) {
          const r = it.rows[i]
          const s = String(r[sku] ?? '').trim()
          const iso = toISOFlex(r[date])
          const q = toNumberFlex(r[demand] as any)
          if (!s || !iso || q == null) continue
          ts.push({ sku: s, date: iso, demand: q })
        }
        if (ts.length) writeJSON('cp.forecast.timeseries', ts)
      }

      writeJSON('cp.forecast.ready', { at: now, rows: it.rows.length })
      fireReady('cp:forecast:ready')

      void mirrorIngest('upload', it.rows)

      setMsg(`Forecast gespeichert: ${it.name} → cp.forecast.* (+ timeseries)`)
      return
    }

    setMsg('Bitte Dateityp auswählen (ABC oder Forecast).')
  }

  const saveAll = () => {
    setBusy(true)
    for (const it of items) {
      const validation = validateUploadItem(it)
      if (!validation.valid) {
        setBusy(false)
        const message = `Validierung fehlgeschlagen für ${it.name}: ${validation.errors.join(', ')}`
        setMsg(message)
        try {
          window.dispatchEvent(new CustomEvent('cp:upload:error', { detail: { id: it.id, errors: validation.errors } }))
        } catch {}
        fireReady('cp:upload:error')
        return
      }
    }
    for (const it of items) saveOne(it)
    setBusy(false)
  }

  const resetAll = () => {
    const keys = [
      // ABC
      'cp.abc.rows','cp.abc.mapping','cp.abc.featureMeta','cp.abc.ready',
      'cp.analysis.rows','cp.analysis.mapping','cp.analysis.featureMeta','cp.analysis.ready',
      // Forecast
      'cp.forecast.rows','cp.forecast.mapping','cp.forecast.timeseries','cp.forecast.ready',
      // EOQ / Misc
      'cp.eoq.results',
      // Legacy
      'cp.rows','cp.mapping'
    ]
    keys.forEach(removeKey)

    ;['cp:upload:cleared','cp:analysis:cleared','cp:abc:cleared','cp:forecast:cleared'].forEach(fireReady)

    setItems([])
    setMsg('Alle Upload-Daten zurückgesetzt.')
  }

  // ---------- EOQ Readiness
  const readiness = useMemo(() => {
    const abcSKUs = new Set<string>()
    const fcSKUs = new Set<string>()
    for (const it of items) {
      if (it.kindChosen === 'abc') collectSKUsABC(it).forEach(s => s && abcSKUs.add(s))
      if (it.kindChosen === 'forecast') collectSKUsFC(it).forEach(s => s && fcSKUs.add(s))
    }
    let overlap = 0
    abcSKUs.forEach(s => { if (fcSKUs.has(s)) overlap++ })
    return { abc: abcSKUs.size, fc: fcSKUs.size, overlap }
  }, [items])

  const allMappingsValid = useMemo(() => items.every((it) => validateUploadItem(it).valid), [items])

  return (
    <div className="px-6 pb-20 pt-4">
      {/* Header */}
      <div className="mb-6 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <h1 className="text-3xl font-extrabold tracking-tight text-transparent bg-clip-text bg-gradient-to-r from-white via-white to-[#8B5CF6]">Datei-Upload</h1>
          <span className="inline-flex items-center gap-2 rounded-full px-3 py-1 text-xs font-semibold text-white ring-1 ring-[#8B5CF6]/40 bg-gradient-to-r from-[#824DFF1a] to-[#AA7BFF1a]">
            <span className="w-2 h-2 rounded-full bg-[#8B5CF6] shadow-[0_0_0_3px_rgba(139,92,246,0.25)]" />
            EOQ Readiness: {readiness.overlap} von {readiness.abc}/{readiness.fc}
          </span>
        </div>
        <div className="flex gap-2">
          <button onClick={resetAll} className="rounded-xl bg-white/10 hover:bg-white/15 text-white px-3 py-2 text-sm ring-1 ring-white/15">Reset Dataset</button>
          <button onClick={saveAll} disabled={busy || !items.length || !allMappingsValid}
            className="rounded-xl bg-gradient-to-r from-[#824DFF] to-[#AA7BFF] text-white px-3 py-2 text-sm shadow-[0_10px_30px_-10px_rgba(130,77,255,0.6)] disabled:opacity-50">
            Alle speichern
          </button>
        </div>
      </div>

      {/* Dropzone */}
      <div
        className="mb-6 rounded-3xl border border-dashed border-[#8B5CF6]/45 bg-gradient-to-b from-[#824DFF0d] to-transparent p-8 text-white/80 ring-1 ring-white/10 text-center hover:ring-[#8B5CF6]/40 transition-shadow shadow-[0_0_0_0_rgba(130,77,255,0)]
                   hover:shadow-[0_20px_60px_-20px_rgba(130,77,255,0.45)]"
        onDragOver={(e)=> e.preventDefault()}
        onDrop={handleDrop}
      >
        <div className="text-lg font-semibold mb-2">CSV-Dateien hierher ziehen</div>
        <div className="text-sm text-white/60 mb-4">oder</div>
        <label className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-[#824DFF33] to-[#AA7BFF33] hover:from-[#824DFF4d] hover:to-[#AA7BFF4d] px-4 py-2 text-sm ring-1 ring-[#8B5CF6]/40 cursor-pointer">
          <input type="file" accept=".csv,text/csv" multiple className="hidden" onChange={(e)=> onFiles(e.target.files)} />
          Dateien auswählen
        </label>
      </div>

      {msg && <div className="mb-4 text-sm text-white/80">{msg}</div>}

      {!items.length ? (
        <div className="rounded-3xl border border-white/10 bg-white/5 p-6 text-white/70">
          Noch keine Dateien geladen.
        </div>
      ) : (
        <div className="space-y-6">
          {items.map((it) => {
            const isForecast = it.kindChosen === 'forecast'
            const validation = validateUploadItem(it)
            const fcMeta = isForecast ? dateRangeAndGranularity(it) : null
            const abcFill = !isForecast ? fillRatesABC(it) : null

            return (
              <div key={it.id} className="rounded-3xl border border-white/10 bg-white/5 p-6 ring-1 ring-white/10">
                {/* Kopfzeile */}
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <div className="w-2.5 h-2.5 rounded-full bg-[#8B5CF6] shadow-[0_0_0_4px_rgba(139,92,246,0.2)]" />
                    <div className="text-white/90 font-semibold">{it.name}</div>
                    <span className="text-[11px] rounded-full bg-[#8B5CF6]/15 text-white px-2 py-0.5 ring-1 ring-[#8B5CF6]/30">
                      Auto: {it.kindGuess ?? '–'}
                    </span>
                    <span className="text-[11px] rounded-full bg-white/10 text-white/80 px-2 py-0.5 ring-1 ring-white/10">
                      ABC {it.scoreABC} · FC {it.scoreForecast}
                    </span>
                  </div>
                  <div className="flex items-center gap-3">
                    <select
                      value={it.kindChosen}
                      onChange={(e)=>{
                        const v = e.target.value as FileKind
                        setItems(arr => arr.map(x => x.id===it.id ? { ...x, kindChosen: v } : x))
                      }}
                      className="rounded-lg bg-white/10 text-white px-2 py-1 text-sm ring-1 ring-[#8B5CF6]/40"
                    >
                      <option value="auto" className="bg-[#0b0b10] text-white">Auto</option>
                      <option value="abc" className="bg-[#0b0b10] text-white">ABC (Stammdaten)</option>
                      <option value="forecast" className="bg-[#0b0b10] text-white">Forecast (Timeseries)</option>
                    </select>
                    <button onClick={()=> saveOne(it)} disabled={busy || !validation.valid}
                      className="rounded-lg bg-gradient-to-r from-[#824DFF] to-[#AA7BFF] hover:brightness-110 text-white px-3 py-1.5 text-sm shadow-[0_8px_24px_-12px_rgba(130,77,255,0.7)] disabled:opacity-50 disabled:cursor-not-allowed">
                      Speichern
                    </button>
                  </div>
                </div>

                {/* Gadgets */}
                <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
                  {isForecast ? (
                    <>
                      <Badge label="Coverage" value={fcMeta?.min && fcMeta?.max ? `${toDE(fcMeta.min)} – ${toDE(fcMeta.max)}` : '—'} />
                      <Badge label="Granularität" value={fcMeta?.gran ?? '—'} />
                      <Badge label="SKUs (Datei)" value={fmtDE(collectSKUsFC(it).length)} />
                    </>
                  ) : (
                    <>
                      <Badge label="Leadtime gefüllt" value={abcFill ? `${abcFill.lt}%` : '—'} />
                      <Badge label="Stock gefüllt"   value={abcFill ? `${abcFill.st}%` : '—'} />
                      <Badge label="Price gefüllt"   value={abcFill ? `${abcFill.price}%` : '—'} />
                      <Badge label="Demand gefüllt"  value={abcFill ? `${abcFill.dem}%` : '—'} />
                      <Badge label="MOQ gefüllt"     value={abcFill ? `${abcFill.moq}%` : '—'} />
                      <Badge label="SKUs (Datei)"    value={fmtDE(collectSKUsABC(it).length)} />
                    </>
                  )}
                </div>

                {/* Mapping */}
                {it.kindChosen !== 'forecast' ? (
                  <div className="mt-4 grid grid-cols-1 md:grid-cols-3 lg:grid-cols-7 gap-3">
                    <MapSelect label="SKU ★" required value={it.abcMapping.sku}
                      onChange={(v)=> setItems(a => a.map(x => x.id===it.id? { ...x, abcMapping: { ...x.abcMapping, sku: v } }: x))}
                      options={it.headers} />
                    <MapSelect label="Stock / On Hand ★" required value={it.abcMapping.stock}
                      onChange={(v)=> setItems(a => a.map(x => x.id===it.id? { ...x, abcMapping: { ...x.abcMapping, stock: v } }: x))}
                      options={it.headers} />
                    <MapSelect label="Demand (Periode) ★" required value={it.abcMapping.demand}
                      onChange={(v)=> setItems(a => a.map(x => x.id===it.id? { ...x, abcMapping: { ...x.abcMapping, demand: v } }: x))}
                      options={it.headers} />
                    <MapSelect label="Price per Unit ★" required value={it.abcMapping.price}
                      onChange={(v)=> setItems(a => a.map(x => x.id===it.id? { ...x, abcMapping: { ...x.abcMapping, price: v } }: x))}
                      options={it.headers} />
                    <MapSelect label="Supplier" value={it.abcMapping.supplier}
                      onChange={(v)=> setItems(a => a.map(x => x.id===it.id? { ...x, abcMapping: { ...x.abcMapping, supplier: v } }: x))}
                      options={it.headers} />
                    <MapSelect label="Leadtime (Tage)" value={it.abcMapping.leadtime}
                      onChange={(v)=> setItems(a => a.map(x => x.id===it.id? { ...x, abcMapping: { ...x.abcMapping, leadtime: v } }: x))}
                      options={it.headers} />
                    <MapSelect label="MOQ" value={it.abcMapping.moq}
                      onChange={(v)=> setItems(a => a.map(x => x.id===it.id? { ...x, abcMapping: { ...x.abcMapping, moq: v } }: x))}
                      options={it.headers} />
                  </div>
                ) : (
                  <div className="mt-4 grid grid-cols-1 md:grid-cols-3 gap-3">
                    <MapSelect label="SKU ★" required value={it.fcstMapping.sku}
                      onChange={(v)=> setItems(a => a.map(x => x.id===it.id? { ...x, fcstMapping: { ...x.fcstMapping, sku: v } }: x))}
                      options={it.headers} />
                    <MapSelect label="Date ★" required value={it.fcstMapping.date}
                      onChange={(v)=> setItems(a => a.map(x => x.id===it.id? { ...x, fcstMapping: { ...x.fcstMapping, date: v } }: x))}
                      options={it.headers} />
                    <MapSelect label="Demand/Qty ★" required value={it.fcstMapping.demand}
                      onChange={(v)=> setItems(a => a.map(x => x.id===it.id? { ...x, fcstMapping: { ...x.fcstMapping, demand: v } }: x))}
                      options={it.headers} />
                  </div>
                )}

                {/* Preview */}
                <div className="mt-4 rounded-2xl border border-white/10 overflow-x-auto">
                  <table className="min-w-[800px] w-full text-sm">
                    <thead className="bg-gradient-to-r from-[#824DFF0d] to-transparent">
                      <tr>{it.headers.map(h => <th key={h} className="px-2 py-2 text-left text-white/70 text-xs">{h}</th>)}</tr>
                    </thead>
                    <tbody>
                      {it.rows.slice(0,8).map((r,i) => (
                        <tr key={i} className="border-t border-white/10 hover:bg-white/5">
                          {it.headers.map(h => <td key={h} className="px-2 py-1">{String(r[h] ?? '')}</td>)}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {!validation.valid && (
                  <div className="mt-4 rounded-2xl border border-amber-400/30 bg-amber-400/10 px-4 py-3 text-amber-100 text-sm">
                    <div className="font-semibold mb-1">Mapping unvollständig:</div>
                    <ul className="list-disc list-inside space-y-1">
                      {validation.errors.map((err, idx) => (
                        <li key={idx}>{err}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}

// ---------------- UI atoms ----------------
function MapSelect({ label, value, onChange, options, required }: { label: string; value?: string; onChange: (v: string)=>void; options: string[]; required?: boolean }) {
  const missing = required && !value
  return (
    <div>
      <label className="block text-xs text-white/60 mb-1">
        {label} {required && <span className="ml-1 text-[#8B5CF6]">(Pflicht)</span>}
      </label>
      <select value={value ?? ''} onChange={(e)=> onChange(e.target.value)}
        className={`w-full rounded-xl bg-white/10 text-white px-3 py-2 text-sm ring-1 ${missing ? 'ring-red-400/60' : 'ring-[#8B5CF6]/40'} focus:outline-none focus:ring-2 ${missing ? 'focus:ring-red-400' : 'focus:ring-[#8B5CF6]'}`}>
        <option value="">—</option>
        {options.map(o => <option key={o} value={o} className="bg-[#0b0b10] text-white">{o}</option>)}
      </select>
    </div>
  )
}
function Badge({ label, value }: { label: string; value: string | number }) {
  return (
    <span className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium bg-[#8B5CF6]/10 text-white ring-1 ring-[#8B5CF6]/30">
      <span className="opacity-80">{label}:</span>
      <span className="font-semibold">{String(value)}</span>
    </span>
  )
}
function toDE(iso?: string | null) {
  if (!iso) return '–'
  const [y,m,d] = iso.split('-'); return `${d}.${m}.${y}`
}
