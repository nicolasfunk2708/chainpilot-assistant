'use client'

export type ActiveSimulationFilters = {
  supplierIds?: string[]
  skuIds?: string[]
}

const SUPPLIER_KEYS_SINGLE = ['supplier', 'supplierId', 'supplier_id', 'sup', 'supplierFilter']
const SUPPLIER_KEYS_MULTI = ['supplierIds', 'suppliers', 'selectedSuppliers']
const SKU_KEYS_SINGLE = ['sku', 'skuId', 'sku_id', 'item', 'skuFilter']
const SKU_KEYS_MULTI = ['skuIds', 'skus', 'selectedSkus']

function safeRead(key: string): any | null {
  if (typeof window === 'undefined') return null
  try {
    const raw = window.localStorage.getItem(key)
    return raw ? JSON.parse(raw) : null
  } catch {
    return null
  }
}

function addString(set: Set<string>, value: unknown) {
  if (typeof value !== 'string') return
  const parts = value.split(/[,;]/)
  for (const segment of parts) {
    const trimmed = segment.trim()
    if (trimmed) set.add(trimmed)
  }
}

function addFromArray(set: Set<string>, value: unknown) {
  if (!Array.isArray(value)) return
  for (const entry of value) {
    if (typeof entry === 'string') {
      addString(set, entry)
    } else if (entry && typeof entry === 'object') {
      const obj = entry as Record<string, unknown>
      if (typeof obj.id === 'string') addString(set, obj.id)
      else if (typeof obj.value === 'string') addString(set, obj.value)
      else if (typeof obj.name === 'string') addString(set, obj.name)
    }
  }
}

function collectFromSource(
  source: unknown,
  suppliers: Set<string>,
  skus: Set<string>
) {
  if (!source || typeof source !== 'object') return
  const record = source as Record<string, unknown>

  for (const key of SUPPLIER_KEYS_SINGLE) {
    if (record[key] !== undefined) addString(suppliers, record[key])
  }
  for (const key of SUPPLIER_KEYS_MULTI) {
    if (record[key] !== undefined) addFromArray(suppliers, record[key])
  }

  for (const key of SKU_KEYS_SINGLE) {
    if (record[key] !== undefined) addString(skus, record[key])
  }
  for (const key of SKU_KEYS_MULTI) {
    if (record[key] !== undefined) addFromArray(skus, record[key])
  }

  // Generic fallbacks for nested objects like { filters: {...} }
  if (record.filters && typeof record.filters === 'object') {
    collectFromSource(record.filters, suppliers, skus)
  }
  if (record.activeFilters && typeof record.activeFilters === 'object') {
    collectFromSource(record.activeFilters, suppliers, skus)
  }
  if (record.lastFilters && typeof record.lastFilters === 'object') {
    collectFromSource(record.lastFilters, suppliers, skus)
  }
}

/**
 * Ermittelt die aktuell aktiven Lieferanten- und SKU-Filter aus Bridge/LocalStorage.
 */
export function getActiveSimulationFilters(): ActiveSimulationFilters | null {
  if (typeof window === 'undefined') return null

  const supplierSet = new Set<string>()
  const skuSet = new Set<string>()

  const sources: Array<any> = [
    safeRead('cp.eoq.filters'),
    safeRead('cp.bridge.setFilter'),
    safeRead('cp:sharedParams'),
  ]

  // Optional snapshot bridge
  try {
    const snap = (window as any)?.ChainPilotBridge?.getSnapshot?.()
    if (snap) sources.push(snap)
  } catch {
    // ignore snapshot errors
  }

  for (const src of sources) {
    collectFromSource(src, supplierSet, skuSet)
  }

  const supplierIds = Array.from(supplierSet)
  const skuIds = Array.from(skuSet)

  if (!supplierIds.length && !skuIds.length) return null
  const filters: ActiveSimulationFilters = {}
  if (supplierIds.length) filters.supplierIds = supplierIds
  if (skuIds.length) filters.skuIds = skuIds
  return filters
}

/**
 * Baut einen Deep-Link in den Workspace (Simulation) inklusive Filter- und Servicelevel-Parametern.
 */
export function buildWhatIfUrl(filters?: ActiveSimulationFilters | null, opts?: { serviceLevel?: number | null }): string {
  const params = new URLSearchParams()
  if (filters?.supplierIds?.length) {
    params.set('sup', filters.supplierIds.join(','))
  }
  if (filters?.skuIds?.length) {
    params.set('sku', filters.skuIds.join(','))
  }
  if (opts?.serviceLevel != null && Number.isFinite(opts.serviceLevel)) {
    const normalized = opts.serviceLevel > 1 ? opts.serviceLevel / 100 : opts.serviceLevel
    params.set('sl', Number(normalized).toFixed(4).replace(/\.?0+$/, ''))
  }
  const query = params.toString()
  return query ? `/workspace?${query}` : '/workspace'
}
