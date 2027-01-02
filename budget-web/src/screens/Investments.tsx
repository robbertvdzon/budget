import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { api, upload } from '../api'
import { euro, euroExact, plural } from '../format'
import { Icon, PageHeader } from '../ui'
import { index, investmentPoints, latestRun, missingQuarters, nameOf, type Point, type Report } from '../investments'
import { axisTicks } from './BalanceChart'

interface Investment { account: string; placeId: number; name: string; kind: 'INVEST' | 'PENSION'; reports: Report[] }
interface ReportImport { file: string; ok: boolean; message: string; added: number }

// Ook deze bedragen komen in euro's van de server.
const whole = (amount: number) => euro(amount * 100)
const signed = (amount: number) => (Math.round(amount) > 0 ? `+\u00a0${whole(amount)}` : whole(amount))
const percent = (value: number) => `${value < 0 ? '−' : ''}${Math.abs(value).toLocaleString('nl-NL', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%`
const thousands = (amount: number) => (amount === 0 ? '0' : `${(amount / 1000).toLocaleString('nl-NL')}k`)
const sum = (reports: Report[], pick: (r: Report) => number) => reports.reduce((total, r) => total + pick(r), 0)

/** Beleggingen en pensioen: per rekening de waarde, inleg, rendement en kosten uit de kwartaalrapporten. */
export function InvestmentsPage() {
  const [data, setData] = useState<Investment[] | null>(null)
  const [error, setError] = useState('')
  const load = () => api<Investment[]>('/plan/investments').then(setData, (e: Error) => setError(e.message))
  useEffect(() => { void load() }, [])
  return (
    <div className="page">
      <PageHeader title="Beleggingen" backTo="#/meer" />
      {error && <p className="error">{error}</p>}
      {!data && !error && <p className="muted">Even geduld…</p>}
      {data?.length === 0 && <p className="muted">Nog geen kwartaalrapporten ingelezen.</p>}
      {data?.filter((a) => a.reports.length > 0).map((a) => <AccountBlock key={a.account} account={a} />)}
      <ReportUpload onDone={load} />
    </div>
  )
}

function AccountBlock({ account }: { account: Investment }) {
  const { reports } = account
  const last = reports[reports.length - 1]
  const run = latestRun(reports)
  const missing = missingQuarters(reports)
  const since = run.length === 1 ? nameOf(index(run[0])) : `sinds ${nameOf(index(run[0]))}`
  const result = sum(run, (r) => r.result)
  const funds = [...last.funds].sort((a, b) => b.value - a.value)
  return (
    <section>
      <h2 className="section-title">{account.name} · …{account.account.slice(-4)}</h2>
      <div className="kpis">
        <div className="card kpi"><span className="kpi-label">Waarde</span><strong>{whole(last.end)}</strong><small>eind {nameOf(index(last))}</small></div>
        <div className="card kpi"><span className="kpi-label">{sum(run, (r) => r.flow) < 0 ? 'Opgenomen' : 'Ingelegd'}</span><strong>{whole(Math.abs(sum(run, (r) => r.flow)))}</strong><small>{since}</small></div>
        <div className="card kpi"><span className="kpi-label">Rendement</span><strong>{signed(result)}</strong><small>{since}, na kosten</small></div>
        <div className="card kpi"><span className="kpi-label">Kosten</span><strong>{whole(sum(run, (r) => r.costs))}</strong><small>{since}</small></div>
      </div>
      <InvestmentChart points={investmentPoints(run)} />
      {missing.length > 0 && (
        <p className="small muted">
          {missing.length > 3 ? `Er ontbreken ${missing.length} rapporten tussendoor` : `Het rapport van ${missing.join(', ')} ontbreekt`}. De grafiek en de bedragen hierboven beginnen daarom na het laatste gat.
        </p>
      )}
      <details className="card stack bc-table">
        <summary>Alle bedragen per kwartaal</summary>
        <div className="an-table-wrap">
          <table className="an-table">
            <thead><tr><th>Kwartaal</th><th>Inleg</th><th>Rendement</th><th>%</th><th>Kosten</th><th>Waarde</th></tr></thead>
            <tbody>
              {[...reports].reverse().map((r) => (
                <tr key={index(r)}>
                  <td style={{ whiteSpace: 'nowrap' }}>{r.quarter}e kw. {r.year}</td>
                  <td>{whole(r.flow)}</td><td>{whole(r.result)}</td><td>{percent(r.percent)}</td><td>{whole(r.costs)}</td><td>{whole(r.end)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
      <div className="card list">
        {funds.map((f) => (
          <div key={f.name} className="row">
            <span className="row-main">
              <span className="row-title wrap">{f.name}</span>
              <span className="row-sub">{Math.round((f.value / last.end) * 100)}% · {f.units.toLocaleString('nl-NL')} stuks à {euroExact(f.price * 100)}</span>
            </span>
            <span className="txn-value">{whole(f.value)}</span>
          </div>
        ))}
      </div>
    </section>
  )
}

const HEIGHT = 220
const TOP = 14
const BOTTOM = 26
const LEFT = 42

/** De waarde als lijn, met daarnaast wat er is ingelegd. Het verschil tussen de lijnen is het rendement. */
function InvestmentChart({ points }: { points: Point[] }) {
  const box = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  const [picked, setPicked] = useState<number | null>(null)
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width))
    observer.observe(box.current!)
    return () => observer.disconnect()
  }, [])
  const shown = Math.min(picked ?? points.length - 1, points.length - 1)
  const current = points[shown]
  const all = points.flatMap((p) => [p.value, p.paid])
  const ticks = axisTicks(Math.min(...all), Math.max(...all))
  const [floor, ceiling] = [ticks[0], ticks[ticks.length - 1]]
  const band = (width - LEFT) / points.length
  const x = (i: number) => LEFT + band * (i + 0.5)
  const y = (value: number) => TOP + ((ceiling - value) / (ceiling - floor)) * (HEIGHT - TOP - BOTTOM)
  const at = (i: number) => setPicked(Math.max(0, Math.min(points.length - 1, i)))
  const pick = (e: PointerEvent<SVGSVGElement>) => at(Math.floor((e.clientX - e.currentTarget.getBoundingClientRect().left - LEFT) / band))
  const move = (e: KeyboardEvent) => {
    const delta = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0
    if (!delta) return
    e.preventDefault()
    at(shown + delta)
  }
  const line = (pickValue: (p: Point) => number) => points.map((p, i) => `${x(i)},${y(pickValue(p))}`).join(' ')
  // Onder de as alleen jaartallen, bij de stand aan het eind van het vierde kwartaal. Bij een korte reeks elk kwartaal.
  const tick = (p: Point, i: number) => {
    const match = p.label.match(/^Eind (\d)e kwartaal (\d{4})/)
    if (points.length <= 6) return match ? `${match[1]}e kw.` : i === 0 ? 'begin' : ''
    return match?.[1] === '4' ? `’${match[2].slice(2)}` : ''
  }
  return (
    <div className="card bc">
      <div className="bc-now" aria-live="polite">
        <span className="bc-month">{current.label}</span>
        <span><i className="bc-key is-line" />Waarde <b>{whole(current.value)}</b></span>
        <span><i className="bc-key is-min" />Begin + inleg <b>{whole(current.paid)}</b></span>
        <span>Rendement <b>{signed(current.value - current.paid)}</b></span>
      </div>
      <div ref={box}>
        {width > 0 && (
          <svg className="bc-svg" width={width} height={HEIGHT} tabIndex={0} role="img" onPointerMove={pick} onPointerDown={pick} onPointerLeave={(e) => e.pointerType === 'mouse' && setPicked(null)} onKeyDown={move}
            aria-label={`Waarde per kwartaal naast wat er is ingelegd. Nu ${whole(points[points.length - 1].value)}. Met de pijltjes kies je een kwartaal.`}>
            <rect className="bc-band" x={LEFT + band * shown} y={TOP} width={band} height={HEIGHT - TOP - BOTTOM} rx={6} />
            {ticks.map((t) => (
              <g key={t}>
                <line className={t === 0 ? 'bc-zero' : 'bc-grid'} x1={LEFT} x2={width} y1={y(t)} y2={y(t)} />
                <text className="bc-text" x={LEFT - 8} y={y(t) + 4} textAnchor="end">{thousands(t)}</text>
              </g>
            ))}
            {points.map((p, i) => <text key={p.label} className={`bc-text${i === shown ? ' is-shown' : ''}`} x={x(i)} y={HEIGHT - 8} textAnchor="middle">{tick(p, i)}</text>)}
            <polyline className="bc-min" fill="none" points={line((p) => p.paid)} />
            <polyline className="bc-line" points={line((p) => p.value)} />
            <circle className="bc-dot" cx={x(shown)} cy={y(current.value)} r={5} />
          </svg>
        )}
      </div>
    </div>
  )
}

const MAX_UPLOAD = 12 * 1024 * 1024

/** Kwartaalrapporten van Brand New Day inlezen; staat ook bij Rekeningen, naast de creditcardafschriften. */
export function ReportUpload({ onDone }: { onDone?: () => void }) {
  const input = useRef<HTMLInputElement>(null)
  const [working, setWorking] = useState(0)
  const [results, setResults] = useState<ReportImport[]>([])
  const read = async (files: File[]) => {
    if (files.length === 0) return
    const done: ReportImport[] = []
    setResults([])
    setWorking(files.length)
    for (const file of files) {
      const failed = (message: string): ReportImport => ({ file: file.name, ok: false, message, added: 0 })
      if (file.size > MAX_UPLOAD) done.push(failed('Dit bestand is te groot (meer dan 12 MB).'))
      else done.push(await upload<ReportImport>('/plan/investments/import', file).catch((e: unknown) => failed(e instanceof Error ? e.message : 'Dat lukte niet.')))
      setResults([...done])
    }
    setWorking(0)
    onDone?.()
  }
  const good = results.filter((r) => r.ok)
  return (
    <section>
      <h2 className="section-title">Kwartaalrapporten inlezen</h2>
      <div className="card stack">
        <p className="muted small">
          Voor je beleggingen en pensioen bij Brand New Day. Download bij MijnBND onder Mijn documenten de kwartaalrapporten als pdf en lees ze hier in, gerust meer tegelijk.
          De stand van het nieuwste rapport komt vanzelf in de Vooruitblik. Hetzelfde rapport nog eens inlezen telt niet dubbel.
        </p>
        <input ref={input} type="file" accept="application/pdf,.pdf" multiple hidden
          onChange={(event) => {
            const files = [...(event.target.files ?? [])]
            event.target.value = ''
            void read(files)
          }} />
        <div className="button-row button-row-left">
          <button className="button button-primary" disabled={working > 0} onClick={() => input.current?.click()}>
            {working > 0 ? `Bezig met inlezen (${results.length + 1} van ${working})…` : 'Rapporten kiezen'}
          </button>
          {!onDone && <a className="button" href="#/meer/beleggingen">Overzicht bekijken</a>}
        </div>
        {working === 0 && good.length > 1 && <p className="small">{plural(good.length, 'rapport', 'rapporten')} gelezen.</p>}
        {results.length > 0 && (
          <ul className="import-results">
            {results.map((r, i) => (
              <li key={i} className={r.ok ? '' : 'state-over'}><Icon name={r.ok ? 'check' : 'warn'} size={15} /><span>{r.ok ? r.message : <><strong>{r.file}</strong>: {r.message}</>}</span></li>
            ))}
          </ul>
        )}
      </div>
    </section>
  )
}
