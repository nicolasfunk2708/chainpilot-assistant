import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'

const STORAGE_KEY = 'cp:sharedParams'

async function loadModule() {
  return await import('./sharedParams')
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.resetModules()
  if (typeof window !== 'undefined' && window.localStorage) {
    window.localStorage.clear()
  }
})

afterEach(() => {
  vi.useRealTimers()
})

describe('sharedParams', () => {
  it('idempotent write triggers change only on value differences', async () => {
    const { writeSharedParams, subscribeSharedParams } = await loadModule()
    let calls = 0
    const unsubscribe = subscribeSharedParams(() => {
      calls += 1
    })
    writeSharedParams({ supplier: 'Acme' }, { debounceMs: 0 })
    vi.runAllTimers()
    expect(calls).toBe(1)

    writeSharedParams({ supplier: 'Acme' }, { debounceMs: 0 })
    vi.runAllTimers()
    expect(calls).toBe(1)
    unsubscribe()
  })

  it('merges debounced writes into a single update', async () => {
    const { writeSharedParams, subscribeSharedParams } = await loadModule()
    const records: any[] = []
    subscribeSharedParams((next) => {
      records.push(next)
    })

    writeSharedParams({ topN: 20 }, { debounceMs: 50 })
    writeSharedParams({ coverageDays: 60 }, { debounceMs: 50 })
    vi.advanceTimersByTime(60)

    expect(records).toHaveLength(1)
    expect(records[0].topN).toBe(20)
    expect(records[0].coverageDays).toBe(60)
  })

  it('unsubscribe prevents further notifications', async () => {
    const { writeSharedParams, subscribeSharedParams } = await loadModule()
    let calls = 0
    const unsubscribe = subscribeSharedParams(() => {
      calls += 1
    })
    unsubscribe()
    writeSharedParams({ supplier: 'Contoso' }, { debounceMs: 0 })
    vi.runAllTimers()
    expect(calls).toBe(0)
  })

  it('loads persisted state from localStorage on first read', async () => {
    if (typeof window === 'undefined' || !window.localStorage) {
      expect(true).toBe(true)
      return
    }
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ supplier: 'Stored', serviceLevel: 0.9 }))
    vi.resetModules()
    const { readSharedParams } = await loadModule()
    const shared = readSharedParams()
    expect(shared.supplier).toBe('Stored')
    expect(shared.serviceLevel).toBe(0.9)
  })
})

