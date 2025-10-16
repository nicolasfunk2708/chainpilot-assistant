export type SimulationAdjustments = {
  absoluteServiceLevel?: number
  deltaServiceLevel?: number
  absoluteLeadTime?: number
  deltaLeadTime?: number
}

const clampServiceLevel = (value: number) => Math.max(0.5, Math.min(0.999, value))

const percentToFraction = (value: number) => (value > 1 ? value / 100 : value)

export function parseSimulationAdjustments(text: string): SimulationAdjustments {
  const adjustments: SimulationAdjustments = {}
  if (!text) return adjustments

  const lower = text.toLowerCase()

  const absoluteSL = text.match(/service\s*level[^0-9]*(?:auf|=|zu)\s*(\d{1,3}(?:[.,]\d+)?)/i)
  if (absoluteSL) {
    const value = Number(absoluteSL[1].replace(',', '.'))
    if (Number.isFinite(value)) adjustments.absoluteServiceLevel = clampServiceLevel(percentToFraction(value))
  }

  const relativeSL = text.match(/service\s*level[^.]*?um\s*(\d{1,3}(?:[.,]\d+)?)\s*%/i)
  if (relativeSL) {
    const raw = Number(relativeSL[1].replace(',', '.'))
    if (Number.isFinite(raw)) {
      const decrease = /(reduz|senk|verring|lower|decrease|down)/i.test(lower)
      const increase = /(erhöh|steig|increase|raise|up)/i.test(lower)
      const delta = raw / 100
      adjustments.deltaServiceLevel = decrease ? -delta : increase ? delta : delta
    }
  }

  const absoluteLT = text.match(/(lead\s*time|lieferzeit)[^0-9]*(?:auf|=|zu)\s*(\d{1,3}(?:[.,]\d+)?)/i)
  if (absoluteLT) {
    const value = Number(absoluteLT[2].replace(',', '.'))
    if (Number.isFinite(value)) adjustments.absoluteLeadTime = Math.max(0, value)
  }

  const relativeLT = text.match(/(lead\s*time|lieferzeit)[^.]*?um\s*(\d{1,3}(?:[.,]\d+)?)\s*(tage|days?)/i)
  if (relativeLT) {
    const raw = Number(relativeLT[2].replace(',', '.'))
    if (Number.isFinite(raw)) {
      const decrease = /(reduz|senk|verkürz|shorten|decrease|down)/i.test(lower)
      const increase = /(erhöh|verläng|increase|raise|up)/i.test(lower)
      adjustments.deltaLeadTime = decrease ? -raw : increase ? raw : raw
    }
  }

  return adjustments
}
