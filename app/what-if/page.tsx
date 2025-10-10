'use client'

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { ResponsiveContainer, LineChart, Line, CartesianGrid, XAxis, YAxis, Tooltip, Scatter } from 'recharts'
import { useSimulationOptions } from '@/lib/data/hooks/useSimulationOptions'
import { simulateInventory as runInventorySimulation, type SimulationParams, type SimulationResult as EngineSimulationResult } from '@/lib/inventory/core'

type SimulationType = 'inventory' | 'service' | 'cost'

type SimulationForm = {
  serviceLevel: number
  demand: number
  leadTime: number
  holdingCost: number
  stock: number
}

type SimulationResult = EngineSimulationResult & {
  params: SimulationParams
  source?: { skuId?: string; supplierId?: string; aggregate?: boolean }
}

const SERVICE_LEVEL_MIN = 0.7
const SERVICE_LEVEL_MAX = 0.99
const DEFAULT_SERVICE_LEVEL = 0.95
const DEFAULT_SCENARIO_OFFSET = 0.03

const INITIAL_FORM: SimulationForm = {
  serviceLevel: DEFAULT_SERVICE_LEVEL,
  demand: 0,
  leadTime: 0,
  holdingCost: 0,
  stock: 0,
}

const clampServiceLevel = (value: number) => Math.min(SERVICE_LEVEL_MAX, Math.max(SERVICE_LEVEL_MIN, value))
const toPercent = (fraction: number) => (fraction * 100)

export default function WhatIfPage() {
  const [form, setForm] = useState<SimulationForm>(INITIAL_FORM)
  const [variant, setVariant] = useState<SimulationType>('inventory')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [baseline, setBaseline] = useState<SimulationResult | null>(null)
  const [scenario, setScenario] = useState<SimulationResult | null>(null)
  const [history, setHistory] = useState<Array<{ ts: number; form: SimulationForm; result: SimulationResult }>>([])
  const [allSkus, setAllSkus] = useState(true)
  const [selectedSuppliers, setSelectedSuppliers] = useState<string[]>([])
  const [selectedSkus, setSelectedSkus] = useState<string[]>([])
  const [chartMode, setChartMode] = useState<'serviceCurve' | 'costTradeOff' | 'risk'>('serviceCurve')
  const [queryInitialised, setQueryInitialised] = useState(false)
  const [compareMode, setCompareMode] = useState(false)
  const [scenarioLevel, setScenarioLevel] = useState(clampServiceLevel(DEFAULT_SERVICE_LEVEL - DEFAULT_SCENARIO_OFFSET))
  const inputsRef = useRef<SimulationParams | null>(null)
  const initialFetchRef = useRef(false)
  const { suppliers, skus } = useSimulationOptions()
  const [noDataHint, setNoDataHint] = useState<string | null>(null)

  const activeFilters = useMemo(() => {
    if (allSkus) return undefined
    return {
      supplierIds: selectedSuppliers.length ? selectedSuppliers : undefined,
      skuIds: selectedSkus.length ? selectedSkus : undefined,
    }
  }, [allSkus, selectedSuppliers, selectedSkus])
  const baselineMeta = baseline?.meta as (SimulationResult['meta'] & { filtersUsed?: { supplierIds?: string[]; skuIds?: string[] } | { all: true } }) | undefined

  const filtersLabel = useMemo(() => {
    const filtersUsed = baselineMeta?.filtersUsed
    if (!filtersUsed) return 'All SKUs'
    if (!filtersUsed || 'all' in filtersUsed) return 'All SKUs'
    const supplierPart = filtersUsed.supplierIds?.length ? `${filtersUsed.supplierIds.length} Suppliers` : null
    const skuPart = filtersUsed.skuIds?.length ? `${filtersUsed.skuIds.length} SKUs` : null
    const parts = [supplierPart, skuPart].filter(Boolean)
    return parts.length ? parts.join(' / ') : 'Filtered Selection'
  }, [baselineMeta])

  const parseQuery = useCallback(() => {
    if (typeof window === 'undefined') return
    const params = new URLSearchParams(window.location.search)
    const supValues = params.getAll('sup').flatMap((entry) => entry.split(',')).map((s) => s.trim()).filter(Boolean)
    const skuValues = params.getAll('sku').flatMap((entry) => entry.split(',')).map((s) => s.trim()).filter(Boolean)
    if (supValues.length || skuValues.length) {
      setAllSkus(false)
      if (supValues.length) setSelectedSuppliers(Array.from(new Set(supValues)))
      if (skuValues.length) setSelectedSkus(Array.from(new Set(skuValues)))
    }
    const slRaw = params.get('sl') ?? params.get('serviceLevel')
    if (slRaw) {
      const parsed = Number(slRaw)
      if (Number.isFinite(parsed)) {
        const normalized = parsed > 1 ? parsed / 100 : parsed
        const level = clampServiceLevel(normalized)
        setForm((prev) => ({ ...prev, serviceLevel: level }))
      }
    }
    setQueryInitialised(true)
  }, [])

  const runSimulation = useCallback(
    async (
      nextForm?: SimulationForm,
      nextFilters?: { supplierIds?: string[]; skuIds?: string[] } | null,
      scenarioLevelOverride?: number | null,
    ) => {
      const targetForm = nextForm ?? form
      const targetFilters = nextFilters ?? activeFilters
      setLoading(true)
      setError(null)

      const formatNumber = (value: number) =>
        Number.isFinite(value)
          ? value.toLocaleString('de-DE', { maximumFractionDigits: 6 })
          : String(value)

      const buildPayload = (level: number, baseParams?: SimulationParams | null) => {
        const payload: Record<string, unknown> = {
          policy: 'EOQ_ROP',
          serviceLevel: formatNumber(clampServiceLevel(level)),
        }
        if (targetFilters) payload.filters = targetFilters

        const reference = baseParams ?? inputsRef.current
        if (reference) {
          const maybeSet = (key: string, nextValue: number, prevValue: number | undefined) => {
            if (!Number.isFinite(nextValue)) return
            if (prevValue === undefined || !isNearlyEqual(nextValue, prevValue)) {
              payload[key] = formatNumber(nextValue)
            }
          }
          maybeSet('demandMeanPerDay', targetForm.demand, reference.demandMeanPerDay)
          maybeSet('leadTimeDays', targetForm.leadTime, reference.leadTimeDays)
          maybeSet('unitCost', targetForm.holdingCost, reference.unitCost)
          maybeSet('initialStock', targetForm.stock, reference.initialStock)
        }
        return payload
      }

      const requestSimulation = async (level: number, baseParams?: SimulationParams | null) => {
        const payload = buildPayload(level, baseParams)
        const res = await fetch('/api/simulate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        })
        const json = await res.json().catch(() => null)
        if (!res.ok) {
          if (json?.error === 'NO_DATA') {
            throw Object.assign(new Error('NO_DATA'), { hint: json.hint })
          }
          throw new Error(json?.hint || json?.error || 'Simulation failed')
        }
        return json as SimulationResult
      }

      try {
        const baselineResult = await requestSimulation(targetForm.serviceLevel)
        inputsRef.current = baselineResult.params
        setBaseline(baselineResult)
        setScenario(null)
        setNoDataHint(null)
        setForm({
          serviceLevel: baselineResult.params.serviceLevel,
          demand: baselineResult.params.demandMeanPerDay,
          leadTime: baselineResult.params.leadTimeDays,
          holdingCost: baselineResult.params.unitCost,
          stock: baselineResult.params.initialStock,
        })
        setHistory((prev) => [
          {
            ts: Date.now(),
            form: {
              serviceLevel: baselineResult.params.serviceLevel,
              demand: baselineResult.params.demandMeanPerDay,
              leadTime: baselineResult.params.leadTimeDays,
              holdingCost: baselineResult.params.unitCost,
              stock: baselineResult.params.initialStock,
            },
            result: baselineResult,
          },
          ...prev,
        ].slice(0, 10))

        const scenarioLevelTarget = scenarioLevelOverride ?? (compareMode ? scenarioLevel : null)
        if (compareMode && scenarioLevelTarget != null) {
          try {
            const scenarioResult = await requestSimulation(scenarioLevelTarget, baselineResult.params)
            setScenario(scenarioResult)
          } catch (error: any) {
            console.warn('[what-if] scenario simulation failed', error)
            setScenario(null)
            if (error?.hint) setError(String(error.hint))
            else setError(error?.message || 'Scenario simulation failed')
          }
        } else {
          setScenario(null)
        }
      } catch (err: any) {
        if (err?.message === 'NO_DATA') {
          setNoDataHint(err?.hint || 'Keine Daten gefunden. Bitte lade einen Datensatz oder aktiviere Forecasts.')
          setBaseline(null)
          setScenario(null)
          setHistory([])
          setError(null)
        } else {
          setError(err?.message || 'Simulation failed')
        }
      } finally {
        setLoading(false)
      }
    },
    [form, activeFilters, compareMode, scenarioLevel],
  )

  const handlePrompt = useCallback((payload: any) => {
    const prompt = typeof payload === 'string' ? payload : payload?.prompt ?? ''
    const match = prompt.match(/(\d{2,3})\s*%/)
    if (match) {
      const pct = Math.min(99.9, Math.max(50, Number(match[1])))
      const nextLevel = clampServiceLevel(pct / 100)
      setForm((prev) => ({ ...prev, serviceLevel: nextLevel }))
      runSimulation({ ...form, serviceLevel: nextLevel }, activeFilters, compareMode ? scenarioLevel : null)
      return
    }
    if (payload?.result && payload.result.series) {
      setBaseline(payload.result as SimulationResult)
    }
  }, [form, activeFilters, compareMode, scenarioLevel, runSimulation])

  useEffect(() => {
    parseQuery()
  }, [parseQuery])

useEffect(() => {
  if (!queryInitialised || initialFetchRef.current) return
  initialFetchRef.current = true
  runSimulation(undefined, undefined, null)
}, [queryInitialised, runSimulation])

  useEffect(() => {
    const listener = (e: Event) => {
      const detail: any = (e as CustomEvent).detail || {}
      handlePrompt(detail)
    }
    window.addEventListener('cp:whatif:prompt', listener as EventListener)
  return () => window.removeEventListener('cp:whatif:prompt', listener as EventListener)
}, [handlePrompt])

  const analysisSeries = useMemo(() => {
    const baseParams = inputsRef.current
    if (!baseParams) {
      return {
        serviceCurve: [] as { label: string; value: number }[],
        cost: [] as { label: string; value: number }[],
        risk: [] as { label: string; value: number }[],
      }
    }
    const points: Array<{ label: string; fill: number; capital: number; risk: number }> = []
    for (let p = SERVICE_LEVEL_MIN; p <= SERVICE_LEVEL_MAX + 1e-9; p += 0.01) {
      const level = clampServiceLevel(Number(p.toFixed(2)))
      const result = runInventorySimulation({ ...baseParams, serviceLevel: level })
      const fill = toPercent(result.kpis.fillRate)
      const capital = result.kpis.capitalTiedAvg
      const risk = result.kpis.expectedBackorders
      points.push({ label: `${Math.round(level * 100)}%`, fill, capital, risk })
    }
    return {
      serviceCurve: points.map((pt) => ({ label: pt.label, value: pt.fill })),
      cost: points.map((pt) => ({ label: pt.label, value: pt.capital })),
      risk: points.map((pt) => ({ label: pt.label, value: pt.risk })),
    }
  }, [baseline])

  const currentChartData = useMemo(() => {
    if (chartMode === 'serviceCurve') return analysisSeries.serviceCurve
    if (chartMode === 'costTradeOff') return analysisSeries.cost
    return analysisSeries.risk
  }, [analysisSeries, chartMode])

  const timelineData = useMemo(() => {
    if (!baseline) return [] as Array<{ label: string; baselineOnHand: number; scenarioOnHand?: number; baselineOrder?: number; scenarioOrder?: number; baselineStockout?: number; scenarioStockout?: number }>
    const map = new Map<string, { label: string; baselineOnHand: number; scenarioOnHand?: number; baselineOrder?: number; scenarioOrder?: number; baselineStockout?: number; scenarioStockout?: number }>()

    baseline.series.forEach((pt) => {
      const label = pt.date || `Tag ${pt.day + 1}`
      map.set(label, {
        label,
        baselineOnHand: pt.onHandEnd,
        baselineOrder: pt.orderQty > 0 ? pt.onHandEnd : undefined,
        baselineStockout: pt.stockoutUnits > 0 ? 0 : undefined,
      })
    })

    if (scenario) {
      scenario.series.forEach((pt) => {
        const label = pt.date || `Tag ${pt.day + 1}`
        const entry = map.get(label) ?? { label, baselineOnHand: 0 }
        entry.scenarioOnHand = pt.onHandEnd
        if (pt.orderQty > 0) entry.scenarioOrder = pt.onHandEnd
        if (pt.stockoutUnits > 0) entry.scenarioStockout = 0
        map.set(label, entry)
      })
    }

    return Array.from(map.values())
  }, [baseline, scenario])

  const insightText = useMemo(() => {
    if (!baseline || !scenario || !inputsRef.current) {
      return 'Adjust the compare slider to evaluate service-level trade-offs.'
    }
    const baseLevel = inputsRef.current.serviceLevel
    const scenarioLevelUsed = clampServiceLevel(compareMode ? scenarioLevel : scenario.params.serviceLevel)
    const safetyDelta = percentageDelta(scenario.kpis.safetyStock, baseline.kpis.safetyStock)
    const capitalDelta = scenario.kpis.capitalTiedAvg - baseline.kpis.capitalTiedAvg
    const eboDelta = percentageDelta(scenario.kpis.expectedBackorders, baseline.kpis.expectedBackorders)
    const direction = scenarioLevelUsed < baseLevel ? 'Reducing' : 'Increasing'
    return `${direction} service level von ${formatPercent(baseLevel)} → ${formatPercent(scenarioLevelUsed)} verändert den Sicherheitsbestand um ${formatPercentDelta(safetyDelta)} und Kapitalbindung um ${fmtEuro(capitalDelta)}; Backorders ${formatPercentDelta(eboDelta)}.`
  }, [baseline, scenario, compareMode, scenarioLevel])

  const deltas = useMemo(() => {
    if (!baseline || !scenario) return null
    return {
      fillRate: toPercent(scenario.kpis.fillRate - baseline.kpis.fillRate),
      expectedBackorders: scenario.kpis.expectedBackorders - baseline.kpis.expectedBackorders,
      reorderPoint: scenario.meta.reorderPointUsed - baseline.meta.reorderPointUsed,
      safetyStock: scenario.kpis.safetyStock - baseline.kpis.safetyStock,
      capitalTied: scenario.kpis.capitalTiedAvg - baseline.kpis.capitalTiedAvg,
      ordersPlaced: scenario.kpis.ordersPlaced - baseline.kpis.ordersPlaced,
    }
  }, [baseline, scenario])


  if (noDataHint) {
    return (
      <div className="px-6 pb-20 pt-6 md:px-10">
        <div className="mb-6 flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
          <div>
            <h1 className="text-3xl font-semibold tracking-tight text-white">What-if Simulation Studio</h1>
            <p className="text-sm text-white/60">Simuliere realistische Service-Level-Szenarien, Backorders und Kapitalbindung auf Basis deiner Forecast- und Inventardaten.</p>
          </div>
          <Link
            href="/forecast"
            className="inline-flex items-center rounded-full bg-gradient-to-r from-[#824DFF] to-[#AA7BFF] px-4 py-2 text-sm font-semibold text-white shadow-[0_10px_30px_-10px_rgba(130,77,255,0.6)]"
          >
            Zur Forecast-Ansicht
          </Link>
        </div>
        <div className="rounded-3xl border border-white/10 bg-white/5 p-8 text-center text-white/80 shadow-[0_0_40px_rgba(130,77,255,0.12)]">
          <h2 className="text-xl font-semibold text-white mb-3">Keine Daten gefunden</h2>
          <p className="text-sm mb-6">{noDataHint}</p>
          <div className="flex flex-col gap-3 sm:flex-row sm:justify-center">
            <Link href="/upload" className="inline-flex items-center justify-center rounded-xl bg-white/10 px-4 py-2 text-sm text-white shadow-[0_10px_30px_-10px_rgba(130,77,255,0.4)] hover:bg-white/15">
              Zum Datei-Upload
            </Link>
            <Link href="/forecast" className="inline-flex items-center justify-center rounded-xl bg-gradient-to-r from-[#824DFF] to-[#AA7BFF] px-4 py-2 text-sm text-white shadow-[0_10px_30px_-10px_rgba(130,77,255,0.6)]">
              Zur Forecast-Ansicht
            </Link>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="px-6 pb-20 pt-6 md:px-10">
      <div className="mb-6 flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight text-white">What-if Simulation Studio</h1>
          <p className="text-sm text-white/60">Simuliere realistische Service-Level-Szenarien, Backorders und Kapitalbindung auf Basis deiner Forecast- und Inventardaten.</p>
        </div>
        <Link
          href="/forecast"
          className="inline-flex items-center rounded-full bg-gradient-to-r from-[#824DFF] to-[#AA7BFF] px-4 py-2 text-sm font-semibold text-white shadow-[0_10px_30px_-10px_rgba(130,77,255,0.6)]"
        >
          Zur Forecast-Ansicht
        </Link>
      </div>

      {baselineMeta && (
        <div className="mb-6 rounded-3xl border border-white/10 bg-white/5 p-4 text-sm text-white/70 shadow-[0_0_40px_rgba(130,77,255,0.12)]">
          Simulation basiert auf realen Forecast & Inventardaten ({filtersLabel} | {baselineMeta.skuCount} SKUs, {baselineMeta.supplierCount} Suppliers, L≈{baselineMeta.avgLeadTime != null ? baselineMeta.avgLeadTime.toFixed(1) : '–'} Tage).
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-[360px,1fr]">
        <aside className="rounded-3xl border border-white/10 bg-white/5 p-5 ring-1 ring-white/10 backdrop-blur-xl">
          <div className="mb-4 flex items-center justify-between text-sm text-white/70">
            <span>Einstellungen</span>
            <button
              type="button"
              className="text-xs text-white/60 hover:text-white"
              onClick={() => {
                setAllSkus(true)
                setSelectedSuppliers([])
                setSelectedSkus([])
                setCompareMode(false)
                setScenario(null)
                const resetForm: SimulationForm = { ...INITIAL_FORM }
                setForm(resetForm)
                runSimulation(resetForm, undefined, null)
              }}
            >
              Reset
            </button>
          </div>

          <label className="block text-xs text-white/60 mb-1">Service Level ({(form.serviceLevel * 100).toFixed(1)} %)</label>
          <input
            type="range"
            min={SERVICE_LEVEL_MIN * 100}
            max={SERVICE_LEVEL_MAX * 100}
            step={0.1}
            value={form.serviceLevel * 100}
            onChange={(e) => {
              const level = clampServiceLevel(Number(e.target.value) / 100)
              setForm((prev) => ({ ...prev, serviceLevel: level }))
            }}
            className="w-full"
          />

          <div className="mt-4 grid grid-cols-2 gap-3 text-sm">
            <label className="flex flex-col gap-1 text-white/70">
              Nachfrage μ/Tag
              <input
                type="number"
                min={0}
                value={form.demand.toFixed(2)}
                onChange={(e) => setForm((prev) => ({ ...prev, demand: Number(e.target.value) }))}
                className="rounded-xl bg-black/40 px-3 py-2 text-white ring-1 ring-white/10 focus:outline-none focus:ring-2 focus:ring-[#824DFF]"
              />
            </label>
            <label className="flex flex-col gap-1 text-white/70">
              Lead Time (Tage)
              <input
                type="number"
                min={0}
                value={form.leadTime.toFixed(1)}
                onChange={(e) => setForm((prev) => ({ ...prev, leadTime: Number(e.target.value) }))}
                className="rounded-xl bg-black/40 px-3 py-2 text-white ring-1 ring-white/10 focus:outline-none focus:ring-2 focus:ring-[#824DFF]"
              />
            </label>
            <label className="flex flex-col gap-1 text-white/70">
              Unit Cost
              <input
                type="number"
                min={0}
                value={form.holdingCost.toFixed(2)}
                onChange={(e) => setForm((prev) => ({ ...prev, holdingCost: Number(e.target.value) }))}
                className="rounded-xl bg-black/40 px-3 py-2 text-white ring-1 ring-white/10 focus:outline-none focus:ring-2 focus:ring-[#824DFF]"
              />
            </label>
            <label className="flex flex-col gap-1 text-white/70">
              Available Stock
              <input
                type="number"
                min={0}
                value={form.stock.toFixed(1)}
                onChange={(e) => setForm((prev) => ({ ...prev, stock: Number(e.target.value) }))}
                className="rounded-xl bg-black/40 px-3 py-2 text-white ring-1 ring-white/10 focus:outline-none focus:ring-2 focus:ring-[#824DFF]"
              />
            </label>
          </div>

          <div className="mt-4 space-y-3">
            <label className="flex items-center gap-2 text-xs text-white/70">
              <input
                type="checkbox"
                checked={allSkus}
                onChange={(e) => {
                  const next = e.target.checked
                  setAllSkus(next)
                  if (next) {
                    setSelectedSuppliers([])
                    setSelectedSkus([])
                  }
                }}
              />
              <span>All SKUs</span>
            </label>

            <div className="space-y-1">
              <span className="block text-xs text-white/60">Suppliers</span>
              <MultiSelect
                disabled={allSkus}
                options={suppliers.map((s) => ({ id: s.id, label: `${s.name} (${s.skuCount})` }))}
                values={selectedSuppliers}
                onChange={setSelectedSuppliers}
                placeholder="Select suppliers"
              />
            </div>

            <div className="space-y-1">
              <span className="block text-xs text-white/60">SKUs</span>
              <MultiSelect
                disabled={allSkus}
                options={skus.map((s) => ({ id: s.id, label: s.name }))}
                values={selectedSkus}
                onChange={setSelectedSkus}
                placeholder="Select SKUs"
              />
            </div>
          </div>

          <div className="mt-4">
            <label className="block text-xs text-white/60 mb-2">Simulationstyp</label>
            <div className="grid grid-cols-3 gap-2">
              {(['inventory', 'service', 'cost'] as SimulationType[]).map((type) => (
                <button
                  key={type}
                  type="button"
                  onClick={() => setVariant(type)}
                  className={'rounded-xl px-3 py-1.5 text-xs font-semibold transition ' + (variant === type ? 'bg-gradient-to-r from-[#824DFF] to-[#AA7BFF] text-white' : 'bg-white/10 text-white/70 hover:bg-white/15')}
                >
                  {type === 'inventory' ? 'Bestand' : type === 'service' ? 'Service' : 'Kosten'}
                </button>
              ))}
            </div>
          </div>

          <div className="mt-4 rounded-2xl border border-white/10 bg-black/40 p-4">
            <label className="flex items-center justify-between text-xs text-white/70">
              <span>Compare Scenario</span>
              <input
                type="checkbox"
                checked={compareMode}
                onChange={(e) => {
                  const next = e.target.checked
                  setCompareMode(next)
                  if (!next) setScenario(null)
                }}
              />
            </label>
            {compareMode && (
              <div className="mt-3">
                <label className="block text-xs text-white/60 mb-1">Scenario Service Level ({(scenarioLevel * 100).toFixed(1)} %)</label>
                <input
                  type="range"
                  min={SERVICE_LEVEL_MIN * 100}
                  max={SERVICE_LEVEL_MAX * 100}
                  step={0.1}
                  value={scenarioLevel * 100}
                  onChange={(e) => setScenarioLevel(clampServiceLevel(Number(e.target.value) / 100))}
                  className="w-full"
                />
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => runSimulation(undefined, undefined, compareMode ? scenarioLevel : null)}
            disabled={loading}
            className="mt-6 inline-flex items-center justify-center w-full rounded-xl bg-gradient-to-r from-[#824DFF] to-[#AA7BFF] px-4 py-2 text-sm font-semibold text-white shadow-[0_10px_30px_-10px_rgba(130,77,255,0.6)] disabled:opacity-60 disabled:cursor-not-allowed"
          >
            {loading ? (
              <span className="flex items-center gap-2">
                <span className="h-4 w-4 animate-spin rounded-full border-2 border-white border-t-transparent" />
                Recalculating…
              </span>
            ) : (
              'Recalculate'
            )}
          </button>
          <div className="mt-2 text-xs text-white/60">
            {baselineMeta ? (
              <span>Context: {baselineMeta.skuCount} SKUs, {baselineMeta.supplierCount} Suppliers</span>
            ) : (
              <span>Context: All data</span>
            )}
          </div>

          {error && (
            <div className="mt-4 rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
              {error}
            </div>
          )}

          <div className="mt-6 text-xs text-white/60">
            <p className="font-semibold text-white/80 mb-1">Letzte Simulationen</p>
            {history.length === 0 ? (
              <p>Keine Historie vorhanden.</p>
            ) : (
              <ul className="space-y-1">
                {history.map((entry) => (
                  <li key={entry.ts} className="flex justify-between">
                    <span>{new Date(entry.ts).toLocaleTimeString()}</span>
                    <span>{Math.round(entry.form.serviceLevel * 100)}% SL</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </aside>

        <main className="rounded-3xl border border-white/10 bg-white/5 p-6 ring-1 ring-white/10 backdrop-blur-xl shadow-[0_0_40px_rgba(130,77,255,0.12)]">
          <div className="grid gap-4 md:grid-cols-3 lg:grid-cols-6">
            <KpiCard title="Fill Rate" value={baseline ? `${toPercent(baseline.kpis.fillRate).toFixed(1)} %` : '–'} accent="from-[#34D399] to-[#10B981]" />
            <KpiCard title="Expected Backorders" value={baseline ? baseline.kpis.expectedBackorders.toFixed(1) : '–'} accent="from-[#F87171] to-[#EF4444]" />
            <KpiCard title="Reorder Point" value={baseline ? baseline.meta.reorderPointUsed.toFixed(1) : '–'} accent="from-[#60A5FA] to-[#2563EB]" />
            <KpiCard title="Safety Stock" value={baseline ? baseline.kpis.safetyStock.toFixed(1) : '–'} accent="from-[#A855F7] to-[#7C3AED]" />
            <KpiCard title="Capital Tied" value={baseline ? fmtEuro(baseline.kpis.capitalTiedAvg) : '–'} accent="from-[#38BDF8] to-[#0EA5E9]" />
            <KpiCard title="Orders Placed" value={baseline ? String(baseline.kpis.ordersPlaced) : '–'} accent="from-[#FB7185] to-[#F43F5E]" />
          </div>

          {scenario && deltas && (
            <div className="mt-4 rounded-2xl border border-white/10 bg-black/30 p-4 text-sm text-white/70">
              <h3 className="text-sm font-semibold text-white mb-3">Scenario Delta (vs. Baseline)</h3>
              <div className="grid gap-3 md:grid-cols-3">
                <DeltaBadge label="Fill Rate" value={`${deltas.fillRate.toFixed(2)} %`} positive={deltas.fillRate >= 0} />
                <DeltaBadge label="Safety Stock" value={`${deltas.safetyStock.toFixed(1)} Stk`} positive={deltas.safetyStock <= 0} />
                <DeltaBadge label="Capital Tied" value={fmtEuro(deltas.capitalTied)} positive={deltas.capitalTied <= 0} />
                <DeltaBadge label="Backorders" value={`${deltas.expectedBackorders.toFixed(1)} Stk`} positive={deltas.expectedBackorders <= 0} />
                <DeltaBadge label="ROP" value={`${deltas.reorderPoint.toFixed(1)} Stk`} positive={deltas.reorderPoint <= 0} />
                <DeltaBadge label="Orders" value={`${deltas.ordersPlaced >= 0 ? '+' : ''}${deltas.ordersPlaced}`} positive={deltas.ordersPlaced <= 0} />
              </div>
            </div>
          )}

          <div className="mt-6 h-[360px]">
            <div className="mb-3 flex items-center justify-between text-sm text-white/70">
              <span>Lagerverlauf</span>
            </div>
            <ResponsiveContainer>
              <LineChart data={timelineData}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.1)" />
                <XAxis dataKey="label" tick={{ fill: 'rgba(255,255,255,0.8)', fontSize: 12 }} minTickGap={12} />
                <YAxis tick={{ fill: 'rgba(255,255,255,0.8)', fontSize: 12 }} />
                <Tooltip
                  contentStyle={{ background: 'rgba(14,18,27,0.95)', border: '1px solid rgba(255,255,255,0.1)', borderRadius: 12, color: '#fff' }}
                  formatter={(val: any, name: any) => [`${Number(val).toFixed(1)} Stk`, name]}
                />
                <Line type="monotone" dataKey="baselineOnHand" name="On-Hand (Baseline)" stroke="#8B5CF6" strokeWidth={2} dot={false} />
                {scenario && <Line type="monotone" dataKey="scenarioOnHand" name="On-Hand (Scenario)" stroke="#38BDF8" strokeWidth={2} strokeDasharray="4 4" dot={false} />}
                <Scatter name="Orders" dataKey="baselineOrder" fill="#FACC15" shape="triangle" />
                {scenario && <Scatter name="Orders (Scenario)" dataKey="scenarioOrder" fill="#FDE68A" shape="triangle" />}
                <Scatter name="Stockouts" dataKey="baselineStockout" fill="#F43F5E" shape="circle" />
                {scenario && <Scatter name="Stockouts (Scenario)" dataKey="scenarioStockout" fill="#FB7185" shape="circle" />}
              </LineChart>
            </ResponsiveContainer>
          </div>

          <div className="mt-6 h-[280px]">
            <div className="mb-3 flex items-center justify-between text-sm text-white/70">
              <span>Service-Level Trade-Offs</span>
              <label className="flex items-center gap-2 text-xs text-white/60">
                <span>Chart-Modus</span>
                <select
                  value={chartMode}
                  onChange={(e) => setChartMode(e.target.value as typeof chartMode)}
                  className="rounded-lg bg-white/10 px-2 py-1 text-xs text-white ring-1 ring-white/10 focus:outline-none focus:ring-2 focus:ring-[#824DFF]"
                >
                  <option value="serviceCurve">Service Curve</option>
                  <option value="costTradeOff">Capital</option>
                  <option value="risk">Risk (Backorders)</option>
                </select>
              </label>
            </div>
            <ResponsiveContainer>
              <LineChart data={currentChartData}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.1)" />
                <XAxis dataKey="label" tick={{ fill: 'rgba(255,255,255,0.8)', fontSize: 12 }} />
                <YAxis tick={{ fill: 'rgba(255,255,255,0.8)', fontSize: 12 }} />
                <Tooltip
                  contentStyle={{ background: 'rgba(14,18,27,0.95)', border: '1px solid rgba(255,255,255,0.1)', borderRadius: 12, color: '#fff' }}
                  formatter={(val: any) => formatTooltipValue(Number(val), chartMode)}
                  labelFormatter={(label: any) => `Service Level: ${label}`}
                />
                <Line type="monotone" dataKey="value" stroke="#8B5CF6" strokeWidth={2} dot={{ r: 3 }} />
              </LineChart>
            </ResponsiveContainer>
          </div>

          <p className="mt-4 text-sm text-white/70">{insightText}</p>

          <section className="mt-6">
            <h2 className="text-lg font-semibold text-white">Simulationsergebnis</h2>
            <p className="text-sm text-white/60 mb-3">Kennzahlen bei {formatPercent(form.serviceLevel)} Servicelevel.</p>
            <div className="grid gap-4 md:grid-cols-2">
              <div className="rounded-2xl border border-white/10 bg-black/40 p-4">
                <h3 className="text-sm text-white/80 mb-2">Bestand & Sicherheitsbestand</h3>
                <ul className="text-sm text-white/70 space-y-1">
                  <li><span className="text-white/50">Reorder Point:</span> {baseline ? baseline.meta.reorderPointUsed.toFixed(1) : '–'}</li>
                  <li><span className="text-white/50">Safety Stock:</span> {baseline ? baseline.kpis.safetyStock.toFixed(1) : '–'}</li>
                  <li><span className="text-white/50">Aktueller Bestand:</span> {inputsRef.current ? inputsRef.current.initialStock.toFixed(1) : form.stock.toFixed(1)}</li>
                  {baseline?.params.moq && (
                    <li><span className="text-white/50">MOQ:</span> {baseline.params.moq}</li>
                  )}
                </ul>
              </div>
              <div className="rounded-2xl border border-white/10 bg-black/40 p-4">
                <h3 className="text-sm text-white/80 mb-2">Service & Kosten</h3>
                <ul className="text-sm text-white/70 space-y-1">
                  <li><span className="text-white/50">Fill Rate:</span> {baseline ? `${toPercent(baseline.kpis.fillRate).toFixed(1)} %` : '–'}</li>
                  <li><span className="text-white/50">Backorders:</span> {baseline ? baseline.kpis.expectedBackorders.toFixed(1) : '–'}</li>
                  <li><span className="text-white/50">Capital Tied:</span> {baseline ? fmtEuro(baseline.kpis.capitalTiedAvg) : '–'}</li>
                  <li><span className="text-white/50">Orders:</span> {baseline ? baseline.kpis.ordersPlaced : '–'}</li>
                </ul>
              </div>
            </div>
          </section>
        </main>
      </div>
    </div>
  )
}

function DeltaBadge({ label, value, positive }: { label: string; value: string; positive: boolean }) {
  return (
    <div className={`rounded-xl border px-3 py-2 text-xs ${positive ? 'border-emerald-500/40 text-emerald-200 bg-emerald-500/10' : 'border-rose-500/40 text-rose-200 bg-rose-500/10'}`}>
      <div className="text-white/60">{label}</div>
      <div className="mt-1 text-base font-semibold">{value}</div>
    </div>
  )
}

function KpiCard({ title, value, accent }: { title: string; value: string; accent: string }) {
  return (
    <div className={`rounded-2xl border border-white/10 bg-gradient-to-br ${accent} p-4 text-white shadow-[0_20px_40px_rgba(0,0,0,0.25)]`}>
      <div className="text-xs text-white/60">{title}</div>
      <div className="mt-2 text-2xl font-semibold">{value}</div>
    </div>
  )
}

type MultiSelectOption = { id: string; label: string }

type MultiSelectProps = {
  disabled?: boolean
  options: MultiSelectOption[]
  values: string[]
  onChange: (values: string[]) => void
  placeholder?: string
}

function MultiSelect({ disabled, options, values, onChange, placeholder }: MultiSelectProps) {
  const [query, setQuery] = React.useState('')
  const filtered = options.filter((opt) => opt.label.toLowerCase().includes(query.toLowerCase()))

  return (
    <div className={'rounded-xl border border-white/10 bg-black/40 p-3 ' + (disabled ? 'opacity-50 pointer-events-none' : '')}>
      <input
        type="text"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder={placeholder}
        className="mb-2 w-full rounded-lg bg-black/30 px-2 py-1 text-xs text-white ring-1 ring-white/10 focus:outline-none focus:ring-2 focus:ring-[#824DFF] placeholder:text-white/40"
        disabled={disabled}
      />
      <div className="max-h-32 overflow-y-auto space-y-1 text-xs">
        {filtered.map((opt) => {
          const checked = values.includes(opt.id)
          return (
            <label key={opt.id} className="flex items-center gap-2 text-white/70 hover:text-white cursor-pointer">
              <input
                type="checkbox"
                checked={checked}
                onChange={(e) => {
                  if (e.target.checked) onChange([...values, opt.id])
                  else onChange(values.filter((v) => v !== opt.id))
                }}
              />
              <span>{opt.label}</span>
            </label>
          )
        })}
        {filtered.length === 0 && <div className="text-white/40">No matches</div>}
      </div>
    </div>
  )
}

function fmtEuro(value: number | null | undefined) {
  if (!Number.isFinite(Number(value))) return '–'
  return Number(value).toLocaleString('de-DE', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 })
}

function formatTooltipValue(value: number, mode: 'serviceCurve' | 'costTradeOff' | 'risk') {
  if (mode === 'serviceCurve') return [`${value.toFixed(1)} %`, 'Fill Rate']
  if (mode === 'costTradeOff') return [fmtEuro(value), 'Capital Tied']
  return [`${value.toFixed(1)} Stk`, 'Expected Backorders']
}

function formatPercent(level: number) {
  return `${(level * 100).toFixed(1)} %`
}

function percentageDelta(newValue: number, baseValue: number) {
  if (!Number.isFinite(newValue) || !Number.isFinite(baseValue) || baseValue === 0) return 0
  return ((newValue - baseValue) / baseValue) * 100
}

function formatPercentDelta(delta: number) {
  const sign = delta > 0 ? '+' : ''
  return `${sign}${delta.toFixed(1)} %`
}

function isNearlyEqual(a: number, b: number, eps = 1e-3) {
  return Math.abs(a - b) <= eps
}
