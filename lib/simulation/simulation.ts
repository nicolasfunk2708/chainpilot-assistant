export type SimulationInput = {
  serviceLevel: number
  demandMeanPerDay: number
  demandStdPerDay: number
  leadTimeDays: number
  unitCost: number
  holdingCostRate: number
  availableStock: number
  moq?: number
}

export type SimulationSeriesPoint = { x: string; y: number }

export type SimulationResult = {
  fillRate: number
  expectedBackorders: number
  safetyStock: number
  reorderPoint: number
  inventoryValue: number
  carryingCostAnnual: number
  moqApplied?: boolean
  excessStock?: number
  series: SimulationSeriesPoint[]
}

function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value))
}

function invNormApprox(p: number) {
  const clamped = clamp(p, 1e-6, 1 - 1e-6)
  const a = [-39.69683028665376, 220.9460984245205, -275.9285104469687, 138.3577518672690, -30.66479806614716, 2.506628277459239]
  const b = [-54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972, -13.28068155288572]
  const c = [-0.007784894002430293, -0.3223964580411365, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783]
  const d = [0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416]
  const pLow = 0.02425
  const pHigh = 1 - pLow

  if (clamped < pLow) {
    const q = Math.sqrt(-2 * Math.log(clamped))
    return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
      ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1)
  }
  if (clamped > pHigh) {
    const q = Math.sqrt(-2 * Math.log(1 - clamped))
    return -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
      ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1)
  }
  const q = clamped - 0.5
  const r = q * q
  return (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q /
    (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1)
}

function normalPdf(x: number) {
  return Math.exp(-0.5 * x * x) / Math.sqrt(2 * Math.PI)
}

function erfApprox(x: number) {
  const sign = x < 0 ? -1 : 1
  const absX = Math.abs(x)
  const a = 0.147
  const part = 1 - Math.exp(-absX * absX * (4 / Math.PI + a * absX * absX) / (1 + a * absX * absX))
  return sign * Math.sqrt(part)
}

function normalCdf(x: number) {
  return 0.5 * (1 + erfApprox(x / Math.SQRT2))
}

function buildSeries({ reorderPoint, safetyStock, expectedBackorders }: { reorderPoint: number; safetyStock: number; expectedBackorders: number }): SimulationSeriesPoint[] {
  return [
    { x: 'ROP', y: reorderPoint },
    { x: 'SS', y: safetyStock },
    { x: 'EBO', y: expectedBackorders },
  ]
}

export function simulateInventory(input: SimulationInput): SimulationResult {
  const serviceLevel = clamp(Number.isFinite(input.serviceLevel) ? input.serviceLevel : 0.95, 1e-4, 0.999)
  const demandMeanPerDay = Math.max(0, Number(input.demandMeanPerDay) || 0)
  const demandStdPerDay = Math.max(0, Number(input.demandStdPerDay) || 0)
  const leadTimeDays = Math.max(0, Number(input.leadTimeDays) || 0)
  const unitCost = Math.max(0, Number(input.unitCost) || 0)
  const holdingCostRateRaw = Number(input.holdingCostRate)
  const holdingCostRate = holdingCostRateRaw > 1 ? holdingCostRateRaw / 100 : clamp(holdingCostRateRaw || 0, 0, 1)
  const availableStock = Math.max(0, Number(input.availableStock) || 0)
  const moq = input.moq != null ? Math.max(0, Number(input.moq) || 0) : undefined

  const z = invNormApprox(serviceLevel)
  const sigmaL = Math.sqrt(Math.max(leadTimeDays, 0)) * demandStdPerDay
  const safetyStock = sigmaL > 0 ? z * sigmaL : 0
  let reorderPoint = demandMeanPerDay * leadTimeDays + safetyStock

  const phiZ = normalPdf(z)
  const PhiZ = normalCdf(z)
  const expectedBackorders = sigmaL > 0
    ? Math.max(0, sigmaL * phiZ - z * sigmaL * (1 - PhiZ))
    : 0

  const demandDuringLead = demandMeanPerDay * leadTimeDays
  const fillRate = demandDuringLead > 0
    ? clamp(1 - expectedBackorders / demandDuringLead, 0, 1)
    : 0

  let moqApplied = false
  let excessStock: number | undefined
  if (typeof moq === 'number' && moq > 0 && reorderPoint < moq) {
    excessStock = moq - reorderPoint
    reorderPoint = moq
    moqApplied = true
  }

  const inventoryValue = (availableStock + safetyStock) * unitCost
  const carryingCostAnnual = inventoryValue * holdingCostRate

  return {
    fillRate,
    expectedBackorders,
    safetyStock,
    reorderPoint,
    inventoryValue,
    carryingCostAnnual,
    moqApplied: moqApplied || undefined,
    excessStock,
    series: buildSeries({ reorderPoint, safetyStock, expectedBackorders }),
  }
}
