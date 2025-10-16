// =============================================
// app/forecast/page.tsx — Forecast Slim UI + EOQ Sync + Auto-Recommendation + UI State Persistence
// =============================================

'use client'

import React, { useEffect, useMemo, useRef, useState } from 'react'
import { readSharedParams, writeSharedParams, subscribeSharedParams } from '@/lib/sharedParams'
import type { SharedParams } from '@/lib/sharedParams'
import { recalculateForecast } from '@/lib/forecastSync'
import { exportForecastCsv } from '@/lib/export'
import Link from 'next/link'
import { mirrorIngest, trackParam } from '@/lib/kenny/mirror'
import { onCommand } from '@/lib/agent/bus'
import {
  ComposedChart,
  Line,
  ResponsiveContainer,
  CartesianGrid,
  XAxis,
  YAxis,
  Tooltip,
  Legend,
  ReferenceLine,
  Area,
} from 'recharts'

// ---------------------- Types ----------------------
type TsRow = { sku: string; date: string; demand: number; [k: string]: any }
type TimeseriesRow = { sku: string; date: string; demand: number }

type FeatureMeta = {
  featureColumns?: string[]
  granularity?: 'daily' | 'weekly' | 'monthly' | 'unknown'
  count?: number
}

type FcstMethod = 'ma'|'hw'|'autoets'|'autosarima'|'tsb'
type ForecastConfig = {
  method: FcstMethod
  params?: { maWindow?: number; alpha?: number; beta?: number; gamma?: number; season?: number }
  aggregation?: 'daily'|'weekly'|'monthly'
  horizonDays?: number
  timestamp?: number
}

type ReadyMeta = { at?: number; rows?: number; ts?: number }
type HeaderMap = { sku?: string; date?: string; demand?: string }

// -------- UI persistence --------
type UIState = {
  skuQuery?: string
  supplier?: string
  fromDate?: string
  toDate?: string
  horizon?: number | null
  quantP50?: boolean
  showFan?: boolean
  method?: FcstMethod
  maWindow?: number | null
  alpha?: number
  beta?: number
  gamma?: number
}
const UI_KEY = 'cp.forecast.ui'

// ---------------------- Utils ----------------------
const readJSON = <T,>(key: string): T | null => {
  try { const raw = window.localStorage.getItem(key); return raw ? (JSON.parse(raw) as T) : null } catch { return null }
}
const writeJSON = (key: string, val: any) => { try { window.localStorage.setItem(key, JSON.stringify(val)) } catch {} }

const fmtNumber = (n?: number) =>
  typeof n === 'number' && Number.isFinite(n) ? n.toLocaleString('de-DE') : '–'

// ISO "YYYY-MM-DD" sicher rendern (ohne Date-Parser/Timezone)
const fmtDateDE = (iso?: string | null) => {
  if (!iso) return '–'
  const s = String(iso).slice(0, 10)
  const [y, m, d] = s.split('-')
  if (!y || !m || !d) return '–'
  return `${d}.${m}.${y}`
}

function horizonPresets(gran: FeatureMeta['granularity']) {
  const dayPresets = [15, 30, 60, 120]
  if (gran === 'weekly') return dayPresets.map(d => Math.ceil(d / 7))
  if (gran === 'monthly') return dayPresets.map(d => Math.ceil(d / 30))
  return dayPresets
}
function granLabel(g?: FeatureMeta['granularity']) {
  if (g === 'daily') return 'täglich'
  if (g === 'weekly') return 'wöchentlich'
  if (g === 'monthly') return 'monatlich'
  return 'unbekannt'
}
function median(arr: number[]): number | null {
  const a = arr.filter((x) => Number.isFinite(x)).sort((x, y) => x - y)
  if (!a.length) return null
  const m = Math.floor(a.length / 2)
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2
}

/** Flexibles Datum -> ISO "YYYY-MM-DD" (strict, kein native Date-Parse) */
function toISOFlex(val: any): string | null {
  if (val == null || val === '') return null
  if (val instanceof Date && !isNaN(val.getTime())) return val.toISOString().slice(0, 10)

  // Excel-Seriennummern ODER numerische Strings (z. B. "45125") → Datum
  const asNum = (typeof val === 'number')
    ? val
    : (typeof val === 'string' && /^\d+(?:\.\d+)?$/.test(val.trim()) ? Number(val.trim()) : null)
  if (asNum != null && Number.isFinite(asNum)) {
    const base = new Date(Date.UTC(1899, 11, 30)) // 1899-12-30
    const d = new Date(base.getTime() + Math.round(asNum) * 24 * 3600 * 1000)
    return isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10)
  }

  const s = String(val).trim()

  // ISO YYYY-MM-DD
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/)
  if (m) return `${m[1]}-${m[2]}-${m[3]}`

  // dd.mm.yy oder dd.mm.yyyy
  m = s.match(/^(\d{1,2})\.(\d{1,2})\.(\d{2}|\d{4})$/)
  if (m) {
    const d = Number(m[1]), mo = Number(m[2]) - 1, y = Number(m[3])
    const yyyy = y < 100 ? 2000 + y : y
    const dt = new Date(Date.UTC(yyyy, mo, d))
    return isNaN(dt.getTime()) ? null : dt.toISOString().slice(0, 10)
  }

  // mm/dd/yy oder mm/dd/yyyy
  m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/)
  if (m) {
    const mo = Number(m[1]) - 1, d = Number(m[2]), y = Number(m[3])
    const yyyy = y < 100 ? 2000 + y : y
    const dt = new Date(Date.UTC(yyyy, mo, d))
    return isNaN(dt.getTime()) ? null : dt.toISOString().slice(0, 10)
  }

  return null
}

// Build regular timeline based on granularity
function addDays(iso: string, n: number) {
  const d = new Date(iso + 'T00:00:00Z')
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}
function addMonths(iso: string, n: number) {
  const d = new Date(iso + 'T00:00:00Z')
  d.setUTCMonth(d.getUTCMonth() + n)
  return d.toISOString().slice(0, 10)
}
function buildTimeline(gran: FeatureMeta['granularity'], fromISO: string, toISO: string) {
  const out: string[] = []
  if (!fromISO || !toISO) return out
  let cur = fromISO
  out.push(cur)
  while (cur < toISO) {
    if (gran === 'weekly') cur = addDays(cur, 7)
    else if (gran === 'monthly') cur = addMonths(cur, 1)
    else cur = addDays(cur, 1)
    out.push(cur)
  }
  return out
}
function nextStep(gran: FeatureMeta['granularity'], iso: string) {
  if (gran === 'weekly') return addDays(iso, 7)
  if (gran === 'monthly') return addMonths(iso, 1)
  return addDays(iso, 1)
}
function periodLength(gran: FeatureMeta['granularity']) {
  if (gran === 'weekly') return 52
  if (gran === 'monthly') return 12
  return 7 // daily default seasonality = 7
}
function daysPerPeriod(gran: FeatureMeta['granularity']) {
  if (gran === 'weekly') return 7
  if (gran === 'monthly') return 30 // Approximation; genügt für EOQ-Future
  return 1
}
function clampHorizonDays(gran: FeatureMeta['granularity'], periods: number | null | undefined) {
  const p = Math.max(1, Number(periods || 1))
  const days = daysPerPeriod(gran || 'daily') * p
  return Math.min(120, days)
}

// ---------- Metrics & Conformal helpers ----------
function quantile(arr: number[], p: number) {
  if (!arr.length) return 0
  const a = arr.slice().sort((x, y) => x - y)
  const idx = (a.length - 1) * Math.min(Math.max(p, 0), 1)
  const lo = Math.floor(idx), hi = Math.ceil(idx)
  if (lo === hi) return a[lo]
  const w = idx - lo
  return a[lo] * (1 - w) + a[hi] * w
}
function smape(y: number[], yhat: number[]) {
  let s = 0, n = 0
  for (let i = 0; i < Math.min(y.length, yhat.length); i++) {
    const a = Math.abs(y[i] - yhat[i])
    const b = Math.abs(y[i]) + Math.abs(yhat[i]) + 1e-9
    s += (2 * a) / b; n++
  }
  return n ? (100 * s) / n : 0
}
function mase(y: number[], yhat: number[], s: number) {
  let num = 0, n = 0; for (let i = 0; i < Math.min(y.length, yhat.length); i++) { num += Math.abs(y[i] - yhat[i]); n++ }
  let denom = 0, d = 0
  if (y.length > s) { for (let i = s; i < y.length; i++) { denom += Math.abs(y[i] - y[i - s]); d++ } }
  else { for (let i = 1; i < y.length; i++) { denom += Math.abs(y[i] - y[i - 1]); d++ } }
  const scale = d ? denom / d : 1
  return n ? (num / n) / Math.max(scale, 1e-9) : 0
}
function rmse(y: number[], yhat: number[]) {
  let s = 0, n = 0; for (let i = 0; i < Math.min(y.length, yhat.length); i++) { s += (y[i] - yhat[i]) ** 2; n++ }
  return n ? Math.sqrt(s / n) : 0
}

// Rolling-origin backtest (bis zu 3 Splits)
type Method = 'ma' | 'hw' | 'autoets' | 'autosarima' | 'tsb'
function rollingBacktest(
  y: number[], gran: FeatureMeta['granularity'], method: Method,
  opts: { window: number; alpha: number; beta: number; gamma?: number; season: number },
  h: number, maxSplits = 3
) {
  const s = periodLength(gran)
  const origins: number[] = []
  let origin = y.length - h
  while (origins.length < maxSplits && origin >= Math.max(s * 2, 8)) { origins.push(origin); origin -= h }

  const absRes: number[] = []
  let allY: number[] = [], allYhat: number[] = []
  for (const o of origins) {
    const train = y.slice(0, o)
    const test = y.slice(o, Math.min(y.length, o + h))
    const { mean } = fitAndForecast(
      train, method, opts, test.length, gran === 'weekly' ? 'week' : gran === 'monthly' ? 'month' : 'day'
    )
    const pred = (mean || []).map(v => (Number.isFinite(v) ? Math.max(0, v) : 0)) // non-negative
    for (let i = 0; i < test.length; i++) absRes.push(Math.abs(test[i] - (pred[i] ?? 0)))
    allY = allY.concat(test); allYhat = allYhat.concat(pred)
  }
  const metrics = { smape: smape(allY, allYhat), mase: mase(allY, allYhat, s), rmse: rmse(allY, allYhat) }
  return { residualAbs: absRes, metrics, splits: origins.length }
}
function conformalFromResidualsAbs(resAbs: number[]) {
  return {
    q75: quantile(resAbs, 0.75),
    q80: quantile(resAbs, 0.80),
    q90: quantile(resAbs, 0.90),
    q95: quantile(resAbs, 0.95),
  }
}

// ------ Ableitung aus Rohdaten + Meta-Inferenz ------
function deriveTsFromRaw(rr: any[], mp: HeaderMap | null): TsRow[] {
  if (!rr?.length) return []

  const sample = rr.find((r: any) => r && typeof r === 'object') || {}
  const keyMap: Record<string, string> = {}
  for (const k of Object.keys(sample)) keyMap[k.replace(/^\ufeff/, '').trim().toLowerCase()] = k
  const pick = (cands: string[]) => {
    for (const c of cands) { const hit = keyMap[c.toLowerCase()]; if (hit) return hit }
    for (const [lk, orig] of Object.entries(keyMap)) for (const c of cands) if (lk.includes(c.toLowerCase())) return orig
    return null
  }

  const skuKey  = (mp?.sku    && (keyMap[String(mp.sku).toLowerCase()] || mp.sku))   || pick(['sku','artikel','item','product','product_id','id'])
  const dateKey = (mp?.date   && (keyMap[String(mp.date).toLowerCase()] || mp.date)) || pick(['date','datum','period','day','tag'])
  const demKey  = (mp?.demand && (keyMap[String(mp.demand).toLowerCase()] || mp.demand)) || pick(['demand','absatz','sales','qty','quantity','units','volume'])
  if (!skuKey || !dateKey || !demKey) return []

  const out: TsRow[] = []
  for (const r of rr) {
    if (!r || typeof r !== 'object') continue
    const sku = String(r[skuKey] ?? '').replace(/^\ufeff/, '').trim()
    const iso = toISOFlex(r[dateKey])
    const demStr = String(r[demKey] ?? '')
    const demand = Number(
      demStr
        .replace(/\s/g, '')
        .replace(/\.(?=\d{3}(\D|$))/g, '')
        .replace(',', '.')
    )
    if (!sku || !iso || !Number.isFinite(demand)) continue
    out.push({ sku, date: iso, demand })
  }
  return out
}
function inferGranularityFromDates(dates: string[]): FeatureMeta['granularity'] {
  if (!dates.length) return 'unknown'
  const s = Array.from(new Set(dates)).sort()
  if (s.length < 2) return 'unknown'
  const gaps: number[] = []
  for (let i = 1; i < s.length; i++) {
    const a = Date.parse(s[i - 1])
    const b = Date.parse(s[i])
    const d = Math.round((b - a) / (24 * 3600 * 1000))
    if (Number.isFinite(d)) gaps.push(Math.max(1, d))
  }
  const g = median(gaps) ?? 1
  if (g >= 25) return 'monthly'
  if (g >= 6 && g <= 10) return 'weekly'
  return 'daily'
}
function inferMetaFromTs(ts: TsRow[], existing?: FeatureMeta): FeatureMeta {
  const dates = ts.map(r => r.date)
  const gran = inferGranularityFromDates(dates)
  const count = new Set(dates).size
  return {
    featureColumns: existing?.featureColumns || existing?.featureColumns === undefined ? existing?.featureColumns : [],
    granularity: gran,
    count,
  }
}

// ---------------------- Forecast Engines ----------------------
function fcstMA(history: number[], w: number, h: number) {
  const fitted: number[] = Array(history.length).fill(NaN)
  for (let t = 0; t < history.length; t++) {
    const start = Math.max(0, t - w)
    const arr = history.slice(start, t)
    const m = arr.length ? arr.reduce((a, v) => a + v, 0) / arr.length : (t > 0 ? history[t - 1] : history[0] || 0)
    fitted[t] = m
  }
  const base = history.slice(-w)
  const mean = Array(h).fill(base.length ? base.reduce((a, v) => a + v, 0) / base.length : (history.at(-1) || 0))
  return { fitted, mean }
}
function fcstHWAdditive(history: number[], alpha: number, beta: number, gamma: number, m: number, h: number) {
  const n = history.length
  const fitted: number[] = Array(n).fill(NaN)
  if (n === 0) return { fitted, mean: Array(h).fill(0) }

  const season: number[] = Array(m).fill(0)
  const seasons = Math.max(1, Math.floor(n / m))
  for (let i = 0; i < m; i++) {
    let sum = 0, cnt = 0
    for (let s = 0; s < seasons; s++) {
      const idx = s * m + i
      if (idx < n) { sum += history[idx]; cnt++ }
    }
    season[i] = cnt ? sum / cnt : 0
  }
  let level = history[0] - season[0]
  let trend = n > m ? (history[m] - history[0]) / m : 0

  for (let t = 0; t < n; t++) {
    const sIdx = t % m
    const y = history[t]
    const s = season[sIdx]
    fitted[t] = level + trend + s
    const prevLevel = level
    level = alpha * (y - s) + (1 - alpha) * (level + trend)
    trend = beta * (level - prevLevel) + (1 - beta) * trend
    season[sIdx] = gamma * (y - level) + (1 - gamma) * s
  }

  const mean: number[] = []
  for (let i = 1; i <= h; i++) {
    const s = season[(n + i - 1) % m]
    mean.push(level + i * trend + s)
  }
  return { fitted, mean }
}
function fcstAutoETS(history: number[], m: number, h: number) {
  const alphas = [0.2, 0.3, 0.5]
  const betas = [0.05, 0.2]
  const gammas = [0.05, 0.1, 0.2]
  let best: { sse: number; fitted: number[]; mean: number[]; label: string } | null = null

  // ANN (SES)
  for (const a of alphas) {
    let level = history[0] || 0
    const fitted: number[] = Array(history.length).fill(NaN)
    fitted[0] = level
    for (let t = 1; t < history.length; t++) {
      fitted[t] = level
      level = a * history[t] + (1 - a) * level
    }
    const sse = fitted.reduce((acc, f, i) => acc + Math.pow((Number.isFinite(f) ? f : 0) - history[i], 2), 0)
    const mean = Array(h).fill(level)
    if (!best || sse < best.sse) best = { sse, fitted, mean, label: 'ETS(ANN)' }
  }

  // AAN (Holt)
  for (const a of alphas) for (const b of betas) {
    let level = history[0] || 0
    let trend = (history[1] ?? history[0]) - (history[0] || 0)
    const fitted: number[] = Array(history.length).fill(NaN)
    fitted[0] = level
    for (let t = 1; t < history.length; t++) {
      fitted[t] = level + trend
      const prevLevel = level
      level = a * history[t] + (1 - a) * (level + trend)
      trend = b * (level - prevLevel) + (1 - b) * trend
    }
    const sse = fitted.reduce((acc, f, i) => acc + Math.pow((Number.isFinite(f) ? f : 0) - history[i], 2), 0)
    const mean = Array.from({ length: h }, (_, i) => level + (i + 1) * trend)
    if (!best || sse < best.sse) best = { sse, fitted, mean, label: 'ETS(AAN)' }
  }

  // AAA (HW additive) – nur wenn m>1
  if (m > 1) {
    for (const a of alphas) for (const b of betas) for (const g of gammas) {
      const { fitted, mean } = fcstHWAdditive(history, a, b, g, m, h)
      const sse = fitted.reduce((acc, f, i) => acc + Math.pow((Number.isFinite(f) ? f : 0) - history[i], 2), 0)
      if (!best || sse < best.sse) best = { sse, fitted, mean, label: 'ETS(AAA)' }
    }
  }

  return best || { sse: 0, fitted: Array(history.length).fill(0), mean: Array(h).fill(0), label: 'ETS(?)' }
}
function acov(y: number[], lag: number) {
  const n = y.length
  const mean = y.reduce((a, v) => a + v, 0) / n
  let c = 0
  for (let i = lag; i < n; i++) c += (y[i] - mean) * (y[i - lag] - mean)
  return c / n
}
function yuleWalkerAR(y: number[], p: number) {
  const r0 = acov(y, 0)
  const r: number[] = []
  for (let k = 1; k <= p; k++) r.push(acov(y, k))
  const R: number[][] = []
  for (let i = 0; i < p; i++) {
    const row: number[] = []
    for (let j = 0; j < p; j++) row.push(acov(y, Math.abs(i - j)))
    R.push(row)
  }
  const A = R.map((row, i) => [...row, r[i]])
  for (let i = 0; i < p; i++) {
    const piv = A[i][i] // fix: prefer const for pivot value
    if (Math.abs(piv) < 1e-12) continue
    for (let j = i; j <= p; j++) A[i][j] /= piv
    for (let k = 0; k < p; k++) if (k !== i) {
      const f = A[k][i]
      for (let j = i; j <= p; j++) A[k][j] -= f * A[i][j]
    }
  }
  const phi = A.map(row => row[p])
  const sigma2 = r0 - phi.reduce((acc, v, i) => acc + v * r[i], 0)
  return { phi, sigma2 }
}
function difference(y: number[], lag: number) {
  if (lag <= 0) return y.slice()
  const out: number[] = []
  for (let i = lag; i < y.length; i++) out.push(y[i] - y[i - lag])
  return out
}
function undifference(last: number[], diffs: number[], lag: number, h: number) {
  const out: number[] = []
  const buffer = last.slice(-lag) // fix: buffer reference never reassigned
  for (let i = 0; i < h; i++) {
    const v = diffs[i] + buffer[buffer.length - lag]
    out.push(v)
    buffer.push(v)
  }
  return out
}
function fcstAutoSARIMA(history: number[], m: number, h: number) {
  const candidates: { d: number; D: number; p: number }[] = []
  const dOpts = [0, 1]
  const pOpts = [1, 2]
  const DOpts = m > 1 ? [0, 1] : [0]
  for (const d of dOpts) for (const D of DOpts) for (const p of pOpts) candidates.push({ d, D, p })

  let best: { sse: number; fitted: number[]; mean: number[]; label: string } | null = null

  for (const c of candidates) {
    let y = history.slice()
    if (c.d === 1) y = difference(y, 1)
    if (c.D === 1 && m > 1) y = difference(y, m)
    if (y.length <= c.p + 1) continue

    const { phi } = yuleWalkerAR(y, c.p)

    const fittedDiff: number[] = Array(y.length).fill(NaN)
    for (let t = c.p; t < y.length; t++) {
      let pred = 0
      for (let i = 1; i <= c.p; i++) pred += phi[i - 1] * y[t - i]
      fittedDiff[t] = pred
    }
    const sse = fittedDiff.reduce((acc, f, i) => acc + (Number.isFinite(f) ? Math.pow(f - y[i], 2) : 0), 0)

    // forecast on differenced scale
    const diffFcst: number[] = []
    const lastVals = y.slice(-Math.max(1, c.p)) // fix: use const for preserved history
    for (let i = 0; i < h; i++) {
      let pred = 0
      for (let j = 1; j <= c.p; j++) pred += phi[j - 1] * (lastVals[lastVals.length - j] ?? 0)
      diffFcst.push(pred)
      lastVals.push(pred)
    }

    // map back to original scale (rough)
    let mean: number[]
    if (c.d === 0 && c.D === 0) {
      const last = history.at(-1) || 0
      let cur = last
      mean = diffFcst.map((d) => (cur += d))
    } else {
      mean = undifference(history.slice(-Math.max(1, c.d ? 1 : 0, c.D ? m : 0)), diffFcst, (c.D ? m : 1), h)
    }

    const fitted: number[] = Array(history.length).fill(NaN)

    if (!best || sse < best.sse) best = { sse, fitted, mean, label: `ARIMA(p=${c.p},d=${c.d},D=${c.D})` }
  }

  return best || { sse: 0, fitted: Array(history.length).fill(NaN), mean: Array(h).fill(history.at(-1) || 0), label: 'ARIMA(?)' }
}
// --- TSB (Teunter–Syntetos–Babai) for intermittent demand ---
function fcstTSB(history: number[], alpha: number, beta: number, h: number) {
  const fitted: number[] = Array(history.length).fill(NaN)
  let p = 0.5 // demand occurrence prob
  let z = 0 // demand size when occurs
  for (let t = 0; t < history.length; t++) {
    const y = history[t]
    const occ = y > 0 ? 1 : 0
    if (z === 0 && y > 0) z = y
    fitted[t] = p * z
    p = alpha * occ + (1 - alpha) * p
    if (occ) z = beta * y + (1 - beta) * z
  }
  const mean = Array(h).fill(p * z)
  return { fitted, mean }
}

// ---------------------- Dispatcher & Residuals ----------------------
function fitAndForecast(
  history: number[],
  method: Method,
  opts: { window: number; alpha: number; beta: number; gamma?: number; season: number },
  horizon: number,
  _granLabel: 'day' | 'week' | 'month' // fix: parameter intentionally unused
): { fitted: number[]; mean: number[]; model?: string } {
  const h = Math.max(1, horizon || 1)
  if (!history.length) return { fitted: [], mean: Array(h).fill(0) }

  switch (method) {
    case 'ma':
      return fcstMA(history, Math.max(1, opts.window || 1), h)
    case 'hw':
      return fcstHWAdditive(history, opts.alpha, opts.beta, opts.gamma ?? 0.1, Math.max(1, opts.season), h)
    case 'autoets': {
      const res = fcstAutoETS(history, Math.max(1, opts.season), h)
      return { fitted: res.fitted, mean: res.mean, model: res.label }
    }
    case 'autosarima': {
      const res = fcstAutoSARIMA(history, Math.max(1, opts.season), h)
      return { fitted: res.fitted, mean: res.mean, model: res.label }
    }
    case 'tsb':
      return fcstTSB(history, opts.alpha, opts.beta, h)
    default:
      return fcstMA(history, 7, h)
  }
}
function residualStd(actual: number[], fitted: number[]) {
  const res: number[] = []
  for (let i = 0; i < actual.length; i++) {
    const f = fitted[i]
    if (Number.isFinite(f)) res.push(actual[i] - f)
  }
  if (!res.length) return 0
  const mean = res.reduce((a, v) => a + v, 0) / res.length
  const varr = res.reduce((a, v) => a + (v - mean) * (v - mean), 0) / res.length
  return Math.sqrt(Math.max(0, varr))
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

// =============================================
// Component
// =============================================
export default function ForecastPage() {
  // dataset
  const [rows, setRows] = useState<TsRow[]>([])
  const [meta, setMeta] = useState<FeatureMeta>({})
  const [ready, setReady] = useState<ReadyMeta>({})
  const [rawRows, setRawRows] = useState<any[]>([])
  const [mapping, setMapping] = useState<HeaderMap | null>(null)

  // ---------- Load saved UI state once ----------
  const savedUIRef = useRef<UIState | null>(null)
  if (typeof window !== 'undefined' && savedUIRef.current == null) {
    savedUIRef.current = readJSON<UIState>(UI_KEY) || null
  }

  const sharedSnapshotRef = useRef<SharedParams>(
    typeof window !== 'undefined' ? readSharedParams() : ({} as SharedParams)
  )
  const initialCoverage = sharedSnapshotRef.current.coverageDays
  const [coverageDays, setCoverageDays] = useState<30 | 60 | 90>(
    () => (initialCoverage === 60 || initialCoverage === 90 ? initialCoverage : 30)
  )

  const coverageOptions: (30 | 60 | 90)[] = [30, 60, 90]

  // controls
  const [skuQuery, setSkuQuery] = useState<string>(savedUIRef.current?.skuQuery ?? '')
  const [supplier, setSupplier] = useState<string>(savedUIRef.current?.supplier ?? '') // filter value
  const [sharedHydrated, setSharedHydrated] = useState(false)
  const [fromDate, setFromDate] = useState<string>(savedUIRef.current?.fromDate ?? '')
  const [toDate, setToDate] = useState<string>(savedUIRef.current?.toDate ?? '')
  const [_overlay, _setOverlay] = useState('') // fix: state placeholder currently unused

  const [quantP50, setQuantP50] = useState<boolean>(savedUIRef.current?.quantP50 ?? true)
  const [horizon, setHorizon] = useState<number | null>(savedUIRef.current?.horizon ?? null)
  const [showFan, setShowFan] = useState<boolean>(savedUIRef.current?.showFan ?? true)

  // forecast params
  const [method, setMethod] = useState<Method>(savedUIRef.current?.method ?? 'autoets')
  const [maWindow, setMaWindow] = useState<number | null>(savedUIRef.current?.maWindow ?? null)
  const [alpha, setAlpha] = useState<number>(savedUIRef.current?.alpha ?? 0.3)
  const [beta, setBeta] = useState<number>(savedUIRef.current?.beta ?? 0.1)
  const [gamma, setGamma] = useState<number>(savedUIRef.current?.gamma ?? 0.1)

  useTrackParamChange('forecast', 'forecastMethod', method)
  useTrackParamChange('forecast', 'horizon', horizon)
  useTrackParamChange('forecast', 'coverageDays', coverageDays)
  useTrackParamChange('forecast', 'supplierFilter', supplier)
  useTrackParamChange('forecast', 'skuQuery', skuQuery)
  useTrackParamChange('forecast', 'fromDate', fromDate)
  useTrackParamChange('forecast', 'toDate', toDate)
  useTrackParamChange('forecast', 'quantP50', quantP50)
  useTrackParamChange('forecast', 'showFan', showFan)
  useTrackParamChange('forecast', 'maWindow', maWindow)
  useTrackParamChange('forecast', 'alpha', alpha)
  useTrackParamChange('forecast', 'beta', beta)
  useTrackParamChange('forecast', 'gamma', gamma)

  const [recalcBusy, setRecalcBusy] = useState(false)
  const [recalcNotice, setRecalcNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null)
  const recalcTimerRef = useRef<number | null>(null)
  const recalcAbortRef = useRef<AbortController | null>(null)

  // ✅ EOQ Sync toast
  const [syncedAt, setSyncedAt] = useState<number | null>(null)
  const toastTimer = useRef<number | null>(null)
  useEffect(() => () => { if (toastTimer.current) window.clearTimeout(toastTimer.current!) }, [])
  useEffect(() => () => {
    if (recalcTimerRef.current != null) {
      window.clearTimeout(recalcTimerRef.current)
      recalcTimerRef.current = null
    }
    recalcAbortRef.current?.abort()
  }, [])
  useEffect(() => {
    if (!recalcNotice) return
    if (recalcTimerRef.current != null) {
      window.clearTimeout(recalcTimerRef.current)
    }
    recalcTimerRef.current = window.setTimeout(() => {
      setRecalcNotice(null)
      recalcTimerRef.current = null
    }, 3200)
    return () => {
      if (recalcTimerRef.current != null) {
        window.clearTimeout(recalcTimerRef.current)
      }
    }
  }, [recalcNotice])

  useEffect(() => {
    if (typeof window === 'undefined') return
    const shared = readSharedParams()
    sharedSnapshotRef.current = shared
    if (shared.supplier !== undefined) {
      const next = shared.supplier ?? ''
      setSupplier((prev) => (prev === next ? prev : next))
    }
    if (shared.coverageDays === 30 || shared.coverageDays === 60 || shared.coverageDays === 90) {
      const nextCoverage: 30 | 60 | 90 = shared.coverageDays
      setCoverageDays((prev) => (prev === nextCoverage ? prev : nextCoverage))
    } else if (shared.coverageDays === null) {
      setCoverageDays((prev) => (prev === 30 ? prev : 30))
    }
    setSharedHydrated(true)
    const unsubscribe = subscribeSharedParams((params) => {
      sharedSnapshotRef.current = params
      if (params.supplier !== undefined) {
        const nextSupplier = params.supplier ?? ''
        setSupplier((prev) => (prev === nextSupplier ? prev : nextSupplier))
      }
      if (params.coverageDays === 30 || params.coverageDays === 60 || params.coverageDays === 90) {
        const nextCoverage: 30 | 60 | 90 = params.coverageDays
        setCoverageDays((prev) => (prev === nextCoverage ? prev : nextCoverage))
      } else if (params.coverageDays === null) {
        setCoverageDays((prev) => (prev === 30 ? prev : 30))
      }
    })
    return unsubscribe
  }, [])

  useEffect(() => {
    if (!sharedHydrated) return
    writeSharedParams({ supplier: supplier ? supplier : null })
  }, [supplier, sharedHydrated])

  useEffect(() => {
    if (!sharedHydrated) return
    writeSharedParams({ coverageDays })
  }, [coverageDays, sharedHydrated])

  useEffect(() => {
    return onCommand(evt => {
      if (evt.type === 'setFilter' && evt.page === 'forecast') {
        if (evt.filter?.supplier !== undefined) setSupplier(evt.filter.supplier ?? '')
        if (evt.filter?.coverageDays) setCoverageDays(evt.filter.coverageDays)
        if (evt.filter?.sku) setSkuQuery(evt.filter.sku)
        if (evt.filter?.method) setMethod(evt.filter.method)
        if (evt.filter?.horizon) setHorizon(evt.filter.horizon)
      }
      if (evt.type === 'selectSKU' && evt.page === 'forecast') {
        setSkuQuery(evt.sku)
      }
    })
  }, [])

  // Load strictly from cp.forecast.*
  const loadAll = () => {
    const tsLS = readJSON<TsRow[]>('cp.forecast.timeseries') || []
    const fmLS = readJSON<FeatureMeta>('cp.forecast.featureMeta') || {}

    const rr = readJSON<any[]>('cp.forecast.rows') || []
    const mp = readJSON<HeaderMap>('cp.forecast.mapping') || null

    const rd = readJSON<ReadyMeta>('cp.forecast.ready') || {}

    const ts = (rr && rr.length) ? deriveTsFromRaw(rr, mp) : tsLS
    const fm = (fmLS?.granularity && fmLS?.count) ? fmLS : inferMetaFromTs(ts, fmLS)

    setRows(ts); setMeta(fm); setReady(rd); setRawRows(rr); setMapping(mp)
    void mirrorIngest('forecast', ts)
  }
  useEffect(() => {
    loadAll()
    const onReady = () => loadAll()
    const onCleared = () => {
      setRows([]); setMeta({}); setReady({}); setRawRows([]); setMapping(null)
      void mirrorIngest('forecast', [])
      // UI bleibt bewusst erhalten (persistiert)
    }
    window.addEventListener('cp:forecast:ready', onReady as any)
    window.addEventListener('cp:upload:cleared', onCleared as any)
    window.addEventListener('cp:analysis:cleared', onCleared as any)
    return () => {
      window.removeEventListener('cp:forecast:ready', onReady as any)
      window.removeEventListener('cp:upload:cleared', onCleared as any)
      window.removeEventListener('cp:analysis:cleared', onCleared as any)
    }
  }, [])

  // ---------- Normalize ----------
  const rowsISO = useMemo(() => {
    return (rows || [])
      .map(r => {
        const iso = toISOFlex((r as any).date)
        const demRaw = (r as any).demand
        const dem = typeof demRaw === 'string'
          ? Number(demRaw.replace(/\s/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.'))
          : Number(demRaw)
        return iso ? { sku: String((r as any).sku), date: iso, demand: Number.isFinite(dem) ? dem : 0, _raw: r } : null
      })
      .filter(Boolean) as { sku: string; date: string; demand: number; _raw: any }[]
  }, [rows])

  // raw date range
  const rawRange = useMemo(() => {
    if (!rawRows.length) return { min: null as string | null, max: null as string | null }

    const sample = rawRows.find(r => r && typeof r === 'object') || {}
    const keyMap: Record<string, string> = {}
    for (const k of Object.keys(sample)) keyMap[k.replace(/^\ufeff/, '').trim().toLowerCase()] = k

    const candFromMapping = mapping?.date ? keyMap[String(mapping.date).toLowerCase()] : null
    const dateKey = candFromMapping || keyMap['date'] || keyMap['datum'] || keyMap['period'] || keyMap['day'] || keyMap['tag'] || null
    if (!dateKey) return { min: null as string | null, max: null as string | null }

    let min: string | null = null
    let max: string | null = null
    for (const r of rawRows) {
      const iso = toISOFlex((r as any)[dateKey])
      if (!iso) continue
      if (!min || iso < min) min = iso
      if (!max || iso > max) max = iso
    }
    return { min, max }
  }, [rawRows, mapping])

  // derive basics + supplier suggestions (robust)
  const { uniqueSkus, supplierSuggestions, minDateTS, maxDateTS, uniqueDates } = useMemo(() => {
    const skuSet = new Set<string>()
    const dateSet = new Set<string>()

    // Supplier detection robust from rawRows
    const supplierSet = new Set<string>()
    let supplierKey: string | null = null
    if (rawRows.length) {
      const sample = rawRows.find(r => r && typeof r === 'object') || {}
      const km: Record<string,string> = {}
      for (const k of Object.keys(sample)) km[k.replace(/^\ufeff/, '').trim().toLowerCase()] = k
      const cand = ['supplier','vendor','lieferant','lieferer','supplier_name','vendorname','vendor_name']
      for (const c of cand) { if (km[c]) { supplierKey = km[c]; break } }
    }

    for (let i = 0; i < rowsISO.length; i++) {
      const r = rowsISO[i]
      if (r?.sku) skuSet.add(String(r.sku))
      if (r?.date) dateSet.add(r.date)
      // pick supplier from raw when key known
      if (supplierKey && r._raw && r._raw[supplierKey] != null) {
        const s = String(r._raw[supplierKey]).trim()
        if (s) supplierSet.add(s)
      }
    }
    const dates = Array.from(dateSet.values()).sort()
    return {
      uniqueSkus: Array.from(skuSet).sort(),
      supplierSuggestions: Array.from(supplierSet).sort(),
      minDateTS: dates[0] || null,
      maxDateTS: dates[dates.length - 1] || null,
      uniqueDates: dateSet.size,
    }
  }, [rowsISO, rawRows])

  // init controls (defaults only if not already set from saved UI)
  const lastRangeSig = useRef<string>('')
  useEffect(() => {
    if (horizon == null) setHorizon(horizonPresets(meta.granularity)[0])
    if (maWindow == null) {
      const def = meta.granularity === 'weekly' ? 4 : meta.granularity === 'monthly' ? 3 : 7
      setMaWindow(def)
    }
  }, [meta.granularity, horizon, maWindow])

  useEffect(() => {
    const sig = `${rawRange.min || ''}|${rawRange.max || ''}|${rowsISO.length}`
    if (sig !== lastRangeSig.current) {
      // 👉 überschreibe Datumsfelder nur, wenn sie noch leer sind
      if (!fromDate && rawRange.min) setFromDate(rawRange.min)
      if (!toDate && rawRange.max) setToDate(rawRange.max)
      lastRangeSig.current = sig
    }
  }, [rawRange.min, rawRange.max, rowsISO.length, fromDate, toDate])

  const hasData = rowsISO.length > 0
  const presets = horizonPresets(meta.granularity)
  const skuSuggestions = useMemo(() => uniqueSkus.slice(0, 100), [uniqueSkus])

  const effectiveHorizon = useMemo(() => {
    const gran = meta.granularity || 'daily'
    const base = Math.max(1, Number(horizon || 1))
    if (coverageDays) {
      const per = Math.max(1, Math.round(coverageDays / daysPerPeriod(gran)))
      return Math.max(1, Math.min(base, per))
    }
    return base
  }, [coverageDays, horizon, meta.granularity])

  // -------- Persist UI state whenever it changes --------
  useEffect(() => {
    const ui: UIState = {
      skuQuery, supplier, fromDate, toDate,
      horizon, quantP50, showFan,
      method, maWindow, alpha, beta, gamma,
    }
    writeJSON(UI_KEY, ui)
  }, [skuQuery, supplier, fromDate, toDate, horizon, quantP50, showFan, method, maWindow, alpha, beta, gamma])

  // ---------------------- KPI Health (compact) ----------------------
  const _health = useMemo(() => { // fix: optional diagnostic currently unused
    if (!rowsISO.length) return { avgPointsPerSku: null, zeros: 0, negatives: 0, medianMissingPct: null as number | null, duplicatesRemoved: 0, invalidDropped: 0 }

    const bySku: Record<string, { count: number; zeros: number; negatives: number; dates: Set<string> }> = {}
    let zeros = 0, negatives = 0
    for (const r of rowsISO) {
      const sku = String(r.sku)
      const d = r.date
      const dem = Number(r.demand)
      if (!bySku[sku]) bySku[sku] = { count: 0, zeros: 0, negatives: 0, dates: new Set() }
      bySku[sku].count++; bySku[sku].dates.add(d)
      if (dem === 0) { bySku[sku].zeros++; zeros++ }
      if (dem < 0) { bySku[sku].negatives++; negatives++ }
    }
    const skuCount = Object.keys(bySku).length || 1
    const avgPointsPerSku = rowsISO.length / skuCount

    const g = meta.granularity
    const missingPcts: number[] = []
    for (const sku of Object.keys(bySku)) {
      const dates = Array.from(bySku[sku].dates).sort()
      if (dates.length <= 1) continue
      const first = dates[0]; const last = dates[dates.length - 1]
      let expected = dates.length
      if (g === 'daily') {
        const start = Date.parse(first); const end = Date.parse(last)
        expected = Math.floor((end - start) / (24 * 3600 * 1000)) + 1
      } else if (g === 'weekly') {
        const start = Date.parse(first); const end = Date.parse(last)
        expected = Math.floor((end - start) / (7 * 24 * 3600 * 1000)) + 1
      } else if (g === 'monthly') {
        const [y1, m1] = first.split('-').map(Number)
        const [y2, m2] = last.split('-').map(Number)
        expected = (y2 - y1) * 12 + (m2 - m1) + 1
      }
      const actual = dates.length
      const miss = Math.max(0, expected - actual)
      const pct = expected > 0 ? (miss / expected) * 100 : 0
      if (Number.isFinite(pct)) missingPcts.push(pct)
    }
    const medianMissingPct = median(missingPcts)

    return { avgPointsPerSku, zeros, negatives, medianMissingPct, duplicatesRemoved: 0, invalidDropped: 0 }
  }, [rowsISO, meta.granularity])

  // ---------------------- Aggregation & Forecast ----------------------
  const filteredRows = useMemo(() => {
    return rowsISO.filter(r => {
      if (supplier && String((r._raw && Object.values(r._raw).find(()=>true)) != null)) {
        // exact match filter: read from r._raw any supplier key we might have seen
        // robust: if supplier string exists anywhere as exact value, we accept
        if (supplier && !Object.values(r._raw || {}).some(v => String(v).trim() === supplier)) return false
      } else if (supplier) {
        // fallback: no supplier hint in _raw, so can't filter
        return false
      }
      if (skuQuery && r.sku !== skuQuery) return false
      if (fromDate && r.date < fromDate) return false
      if (toDate && r.date > toDate) return false
      return true
    })
  }, [rowsISO, supplier, skuQuery, fromDate, toDate])

  const { timeline, historySeries, forecastMean, forecastDates, forecastStart, fitted } = useMemo(() => {
    if (!filteredRows.length || !fromDate || !toDate || !effectiveHorizon) {
      return {
        timeline: [] as string[],
        historySeries: [] as number[],
        forecastMean: [] as number[],
        forecastDates: [] as string[],
        forecastStart: null as string | null,
        fitted: [] as number[],
      }
    }
    const gran = meta.granularity || 'daily'
    const granLabel = gran === 'weekly' ? 'week' : gran === 'monthly' ? 'month' : 'day' // fix: map to fitAndForecast label type
    const tl = buildTimeline(gran, fromDate, toDate)

    const agg = new Map<string, number>()
    for (const d of tl) agg.set(d, 0)
    for (const r of filteredRows) {
      const d = r.date
      if (d >= fromDate && d <= toDate) agg.set(d, (agg.get(d) || 0) + (Number(r.demand) || 0))
    }
    const hist = tl.map(d => agg.get(d) || 0)

    const { fitted, mean } = fitAndForecast(
      hist, method,
      { window: maWindow || 1, alpha, beta, gamma, season: periodLength(gran) },
      effectiveHorizon, granLabel
    )
    const meanClamped = (mean || []).map(v => (Number.isFinite(v) ? Math.max(0, v) : 0))

    const lastHistDate = tl[tl.length - 1]
    const fdates: string[] = []
    let cur = lastHistDate
    for (let i = 0; i < effectiveHorizon; i++) { cur = nextStep(gran, cur); fdates.push(cur) }

    return { timeline: tl, historySeries: hist, forecastMean: meanClamped, forecastDates: fdates, forecastStart: lastHistDate, fitted }
  }, [filteredRows, fromDate, toDate, effectiveHorizon, meta.granularity, method, maWindow, alpha, beta, gamma])

  // Conformal Quantile-Breite
  const confQ = useMemo(() => {
    if (!timeline.length) return { q75: 0, q80: 0, q90: 0, q95: 0 }
    const gran = meta.granularity || 'daily'
    const bt = rollingBacktest(
      historySeries, gran, method,
      { window: maWindow || 1, alpha, beta, gamma, season: periodLength(gran) },
      Math.max(1, effectiveHorizon || 1)
    )
    const qs = conformalFromResidualsAbs(bt.residualAbs)
    const anyResiduals = bt.residualAbs && bt.residualAbs.some(v => Math.abs(v) > 0)
    if (anyResiduals) return qs

    const sig = residualStd(historySeries, fitted)
    if (sig > 0) {
      const z075 = 0.67448975, z080 = 0.84162123, z090 = 1.28155156, z095 = 1.64485363
      return { q75: z075 * sig, q80: z080 * sig, q90: z090 * sig, q95: z095 * sig }
    }
    const med = (median(historySeries.filter(n => Number.isFinite(n)) as number[]) || 0)
    const eps = med * 0.05
    return { q75: eps, q80: eps * 1.2, q90: eps * 1.6, q95: eps * 2 }
  }, [timeline, historySeries, fitted, method, maWindow, alpha, beta, gamma, effectiveHorizon, meta.granularity])

  // Chart data
  const chartData = useMemo(() => {
    if (!timeline.length) return [] as any[]
    const out: any[] = []
    for (let i = 0; i < timeline.length; i++) out.push({ date: timeline[i], actual: historySeries[i], f50: null })

    const bandFrom = (qAbs: number, m: number) => {
      const low = Math.max(0, m - qAbs)
      const high = Math.max(0, m + qAbs)
      return { low: Math.min(low, high), height: Math.abs(high - low) }
    }
    for (let i = 0; i < forecastDates.length; i++) {
      const m = forecastMean[i] ?? 0
      const b95 = bandFrom(confQ.q95, m)
      const b90 = bandFrom(confQ.q90, m)
      const b80 = bandFrom(confQ.q80, m)
      const b75 = bandFrom(confQ.q75, m)
      out.push({
        date: forecastDates[i],
        actual: null,
        f50: m,
        bandLow05: b95.low, bandH05_95: b95.height,
        bandLow10: b90.low, bandH10_90: b90.height,
        bandLow20: b80.low, bandH20_80: b80.height,
        bandLow25: b75.low, bandH25_75: b75.height,
      })
    }
    return out
  }, [timeline, historySeries, forecastDates, forecastMean, confQ])

  const forecastExportRows = useMemo(() => {
    return chartData.map((row: any) => {
      const bandHigh = typeof row.bandLow05 === 'number' && typeof row.bandH05_95 === 'number'
        ? row.bandLow05 + row.bandH05_95
        : row.bandHigh ?? null
      return {
        date: row.date,
        actual: typeof row.actual === 'number' ? row.actual : null,
        forecast: typeof row.f50 === 'number' ? row.f50 : null,
        bandLow: typeof row.bandLow05 === 'number' ? row.bandLow05 : null,
        bandHigh: typeof bandHigh === 'number' ? bandHigh : null,
      }
    })
  }, [chartData])

  const handleRecalculate = async () => {
    if (recalcBusy) return
    setRecalcNotice(null)
    const controller = new AbortController()
    recalcAbortRef.current?.abort()
    recalcAbortRef.current = controller
    try {
      await recalculateForecast({
        delayMs: 600,
        onBusyChange: (busy) => setRecalcBusy(busy),
        signal: controller.signal,
      })
      loadAll()
      setRecalcNotice({ type: 'success', text: 'Recalculated' })
    } catch (error) {
      if ((error as any)?.name === 'AbortError') return
      console.warn('[forecast] recalculation failed:', error)
      setRecalcNotice({ type: 'error', text: 'Recalculate failed' })
    } finally {
      recalcAbortRef.current = null
      setRecalcBusy(false)
    }
  }

  const handleExport = () => {
    const snapshot = sharedSnapshotRef.current
    exportForecastCsv({
      rows: forecastExportRows,
      metadata: {
        supplier: supplier || snapshot.supplier || null,
        serviceLevel: snapshot.serviceLevel ?? null,
        topN: snapshot.topN ?? null,
        coverageDays,
        timestamp: Date.now(),
      },
    })
  }

  // Chart Y max
  const yMax = useMemo(() => {
    let maxV = 0
    for (const v of historySeries) if (Number.isFinite(v) && v > maxV) maxV = v
    for (let i = 0; i < forecastMean.length; i++) {
      const up = (forecastMean[i] ?? 0) + (confQ.q95 || 0)
      if (up > maxV) maxV = up
    }
    return maxV ? Math.ceil(maxV * 1.15) : undefined
  }, [historySeries, forecastMean, confQ])

  // ---------- EOQ Bridge: compute per-SKU future + stats and write to LS ----------
  function pushAllSkusToEOQ() {
    if (!rowsISO.length) return

    const gran = meta.granularity || 'daily'
    const per = daysPerPeriod(gran)
    const hDays = clampHorizonDays(gran, effectiveHorizon)
    const coverageCap = coverageDays ?? 90
    const maxDays = Math.min(120, Math.max(7, Math.min(hDays || coverageCap, coverageCap)))

    // Group by SKU -> aggregate history over [fromDate..toDate]
    const bySku = new Map<string, Map<string, number>>() // date -> demand
    const tl = buildTimeline(gran, fromDate || minDateTS || rowsISO[0].date, toDate || maxDateTS || rowsISO.at(-1)!.date)
    const emptyAgg = new Map<string, number>(); for (const d of tl) emptyAgg.set(d, 0)

    for (const r of rowsISO) {
      const d = r.date
      if (fromDate && d < fromDate) continue
      if (toDate && d > toDate) continue
      if (!bySku.has(r.sku)) bySku.set(r.sku, new Map<string, number>(emptyAgg))
      const m = bySku.get(r.sku)!
      if (m.has(d)) m.set(d, (m.get(d) || 0) + (Number(r.demand) || 0))
    }

    const future: TimeseriesRow[] = []
    const stats: Record<string, { muPerDay: number; sigmaPerDay: number; lastDate?: string }> = {}
    const errStd: Record<string, number> = {}

    bySku.forEach((agg, sku) => {
      // Build history array for model
      const hist = tl.map(d => agg.get(d) || 0)

      const { fitted, mean } = fitAndForecast(
        hist,
        method,
        { window: maWindow || 1, alpha, beta, gamma, season: periodLength(gran) },
        Math.max(1, Math.ceil(maxDays / per)),
        gran === 'weekly' ? 'week' : gran === 'monthly' ? 'month' : 'day'
      )
      const meanClamped = (mean || []).map(v => (Number.isFinite(v) ? Math.max(0, v) : 0))

      // μ/σ pro Tag ableiten (aus Forecast & Fitted-Residuals)
      const muPerPeriod = meanClamped.length ? meanClamped.reduce((a,v)=>a+v,0) / meanClamped.length : 0
      const muPerDay = muPerPeriod / per
      const sigPeriod = residualStd(hist, fitted)
      const sigmaPerDay = sigPeriod / per // einfache, robuste Skalierung

      stats[sku] = { muPerDay: Math.max(0, muPerDay), sigmaPerDay: Math.max(0, sigmaPerDay), lastDate: tl[tl.length-1] }
      errStd[sku] = Math.max(0, sigmaPerDay)

      // Zukunft -> tägliche Punkte expandieren
      let dayCursor = addDays(tl[tl.length - 1], 1)
      let left = maxDays
      for (let i = 0; i < meanClamped.length && left > 0; i++) {
        const m = meanClamped[i] || 0
        const stepDays = Math.min(left, per)
        const perDay = m / per
        for (let d = 0; d < stepDays; d++) {
          future.push({ sku, date: dayCursor, demand: Math.max(0, perDay) })
          dayCursor = addDays(dayCursor, 1)
          left--
          if (left <= 0) break
        }
      }
    })

    // Write payloads
    const aggregation = (meta.granularity && meta.granularity !== 'unknown') ? meta.granularity : 'daily' // fix: coerce unknown granularity to daily
    const payloadCfg: ForecastConfig = {
      method,
      params: {
        maWindow: maWindow ?? undefined,
        alpha,
        beta,
        gamma,
        season: periodLength(aggregation),
      },
      aggregation,
      horizonDays: maxDays,
      timestamp: Date.now(),
    }

    writeJSON('cp.forecast.config', payloadCfg)
    writeJSON('cp.forecast.stats', stats)
    writeJSON('cp.forecast.errorStdBySku', errStd)
    writeJSON('cp.forecast.future', future)
    writeJSON('cp.forecast.ready', { at: Date.now(), rows: future.length, ts: Date.now() })

    try { window.dispatchEvent(new Event('cp:forecast:ready')) } catch {}
    try { window.dispatchEvent(new Event('cp:forecast:pushed')) } catch {}
    try { window.dispatchEvent(new Event('cp:forecast:config:changed')) } catch {}
  }

  // ✅ EOQ-Bridge action + toast
  const pushToEOQ = () => {
    // Rechne & schreibe komplette Future/Stats
    pushAllSkusToEOQ()

    setSyncedAt(Date.now())
    if (toastTimer.current) window.clearTimeout(toastTimer.current!)
    toastTimer.current = window.setTimeout(() => setSyncedAt(null), 3200) as unknown as number
  }

  // ===================== 🔁 2-WAY SYNC MIT KENNY / ANDEREN PAGES =====================
  // - Eingehend: reagiert auf externe Änderungen an cp.forecast.config (Agent/EOQ)
  // - Ausgehend: schreibt jede lokale Param-Änderung zurück nach cp.forecast.config (+ Event)
  //   => verhindert Echo-Loops via Guard-Flag & Gleichheitscheck

  // Helper: Gleichheit prüfen (nur relevante Felder)
  const cfgEquals = (a?: ForecastConfig | null, b?: ForecastConfig | null) => {
    if (!a && !b) return true
    if (!a || !b) return false
    const ap = a.params || {}, bp = b.params || {}
    return (
      a.method === b.method &&
      (a.aggregation || meta.granularity || 'daily') === (b.aggregation || meta.granularity || 'daily') &&
      Math.round((a.horizonDays || 0)) === Math.round((b.horizonDays || 0)) &&
      Math.round((ap.maWindow || 0)) === Math.round((bp.maWindow || 0)) &&
      Math.abs((ap.alpha ?? 0) - (bp.alpha ?? 0)) < 1e-9 &&
      Math.abs((ap.beta  ?? 0) - (bp.beta  ?? 0)) < 1e-9 &&
      Math.abs((ap.gamma ?? 0) - (bp.gamma ?? 0)) < 1e-9 &&
      Math.round((ap.season || 0)) === Math.round((bp.season || 0))
    )
  }

  // Ref: aktuell angewandte/geschriebene Config (um Loops zu vermeiden)
  const applyingRef = useRef(false)
  const lastCfgRef = useRef<ForecastConfig | null>(null)

  // Eingehende Änderungen übernehmen
  useEffect(() => {
    const applyCfgToUI = (cfg: ForecastConfig) => {
      applyingRef.current = true
      try {
        // Aggregation aus cfg (falls vorhanden) für Horizon-Umrechnung benutzen.
        const agg = cfg.aggregation || meta.granularity || 'daily'
        const perDays = daysPerPeriod(agg)
        const newHorizon = cfg.horizonDays ? Math.max(1, Math.round(cfg.horizonDays / perDays)) : horizon || 15

        setMethod(cfg.method as Method)
        if (cfg.params?.maWindow != null) setMaWindow(Math.max(1, Number(cfg.params.maWindow)||1))
        if (cfg.params?.alpha != null) setAlpha(Number(cfg.params.alpha))
        if (cfg.params?.beta  != null) setBeta(Number(cfg.params.beta))
        if (cfg.params?.gamma != null) setGamma(Number(cfg.params.gamma))
        setHorizon(newHorizon)
        // season wird dynamisch aus meta.granularity abgeleitet – UI bleibt simpel
      } finally {
        // kleinem Timeout, damit nachfolgende ausgehende useEffect nicht sofort feuert
        setTimeout(() => { applyingRef.current = false }, 0)
      }
    }

    const loadAndApply = () => {
      const cfg = readJSON<ForecastConfig>('cp.forecast.config')
      if (!cfg) return
      // Anwenden nur, wenn sich was wirklich geändert hat
      if (!cfgEquals(cfg, lastCfgRef.current)) {
        lastCfgRef.current = cfg
        applyCfgToUI(cfg)
      }
    }

    // Initial + Events
    loadAndApply()
    const onCfgEvt = () => loadAndApply()
    const onStorage = (e: StorageEvent) => { if (e.key === 'cp.forecast.config') loadAndApply() }

    window.addEventListener('cp:forecast:config:changed', onCfgEvt as any)
    window.addEventListener('storage', onStorage)
    return () => {
      window.removeEventListener('cp:forecast:config:changed', onCfgEvt as any)
      window.removeEventListener('storage', onStorage)
    }
    // meta.granularity im deps, damit Horizon-Umrechnung stimmt, falls sich die Granularität ändert
  }, [meta.granularity, horizon, cfgEquals]) // fix: track cfgEquals reference for hook deps

  // Ausgehende Änderungen schreiben (wenn Nutzer UI bedient)
  useEffect(() => {
    if (applyingRef.current) return

    const agg = (meta.granularity || 'daily') as ForecastConfig['aggregation']
    const season = periodLength(agg)
    const hDays = clampHorizonDays(agg, effectiveHorizon)

    const nextCfg: ForecastConfig = {
      method,
      params: {
        maWindow: maWindow ?? undefined,
        alpha, beta, gamma,
        season,
      },
      aggregation: agg,
      horizonDays: hDays,
      timestamp: Date.now(),
    }

    // Nur schreiben, wenn wirklich neu
    if (!cfgEquals(nextCfg, lastCfgRef.current)) {
      lastCfgRef.current = nextCfg
      writeJSON('cp.forecast.config', nextCfg)
      try { window.dispatchEvent(new Event('cp:forecast:config:changed')) } catch {}
    }
  }, [method, maWindow, alpha, beta, gamma, effectiveHorizon, meta.granularity, cfgEquals]) // fix: include cfgEquals dependency
  // ===================== /SYNC =====================

  // ---------------------- Render ----------------------
  return (
    <div className="px-6 pb-20 pt-4">
      {/* Header */}
      <div className="mb-6 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <h1 className="text-3xl font-extrabold tracking-tight text-transparent bg-clip-text bg-gradient-to-r from-white via-white to-[#8B5CF6]">
            Forecasting
          </h1>
          <span className="inline-flex items-center rounded-full px-2.5 py-1 text-xs font-medium bg-white/10 text-white/80 ring-1 ring-white/15">
            Granularität: {granLabel(meta.granularity)}
          </span>
        </div>

        <div className="flex items-center gap-3">
          {recalcNotice && (
            <span
              aria-live="polite"
              className={
                'inline-flex items-center rounded-full px-2.5 py-1 text-xs font-medium ring-1 ' +
                (recalcNotice.type === 'success'
                  ? 'bg-emerald-500/15 text-emerald-300 ring-emerald-500/30'
                  : 'bg-rose-500/15 text-rose-200 ring-rose-500/40')
              }
            >
              {recalcNotice.text}
            </span>
          )}
          {syncedAt && (
            <span aria-live="polite" className="inline-flex items-center rounded-full px-2.5 py-1 text-xs font-medium bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/30">
              ✓ Übernommen
            </span>
          )}
          <button
            type="button"
            onClick={handleRecalculate}
            disabled={recalcBusy}
            className={
              'inline-flex items-center rounded-xl px-3 py-1.5 text-xs font-semibold ' +
              (recalcBusy
                ? 'bg-white/10 text-white/60 cursor-not-allowed'
                : 'bg-white/10 text-white hover:bg-white/15')
            }
          >
            {recalcBusy ? 'Recalculating…' : 'Recalculate'}
          </button>
          <button
            type="button"
            onClick={handleExport}
            className="inline-flex items-center rounded-xl px-3 py-1.5 text-xs font-semibold bg-white/10 text-white hover:bg-white/15"
          >
            Export CSV
          </button>
          <button
            type="button"
            onClick={pushToEOQ}
            className="inline-flex items-center rounded-xl px-3 py-1.5 text-xs font-semibold bg-gradient-to-r from-[#824DFF] to-[#AA7BFF] text-white shadow-[0_10px_30px_-10px_rgba(130,77,255,0.6)]"
          >
            Für EOQ-Berechnung übernehmen
          </button>
          <div className="text-sm text-white/60">
            {ready?.at ? (
              <span>Zuletzt aktualisiert: {fmtDateDE(new Date(ready.at).toISOString())}</span>
            ) : (
              <span>Noch keine Forecast-Daten geladen</span>
            )}
          </div>
        </div>
      </div>

      {/* Dataset Summary or Empty State */}
      {!hasData ? (
        <div className="mt-4 rounded-3xl border border-white/10 bg-white/5 p-8 text-white/80 ring-1 ring-white/10">
          <div className="text-lg font-semibold mb-2">Keine Forecast-Daten gefunden</div>
          <p className="text-sm text-white/70 mb-5">
            Lade im Upload-Bereich deine Forecast-Datei hoch und mappe <span className="font-semibold">SKU</span>, <span className="font-semibold">Date</span> und <span className="font-semibold">Demand</span>.
          </p>
          <Link href="/upload" className="inline-flex items-center rounded-xl px-4 py-2 text-sm font-semibold bg-gradient-to-r from-[#824DFF] to-[#AA7BFF] text-white shadow-[0_10px_30px_-10px_rgba(130,77,255,0.6)]">
            Zum Upload wechseln
          </Link>
        </div>
      ) : (
        <>
          {/* KPI Deck */}
          <div className="grid grid-cols-1 md:grid-cols-4 gap-4 mb-6">
            <Kpi title="SKUs" value={fmtNumber(uniqueSkus.length)} />
            <Kpi title="Zeitpunkte" value={fmtNumber(uniqueDates)} />
            <Kpi title="Zeitraum" value={`${fmtDateDE(rawRange.min)} – ${fmtDateDE(rawRange.max)}`} />
            <Kpi title="Last update" value={ready?.at ? fmtDateDE(new Date(ready.at).toISOString()) : '–'} />
          </div>

          {/* Controls (slim) */}
          <div className="rounded-3xl border border-white/10 bg-white/5 p-5 ring-1 ring-white/10 backdrop-blur-xl shadow-[0_0_40px_rgba(130,77,255,0.12)] mb-8">
          <Controls
            skuQuery={skuQuery}
            setSkuQuery={setSkuQuery}
            skuSuggestions={skuSuggestions}
            supplier={supplier}
            setSupplier={setSupplier}
            supplierSuggestions={supplierSuggestions}
            fromDate={fromDate}
            setFromDate={setFromDate}
            toDate={toDate}
            setToDate={setToDate}
            presets={presets}
            presetLabels={[15,30,60,120]}
            horizon={horizon}
            setHorizon={(n) => setHorizon(Math.max(1, Number(n)||1))}
            quantP50={quantP50}
            setQuantP50={setQuantP50}
            showFan={showFan}
            setShowFan={setShowFan}
            coverageDays={coverageDays}
            setCoverageDays={setCoverageDays}
            coverageOptions={coverageOptions}
          />
          </div>

          {/* Forecast Settings + Auto-Recommendation + Chart */}
          <div className="rounded-3xl border border-white/10 bg-white/5 p-5 ring-1 ring-white/10 backdrop-blur-xl">
            <div className="mb-4 grid grid-cols-1 lg:grid-cols-4 gap-4">
              <div>
                <label className="block text-xs text-white/60 mb-1">Methode</label>
                <select
                  value={method}
                  onChange={(e) => setMethod(e.target.value as any)}
                  className="w-full rounded-xl bg-white/10 text-white px-3 py-2 text-sm ring-1 ring-white/15 focus:outline-none focus:ring-2 focus:ring-[#824DFF]"
                >
                  <option value="ma" className="bg-[#0b0b10] text-white">Moving Average</option>
                  <option value="hw" className="bg-[#0b0b10] text-white">Holt-Winters (saisonal)</option>
                  <option value="autoets" className="bg-[#0b0b10] text-white">Auto-ETS</option>
                  <option value="autosarima" className="bg-[#0b0b10] text-white">AutoSARIMA</option>
                  <option value="tsb" className="bg-[#0b0b10] text-white">TSB (intermittent)</option>
                </select>
              </div>

              {method === 'ma' && (
                <div>
                  <label className="block text-xs text-white/60 mb-1">Fenster (Periods)</label>
                  <input
                    type="number" min={1}
                    value={maWindow ?? 1}
                    onChange={(e) => setMaWindow(Math.max(1, Number(e.target.value) || 1))}
                    className="w-full rounded-xl bg-white/10 text-white px-3 py-2 text-sm ring-1 ring-white/15 focus:outline-none focus:ring-2 focus:ring-[#824DFF]"
                  />
                </div>
              )}
              {method === 'hw' && (
                <>
                  <div>
                    <label className="block text-xs text-white/60 mb-1">Alpha (Level)</label>
                    <input type="range" min={0.05} max={0.95} step={0.05} value={alpha} onChange={(e) => setAlpha(Number(e.target.value))} className="w-full" />
                    <div className="text-xs text-white/60 mt-1">{alpha.toFixed(2)} · m={periodLength(meta.granularity||'daily')}</div>
                  </div>
                  <div>
                    <label className="block text-xs text-white/60 mb-1">Beta (Trend)</label>
                    <input type="range" min={0.05} max={0.95} step={0.05} value={beta} onChange={(e) => setBeta(Number(e.target.value))} className="w-full" />
                    <div className="text-xs text-white/60 mt-1">{beta.toFixed(2)}</div>
                  </div>
                  <div>
                    <label className="block text-xs text-white/60 mb-1">Gamma (Season)</label>
                    <input type="range" min={0.05} max={0.95} step={0.05} value={gamma} onChange={(e) => setGamma(Number(e.target.value))} className="w-full" />
                    <div className="text-xs text-white/60 mt-1">{gamma.toFixed(2)}</div>
                  </div>
                </>
              )}
              {method === 'tsb' && (
                <>
                  <div>
                    <label className="block text-xs text-white/60 mb-1">Alpha (Occurrence Prob.)</label>
                    <input type="range" min={0.05} max={0.95} step={0.05} value={alpha} onChange={(e) => setAlpha(Number(e.target.value))} className="w-full" />
                    <div className="text-xs text-white/60 mt-1">{alpha.toFixed(2)}</div>
                  </div>
                  <div>
                    <label className="block text-xs text-white/60 mb-1">Beta (Demand Size)</label>
                    <input type="range" min={0.05} max={0.95} step={0.05} value={beta} onChange={(e) => setBeta(Number(e.target.value))} className="w-full" />
                    <div className="text-xs text-white/60 mt-1">{beta.toFixed(2)}</div>
                  </div>
                </>
              )}
              {(method === 'autoets' || method === 'autosarima') && (
                <div className="text-xs text-white/60">Parameter werden automatisch gewählt.</div>
              )}
            </div>

            {/* 🔎 Auto-Model Empfehlung (Rolling-Backtest) */}
            {(() => {
              const gran = meta.granularity || 'daily'
              const methods: Method[] = ['ma','hw','autoets','autosarima','tsb']
              if ((historySeries?.length || 0) < 8 || !effectiveHorizon) return null
              const results = methods.map(m => {
                const bt = rollingBacktest(
                  historySeries, gran, m,
                  { window: maWindow || 1, alpha, beta, gamma, season: periodLength(gran) },
                  Math.max(1, effectiveHorizon || 1)
                )
                return { m, ...bt.metrics }
              })
              results.sort((a,b)=> a.smape - b.smape)
              const best = results[0]
              const label: Record<Method,string> = { ma:'Moving Average', hw:'Holt-Winters', autoets:'Auto-ETS', autosarima:'AutoSARIMA', tsb:'TSB' }
              return best ? (
                <div className="mb-3 rounded-xl border border-white/10 bg-white/5 p-3 text-xs text-white/80 flex items-center justify-between">
                  <div>
                    <span className="mr-2 text-white/60">Auto-Empfehlung:</span>
                    <span className="font-semibold">{label[best.m]}</span>
                    <span className="ml-3">sMAPE {best.smape.toFixed(1)}% · MASE {best.mase.toFixed(2)} · RMSE {best.rmse.toFixed(1)}</span>
                  </div>
                  <button type="button" onClick={() => setMethod(best.m)} className="px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-white">
                    Übernehmen
                  </button>
                </div>
              ) : null
            })()}

            {/* Chart */}
            <div className="h-[380px] w-full">
              <ResponsiveContainer>
                <ComposedChart data={chartData} margin={{ top: 10, right: 10, left: 0, bottom: 0 }}>
                  <defs>
                    <linearGradient id="heat95" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%"   stopColor="#fbbf24" stopOpacity={0.16} />
                      <stop offset="100%" stopColor="#fbbf24" stopOpacity={0.04} />
                    </linearGradient>
                    <linearGradient id="heat90" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%"   stopColor="#f59e0b" stopOpacity={0.28} />
                      <stop offset="100%" stopColor="#f59e0b" stopOpacity={0.08} />
                    </linearGradient>
                    <linearGradient id="heat80" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%"   stopColor="#fb923c" stopOpacity={0.42} />
                      <stop offset="100%" stopColor="#fb923c" stopOpacity={0.12} />
                    </linearGradient>
                    <linearGradient id="heat75" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%"   stopColor="#ef4444" stopOpacity={0.55} />
                      <stop offset="100%" stopColor="#ef4444" stopOpacity={0.15} />
                    </linearGradient>
                  </defs>

                  <CartesianGrid strokeDasharray="3 3" opacity={0.15} />
                  <XAxis dataKey="date" tick={{ fill: 'rgba(255,255,255,0.7)', fontSize: 12 }} minTickGap={24} />
                  <YAxis tick={{ fill: 'rgba(255,255,255,0.7)', fontSize: 12 }} domain={[0, (yMax as any) || 'auto']} allowDecimals={false} />
                  <Tooltip
                    contentStyle={{ background: 'rgba(15,15,20,0.95)', border: '1px solid rgba(255,255,255,0.12)', borderRadius: 12, color: 'white' }}
                    labelFormatter={(v) => `Datum: ${fmtDateDE(v)}`}
                    formatter={(val: any, name: any) => [fmtNumber(Number(val)), name]}
                  />
                  <Legend />

                  {forecastStart && (
                    <ReferenceLine x={forecastStart} stroke="rgba(255,255,255,0.35)" strokeDasharray="5 5" label={{ value: 'Forecast-Start', position: 'insideTopRight', fill: 'rgba(255,255,255,0.6)' }} />
                  )}

                  {showFan && (
                    <>
                      <Area type="monotone" dataKey="bandLow05" stackId="q0595" stroke="none" fill="transparent" activeDot={false} isAnimationActive={false} connectNulls />
                      <Area type="monotone" dataKey="bandH05_95" stackId="q0595" name="P05–P95" stroke="none" fill="url(#heat95)" isAnimationActive={false} connectNulls />
                      <Area type="monotone" dataKey="bandLow10" stackId="q1090" stroke="none" fill="transparent" activeDot={false} isAnimationActive={false} connectNulls />
                      <Area type="monotone" dataKey="bandH10_90" stackId="q1090" name="P10–P90" stroke="none" fill="url(#heat90)" isAnimationActive={false} connectNulls />
                      <Area type="monotone" dataKey="bandLow20" stackId="q2080" stroke="none" fill="transparent" activeDot={false} isAnimationActive={false} connectNulls />
                      <Area type="monotone" dataKey="bandH20_80" stackId="q2080" name="P20–P80" stroke="none" fill="url(#heat80)" isAnimationActive={false} connectNulls />
                      <Area type="monotone" dataKey="bandLow25" stackId="q2575" stroke="none" fill="transparent" activeDot={false} isAnimationActive={false} connectNulls />
                      <Area type="monotone" dataKey="bandH25_75" stackId="q2575" name="P25–P75" stroke="none" fill="url(#heat75)" isAnimationActive={false} connectNulls />
                    </>
                  )}

                  <Line type="monotone" dataKey="actual" name="Ist" dot={false} strokeWidth={2} connectNulls />
                  {quantP50 && <Line type="monotone" dataKey="f50" name="P50" strokeDasharray="6 6" dot={false} strokeWidth={2} connectNulls />}
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          </div>
        </>
      )}
    </div>
  )
}

// ---------------------- Controls Subcomponent ----------------------
function Controls(props: {
  skuQuery: string
  setSkuQuery: (s: string) => void
  skuSuggestions: string[]
  supplier: string
  setSupplier: (s: string) => void
  supplierSuggestions: string[]
  fromDate: string
  setFromDate: (s: string) => void
  toDate: string
  setToDate: (s: string) => void
  presets: number[]
  presetLabels?: (string | number)[]
  horizon: number | null
  setHorizon: (n: number) => void
  quantP50: boolean
  setQuantP50: (b: boolean) => void
  showFan: boolean
  setShowFan: (b: boolean) => void
  coverageDays: 30 | 60 | 90
  setCoverageDays: (n: 30 | 60 | 90) => void
  coverageOptions: (30 | 60 | 90)[]
}) {
  const {
    skuQuery, setSkuQuery, skuSuggestions,
    supplier, setSupplier, supplierSuggestions,
    fromDate, setFromDate, toDate, setToDate,
    presets, presetLabels, horizon, setHorizon,
    quantP50, setQuantP50, showFan, setShowFan,
    coverageDays, setCoverageDays, coverageOptions,
  } = props

  return (
    <div className="">
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* SKU Search */}
        <div>
          <label className="block text-xs text-white/60 mb-1">SKU suchen</label>
          <input
            list="sku-suggestions"
            value={skuQuery}
            onChange={(e) => setSkuQuery(e.target.value)}
            placeholder="SKU eingeben …"
            className="w-full rounded-xl bg-white/10 text-white px-3 py-2 text-sm ring-1 ring-white/15 focus:outline-none focus:ring-2 focus:ring-[#824DFF]"
          />
          <datalist id="sku-suggestions">
            {skuSuggestions.map((s) => (<option key={s} value={s} />))}
          </datalist>
        </div>

        {/* Supplier Filter (mit Vorschlagsliste) */}
        <div>
          <label className="block text-xs text-white/60 mb-1">Supplier (optional)</label>
          <input
            list="supplier-suggestions"
            value={supplier}
            onChange={(e) => setSupplier(e.target.value)}
            placeholder="Supplier eingeben oder wählen …"
            className="w-full rounded-xl bg-white/10 text-white px-3 py-2 text-sm ring-1 ring-white/15 focus:outline-none focus:ring-2 focus:ring-[#824DFF]"
          />
          <datalist id="supplier-suggestions">
            {supplierSuggestions.map((s) => (<option key={s} value={s} />))}
          </datalist>
        </div>

        {/* Date Range */}
        <div className="flex items-end gap-3">
          <div className="flex-1">
            <label className="block text-xs text-white/60 mb-1">Von</label>
            <input type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} className="w-full rounded-xl bg-white/10 text-white px-3 py-2 text-sm ring-1 ring-white/15 focus:outline-none focus:ring-2 focus:ring-[#824DFF]" />
          </div>
          <div className="flex-1">
            <label className="block text-xs text-white/60 mb-1">Bis</label>
            <input type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} className="w-full rounded-xl bg-white/10 text-white px-3 py-2 text-sm ring-1 ring-white/15 focus:outline-none focus:ring-2 focus:ring-[#824DFF]" />
          </div>
        </div>
      </div>

      <div className="mt-4 grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* Horizon */}
        <div>
          <label className="block text-xs text-white/60 mb-1">Horizont</label>
          <div className="flex items-center gap-2">
            {horizon != null && presets.map((p, i) => (
              <button key={i} type="button" onClick={() => setHorizon(p)} className={'px-3 py-1.5 rounded-xl text-sm font-medium transition ' + (horizon === p ? 'bg-gradient-to-r from-[#824DFF] to-[#AA7BFF] text-white shadow-[0_8px_24px_-10px_rgba(130,77,255,0.8)]' : 'bg-white/10 text-white/70 hover:bg-white/15')}>
                {presetLabels?.[i] ?? p}
              </button>
            ))}
          </div>
        </div>

        {/* Coverage */}
        <div>
          <label className="block text-xs text-white/60 mb-1">Coverage (Tage)</label>
          <div className="flex items-center gap-2">
            {coverageOptions.map((opt) => (
              <button
                key={opt}
                type="button"
                onClick={() => setCoverageDays(opt)}
                className={'px-3 py-1.5 rounded-xl text-sm font-medium transition ' + (coverageDays === opt ? 'bg-gradient-to-r from-[#824DFF] to-[#AA7BFF] text-white shadow-[0_8px_24px_-10px_rgba(130,77,255,0.8)]' : 'bg-white/10 text-white/70 hover:bg-white/15')}
              >
                {opt}
              </button>
            ))}
          </div>
        </div>

        {/* Darstellung */}
        <div>
          <label className="block text-xs text-white/60 mb-1">Darstellung</label>
          <div className="flex items-center gap-3">
            <label className="inline-flex items-center gap-2 text-sm text-white/80">
              <input type="checkbox" checked={quantP50} onChange={(e) => setQuantP50(e.target.checked)} /> P50
            </label>
            <label className="inline-flex items-center gap-2 text-sm text-white/80">
              <input type="checkbox" checked={showFan} onChange={(e) => setShowFan(e.target.checked)} /> Fan-Chart (Heatmap)
            </label>
          </div>
        </div>

        {/* Spacer */}
        <div />
      </div>
    </div>
  )
}

// ---------------------- Small KPI Card ----------------------
function Kpi({ title, value }: { title: string; value: string }) {
  return (
    <div className="rounded-2xl border border-white/10 bg-white/5 p-4 ring-1 ring-white/10">
      <div className="text-xs text-white/60">{title}</div>
      <div className="mt-1 text-2xl font-semibold text-white/90">{value}</div>
    </div>
  )
}
