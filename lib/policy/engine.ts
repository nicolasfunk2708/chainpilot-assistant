/**
 * Policy engine – normalizes stock policies and provides short explanations.
 */

export type Policy = {
  safetyStrategy: 'coverage' | 'leadtime_factor' | 'fixed'
  coverageDays?: number
  ltFactor?: number
  serviceLevel?: number
}

const DEFAULT_POLICY: Required<Policy> = {
  safetyStrategy: 'coverage',
  coverageDays: 21,
  ltFactor: 1,
  serviceLevel: 0.95,
}

function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value))
}

function round(value: number, digits: number) {
  const factor = 10 ** digits
  return Math.round(value * factor) / factor
}

/**
 * Normalizes a (potentially partial) policy definition and fills defaults.
 */
export function normalizePolicy(policy?: Partial<Policy>): Policy {
  const base = { ...DEFAULT_POLICY, ...policy }
  const normalized: Policy = {
    safetyStrategy: base.safetyStrategy,
    coverageDays: undefined,
    ltFactor: undefined,
    serviceLevel: undefined,
  }

  if (normalized.safetyStrategy === 'coverage') {
    normalized.coverageDays = round(clamp(base.coverageDays ?? DEFAULT_POLICY.coverageDays, 3, 180), 1)
    normalized.serviceLevel = clamp(base.serviceLevel ?? DEFAULT_POLICY.serviceLevel, 0.5, 0.995)
  } else if (normalized.safetyStrategy === 'leadtime_factor') {
    normalized.ltFactor = round(clamp(base.ltFactor ?? DEFAULT_POLICY.ltFactor, 0.1, 5), 2)
    normalized.serviceLevel = clamp(base.serviceLevel ?? DEFAULT_POLICY.serviceLevel, 0.5, 0.995)
  } else {
    normalized.serviceLevel = clamp(base.serviceLevel ?? DEFAULT_POLICY.serviceLevel, 0.5, 0.995)
    normalized.coverageDays = round(DEFAULT_POLICY.coverageDays, 1)
  }

  return normalized
}

/**
 * Returns a concise textual explanation for a normalized policy.
 */
export function explainPolicy(policy: Policy): string {
  const p = normalizePolicy(policy)
  if (p.safetyStrategy === 'coverage') {
    return `Sicherheitsbestand deckt ~${p.coverageDays?.toFixed(1)} Tage ab; Service-Level ${Math.round((p.serviceLevel ?? DEFAULT_POLICY.serviceLevel) * 100)} %.`
  }
  if (p.safetyStrategy === 'leadtime_factor') {
    return `Sicherheitsbestand entspricht ${p.ltFactor?.toFixed(2)}× Lieferzeitbedarf bei Service-Level ${Math.round((p.serviceLevel ?? DEFAULT_POLICY.serviceLevel) * 100)} %.`
  }
  return `Sicherheitsbestand nutzt Service-Level ${Math.round((p.serviceLevel ?? DEFAULT_POLICY.serviceLevel) * 100)} % mit Basis-Coverage ${p.coverageDays?.toFixed(1)} Tagen.`
}
