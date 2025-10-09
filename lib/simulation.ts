export type SimulationInput = {
  serviceLevel: number
  demand: number
  leadTime: number
  holdingCost: number
  stock: number
}

export type SimulationOutput = {
  fillRate: number
  expectedBackorders: number
  inventoryValue: number
  safetyStock: number
  reorderPoint: number
}

const DEFAULT_INPUT: SimulationInput = {
  serviceLevel: 0.95,
  demand: 120,
  leadTime: 14,
  holdingCost: 1.25,
  stock: 200,
}

function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value))
}

export function computeSimulation(input: Partial<SimulationInput>): SimulationOutput {
  const merged: SimulationInput = {
    serviceLevel: typeof input.serviceLevel === 'number' ? input.serviceLevel : DEFAULT_INPUT.serviceLevel,
    demand: typeof input.demand === 'number' ? input.demand : DEFAULT_INPUT.demand,
    leadTime: typeof input.leadTime === 'number' ? input.leadTime : DEFAULT_INPUT.leadTime,
    holdingCost: typeof input.holdingCost === 'number' ? input.holdingCost : DEFAULT_INPUT.holdingCost,
    stock: typeof input.stock === 'number' ? input.stock : DEFAULT_INPUT.stock,
  }

  const serviceLevel = clamp(merged.serviceLevel, 0, 0.999)
  const demand = Math.max(0, merged.demand)
  const leadTime = Math.max(0, merged.leadTime)
  const holdingCost = Math.max(0, merged.holdingCost)
  const stock = Math.max(0, merged.stock)

  const sigmaDemand = Math.sqrt(Math.max(demand, 1))
  const z = inverseErfApprox(serviceLevel)
  const safetyStock = clamp(z * sigmaDemand * Math.sqrt(Math.max(leadTime, 1)), 0, Number.MAX_SAFE_INTEGER)
  const reorderPoint = demand * leadTime + safetyStock
  const fillRate = clamp(serviceLevel * 100, 0, 100)
  const expectedBackorders = Math.max(0, (demand * leadTime - stock) * (1 - serviceLevel))
  const inventoryValue = stock * holdingCost

  return {
    fillRate,
    expectedBackorders,
    inventoryValue,
    safetyStock,
    reorderPoint,
  }
}

function inverseErfApprox(probability: number) {
  const clampProb = clamp(probability, 1e-6, 0.999999)
  const a = 0.147
  const ln = Math.log(1 - clampProb * clampProb)
  const inner = (2 / (Math.PI * a)) + ln / 2
  const term = Math.sqrt(Math.max(0, inner * inner - ln / a)) - inner
  return Math.sqrt(term)
}

