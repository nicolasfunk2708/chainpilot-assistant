export type SharedParams = {
  supplier?: string | null
  serviceLevel?: number | null
  topN?: number | null
  coverageDays?: 30 | 60 | 90 | null
  [key: string]: unknown
}

type Subscriber = (next: SharedParams, prev: SharedParams) => void

const STORAGE_KEY = 'cp:sharedParams'
const CHANGE_EVENT = 'cp:sharedParams:change'
const DEFAULT_DEBOUNCE_MS = 300

let currentState: SharedParams = Object.freeze({})
let pendingPatch: Partial<SharedParams> | null = null
let debounceTimer: ReturnType<typeof setTimeout> | null = null
const subscribers = new Set<Subscriber>()

const hasWindow = typeof window !== 'undefined'

function cloneState(state: SharedParams): SharedParams {
  return { ...state }
}

function isPrimitiveEqual(a: unknown, b: unknown): boolean {
  if (Number.isNaN(a) && Number.isNaN(b)) return true
  return Object.is(a, b)
}

function sanitizeSnapshot(raw: unknown): SharedParams {
  if (!raw || typeof raw !== 'object') return {}
  const snapshot: SharedParams = {}
  const record = raw as Record<string, unknown>

  if (typeof record.supplier === 'string' || record.supplier === null) {
    snapshot.supplier = record.supplier ?? null
  }

  if (typeof record.serviceLevel === 'number') {
    snapshot.serviceLevel = record.serviceLevel
  } else if (record.serviceLevel === null) {
    snapshot.serviceLevel = null
  }
  if (typeof record.serviceLevelPct === 'number' && snapshot.serviceLevel === undefined) {
    snapshot.serviceLevel = record.serviceLevelPct / 100
  } else if (record.serviceLevelPct === null && snapshot.serviceLevel === undefined) {
    snapshot.serviceLevel = null
  }

  if (typeof record.topN === 'number') {
    snapshot.topN = record.topN
  } else if (record.topN === null) {
    snapshot.topN = null
  }

  if (record.coverageDays === 30 || record.coverageDays === 60 || record.coverageDays === 90) {
    snapshot.coverageDays = record.coverageDays
  } else if (record.coverageDays === null) {
    snapshot.coverageDays = null
  }

  for (const [key, value] of Object.entries(record)) {
    if (key in snapshot) continue
    if (key === 'serviceLevelPct') continue
    snapshot[key] = value
  }

  return snapshot
}

function dispatchChange(next: SharedParams, prev: SharedParams) {
  if (!hasWindow) return
  try {
    window.dispatchEvent(new CustomEvent(CHANGE_EVENT, { detail: { next, prev } }))
  } catch (error) {
    console.warn('[sharedParams] dispatch failed:', error)
  }
}

function loadInitialState(): SharedParams {
  if (!hasWindow) return {}
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) return {}
    return sanitizeSnapshot(JSON.parse(raw))
  } catch (error) {
    console.warn('[sharedParams] load failed:', error)
    return {}
  }
}

function persistState(state: SharedParams) {
  if (!hasWindow) return
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state))
  } catch (error) {
    console.warn('[sharedParams] persist failed:', error)
  }
}

function applyPatch(patch: Partial<SharedParams>) {
  if (!patch || Object.keys(patch).length === 0) return

  const nextState: SharedParams = { ...currentState }
  let changed = false

  for (const [key, value] of Object.entries(patch)) {
    const prevValue = nextState[key]
    if (value === undefined) {
      if (key in nextState) {
        delete nextState[key]
        changed = true
      }
      continue
    }
    if (!isPrimitiveEqual(prevValue, value)) {
      nextState[key] = value
      changed = true
    }
  }

  if (!changed) return

  const prevState = currentState
  currentState = Object.freeze({ ...nextState })

  persistState(currentState)

  for (const subscriber of subscribers) {
    try {
      subscriber(cloneState(currentState), cloneState(prevState))
    } catch (error) {
      console.warn('[sharedParams] subscriber failed:', error)
    }
  }

  dispatchChange(cloneState(currentState), cloneState(prevState))
}

function scheduleFlush(delay: number) {
  if (!hasWindow || delay <= 0) {
    const patch = pendingPatch
    pendingPatch = null
    if (patch) applyPatch(patch)
    return
  }

  if (debounceTimer) clearTimeout(debounceTimer)
  debounceTimer = setTimeout(() => {
    debounceTimer = null
    const patch = pendingPatch
    pendingPatch = null
    if (patch) applyPatch(patch)
  }, delay)
}

currentState = Object.freeze(loadInitialState())

if (hasWindow) {
  window.addEventListener('storage', (event: StorageEvent) => {
    if (event.key !== STORAGE_KEY) return
    const next = event.newValue ? sanitizeSnapshot(JSON.parse(event.newValue)) : {}
    const removalPatch: Partial<SharedParams> = {}
    for (const key of Object.keys(currentState)) {
      if (!(key in next)) {
        removalPatch[key] = undefined
      }
    }
    applyPatch({ ...next, ...removalPatch })
  })
}

export function readSharedParams(): SharedParams {
  return cloneState(currentState)
}

export function writeSharedParams(
  patch: Partial<SharedParams>,
  opts?: { debounceMs?: number }
): void {
  if (!patch || Object.keys(patch).length === 0) return
  const delay = typeof opts?.debounceMs === 'number' ? opts.debounceMs : DEFAULT_DEBOUNCE_MS
  if (!pendingPatch) {
    pendingPatch = { ...patch }
  } else {
    pendingPatch = { ...pendingPatch, ...patch }
  }
  scheduleFlush(delay)
}

export function subscribeSharedParams(
  cb: (next: SharedParams, prev: SharedParams) => void
): () => void {
  if (typeof cb !== 'function') {
    throw new TypeError('subscribeSharedParams expects a function callback')
  }
  subscribers.add(cb)
  return () => {
    subscribers.delete(cb)
  }
}
