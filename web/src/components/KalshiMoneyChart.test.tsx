import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import KalshiMoneyChart, { axisMoney, clockTicks, signedMoney } from './KalshiMoneyChart'

const T0 = Date.parse('2026-12-01T01:00:00Z') // 8:00 PM ET
const points = [
  { t: T0, v: -2 },
  { t: T0 + 30 * 60_000, v: 14 },
  { t: T0 + 90 * 60_000, v: -18.06 },
]

describe('money chart helpers', () => {
  it('signs the axis and shows cents only under a dollar step', () => {
    expect(axisMoney(0, 10)).toBe('$0')
    expect(axisMoney(20, 10)).toBe('+$20')
    expect(axisMoney(-5, 5)).toBe('−$5')
    expect(axisMoney(-0.5, 0.5)).toBe('−$0.50')
    expect(axisMoney(1500, 500)).toBe('+$1,500')
    expect(signedMoney(-18.06)).toBe('−$18.06')
    expect(signedMoney(0.004)).toBe('$0.00')
  })

  it('ticks on whole ET hours for a long span and thins them to the limit', () => {
    const hours = clockTicks(T0 - 1, T0 + 10 * 3_600_000, 6)
    expect(hours.length).toBeLessThanOrEqual(6)
    expect(hours.length).toBeGreaterThanOrEqual(2)
    for (const t of hours) expect(t % 3_600_000).toBe(0)
    // A short span falls back to finer ticks rather than none.
    expect(clockTicks(T0 + 1, T0 + 50 * 60_000, 6).length).toBeGreaterThanOrEqual(2)
    // Under two hours the ticks are minutes (every 5/10/15), not one hour mark.
    const mins = clockTicks(T0 + 1, T0 + 80 * 60_000, 6)
    expect(mins.length).toBeGreaterThanOrEqual(3)
    expect(mins[1] - mins[0]).toBeLessThan(3_600_000)
    expect(clockTicks(T0 + 1, T0 + 25 * 60_000, 6).length).toBeGreaterThanOrEqual(3)
  })
})

const rect = (width: number) => ({ left: 0, top: 0, width, height: 100, right: width, bottom: 100, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect

describe('KalshiMoneyChart', () => {
  const props = { title: 'Profit or loss if held, by time', points, tip: () => 'tip', ariaLabel: 'Ends at −$18.06. The lines are listed below.' }

  it('is one group named for its end value, titled for its series, and has no legend', () => {
    const { container } = render(<KalshiMoneyChart {...props} />)
    expect(screen.getByRole('group', { name: /Ends at −\$18\.06/ })).toBeTruthy()
    expect(screen.getByText('Profit or loss if held, by time')).toBeTruthy()
    expect(container.querySelector('.kx-mc-legend')).toBeNull()
    // The end value is in the title row, so it can never be clipped by the plot's edge.
    expect(container.querySelector('.kx-mc-title .kx-mc-end')!.textContent).toBe('−$18.06')
    expect(container.querySelector('svg .kx-mc-end')).toBeNull()
    // A $0 baseline, two tints, one line.
    expect(container.querySelectorAll('.kx-mc-zero')).toHaveLength(1)
    expect(container.querySelector('.kx-mc-fill.is-up')).toBeTruthy()
    expect(container.querySelector('.kx-mc-fill.is-down')).toBeTruthy()
    expect(container.querySelectorAll('.kx-mc-line')).toHaveLength(1)
  })

  it('the hover hit area is the whole plot width, and hovering shows the tooltip for the nearest point', () => {
    const tip = vi.fn((p: { v: number }) => `worth ${signedMoney(p.v)}`)
    const { container } = render(<KalshiMoneyChart {...props} tip={tip} />)
    const hit = container.querySelector('.kx-mc-hit')!
    // 560 wide fallback; plot is 560 - 48 - 66.
    expect(Number(hit.getAttribute('width'))).toBe(560 - 48 - 16)
    hit.getBoundingClientRect = () => rect(496)
    fireEvent.pointerMove(hit, { clientX: 490 })
    expect(screen.getByText('worth −$18.06')).toBeTruthy()
    // A plain text tooltip, not a live region that would read out on every pointer move.
    expect(container.querySelector('[role="status"]')).toBeNull()
    expect(container.querySelector('.kx-mc-cross')).toBeTruthy()
    fireEvent.pointerLeave(hit)
    expect(screen.queryByText('worth −$18.06')).toBeNull()
  })

  it('a step chart draws dots of at least 8 px and a click on one calls back with its bet', () => {
    const onDot = vi.fn()
    const dots = [
      { t: points[1].t, v: 14, id: 41, text: 'a' },
      { t: points[2].t, v: -18.06, id: 42, text: 'b' },
    ]
    const { container } = render(<KalshiMoneyChart {...props} step dots={dots} onDot={onDot} />)
    const circles = container.querySelectorAll('.kx-mc-dot')
    expect(circles).toHaveLength(2)
    for (const c of circles) expect(Number(c.getAttribute('r')) * 2).toBeGreaterThanOrEqual(8)
    // Each dot is a button a keyboard can reach, named by its own text.
    expect(screen.getByRole('button', { name: 'b' }).getAttribute('tabindex')).toBe('0')
    expect(container.querySelector('.kx-mc-line')!.getAttribute('d')).toContain('H')
    const hit = container.querySelector('.kx-mc-hit')!
    hit.getBoundingClientRect = () => rect(496)
    // The last dot sits at the right edge of the plot.
    fireEvent.click(hit, { clientX: 495 })
    expect(onDot).toHaveBeenCalledWith(42)
    // Away from any dot, a click does nothing.
    onDot.mockClear()
    fireEvent.click(hit, { clientX: 5 })
    expect(onDot).not.toHaveBeenCalled()
  })
})

describe('KalshiMoneyChart input', () => {
  const props = { title: 'T', points, tip: (p: { v: number }) => `v${Math.round(p.v)}`, ariaLabel: 'chart' }

  it('a touch keeps its tooltip after the finger lifts, and a tap elsewhere or Escape clears it', () => {
    const { container } = render(<KalshiMoneyChart {...props} />)
    const hit = container.querySelector('.kx-mc-hit')!
    hit.getBoundingClientRect = () => rect(496)
    fireEvent.pointerDown(hit, { clientX: 490, pointerType: 'touch' })
    expect(screen.getByText('v-18')).toBeTruthy()
    fireEvent.pointerLeave(hit, { pointerType: 'touch' })
    expect(screen.getByText('v-18')).toBeTruthy()
    fireEvent.pointerDown(document.body)
    expect(screen.queryByText('v-18')).toBeNull()
    fireEvent.pointerDown(hit, { clientX: 490, pointerType: 'touch' })
    expect(screen.getByText('v-18')).toBeTruthy()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByText('v-18')).toBeNull()
  })

  it('the arrow keys step the crosshair along the points, Home and End jump, Escape clears', () => {
    render(<KalshiMoneyChart {...props} />)
    const chart = screen.getByRole('group', { name: 'chart' })
    chart.focus()
    fireEvent.keyDown(chart, { key: 'ArrowRight' })
    expect(screen.getByText('v-2')).toBeTruthy()
    fireEvent.keyDown(chart, { key: 'ArrowRight' })
    expect(screen.getByText('v14')).toBeTruthy()
    fireEvent.keyDown(chart, { key: 'ArrowLeft' })
    expect(screen.getByText('v-2')).toBeTruthy()
    fireEvent.keyDown(chart, { key: 'End' })
    expect(screen.getByText('v-18')).toBeTruthy()
    fireEvent.keyDown(chart, { key: 'Escape' })
    expect(screen.queryByText('v-18')).toBeNull()
  })

  it('a step line reads the step the pointer is on: the last point at or before it, not the nearest', () => {
    const { container } = render(<KalshiMoneyChart {...props} step />)
    const hit = container.querySelector('.kx-mc-hit')!
    hit.getBoundingClientRect = () => rect(496)
    // Plot x: points at 0, 1/3 and 1 of the width. 0.3 of the width is nearer the second point's x than the first's, but
    // the second step has not happened yet.
    fireEvent.pointerMove(hit, { clientX: 496 * 0.3 })
    expect(screen.getByText('v-2')).toBeTruthy()
    fireEvent.pointerMove(hit, { clientX: 496 * 0.34 })
    expect(screen.getByText('v14')).toBeTruthy()
  })

  it('Enter on a focused dot opens its bet', () => {
    const onDot = vi.fn()
    render(<KalshiMoneyChart {...props} step dots={[{ t: points[1].t, v: 14, id: 41, text: 'dot a' }]} onDot={onDot} />)
    const dot = screen.getByRole('button', { name: 'dot a' })
    fireEvent.focus(dot)
    expect(screen.getByText('dot a', { selector: '.kx-mc-tip' })).toBeTruthy()
    fireEvent.keyDown(dot, { key: 'Enter' })
    expect(onDot).toHaveBeenCalledWith(41)
  })
})

describe('KalshiMoneyChart gaps, domain and snapping', () => {
  const m = (n: number) => T0 + n * 60_000
  const pts = [0, 1, 4, 5].map((n) => ({ t: m(n), v: n }))
  const base = { title: 'T', points: pts, tip: (p: { v: number }) => `v${p.v}`, ariaLabel: 'chart' }

  it('breaks the line and the tint at a gap, shades a gap of 2+ minutes, and reads "no quote" there', () => {
    const { container } = render(<KalshiMoneyChart {...base} gaps={[{ from: m(1), to: m(4), minutes: 2 }]} />)
    const d = container.querySelector('.kx-mc-line')!.getAttribute('d')!
    expect(d.match(/M/g)).toHaveLength(2)
    expect(container.querySelector('.kx-mc-fill.is-up')!.getAttribute('d')!.match(/M/g)).toHaveLength(2)
    expect(container.querySelectorAll('.kx-mc-gap')).toHaveLength(1)
    const hit = container.querySelector('.kx-mc-hit')!
    hit.getBoundingClientRect = () => rect(496)
    fireEvent.pointerMove(hit, { clientX: 496 * 0.5 })
    expect(screen.getByText(/no quote to sell into/)).toBeTruthy()
    // Outside the gap the nearest point reads normally.
    fireEvent.pointerMove(hit, { clientX: 496 })
    expect(screen.getByText('v5')).toBeTruthy()
  })

  it('a one-minute gap breaks the line but is not shaded; no gaps, one subpath', () => {
    const { container } = render(<KalshiMoneyChart {...base} points={[0, 2, 3].map((n) => ({ t: m(n), v: n }))} gaps={[{ from: m(0), to: m(2), minutes: 1 }]} />)
    expect(container.querySelector('.kx-mc-line')!.getAttribute('d')!.match(/M/g)).toHaveLength(2)
    expect(container.querySelector('.kx-mc-gap')).toBeNull()
    const plain = render(<KalshiMoneyChart {...base} />)
    expect(plain.container.querySelector('.kx-mc-line')!.getAttribute('d')!.match(/M/g)).toHaveLength(1)
  })

  it('from starts the x-axis before the first point, and the start word is not drawn', () => {
    const { container } = render(<KalshiMoneyChart {...base} from={m(-10)} startText="first" />)
    expect(container.querySelector('.kx-mc-start')).toBeNull()
    // The first point is 10 of 15 minutes in: two thirds across the 496px plot, plus the 48px margin.
    const d = container.querySelector('.kx-mc-line')!.getAttribute('d')!
    expect(Number(d.slice(1).split(' ')[0])).toBeCloseTo(48 + (10 / 15) * 496, 0)
  })

  it('the start ring is drawn; its word shows at the 560 fallback width (it is dropped under 420, which jsdom cannot measure)', () => {
    const { container } = render(<KalshiMoneyChart {...base} startText="bought" />)
    expect(container.querySelector('.kx-mc-start')).toBeTruthy()
    expect(container.querySelector('.kx-mc-note')).toBeTruthy() // jsdom has no layout: the 560 fallback
  })

  it('dots a few px apart: a click goes to the nearest one, not the topmost', () => {
    const onDot = vi.fn()
    const dots = [
      { t: m(4), v: 4, id: 1, text: 'a' },
      { t: m(4) + 4_000, v: 4, id: 2, text: 'b' },
    ]
    const { container } = render(<KalshiMoneyChart {...base} step dots={dots} onDot={onDot} />)
    const hit = container.querySelector('.kx-mc-hit')!
    hit.getBoundingClientRect = () => rect(496)
    const xa = (4 / 5) * 496
    fireEvent.click(hit, { clientX: xa - 1 })
    expect(onDot).toHaveBeenLastCalledWith(1)
    // The circles do not take the pointer themselves, so the hit area always decides.
    for (const c of container.querySelectorAll('.kx-mc-dot')) expect(c.getAttribute('pointer-events')).toBe('none')
  })
})

describe('money chart styles', () => {
  it('tints with --up above and --down below, draws a 2px line and carries no animation', async () => {
    // @ts-expect-error node:fs has no types here
    const { readFileSync } = (await import('node:fs')) as { readFileSync: (p: string, enc: string) => string }
    const css = readFileSync('src/styles.css', 'utf8').split(String.fromCharCode(13)).join('')
    expect(css.length).toBeGreaterThan(10_000)
    expect(css).toContain('.kx-mc-fill.is-up { fill: var(--up); }')
    expect(css).toContain('.kx-mc-fill.is-down { fill: var(--down); }')
    expect(css).toMatch(/\.kx-mc-line \{[^}]*stroke-width: 2;/)
    const from = css.indexOf('/* Money over time')
    const block = css.slice(from, css.indexOf('.kx-mc-steps button', from))
    expect(block).not.toMatch(/animation|transition/)
  })
})
