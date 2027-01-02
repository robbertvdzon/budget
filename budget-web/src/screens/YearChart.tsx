import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { euro, monthName, monthShort } from '../format'
import { axisTicks } from './BalanceChart'

export interface YearPoint { month: string; plan: number; actual: number | null; expected: number | null }
export interface Schedule { ahead: number; start: number; points: YearPoint[] }

const whole = (amount: number) => euro(amount * 100)
const HEIGHT = 230
const TOP = 14
const BOTTOM = 26
const LEFT = 46

/** De lijnen beginnen bij de stand van 1 januari; de verwachting sluit aan op de laatste echte stand. */
export function yearLines({ start, points }: Schedule) {
  const now = points.findIndex((p) => p.expected !== null)
  const actual = [start, ...points.slice(0, now < 0 ? points.length : now).map((p) => p.actual ?? p.plan)]
  const expected = now < 0 ? [] : [actual[now], ...points.slice(now).map((p) => p.expected ?? p.plan)]
  return { plan: [start, ...points.map((p) => p.plan)], actual, expected, from: now }
}

/** Het jaarplan naast hoe het echt loopt: aan het eind van elke maand hoort de blauwe lijn op of boven de grijze te liggen. */
export function YearChart({ schedule, minimum }: { schedule: Schedule; minimum: number }) {
  const box = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width))
    observer.observe(box.current!)
    return () => observer.disconnect()
  }, [])
  const { points } = schedule
  const lines = yearLines(schedule)
  const now = Math.max(0, lines.from)
  const [picked, setPicked] = useState<number | null>(null)
  const shown = picked ?? now
  const current = points[shown]
  const value = current.actual ?? current.expected ?? current.plan
  const all = [...lines.plan, ...lines.actual, ...lines.expected, minimum]
  const ticks = axisTicks(Math.min(...all), Math.max(...all))
  const [floor, ceiling] = [ticks[0], ticks[ticks.length - 1]]
  const band = (width - LEFT - 8) / points.length
  const x = (i: number) => LEFT + band * i
  const y = (v: number) => TOP + ((ceiling - v) / (ceiling - floor)) * (HEIGHT - TOP - BOTTOM)
  const path = (values: number[], from = 0) => values.map((v, i) => `${x(from + i)},${y(v)}`).join(' ')
  const choose = (i: number) => setPicked(Math.max(0, Math.min(points.length - 1, i)))
  const pick = (e: PointerEvent<SVGSVGElement>) => choose(Math.round((e.clientX - e.currentTarget.getBoundingClientRect().left - LEFT) / band) - 1)
  const move = (e: KeyboardEvent) => {
    const delta = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0
    if (!delta) return
    e.preventDefault()
    choose(shown + delta)
  }
  return (
    <div className="card bc">
      <div className="bc-now" aria-live="polite">
        <span className="bc-month">Eind {monthName(current.month, false)}</span>
        <span><i className={`bc-key is-line${current.actual === null ? ' is-expected' : ''}`} />{current.actual === null ? 'Verwacht' : 'Echt'} <b>{whole(value)}</b></span>
        <span><i className="bc-key is-plan" />Plan <b>{whole(current.plan)}</b></span>
        <span><i className="bc-key is-min" />Minimum <b>{whole(minimum)}</b></span>
      </div>
      <div ref={box}>
        {width > 0 && (
          <svg className="bc-svg" width={width} height={HEIGHT} tabIndex={0} role="img" onPointerMove={pick} onPointerDown={pick} onPointerLeave={(e) => e.pointerType === 'mouse' && setPicked(null)} onKeyDown={move}
            aria-label={`Al het geld samen per maand, het plan en hoe het loopt. Eind december volgens plan ${whole(points[points.length - 1].plan)}. Met de pijltjes kies je een maand.`}>
            {ticks.map((t) => (
              <g key={t}>
                <line className={t === 0 ? 'bc-zero' : 'bc-grid'} x1={LEFT} x2={width} y1={y(t)} y2={y(t)} />
                <text className="bc-text" x={LEFT - 8} y={y(t) + 4} textAnchor="end">{t === 0 ? '0' : `${(t / 1000).toLocaleString('nl-NL')}k`}</text>
              </g>
            ))}
            {points.map((p, i) => (band >= 26 || i % 2 === 0) && <text key={p.month} className={`bc-text${i === shown ? ' is-shown' : ''}`} x={x(i + 0.5)} y={HEIGHT - 8} textAnchor="middle">{monthShort(p.month)}</text>)}
            <line className="bc-min" x1={LEFT} x2={width} y1={y(minimum)} y2={y(minimum)} />
            <line className="bc-grid" x1={x(shown + 1)} x2={x(shown + 1)} y1={TOP} y2={HEIGHT - BOTTOM} />
            <polyline className="bc-plan" points={path(lines.plan)} />
            <polyline className="bc-line is-expected" points={path(lines.expected, now)} />
            <polyline className="bc-line" points={path(lines.actual)} />
            <circle className="bc-dot" cx={x(shown + 1)} cy={y(value)} r={5} />
          </svg>
        )}
      </div>
    </div>
  )
}
