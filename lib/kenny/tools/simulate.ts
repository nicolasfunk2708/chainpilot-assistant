// fix: replace invalid header comment
// ==============================
// File: lib/kenny/tools/simulate.ts
// (Stub: uses existing analysis ready-flag to decide if sim is available; triggers a UI event only)
// ==============================
import type { KennyContext, KennyResult } from "../types";
import { buildWhatIfUrl, getActiveSimulationFilters } from "@/lib/utils/filters";

async function fetchSimulation(params: Record<string, any>, filters?: Record<string, any> | null) {
  const payload: Record<string, any> = {
    serviceLevel: params.service_level ?? params.serviceLevel ?? 0.95,
  }
  if (filters) payload.filters = filters
  const res = await fetch('/api/simulation', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    throw new Error(text || 'Simulation request failed')
  }
  return res.json()
}

export const simulateTool = {
  name: "simulate",
  description: "Request the app to run its existing simulation via event (no new math).",
  async run(_ctx: KennyContext, params: Record<string, any> = {}): Promise<KennyResult> {
    try {
      const filters = getActiveSimulationFilters()
      const json = await fetchSimulation(params, filters || undefined)
      window.dispatchEvent(new CustomEvent('cp:simulation:result', { detail: json }))
      window.dispatchEvent(new CustomEvent('cp:whatif:prompt', { detail: { result: json, params } }))
      const baseline = json?.baseline ?? json?.kpis ?? json?.result ?? {}
      const fillRate = Number(baseline.fillRate ?? 0)
      const fillPct = fillRate > 1 ? fillRate : fillRate * 100
      const metaFiltersRaw = json?.meta?.filtersUsed
      const metaFilters = metaFiltersRaw && !(metaFiltersRaw as any).all
        ? {
            supplierIds: Array.isArray(metaFiltersRaw.supplierIds) ? metaFiltersRaw.supplierIds : undefined,
            skuIds: Array.isArray(metaFiltersRaw.skuIds) ? metaFiltersRaw.skuIds : undefined,
          }
        : undefined
      const activeFilters = filters ?? metaFilters
      const summary = [
        `Fill Rate ${fillPct.toFixed(1)} %`,
        `Safety Stock ${Number(baseline.safetyStock ?? 0).toFixed(1)}`,
        `Backorders ${Number(baseline.expectedBackorders ?? 0).toFixed(1)}`,
        `ROP ${Number(baseline.reorderPoint ?? 0).toFixed(1)}`,
      ].join(' · ')
      const filterInfo = (() => {
        if (!activeFilters) return ''
        const bits: string[] = []
        if (activeFilters.supplierIds?.length) bits.push(`Sup=${activeFilters.supplierIds.join(',')}`)
        if (activeFilters.skuIds?.length) bits.push(`SKU=${activeFilters.skuIds.join(',')}`)
        return bits.length ? ` · Filter: ${bits.join(' · ')}` : ''
      })()
      const inputLevel = json?.inputs?.serviceLevel ?? params.service_level ?? params.serviceLevel ?? 0.95
      const url = buildWhatIfUrl(activeFilters ?? undefined, { serviceLevel: inputLevel })
      return {
        ok: true,
        message: `${summary}${filterInfo} · Open in What-If Studio: ${url}`,
        data: json,
        metrics: {
          fillRate: fillRate,
          safetyStock: Number(baseline.safetyStock ?? 0),
          backorders: Number(baseline.expectedBackorders ?? 0),
        },
        downloads: [{ label: 'Open in What-If Studio', href: url }],
      } as KennyResult
    } catch (error: any) {
      return { ok: false, message: error?.message || 'Simulation failed' }
    }
  },
};
