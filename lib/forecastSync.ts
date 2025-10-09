// lib/forecastSync.ts
export type FcstMethod = 'ma' | 'hw' | 'autoets' | 'autosarima' | 'tsb'
export type ForecastConfig = {
  method: FcstMethod
  params?: { maWindow?: number; alpha?: number; beta?: number; gamma?: number; season?: number }
  aggregation?: 'daily'|'weekly'|'monthly'
  horizonDays?: number
  timestamp?: number
}

const KEY = 'cp.forecast.config'
const EVT = 'cp:forecast:config:changed' // bereits von EOQ-Page genutzt

export function readForecastConfig(): ForecastConfig | null {
  try {
    const raw = localStorage.getItem(KEY)
    return raw ? JSON.parse(raw) as ForecastConfig : null
  } catch { return null }
}

export function writeForecastConfig(cfg: ForecastConfig) {
  try {
    // immer mit aktuellem timestamp versehen (UI zeigt "Stand:")
    const withTs = { timestamp: Date.now(), ...cfg }
    localStorage.setItem(KEY, JSON.stringify(withTs))
    window.dispatchEvent(new Event(EVT))
  } catch {}
}

export function onForecastConfigChanged(handler: (cfg: ForecastConfig | null) => void) {
  const load = () => handler(readForecastConfig())
  const onEvt = () => load()
  const onStorage = (e: StorageEvent) => { if (e.key === KEY) load() }

  window.addEventListener(EVT, onEvt as any)
  window.addEventListener('storage', onStorage)
  // Initial laden
  load()

  return () => {
    window.removeEventListener(EVT, onEvt as any)
    window.removeEventListener('storage', onStorage)
  }
}

type RecalculateOpts = {
  delayMs?: number
  simulateError?: boolean
  onBusyChange?: (busy: boolean) => void
  signal?: AbortSignal
}

export async function recalculateForecast(opts: RecalculateOpts = {}): Promise<{ ok: boolean }> {
  const { delayMs = 450, simulateError = false, onBusyChange, signal } = opts
  onBusyChange?.(true)

  const wait = new Promise<void>((resolve, reject) => {
    if (delayMs <= 0) {
      if (simulateError) reject(new Error('Recalculate failed'))
      else resolve()
      return
    }
    const timer = setTimeout(() => {
      if (simulateError) reject(new Error('Recalculate failed'))
      else resolve()
    }, delayMs)

    if (signal) {
      const onAbort = () => {
        clearTimeout(timer)
        const abortError = new Error('Recalculate aborted') as Error & { name: string }
        abortError.name = 'AbortError'
        reject(abortError)
      }
      if (signal.aborted) {
        onAbort()
        return
      }
      signal.addEventListener('abort', onAbort, { once: true })
    }
  })

  try {
    await wait
    onBusyChange?.(false)
    return { ok: true }
  } catch (error) {
    onBusyChange?.(false)
    throw error
  }
}
