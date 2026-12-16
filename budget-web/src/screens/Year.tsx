import { useState } from 'react'
import { itemsDue, months, period, planned, useStore, type Item, type State } from '../store'
import { euro, monthName, monthShort, today } from '../format'
import { Empty, go, Icon, PageHeader } from '../ui'
import { ItemEditor, ItemRow } from './Items'

interface MonthPlan {
  ym: string
  /** Begroot voor deze maand, in centen. */
  plan: number
  /** Uitgegeven in deze maand, in centen. */
  spent: number
  /** Posten die deze maand anders maken dan een gewone maand: alles wat niet elke maand terugkomt. */
  extra: Item[]
}

function monthsOf(s: State, year: string): MonthPlan[] {
  const expense = s.categories.filter((c) => c.kind === 'EXPENSE')
  return Array.from({ length: 12 }, (_, i) => {
    const ym = `${year}-${String(i + 1).padStart(2, '0')}`
    const data = period(s, ym)
    return {
      ym,
      plan: expense.reduce((sum, c) => sum + planned(s, c, ym), 0),
      spent: expense.reduce((sum, c) => sum + (data.byCat.get(c.id)?.net ?? 0), 0) + data.unknownOut.net,
      extra: expense.flatMap((c) => itemsDue(s, c.id, ym)).filter((item) => item.every !== 1).sort((a, b) => b.amount - a.amount),
    }
  })
}

/**
 * Het hele jaar naast elkaar: per maand wat er begroot is en wat er is uitgegeven. Posten die niet
 * elke maand terugkomen (kwartaalnota, jaarpremie, vakantie) maken zichtbaar welke maanden duurder zijn.
 */
export function Year({ year }: { year: string }) {
  const s = useStore()
  const [editing, setEditing] = useState<Item | 'new' | null>(null)
  const [hover, setHover] = useState<string | null>(null)
  const current = today().slice(0, 7)
  const thisYear = current.slice(0, 4)
  const firstYear = (months(s).at(-1) ?? current).slice(0, 4)
  const data = monthsOf(s, year)
  const totalPlan = data.reduce((sum, d) => sum + d.plan, 0)
  const totalSpent = data.reduce((sum, d) => sum + d.spent, 0)
  const usual = [...data].sort((a, b) => a.plan - b.plan)[5].plan
  const max = Math.max(1, ...data.map((d) => Math.max(d.plan, d.spent)))
  const shown = data.find((d) => d.ym === (hover ?? (year === thisYear ? current : `${year}-01`)))!
  const past = (ym: string) => ym <= current
  const toYear = (y: number) => go(`#/jaar?j=${y}`, true)

  return (
    <div className="page">
      <PageHeader title="Jaaroverzicht" backTo="#/" />

      <div className="month-switch">
        <button className="icon-button" aria-label="Vorig jaar" disabled={year <= firstYear} onClick={() => toYear(Number(year) - 1)}>
          <Icon name="left" />
        </button>
        <strong>{year}</strong>
        <button className="icon-button" aria-label="Volgend jaar" disabled={Number(year) > Number(thisYear)} onClick={() => toYear(Number(year) + 1)}>
          <Icon name="right" />
        </button>
      </div>

      {totalPlan === 0 && totalSpent === 0 ? (
        <Empty icon="🗓️" title={`Nog niets begroot voor ${year}`}>
          Stel budgetten in en zet erbij wat niet elke maand komt, zoals een vakantie of een jaarpremie. Dan zie je hier welke maanden duurder worden.
        </Empty>
      ) : (
        <>
          <section className="card hero">
            <div className="hero-label">Begroot voor {year}</div>
            <div className="hero-number hero-number-small">{euro(totalPlan)}</div>
            <div className="stats">
              <div className="stat">
                <span className="stat-value">{euro(usual)}</span>
                <span className="stat-label">een gewone maand</span>
              </div>
              {totalSpent !== 0 && (
                <div className="stat">
                  <span className="stat-value">{euro(totalSpent)}</span>
                  <span className="stat-label">uitgegeven{year === thisYear ? ' tot nu toe' : ''}</span>
                </div>
              )}
            </div>
          </section>

          <section>
            <h2 className="section-title">Per maand</h2>
            <div className="card">
              <div className="chart">
                <div className="chart-readout">
                  <strong>{euro(shown.plan)}</strong> <span className="muted">begroot in {monthName(shown.ym, false)}</span>
                  {past(shown.ym) && <span className="muted">· {euro(shown.spent)} uitgegeven</span>}
                </div>
                <div className="chart-plot" onMouseLeave={() => setHover(null)}>
                  {data.map((d) => (
                    <button key={d.ym} className={`chart-col plan-col${d.ym === shown.ym ? ' is-selected' : ''}`}
                      onMouseEnter={() => setHover(d.ym)} onFocus={() => setHover(d.ym)} onBlur={() => setHover(null)} onClick={() => setHover(d.ym)}
                      aria-label={`${monthName(d.ym)}: ${euro(d.plan)} begroot${past(d.ym) ? `, ${euro(d.spent)} uitgegeven` : ''}`}>
                      <span className="plan-bar" style={{ height: `${(d.plan / max) * 100}%` }} />
                      {past(d.ym) && <span className="spent-bar" style={{ height: `${Math.max(0, d.spent / max) * 100}%` }} />}
                    </button>
                  ))}
                </div>
                <div className="chart-axis">
                  {data.map((d) => <span key={d.ym} className={d.ym === shown.ym ? 'is-selected' : ''}>{monthShort(d.ym)}</span>)}
                </div>
                <div className="chart-legends muted">
                  <span className="chart-legend"><span className="legend-box is-plan" /> begroot</span>
                  {data.some((d) => past(d.ym)) && <span className="chart-legend"><span className="legend-box is-spent" /> uitgegeven</span>}
                </div>
              </div>
            </div>
          </section>

          <section>
            <h2 className="section-title">Maand voor maand</h2>
            <div className="card list">
              {data.map((d) => {
                const more = d.plan - usual
                const over = past(d.ym) && d.ym < current && d.plan > 0 && d.spent > d.plan
                return (
                  <a key={d.ym} className={`row row-button year-row${d.ym === current ? ' is-current' : ''}`} href={past(d.ym) ? `#/?m=${d.ym}` : undefined}>
                    <span className="year-month">{monthShort(d.ym)}</span>
                    <span className="row-main">
                      <span className="row-title">
                        {euro(d.plan)}
                        {more > usual * 0.05 && more >= 5000 && <span className="year-more"> {euro(more)} meer dan gewoon</span>}
                      </span>
                      {d.extra.length > 0 && (
                        <span className="row-sub">{d.extra.map((item) => `${item.name} ${euro(Math.round(item.amount * 100))}`).join(' · ')}</span>
                      )}
                    </span>
                    {past(d.ym) && (
                      <span className="fixed-amount">
                        <span className={`txn-value${over ? ' is-over' : ''}`}>{euro(d.spent)}</span>
                        <span className="row-sub">uitgegeven</span>
                      </span>
                    )}
                  </a>
                )
              })}
            </div>
          </section>
        </>
      )}

      <section>
        <h2 className="section-title">Wat niet elke maand komt</h2>
        {s.items.some((item) => item.every !== 1) ? (
          <div className="card list">
            {s.items.filter((item) => item.every !== 1).map((item) => <ItemRow key={item.id} s={s} item={item} showCategory onEdit={setEditing} />)}
          </div>
        ) : (
          <p className="muted">Nog geen. Denk aan een vakantie, de jaarpremie van een verzekering of de gemeentelijke belastingen.</p>
        )}
        <div className="button-row button-row-left">
          <button className="button button-primary" onClick={() => setEditing('new')}><Icon name="plus" size={16} /> Toevoegen</button>
          <button className="button" onClick={() => go('#/meer/budgetten')}>Budgetten</button>
        </div>
      </section>

      {editing && (
        <ItemEditor s={s} item={editing === 'new' ? undefined : editing} month={year === thisYear ? current : `${year}-01`}
          categoryId={s.categories.find((c) => c.sys === 'VAKANTIE')?.id} onClose={() => setEditing(null)} />
      )}
    </div>
  )
}
