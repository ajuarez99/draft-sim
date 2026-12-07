import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import type { KalshiDetectorStatus, KalshiStatus } from '../api'
import { DetectorAlert } from './AdminKalshi'

const NOW = Date.parse('2026-12-07T20:00:00Z')

function status(d: Partial<KalshiDetectorStatus>): KalshiStatus {
  return {
    detector: {
      running: true,
      lastOkAt: '2026-12-03T23:00:00Z',
      lastError: 'ESPN answered 403 for /scoreboard?dates=20261207',
      failingSince: null,
      failedChecks: 0,
      ...d,
    },
  } as unknown as KalshiStatus
}

describe('DetectorAlert', () => {
  it('shouts when the detector has failed for days', () => {
    render(<DetectorAlert status={status({ failingSince: '2026-12-03T23:00:10Z', failedChecks: 34_000 })} nowMs={NOW} />)
    const alert = screen.getByRole('alert')
    expect(alert.textContent).toContain('has not worked for 4 days')
    expect(alert.textContent).toContain('ESPN answered 403')
    expect(alert.textContent).toContain('34000 failed checks')
  })

  it('stays quiet for a blip, while working, and while paused', () => {
    const { container, rerender } = render(
      <DetectorAlert status={status({ failingSince: '2026-12-07T19:59:00Z', failedChecks: 6 })} nowMs={NOW} />,
    )
    expect(container.textContent).toBe('')
    rerender(<DetectorAlert status={status({ failingSince: null })} nowMs={NOW} />)
    expect(container.textContent).toBe('')
    rerender(<DetectorAlert status={status({ running: false, failingSince: '2026-12-03T23:00:10Z' })} nowMs={NOW} />)
    expect(container.textContent).toBe('')
  })
})
