'use client'

import { ensureForecastsReady, getInventorySnapshot, hasDataset, type ForecastBatchResult } from '@/lib/data/manager'
import { normalizePolicy, explainPolicy, type Policy } from '@/lib/policy/engine'
import { generateOrders, exportOrdersCSV, type OrderLine } from '@/lib/orders/generator'
import type { Filter } from '@/lib/data/selectors'
import { detectIntent, type ParsedIntent } from '@/lib/agent/nlp'
import { appendAudit } from '@/lib/agent/audit'
import { loadPreferences, updatePreferences, type AgentPreferences } from '@/lib/agent/memory'
import { parseSimulationAdjustments } from '@/lib/utils/simulationAdjustments'

export type AgentPrompt = {
  text: string
  context?: { supplierIds?: string[]; skuIds?: string[] }
}

export type AgentResponse = {
  summary: string
  actions?: Array<{ label: string; href?: string; run?: AgentPrompt }>
  visuals?: Array<{ kind: 'chart' | 'kpi' | 'table'; id: string; payload: any }>
  usedTools?: string[]
  followUps?: string[]
}

let lastForecast: ForecastBatchResult | null = null
let lastPolicy: Policy | null = null
let lastOrders: OrderLine[] = []
let lastSimulation: { level: number; result: any; filters?: Filter } | null = null
let lastOptimization: { recommendation: string; chart: any; worldNotes?: string[] } | null = null

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value))

function formatCurrency(value: number) {
  return value.toLocaleString('de-DE', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 })
}

function formatPercent(value: number) {
  return `${(value * 100).toFixed(1)} %`
}

function buildWhyClause(parts: Array<string | undefined>): string {
  const filtered = parts.filter(Boolean)
  if (!filtered.length) return ''
  return ` Warum: ${filtered.join(' · ')}.`
}

function mergeFilters(parsed: ParsedIntent, prompt: AgentPrompt): Filter | undefined {
  const suppliers = new Set<string>()
  const skus = new Set<string>()
  parsed.entities.supplierIds?.forEach((id) => suppliers.add(id))
  parsed.entities.skuIds?.forEach((id) => skus.add(id))
  prompt.context?.supplierIds?.forEach((id) => suppliers.add(id))
  prompt.context?.skuIds?.forEach((id) => skus.add(id))
  if (!suppliers.size && !skus.size) return undefined
  const filter: Filter = {}
  if (suppliers.size) filter.supplierIds = Array.from(suppliers)
  if (skus.size) filter.skuIds = Array.from(skus)
  return filter
}

function derivePolicy(parsed: ParsedIntent, preferences: AgentPreferences): Policy {
  const base: Partial<Policy> = {}
  const strategy = parsed.entities.coverageDays != null
    ? 'coverage'
    : parsed.entities.leadTimeBumpDays != null
      ? 'leadtime_factor'
      : preferences.preferredPolicy ?? 'coverage'

  base.safetyStrategy = strategy as Policy['safetyStrategy']
  if (parsed.entities.serviceLevel != null) base.serviceLevel = parsed.entities.serviceLevel
  else if (preferences.defaultServiceLevel) base.serviceLevel = preferences.defaultServiceLevel

  if (strategy === 'coverage') {
    base.coverageDays = parsed.entities.coverageDays ?? preferences.defaultCoverageDays ?? 21
  }
  if (strategy === 'leadtime_factor') {
    base.ltFactor = Math.max(0.1, (parsed.entities.leadTimeBumpDays ?? 1) / Math.max(1, parsed.entities.leadTimeBumpDays ? 1 : 1))
  }

  return normalizePolicy(base)
}

async function handleAnalyze(parsed: ParsedIntent, prompt: AgentPrompt): Promise<AgentResponse> {
  if (!hasDataset()) {
    return {
      summary: 'Ich sehe noch keinen Datensatz. Bitte lade deine Datei hoch oder verbinde den Connector.',
      actions: [
        { label: 'Upload öffnen', href: '/upload' },
        { label: 'Connector aktivieren', href: '/connect' },
      ],
      followUps: ['Sobald Daten da sind, starte ich die Analyse automatisch.'],
    }
  }

  const filters = mergeFilters(parsed, prompt)
  const [forecast, snapshot] = await Promise.all([
    ensureForecastsReady(filters),
    Promise.resolve(getInventorySnapshot(filters)),
  ])
  lastForecast = forecast

  const modelStats = new Map<string, { count: number; smape: number[] }>()
  for (const profile of forecast.profiles) {
    const entry = modelStats.get(profile.bestModel) || { count: 0, smape: [] as number[] }
    entry.count += 1
    if (Number.isFinite(profile.metrics.smape)) entry.smape.push(profile.metrics.smape)
    modelStats.set(profile.bestModel, entry)
  }

  const topModels = Array.from(modelStats.entries())
    .map(([model, info]) => ({
      model,
      count: info.count,
      smape: info.smape.length ? info.smape.reduce((sum, v) => sum + v, 0) / info.smape.length : null,
    }))
    .sort((a, b) => {
      if (a.smape == null && b.smape == null) return b.count - a.count
      if (a.smape == null) return 1
      if (b.smape == null) return -1
      if (a.smape === b.smape) return b.count - a.count
      return a.smape - b.smape
    })
    .slice(0, 5)

  const worldNotes = new Set<string>()
  if (forecast.worldEffects?.notes) forecast.worldEffects.notes.forEach((note) => worldNotes.add(note))
  if (snapshot?.worldEffects?.notes) snapshot.worldEffects.notes.forEach((note) => worldNotes.add(note))

  const summaryParts: string[] = []
  if (snapshot) {
    summaryParts.push(
      `Ich habe ${snapshot.skuCount} SKUs und ${snapshot.supplierCount} Supplier analysiert.`,
    )
    summaryParts.push(`Forecasts bis ${forecast.horizonDays} Tage sind bereit.`)
  } else {
    summaryParts.push('Forecasts sind refreshed.')
  }
  if (topModels.length) {
    const modelText = topModels
      .map((model) => `${model.model.toUpperCase()} (Ø SMAPE ${model.smape?.toFixed(1) ?? '—'} %)`)
      .join(', ')
    summaryParts.push(`Top-Modelle: ${modelText}.`)
  }
  summaryParts.push('Soll ich deine Bestellpolitik auf Service-Level 95 % ausrichten oder Kapitalbindung optimieren?')

  const visuals: AgentResponse['visuals'] = []
  if (snapshot) {
    const chips = snapshot.worldEffects?.notes?.map((note) => ({ label: note })) ?? []
    visuals.push({
      kind: 'kpi',
      id: 'inventory-core',
      payload: {
        items: [
          { label: 'SKUs', value: snapshot.skuCount },
          { label: 'Supplier', value: snapshot.supplierCount },
          { label: 'Ø Bedarf/Tag', value: snapshot.demandMeanPerDay.toFixed(1) },
          { label: 'Bestandswert', value: formatCurrency(snapshot.inventoryValue) },
          ...(snapshot.worldEffects ? [{ label: 'Risk Δ', value: snapshot.worldEffects.riskScoreDelta.toFixed(2) }] : []),
        ],
        chips,
      },
    })
  }
  if (topModels.length) {
    visuals.push({
      kind: 'table',
      id: 'forecast-models',
      payload: {
        title: 'Forecast-Qualität je Modell',
        columns: [
          { key: 'model', label: 'Modell' },
          { key: 'count', label: '#SKUs' },
          { key: 'smape', label: 'Ø SMAPE' },
        ],
        rows: topModels.map((model) => ({
          model: model.model.toUpperCase(),
          count: model.count,
          smape: model.smape != null ? `${model.smape.toFixed(1)} %` : '—',
        })),
      },
    })
  }

  const why = buildWhyClause([
    snapshot ? `Bestandswert ${formatCurrency(snapshot.inventoryValue)}` : undefined,
    worldNotes.size ? Array.from(worldNotes).join(', ') : undefined,
  ])

  return {
    summary: `${summaryParts.join(' ')}${why}`,
    visuals,
    usedTools: ['nlp', 'forecast_batch', 'inventory_snapshot'],
    actions: [
      { label: 'Bestellpolitik wählen', run: { text: 'recommend policy', context: prompt.context } },
      { label: 'Kapitalbindung optimieren', run: { text: 'optimize capital', context: prompt.context } },
      { label: 'Orders generieren', run: { text: 'generate orders', context: prompt.context } },
    ],
  }
}

async function handleForecastAll(parsed: ParsedIntent, prompt: AgentPrompt): Promise<AgentResponse> {
  const filters = mergeFilters(parsed, prompt)
  const forecast = await ensureForecastsReady(filters)
  lastForecast = forecast

  if (!forecast.profiles.length) {
    return {
      summary: 'Keine Forecast-Serien gefunden – bitte lade Timeseries-Daten hoch.',
      actions: [{ label: 'Upload öffnen', href: '/upload' }],
    }
  }

  const bySupplier = new Map<string, { count: number; smape: number[] }>()
  for (const profile of forecast.profiles) {
    const supplier = profile.supplierId ?? '—'
    const entry = bySupplier.get(supplier) || { count: 0, smape: [] as number[] }
    entry.count += 1
    if (Number.isFinite(profile.metrics.smape)) entry.smape.push(profile.metrics.smape)
    bySupplier.set(supplier, entry)
  }

  const rows = Array.from(bySupplier.entries())
    .map(([supplier, entry]) => ({
      supplier,
      skuCount: entry.count,
      smape: entry.smape.length ? entry.smape.reduce((sum, v) => sum + v, 0) / entry.smape.length : null,
    }))
    .sort((a, b) => (a.smape ?? 999) - (b.smape ?? 999))

  const head = rows.slice(0, 3)
  const summary = head
    .map((row) => `${row.supplier}: Ø SMAPE ${row.smape != null ? row.smape.toFixed(1) : '—'} % (${row.skuCount} SKUs)`)
    .join(' · ')

  const why = buildWhyClause([
    forecast.worldEffects?.notes?.join(', '),
    head.length ? 'Basis SMAPE als Qualitätsmaß' : undefined,
  ])

  return {
    summary: summary ? `Forecast-Batch aktualisiert – ${summary}.${why}` : `Forecast-Batch aktualisiert.${why}`,
    visuals: [
      {
        kind: 'table',
        id: 'supplier-forecast',
        payload: {
          title: 'Forecast-Qualität je Supplier',
          columns: [
            { key: 'supplier', label: 'Supplier' },
            { key: 'skuCount', label: '#SKUs' },
            { key: 'smape', label: 'Ø SMAPE' },
          ],
          rows: rows.map((row) => ({
            supplier: row.supplier,
            skuCount: row.skuCount,
            smape: row.smape != null ? `${row.smape.toFixed(1)} %` : '—',
          })),
        },
      },
    ],
    usedTools: ['nlp', 'forecast_batch'],
  }
}

async function handleRecommendPolicy(parsed: ParsedIntent): Promise<AgentResponse> {
  const preferences = loadPreferences()
  if (parsed.entities.serviceLevel) updatePreferences({ defaultServiceLevel: parsed.entities.serviceLevel })
  const policy = derivePolicy(parsed, preferences)
  lastPolicy = policy
  const explanation = explainPolicy(policy)
  updatePreferences({
    preferredPolicy: policy.safetyStrategy,
    defaultCoverageDays: policy.coverageDays,
  })
  const why = buildWhyClause([explanation])
  return {
    summary: `${explanation}.${why}`,
    usedTools: ['nlp', 'policy_engine'],
    followUps: ['Soll ich Bestellungen mit dieser Policy generieren?'],
    actions: [
      { label: 'Orders generieren', run: { text: 'generate orders' } },
      { label: 'Kapitalbindung optimieren', run: { text: 'optimize capital' } },
    ],
  }
}

async function callSimulation(level: number, filters?: Filter, overrides?: Record<string, any>) {
  const payload = {
    kind: 'capital_at_risk' as const,
    topN: Math.max(5, Math.min(50, Number((filters as any)?.topN ?? 20))),
  }
  const response = await fetch('/api/kenny/simulate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  const json = await response.json().catch(() => null)
  if (!response.ok || !json?.ok) {
    const message = json?.error || 'Simulation API error'
    const error = new Error(message)
    ;(error as any).status = response.status
    ;(error as any).hint = json?.error
    throw error
  }
  const result = json.result ?? {}
  const rows = (result.table?.rows as any[]) ?? []
  const totalValue = rows.reduce((sum, row) => sum + Number(row?.stock_value ?? row?.value ?? 0), 0)
  return {
    series: rows,
    kpis: {
      fillRate: level,
      capitalTiedAvg: totalValue,
      safetyStock: Number(rows[0]?.safety_stock ?? 0),
      expectedBackorders: Number(rows[0]?.expected_backorders ?? 0),
      stockouts: Number(rows[0]?.stockouts ?? 0),
    },
    meta: {
      reorderPointUsed: Number(rows[0]?.reorder_point ?? 0),
    },
    params: {
      leadTimeDays: overrides?.leadTimeDays ?? Number(rows[0]?.leadtime_days ?? 0),
    },
  }
}

async function handleSimulate(parsed: ParsedIntent, prompt: AgentPrompt): Promise<AgentResponse> {
  const adjustments = parseSimulationAdjustments(prompt.text)
  const preferences = loadPreferences()
  const filters = mergeFilters(parsed, prompt)

  const baseLevel = clamp(
    adjustments.absoluteServiceLevel ??
      parsed.entities.serviceLevel ??
      preferences.defaultServiceLevel ??
      0.95,
    0.5,
    0.999,
  )

  const baselineData = await callSimulation(baseLevel, filters)
  const baseParams = baselineData.params ?? {}

  let scenarioLevel = baseLevel
  if (adjustments.deltaServiceLevel) {
    scenarioLevel = clamp(baseLevel + adjustments.deltaServiceLevel, 0.5, 0.999)
  } else if (adjustments.absoluteServiceLevel != null && parsed.entities.serviceLevel == null) {
    scenarioLevel = clamp(adjustments.absoluteServiceLevel, 0.5, 0.999)
  }

  const overrides: Record<string, any> = {}
  if (adjustments.absoluteLeadTime != null) {
    overrides.leadTimeDays = Math.max(0, adjustments.absoluteLeadTime)
  } else if (adjustments.deltaLeadTime != null) {
    overrides.leadTimeDays = Math.max(0, (baseParams.leadTimeDays ?? 0) + adjustments.deltaLeadTime)
  }

  const requiresScenario = scenarioLevel !== baseLevel || Object.keys(overrides).length > 0
  const scenarioData = requiresScenario ? await callSimulation(scenarioLevel, filters, overrides) : baselineData

  lastSimulation = { level: scenarioLevel, result: scenarioData, filters }

  const fillBase = Number(baselineData.kpis?.fillRate ?? 0)
  const fillScenario = Number(scenarioData.kpis?.fillRate ?? 0)
  const capitalBase = Number(baselineData.kpis?.capitalTiedAvg ?? 0)
  const capitalScenario = Number(scenarioData.kpis?.capitalTiedAvg ?? 0)
  const safetyScenario = Number(scenarioData.kpis?.safetyStock ?? 0)
  const ropScenario = Number(scenarioData.meta?.reorderPointUsed ?? 0)
  const backordersScenario = Number(scenarioData.kpis?.expectedBackorders ?? 0)
  const stockoutDelta = Number(scenarioData.kpis?.stockouts ?? 0) - Number(baselineData.kpis?.stockouts ?? 0)

  const fillDelta = (fillScenario - fillBase) * 100
  const capitalDeltaPct = capitalBase > 0 ? ((capitalScenario - capitalBase) / capitalBase) * 100 : 0

  const reasons: string[] = []
  if (scenarioLevel !== baseLevel) reasons.push(`Service Level ${formatPercent(baseLevel)} → ${formatPercent(scenarioLevel)}`)
  if (overrides.leadTimeDays != null) reasons.push(`Lead Time → ${overrides.leadTimeDays.toFixed(1)} Tage`)

  const why = buildWhyClause([
    reasons.join(', ') || undefined,
    `Kapitalbindung ${formatCurrency(capitalScenario)} (${capitalDeltaPct >= 0 ? '+' : ''}${capitalDeltaPct.toFixed(1)} %)`,
    `Fill Rate ${(fillScenario * 100).toFixed(1)} % (${fillDelta >= 0 ? '+' : ''}${fillDelta.toFixed(1)} pp)`,
  ])

  const summary =
    `${reasons.join(', ') || 'Simulation'} → Fill ${(fillScenario * 100).toFixed(1)} %, Sicherheit ${safetyScenario.toFixed(0)}, ROP ${ropScenario.toFixed(0)}, ` +
    `Backorders ${backordersScenario.toFixed(1)} (Stockouts Δ${stockoutDelta >= 0 ? '+' : ''}${stockoutDelta}).${why}`

  return {
    summary,
    usedTools: ['nlp', 'simulation_api'],
    visuals: [
      {
        kind: 'kpi',
        id: 'simulation-kpi',
        payload: {
          items: [
            { label: 'Fill Rate', value: `${(fillScenario * 100).toFixed(1)} %` },
            { label: 'Δ Fill', value: `${fillDelta >= 0 ? '+' : ''}${fillDelta.toFixed(1)} pp` },
            { label: 'Kapitalbindung', value: formatCurrency(capitalScenario) },
            { label: 'Backorders', value: backordersScenario.toFixed(1) },
          ],
        },
      },
    ],
    actions: [
      { label: 'Simulation im Workspace öffnen', href: '/workspace' },
      { label: 'Kapitalbindung optimieren', run: { text: 'optimize capital', context: prompt.context } },
    ],
  }
}

async function handleOptimizeCapital(parsed: ParsedIntent, prompt: AgentPrompt): Promise<AgentResponse> {
  const filters = mergeFilters(parsed, prompt)
  const levels = Array.from({ length: 15 }, (_, i) => 0.8 + (i * 0.18) / 14)
  const results = []
  let validationHint: string | null = null
  for (const level of levels) {
    try {
      const data = await callSimulation(level, filters)
      results.push({ level, result: data })
    } catch (error: any) {
      if (error?.status === 422) {
        validationHint = error?.hint ? JSON.stringify(error.hint) : 'Validation error'
        break
      }
      console.warn('[agent] optimize_capital simulation failed', error)
    }
  }
  if (validationHint) {
    return {
      summary: `Simulation abgebrochen: ${validationHint}. Bitte Eingaben prüfen.`,
      usedTools: ['simulation_api'],
    }
  }
  if (!results.length) {
    return { summary: 'Simulation fehlgeschlagen – bitte später erneut versuchen.' }
  }

  const reference = results.find((item) => Math.abs(item.level - 0.95) < 0.001) ?? results[results.length - 1]
  const baseValue = Number(reference.result.kpis?.capitalTiedAvg ?? 0)
  let recommendation = reference
  for (const candidate of results) {
    const candidateValue = Number(candidate.result.kpis?.capitalTiedAvg ?? baseValue)
    const valueDrop = baseValue > 0 ? (baseValue - candidateValue) / baseValue : 0
    const fillDrop = Number(reference.result.kpis?.fillRate ?? 0) - Number(candidate.result.kpis?.fillRate ?? 0)
    if (valueDrop > 0.08 && fillDrop <= 0.02) {
      recommendation = candidate
      break
    }
  }

  const recommendedValue = Number(recommendation.result.kpis?.capitalTiedAvg ?? baseValue)
  const fillDelta = (Number(reference.result.kpis?.fillRate ?? 0) - Number(recommendation.result.kpis?.fillRate ?? 0)) * 100
  const valueDeltaPct = baseValue > 0 ? ((baseValue - recommendedValue) / baseValue) * 100 : 0

  const chartData = results.map((entry) => ({
    serviceLevel: Math.round(entry.level * 100),
    inventoryValue: Number(entry.result.kpis?.capitalTiedAvg ?? 0),
    fillRate: Number(entry.result.kpis?.fillRate ?? 0) * 100,
  }))

  const summary = `Bei ${Math.round(reference.level * 100)} % hältst du ≈ ${formatCurrency(baseValue)}. ${Math.round(recommendation.level * 100)} % senkt die Kapitalbindung um ${valueDeltaPct.toFixed(1)} % bei ΔFill ${fillDelta.toFixed(1)} %.`
  const why = buildWhyClause(['Value at Risk reduziert', 'ΔFill ≤ 2 %'])

  lastOptimization = { recommendation: `${summary}${why}`, chart: chartData, worldNotes: lastForecast?.worldEffects?.notes }

  return {
    summary: `${summary}${why} Ich habe passende Bestellvorschläge vorbereitet – exportieren?`,
    visuals: [
      {
        kind: 'chart',
        id: 'capital-sweep',
        payload: {
          type: 'line',
          data: chartData,
          xKey: 'serviceLevel',
          yKey: 'inventoryValue',
          secondaryKey: 'fillRate',
          title: 'Kapitalbindung vs. Service-Level',
        },
      },
    ],
    usedTools: ['nlp', 'simulation_api'],
    actions: [
      { label: 'Orders generieren', run: { text: 'generate orders', context: prompt.context } },
      { label: 'Service-Level Simulation', run: { text: 'simulate 95%', context: prompt.context } },
    ],
    followUps: ['Soll ich bei dem empfohlenen Service-Level eine Bestellung vorbereiten?'],
  }
}

async function handleGenerateOrders(parsed: ParsedIntent, prompt: AgentPrompt): Promise<AgentResponse> {
  const preferences = loadPreferences()
  const policy = lastPolicy ?? derivePolicy(parsed, preferences)
  const filters = mergeFilters(parsed, prompt)
  const horizon = parsed.entities.horizonDays ?? undefined
  let orders: OrderLine[]
  try {
    orders = await generateOrders(policy, { filters, horizonDays: horizon })
  } catch (error: any) {
    if (error instanceof Error && /NO_DATA/.test(error.message)) {
      return {
        summary: 'Keine Bestandsdaten gefunden – bitte lade ABC-Daten hoch.',
        actions: [{ label: 'Upload öffnen', href: '/upload' }],
      }
    }
    throw error
  }
  lastOrders = orders

  if (!orders.length) {
    return {
      summary: 'Keine Bestellvorschläge gefunden – Bestand ist für den gewählten Horizont ausreichend.',
      usedTools: ['nlp', 'order_generator'],
    }
  }

  const totalCost = orders.reduce((sum, order) => sum + order.totalCost, 0)
  const tableRows = orders.slice(0, 8).map((order) => ({
    supplier: order.supplierId,
    sku: order.skuId,
    qty: order.orderQty,
    cost: order.totalCost ? formatCurrency(order.totalCost) : '—',
    date: order.deliveryDate,
  }))
  const why = buildWhyClause([
    `Policy: ${policy.safetyStrategy}`,
    orders[0]?.worldNotes?.join(', '),
  ])

  return {
    summary: `Ich habe ${orders.length} Bestellvorschläge erstellt (Gesamt ${formatCurrency(totalCost)}). Exportieren oder direkt versenden?${why}`,
    visuals: [
      {
        kind: 'table',
        id: 'order-preview',
        payload: {
          title: 'Top-Bestellvorschläge',
          columns: [
            { key: 'supplier', label: 'Supplier' },
            { key: 'sku', label: 'SKU' },
            { key: 'qty', label: 'Menge' },
            { key: 'cost', label: 'Wert' },
            { key: 'date', label: 'Lieferdatum' },
          ],
          rows: tableRows,
        },
      },
    ],
    usedTools: ['nlp', 'forecast_batch', 'order_generator'],
    actions: [
      { label: 'Orders exportieren (CSV)', run: { text: 'export orders', context: prompt.context } },
      { label: 'Policy erklären', run: { text: 'explain result', context: prompt.context } },
    ],
    followUps: ['Soll ich den CSV-Export starten?'],
  }
}

async function handleExportOrders(): Promise<AgentResponse> {
  if (!lastOrders.length) {
    return {
      summary: 'Es liegen noch keine Bestellvorschläge vor – bitte zuerst generieren.',
    }
  }
  exportOrdersCSV(lastOrders)
  return {
    summary: 'CSV-Export gestartet. Du findest die Datei im Download-Ordner.',
    usedTools: ['order_export'],
  }
}

async function handleExplainResult(): Promise<AgentResponse> {
  if (lastOptimization) {
    const why = buildWhyClause([lastOptimization.worldNotes?.join(', ')])
    return {
      summary: `${lastOptimization.recommendation}${why}`,
      visuals: [
        {
          kind: 'chart',
          id: 'capital-sweep-explain',
          payload: {
            type: 'line',
            data: lastOptimization.chart,
            xKey: 'serviceLevel',
            yKey: 'inventoryValue',
            secondaryKey: 'fillRate',
            title: 'Kapitalbindung vs. Service-Level',
          },
        },
      ],
    }
  }
  if (lastSimulation) {
    const baseline = lastSimulation.result
    const fillRate = Number(baseline.kpis?.fillRate ?? 0)
    const safety = Number(baseline.kpis?.safetyStock ?? 0)
    const rop = Number(baseline.meta?.reorderPointUsed ?? 0)
    const summary = `Simulation bei ${Math.round(lastSimulation.level * 100)} % ergibt Fill ${(fillRate * 100).toFixed(1)} %, Sicherheitsbestand ${safety.toFixed(0)}, ROP ${rop.toFixed(0)}.`
    return {
      summary,
      usedTools: ['simulation_api'],
    }
  }
  if (lastPolicy) {
    const explanation = explainPolicy(lastPolicy)
    return {
      summary: explanation,
      usedTools: ['policy_engine'],
    }
  }
  return {
    summary: 'Noch keine Ergebnisse zum Erklären – starte z. B. eine Analyse oder Simulation.',
  }
}

async function handleAnswerGeneral(parsed: ParsedIntent): Promise<AgentResponse> {
  if (parsed.answer) {
    return {
      summary: parsed.answer,
      usedTools: ['nlp'],
    }
  }
  return {
    summary: 'Ich habe dazu aktuell keine Antwort – gib mir gerne mehr Kontext.',
    usedTools: ['nlp'],
  }
}

export async function runAgentTask(prompt: AgentPrompt): Promise<AgentResponse> {
  const started = performance.now()
  const parsed = await detectIntent(prompt.text)
  if (parsed.language) updatePreferences({ language: parsed.language })
  if (parsed.entities.serviceLevel) updatePreferences({ defaultServiceLevel: parsed.entities.serviceLevel })

  let response: AgentResponse
  switch (parsed.intent) {
    case 'forecast_all':
      response = await handleForecastAll(parsed, prompt)
      break
    case 'recommend_policy':
      response = await handleRecommendPolicy(parsed)
      break
    case 'simulate':
      response = await handleSimulate(parsed, prompt)
      break
    case 'optimize_capital':
      response = await handleOptimizeCapital(parsed, prompt)
      break
    case 'generate_orders':
      response = await handleGenerateOrders(parsed, prompt)
      break
    case 'export_orders':
      response = await handleExportOrders()
      break
    case 'explain_result':
      response = await handleExplainResult()
      break
    case 'answer_general':
      response = await handleAnswerGeneral(parsed)
      break
    case 'analyze':
    default:
      response = await handleAnalyze(parsed, prompt)
      break
  }

  appendAudit({
    intent: parsed.intent,
    entities: parsed.entities,
    outcomeId: response.summary.slice(0, 80),
    durationMs: Math.round(performance.now() - started),
  })

  return response
}
