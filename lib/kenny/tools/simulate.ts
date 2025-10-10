// fix: replace invalid header comment
// ==============================
// File: lib/kenny/tools/simulate.ts
// (Stub: uses existing analysis ready-flag to decide if sim is available; triggers a UI event only)
// ==============================
import type { KennyContext, KennyResult } from "../types";
import { buildWhatIfUrl, getActiveSimulationFilters } from "@/lib/utils/filters";

async function fetchSimulation(params: Record<string, any>, filters?: Record<string, any> | null) {
  const payload: Record<string, any> = {
    policy: params.policy ?? 'EOQ_ROP',
    serviceLevel: params.service_level ?? params.serviceLevel ?? 0.95,
  }
  if (filters) payload.filters = filters
  const res = await fetch('/api/simulate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  const json = await res.json().catch(() => null)
  if (!res.ok) {
    const text = json?.hint || json?.error || 'Simulation request failed'
    throw new Error(text)
  }
  return json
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
      const kpis = json?.kpis ?? {}
      const fillPct = Number(kpis.fillRate ?? 0) * 100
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
        `Safety Stock ${Number(kpis.safetyStock ?? 0).toFixed(1)}`,
        `Backorders ${Number(kpis.expectedBackorders ?? 0).toFixed(1)}`,
        `ROP ${Number(json.meta?.reorderPointUsed ?? 0).toFixed(1)}`,
      ].join(' · ')
      const filterInfo = (() => {
        if (!activeFilters) return ''
        const bits: string[] = []
        if (activeFilters.supplierIds?.length) bits.push(`Sup=${activeFilters.supplierIds.join(',')}`)
        if (activeFilters.skuIds?.length) bits.push(`SKU=${activeFilters.skuIds.join(',')}`)
        return bits.length ? ` · Filter: ${bits.join(' · ')}` : ''
      })()
      const inputLevel = json?.params?.serviceLevel ?? params.service_level ?? params.serviceLevel ?? 0.95
      const url = buildWhatIfUrl(activeFilters ?? undefined, { serviceLevel: inputLevel })
      return {
        ok: true,
        message: `${summary}${filterInfo} · Open in What-If Studio: ${url}`,
        data: json,
        metrics: {
          fillRate: Number(kpis.fillRate ?? 0),
          safetyStock: Number(kpis.safetyStock ?? 0),
          backorders: Number(kpis.expectedBackorders ?? 0),
        },
        downloads: [{ label: 'Open in What-If Studio', href: url }],
      } as KennyResult
    } catch (error: any) {
      return { ok: false, message: error?.message || 'Simulation failed' }
    }
  },
};
