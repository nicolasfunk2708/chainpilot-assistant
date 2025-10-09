import { describe, it, expect, vi, afterEach } from 'vitest'
import { writeSharedParams, subscribeSharedParams } from '../sharedParams'
import { recalculateForecast } from '../forecastSync'
import { buildForecastCsv } from '../export'

describe('forecast enhancements', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('coverage toggle idempotent', () => {
    vi.useFakeTimers()
    let calls = 0
    const unsubscribe = subscribeSharedParams(() => { calls += 1 })
    writeSharedParams({ coverageDays: 60 }, { debounceMs: 0 })
    vi.runAllTimers()
    expect(calls).toBe(1)
    writeSharedParams({ coverageDays: 60 }, { debounceMs: 0 })
    vi.runAllTimers()
    expect(calls).toBe(1)
    unsubscribe()
  })

  it('recalculateForecast toggles busy state and reports errors', async () => {
    const busyStates: boolean[] = []
    await expect(recalculateForecast({ delayMs: 0, onBusyChange: (busy) => busyStates.push(busy) })).resolves.toEqual({ ok: true })
    expect(busyStates).toEqual([true, false])

    const errorStates: boolean[] = []
    await expect(recalculateForecast({
      delayMs: 0,
      simulateError: true,
      onBusyChange: (busy) => errorStates.push(busy),
    })).rejects.toThrow('Recalculate failed')
    expect(errorStates).toEqual([true, false])
  })

  it('buildForecastCsv generates data rows with metadata', () => {
    const timestamp = Date.UTC(2025, 0, 1, 10, 0, 0)
    const csv = buildForecastCsv({
      rows: [
        { date: '2025-01-01', actual: 10, forecast: 12, bandLow: 8, bandHigh: 14 },
      ],
      metadata: { supplier: 'Acme', serviceLevel: 0.95, coverageDays: 60, topN: 20, timestamp },
    })
    expect(csv).toContain('# supplier,Acme')
    expect(csv).toContain('# serviceLevel,0.95')
    expect(csv).toContain('# coverageDays,60')
    expect(csv).toContain('date,actual,forecast,bandLow,bandHigh')
    expect(csv).toContain('2025-01-01,10,12,8,14')
  })
})

