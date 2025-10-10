import { simulateInventory, type SimulationParams } from '@/lib/inventory/core'

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value))

function randomNormal(mu: number, sigma: number) {
  if (sigma <= 0) return mu
  const u1 = Math.random()
  const u2 = Math.random()
  const z0 = Math.sqrt(-2 * Math.log(clamp(u1, 1e-9, 1))) * Math.cos(2 * Math.PI * u2)
  return Math.max(0, mu + z0 * sigma)
}

function buildRandomParams(base: SimulationParams): SimulationParams {
  const horizon = Math.max(1, Math.round(base.horizonDays ?? 90))
  const demandSeries = Array.from({ length: horizon }, () => ({
    demand: randomNormal(base.demandMeanPerDay, base.demandStdPerDay ?? 0),
  }))
  return {
    ...base,
    demandSeries,
  }
}

function percentile(values: number[], p: number) {
  if (!values.length) return 0
  const sorted = [...values].sort((a, b) => a - b)
  const index = clamp((sorted.length - 1) * p, 0, sorted.length - 1)
  const lo = Math.floor(index)
  const hi = Math.ceil(index)
  if (lo === hi) return sorted[lo]
  const weight = index - lo
  return sorted[lo] * (1 - weight) + sorted[hi] * weight
}

export function runMonteCarlo(params: SimulationParams, trials = 250) {
  const fillRates: number[] = []
  const capital: number[] = []
  const stockoutDays: number[] = []

  for (let i = 0; i < trials; i += 1) {
    const trialParams = buildRandomParams(params)
    const result = simulateInventory(trialParams)
    fillRates.push(result.kpis.fillRate)
    capital.push(result.kpis.capitalTiedAvg)
    stockoutDays.push(result.kpis.stockouts)
  }

  return {
    trials,
    fillRateMean: fillRates.reduce((sum, v) => sum + v, 0) / Math.max(fillRates.length, 1),
    fillRateP05: percentile(fillRates, 0.05),
    fillRateP95: percentile(fillRates, 0.95),
    capitalMean: capital.reduce((sum, v) => sum + v, 0) / Math.max(capital.length, 1),
    capitalP95: percentile(capital, 0.95),
    stockoutProbability: stockoutDays.filter((v) => v > 0).length / Math.max(stockoutDays.length, 1),
  }
}
