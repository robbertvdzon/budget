import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { euro, monthName, monthShort } from '../format'

export interface BalanceMonth { month: string; income: number; expenses: number; extras: number; pay: number; total: number }

const whole = (amount: number) => euro(amount * 100)
const thousands = (amount: number) => (amount === 0 ? '0' : `${(amount / 1000).toLocaleString('nl-NL')}k`)
export const moneyIn = (m: BalanceMonth) => m.income + Math.max(m.extras, 0)
export const moneyOut = (m: BalanceMonth) => m.expenses - Math.min(m.extras, 0)

/** Ronde waarden op de as, met nul er altijd bij. */
export function axisTicks(low: number, high: number): number[] {
  const span = Math.max(high, 0) - Math.min(low, 0) || 1000
  const size = 10 ** Math.floor(Math.log10(span / 4))
  const step = [1, 2, 2.5, 5, 10].map((n) => n * size).find((n) => span / n <= 5) ?? size * 10
  const first = Math.floor(Math.min(low, 0) / step)
  const last = Math.max(Math.ceil(Math.max(high, 0) / step), first + 1)
  return Array.from({ length: last - first + 1 }, (_, i) => (first + i) * step)
}

const HEIGHT = 260
const TOP = 14
const BOTTOM = 26
const LEFT = 38

/** De stand op de betaalrekeningen als lijn, met per maand inkomsten en uitgaven als staven erachter. */
export function BalanceChart({ months, minimum }: { months: BalanceMonth[]; minimum: number }) {
  const box = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  const [picked, setPicked] = useState<number | null>(null)
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width))
    observer.observe(box.current!)
    return () => observer.disconnect()
  }, [])
  const lowest = months.reduce((best, m, i) => (m.pay < months[best].pay ? i : best), 0)
  const shown = picked ?? lowest
  const current = months[shown]
  const ticks = axisTicks(Math.min(...months.map((m) => m.pay)), Math.max(minimum, ...months.flatMap((m) => [m.pay, moneyIn(m), moneyOut(m)])))
  const [floor, ceiling] = [ticks[0], ticks[ticks.length - 1]]
  const band = (width - LEFT) / months.length
  const x = (i: number) => LEFT + band * (i + 0.5)
  const y = (value: number) => TOP + ((ceiling - value) / (ceiling - floor)) * (HEIGHT - TOP - BOTTOM)
  const bar = Math.max(3, Math.min(16, band * 0.32))
  const column = (left: number, value: number) => {
    const height = Math.max(0, y(0) - y(value))
    const r = Math.min(4, bar / 2, height)
    return `M${left},${y(0)}v${-(height - r)}q0,${-r} ${r},${-r}h${bar - 2 * r}q${r},0 ${r},${r}v${height - r}z`
  }
  const pick = (e: PointerEvent<SVGSVGElement>) => {
    const at = e.clientX - e.currentTarget.getBoundingClientRect().left
    setPicked(Math.max(0, Math.min(months.length - 1, Math.floor((at - LEFT) / band))))
  }
  const move = (e: KeyboardEvent) => {
    const delta = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0
    if (!delta) return
    e.preventDefault()
    setPicked(Math.max(0, Math.min(months.length - 1, shown + delta)))
  }
  return (
    <div className="card bc">
      <div className="bc-now" aria-live="polite">
        <span className="bc-month">{monthName(current.month)}{shown === lowest && ' · laagste punt'}</span>
        <span><i className="bc-key is-line" />Stand <b>{whole(current.pay)}</b></span>
        <span><i className="bc-key is-min" />Minimum <b>{whole(minimum)}</b></span>
        <span><i className="bc-key is-in" />Erbij <b>{whole(moneyIn(current))}</b></span>
        <span><i className="bc-key is-out" />Eraf <b>{whole(moneyOut(current))}</b></span>
      </div>
      <div ref={box}>
        {width > 0 && (
          <svg className="bc-svg" width={width} height={HEIGHT} tabIndex={0} role="img" onPointerMove={pick} onPointerDown={pick} onPointerLeave={(e) => e.pointerType === 'mouse' && setPicked(null)} onKeyDown={move}
            aria-label={`Stand op de betaalrekeningen per maand. Laagste punt ${monthName(months[lowest].month)}: ${whole(months[lowest].pay)}. Minimum ${whole(minimum)}. Met de pijltjes kies je een maand.`}>
            <rect className="bc-band" x={LEFT + band * shown} y={TOP} width={band} height={HEIGHT - TOP - BOTTOM} rx={6} />
            {ticks.map((t) => (
              <g key={t}>
                <line className={t === 0 ? 'bc-zero' : 'bc-grid'} x1={LEFT} x2={width} y1={y(t)} y2={y(t)} />
                <text className="bc-text" x={LEFT - 8} y={y(t) + 4} textAnchor="end">{thousands(t)}</text>
              </g>
            ))}
            {months.map((m, i) => (
              <g key={m.month}>
                <path className="bc-in" d={column(x(i) - bar - 1, moneyIn(m))} />
                <path className="bc-out" d={column(x(i) + 1, moneyOut(m))} />
                {(band >= 26 || i % 2 === 0) && <text className={`bc-text${i === shown ? ' is-shown' : ''}`} x={x(i)} y={HEIGHT - 8} textAnchor="middle">{monthShort(m.month)}</text>}
              </g>
            ))}
            <line className="bc-min" x1={LEFT} x2={width} y1={y(minimum)} y2={y(minimum)} />
            <polyline className="bc-line" points={months.map((m, i) => `${x(i)},${y(m.pay)}`).join(' ')} />
            <circle className="bc-dot" cx={x(shown)} cy={y(current.pay)} r={5} />
          </svg>
        )}
      </div>
    </div>
  )
}
