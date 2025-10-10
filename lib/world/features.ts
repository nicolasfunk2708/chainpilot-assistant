import type { WorldSignal } from '@/lib/world/index'

export type WorldFeatureVector = {
  promoFlag: number
  holidayFlag: number
  weatherIndex: number
  portIndex: number
  strikeFlag: number
}

export function buildFeatureVector(signals: WorldSignal[]): WorldFeatureVector {
  const vector: WorldFeatureVector = {
    promoFlag: 0,
    holidayFlag: 0,
    weatherIndex: 0,
    portIndex: 0,
    strikeFlag: 0,
  }

  for (const signal of signals) {
    const magnitude = signal.magnitude ?? 0
    if (signal.kind === 'promo') vector.promoFlag = Math.max(vector.promoFlag, magnitude || 1)
    if (signal.kind === 'holiday') vector.holidayFlag = 1
    if (signal.kind === 'weather') vector.weatherIndex = Math.max(vector.weatherIndex, magnitude)
    if (signal.kind === 'port') vector.portIndex = Math.max(vector.portIndex, magnitude)
    if (signal.kind === 'strike') vector.strikeFlag = 1
  }

  return vector
}
