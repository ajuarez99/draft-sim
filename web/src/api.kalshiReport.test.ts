import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getKalshiReport } from './api'

/** The report route answers 202 + progress while a background job runs, 200 + the report when done. */
const running = (done: number) =>
  new Response(JSON.stringify({ status: 'running', marketsDone: done, marketsTotal: 40, startedAt: '2026-12-02T15:50:00Z' }), {
    status: 202,
    headers: { 'Content-Type': 'application/json' },
  })

let fetchMock: ReturnType<typeof vi.fn>

beforeEach(() => {
  vi.useFakeTimers()
  fetchMock = vi.fn()
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('getKalshiReport', () => {
  it('polls through 202s, reports progress, and returns the 200 body', async () => {
    fetchMock
      .mockResolvedValueOnce(running(0))
      .mockResolvedValueOnce(running(23))
      .mockResolvedValueOnce(new Response('{"rows":[]}', { status: 200, headers: { 'Content-Type': 'application/json' } }))
    const seen: number[] = []
    const p = getKalshiReport('tok', 5, 0.03, 30, false, (x) => seen.push(x.marketsDone))
    await vi.advanceTimersByTimeAsync(5000)
    await expect(p).resolves.toEqual({ rows: [] })
    expect(seen).toEqual([0, 23])
    expect(fetchMock).toHaveBeenCalledTimes(3)
  })

  it('stops polling when the signal aborts', async () => {
    fetchMock.mockImplementation(() => Promise.resolve(running(1)))
    const ctl = new AbortController()
    const p = getKalshiReport('tok', 5, 0.03, 30, false, undefined, ctl.signal)
    const settled = expect(p).rejects.toMatchObject({ name: 'AbortError' })
    await vi.advanceTimersByTimeAsync(100)
    ctl.abort()
    await settled
    const calls = fetchMock.mock.calls.length
    await vi.advanceTimersByTimeAsync(10000)
    expect(fetchMock.mock.calls.length).toBe(calls)
  })
})
