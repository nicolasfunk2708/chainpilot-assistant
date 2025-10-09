// fix: central helper for shared global parameters across pages
const STORAGE_KEY = 'cp.shared.params'

export type SharedParams = {
  serviceLevelPct?: number
  supplier?: string | null
  abcFilter?: 'A' | 'B' | 'C' | null
  topN?: number | null
}

const fallback: SharedParams = {}

export function readSharedParams(): SharedParams {
  if (typeof window === 'undefined') return fallback
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) return fallback
    const parsed = JSON.parse(raw) as SharedParams
    return { ...parsed }
  } catch (error) {
    console.warn('[sharedParams] read failed:', error)
    return fallback
  }
}

export function writeSharedParams(patch: Partial<SharedParams>): SharedParams {
  if (typeof window === 'undefined') return { ...fallback, ...patch }
  const current = readSharedParams()
  const next: SharedParams = { ...current, ...patch }
  Object.keys(next).forEach((key) => {
    const typedKey = key as keyof SharedParams
    if (next[typedKey] === undefined) {
      delete next[typedKey]
    }
  })
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
    window.dispatchEvent(new CustomEvent('cp:sharedParams:changed', { detail: next }))
  } catch (error) {
    console.warn('[sharedParams] write failed:', error)
  }
  return next
}

export function subscribeSharedParams(handler: (params: SharedParams) => void) {
  if (typeof window === 'undefined') return () => {}
  const onEvent = (event: Event) => {
    const detail = (event as CustomEvent).detail as SharedParams | undefined
    handler(detail ?? readSharedParams())
  }
  const onStorage = (event: StorageEvent) => {
    if (event.key === STORAGE_KEY) handler(readSharedParams())
  }
  window.addEventListener('cp:sharedParams:changed', onEvent as EventListener)
  window.addEventListener('storage', onStorage)
  return () => {
    window.removeEventListener('cp:sharedParams:changed', onEvent as EventListener)
    window.removeEventListener('storage', onStorage)
  }
}

