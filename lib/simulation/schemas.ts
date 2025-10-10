export type SimulationFilters = {
  supplierIds?: string[]
  skuIds?: string[]
}

export type SimulationInput = {
  serviceLevel: number
  demand: number
  leadTime: number
  holdingCost: number
  stock: number
  filters?: SimulationFilters
}

export type SimulationResult = {
  fillRate: number
  expectedBackorders: number
  inventoryValue: number
  safetyStock: number
  reorderPoint: number
  carryingCostAnnual: number
  series: { x: string; y: number }[]
}

type ParseSuccess<T> = { success: true; data: T }
type ParseFailure = { success: false; error: string; details?: Record<string, string> }

function ensureFiniteNumber(value: unknown, fallback: number, min = -Infinity, max = Infinity) {
  const num = typeof value === 'number' && Number.isFinite(value) ? value : fallback
  return Math.min(max, Math.max(min, num))
}

function makeFailure(field: string, message: string): ParseFailure {
  return { success: false, error: 'Validation failed', details: { [field]: message } }
}

export const SimulationInputSchema = {
  safeParse(raw: any): ParseSuccess<SimulationInput> | ParseFailure {
    if (raw == null || typeof raw !== 'object') {
      return { success: false, error: 'Invalid payload' }
    }

    const serviceLevel = ensureFiniteNumber(raw.service_level ?? raw.serviceLevel, 0.95, 0, 0.999)
    const demand = ensureFiniteNumber(raw.demand, 120, 0)
    const leadTime = ensureFiniteNumber(raw.lead_time ?? raw.leadTime, 14, 0)
    const holdingCost = ensureFiniteNumber(raw.holding_cost ?? raw.holdingCost, 1.25, 0)
    const stock = ensureFiniteNumber(raw.stock, 200, 0)
    const filters = raw.filters && typeof raw.filters === 'object' ? {
      supplierIds: Array.isArray(raw.filters.supplierIds) ? raw.filters.supplierIds.filter((s: any) => typeof s === 'string') : undefined,
      skuIds: Array.isArray(raw.filters.skuIds) ? raw.filters.skuIds.filter((s: any) => typeof s === 'string') : undefined,
    } : undefined

    if (Number.isNaN(serviceLevel)) return makeFailure('serviceLevel', 'Must be a number between 0 and 0.999')
    if (Number.isNaN(demand)) return makeFailure('demand', 'Must be a non-negative number')
    if (Number.isNaN(leadTime)) return makeFailure('leadTime', 'Must be a non-negative number')
    if (Number.isNaN(holdingCost)) return makeFailure('holdingCost', 'Must be a non-negative number')
    if (Number.isNaN(stock)) return makeFailure('stock', 'Must be a non-negative number')

    return {
      success: true,
      data: { serviceLevel, demand, leadTime, holdingCost, stock, filters },
    }
  },
}

export const SimulationResultSchema = {
  safeParse(raw: any): ParseSuccess<SimulationResult> | ParseFailure {
    if (raw == null || typeof raw !== 'object') {
      return { success: false, error: 'Invalid simulation result' }
    }

    const fillRate = ensureFiniteNumber(raw.fillRate, 0, 0, 100)
    const expectedBackorders = ensureFiniteNumber(raw.expectedBackorders, 0, 0)
    const inventoryValue = ensureFiniteNumber(raw.inventoryValue, 0, 0)
    const safetyStock = ensureFiniteNumber(raw.safetyStock, 0, 0)
    const reorderPoint = ensureFiniteNumber(raw.reorderPoint, 0, 0)
    const seriesRaw = Array.isArray(raw.series) ? raw.series : []
    const series = seriesRaw
      .map((point: any) => ({
        x: typeof point?.x === 'string' ? point.x : String(point?.x ?? ''),
        y: ensureFiniteNumber(point?.y, 0),
      }))
      .filter((point: { y: number }) => Number.isFinite(point.y))

    const carryingCostAnnual = ensureFiniteNumber(raw.carryingCostAnnual, 0, 0)

    return {
      success: true,
      data: {
        fillRate,
        expectedBackorders,
        inventoryValue,
        safetyStock,
        reorderPoint,
        carryingCostAnnual,
        series,
      },
    }
  },
}
