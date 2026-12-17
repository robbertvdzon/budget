import { useState } from 'react'
import { categoryMap, itemsDue, months, period, planned, plannedOut, planView, useStore, type Item, type State } from '../store'
import { euro, monthName, monthShort, today } from '../format'
import { Empty, go, Icon, PageHeader, useRoute } from '../ui'
import { planSummary, Variants } from './Plans'

interface MonthPlan {
  ym: string
  /** Begroot voor deze maand, in centen: wat eruit gaat en wat er binnenkomt. */
  out: number
  in: number
  /** Wat er in werkelijkheid is uitgegeven en binnengekomen. */
  spent: number
  received: number
  /** Wat deze maand anders maakt dan een gewone maand: alles wat niet elke maand terugkomt. */
  extra: Item[]
}

/** Een variant van het budget: het budget zoals het is, of een bezuinigingsplan. */
export interface Variant {
  id: number
  name: string
  note: string
  /** De gegevens met de bedragen van deze variant; de betalingen zijn dezelfde. */
  view: State
}

/** De twaalf maanden van [year]: begroot volgens [view], uitgegeven en binnengekomen volgens de betalingen. */
function monthsOf(s: State, view: State, year: string): MonthPlan[] {
  const expense = view.categories.filter((c) => c.kind === 'EXPENSE')
  const income = view.categories.filter((c) => c.kind === 'INCOME')
  return Array.from({ length: 12 }, (_, i) => {
    const ym = `${year}-${String(i + 1).padStart(2, '0')}`
    const data = period(s, ym)
    return {
      ym,
      out: expense.reduce((sum, c) => sum + planned(view, c, ym), 0),
      in: income.reduce((sum, c) => sum + planned(view, c, ym), 0),
      spent: expense.reduce((sum, c) => sum + (data.byCat.get(c.id)?.net ?? 0), 0) + data.unknownOut.net,
      received: income.reduce((sum, c) => sum - (data.byCat.get(c.id)?.net ?? 0), 0),
      extra: [...income, ...expense].flatMap((c) => itemsDue(view, c.id, ym)).filter((item) => item.every !== 1).sort((a, b) => b.amount - a.amount),
    }
  })
}

const total = (data: MonthPlan[], value: (d: MonthPlan) => number) => data.reduce((sum, d) => sum + value(d), 0)
/** "€ 115 tekort" of "€ 40 over", met de kleur en het pictogram die daarbij horen. */
const stateOf = (left: number) => (left < 0 ? { text: `${euro(-left)} tekort`, tone: 'is-short', icon: 'warn' } : { text: `${euro(left)} over`, tone: 'is-left', icon: 'check' })

/**
 * Het hele jaar naast elkaar: wat er per maand binnenkomt en uitgaat volgens het budget, en of dat
 * uitkomt. Bedragen die niet elke maand terugkomen (kwartaalnota, jaarpremie, vakantie, vakantiegeld)
 * maken zichtbaar welke maanden krap zijn. Voor maanden die al begonnen zijn staat erbij wat er in
 * werkelijkheid is uitgegeven. Zijn er bezuinigingsplannen, dan staan die naast het budget; de
 * gekozen regel (`?p=` in het adres) bepaalt wat de staven en de maanden eronder laten zien.
 */
export function Year({ year }: { year: string }) {
  const s = useStore()
  const [hover, setHover] = useState<string | null>(null)
  const current = today().slice(0, 7)
  const thisYear = current.slice(0, 4)
  const firstYear = (months(s).at(-1) ?? current).slice(0, 4)
  // Een budget maak je vooruit: ook de komende twee jaar zijn te bekijken.
  const lastYear = Number(thisYear) + 2
  const planId = Number(useRoute().query.get('p')) || 0
  const yearMonths = Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}`)
  const budgetOut = plannedOut(s, yearMonths)
  const variants: Variant[] = [{ id: 0, name: 'Budget', note: 'zoals het nu is', view: s }, ...s.plans.map((plan) => {
    const view = planView(s, plan)
    const less = Math.round((budgetOut - plannedOut(view, yearMonths)) / 12)
    return { id: plan.id, name: plan.name, view, note: less === 0 ? 'verandert nog niets' : `${euro(Math.abs(less))} ${less > 0 ? 'minder' : 'meer'} per maand` }
  })]
  const chosen = variants.find((v) => v.id === planId) ?? variants[0]
  const chosenPlan = s.plans.find((plan) => plan.id === chosen.id)
  const hrefOf = (y: number | string, id: number) => `#/jaar?j=${y}${id ? `&p=${id}` : ''}`
  const data = monthsOf(s, chosen.view, year)
  const yearOut = total(data, (d) => d.out)
  const yearIn = total(data, (d) => d.in)
  const yearSpent = total(data, (d) => d.spent)
  const yearReceived = total(data, (d) => d.received)
  const usual = [...data].sort((a, b) => a.out - b.out)[5].out
  const max = Math.max(1, ...data.map((d) => Math.max(d.out, d.spent, d.in)))
  const shown = data.find((d) => d.ym === (hover ?? (year === thisYear ? current : `${year}-01`)))!
  const past = (ym: string) => ym <= current
  const anyPast = data.some((d) => past(d.ym))
  const toYear = (y: number) => go(hrefOf(y, chosen.id), true)
  const top = [...data].sort((a, b) => b.out - a.out)[0]
  const categories = categoryMap(s)
  const extraText = (d: MonthPlan) => d.extra.map((item) => {
    const income = categories.get(item.categoryId)?.kind === 'INCOME'
    return `${item.name} ${income ? '+ ' : ''}${euro(Math.round(item.amount * 100))}`
  }).join(' · ')

  return (
    <div className="page">
      <PageHeader title="Jaaroverzicht" backTo="#/meer" />

      <div className="month-switch">
        <button className="icon-button" aria-label="Vorig jaar" disabled={year <= firstYear} onClick={() => toYear(Number(year) - 1)}>
          <Icon name="left" />
        </button>
        <strong>{year}</strong>
        <button className="icon-button" aria-label="Volgend jaar" disabled={Number(year) >= lastYear} onClick={() => toYear(Number(year) + 1)}>
          <Icon name="right" />
        </button>
      </div>

      {yearOut === 0 && yearIn === 0 && yearSpent === 0 ? (
        <Empty icon="🗓️" title={`Nog niets begroot voor ${year}`}>
          Stel budgetten in en zet erbij wat niet elke maand komt, zoals een vakantie of een jaarpremie. Dan zie je hier welke maanden duurder worden.
        </Empty>
      ) : (
        <>
          <section className="card cmp">
            <div className="hero-label cmp-title">Komen we uit in {year}?</div>
            {yearIn === 0 ? (
              <>
                <p className="muted small cmp-note">
                  Er staan voor {year} nog geen inkomsten in het budget. Vul bij Budgetten in wat er binnenkomt; dan zie je hier per maand of het uitkomt.
                </p>
                {variants.length > 1 && <div className="cmp-note"><Variants s={s} current={chosen.id} href={(id) => hrefOf(year, id)} /></div>}
              </>
            ) : (
              <>
                <div className="cmp-head"><span /><span>per maand</span><span>per jaar</span></div>
                {variants.map((v) => {
                  const rows = v === chosen ? data : monthsOf(s, v.view, year)
                  const left = total(rows, (d) => d.in) - total(rows, (d) => d.out)
                  const state = stateOf(left)
                  const perMonth = stateOf(left / 12)
                  const cells = (
                    <>
                      <span className="cmp-name">{v.name}<small>{v.note}</small></span>
                      <span className={`cmp-num ${state.tone}`}>{perMonth.text}</span>
                      <span className={`cmp-num ${state.tone}`}><Icon name={state.icon} size={15} /> {state.text}</span>
                    </>
                  )
                  // Met plannen ernaast kies je met een tik welke regel de staven en de maanden eronder laten zien.
                  return variants.length === 1 ? <div key={v.id} className="cmp-row">{cells}</div> : (
                    <button key={v.id} className={`cmp-row${v === chosen ? ' is-active' : ''}`} aria-pressed={v === chosen}
                      onClick={() => go(hrefOf(year, v.id), true)}>
                      {cells}
                    </button>
                  )
                })}
              </>
            )}
            <div className="stats cmp-stats">
              <div className="stat">
                <span className="stat-value">{euro(yearIn)}</span>
                <span className="stat-label">inkomsten begroot</span>
              </div>
              <div className="stat">
                <span className="stat-value">{euro(yearOut)}</span>
                <span className="stat-label">uitgaven begroot</span>
              </div>
              {anyPast && yearSpent !== 0 && (
                <div className="stat">
                  <span className="stat-value">{euro(yearSpent)}</span>
                  <span className="stat-label">uitgegeven{year === thisYear ? ' tot nu toe' : ''}</span>
                </div>
              )}
              {anyPast && yearReceived > 0 && (
                <div className="stat">
                  <span className="stat-value">{euro(yearReceived)}</span>
                  <span className="stat-label">binnengekomen{year === thisYear ? ' tot nu toe' : ''}</span>
                </div>
              )}
            </div>
          </section>

          <section>
            <h2 className="section-title">Per maand{chosenPlan && `, met ${chosenPlan.name}`}</h2>
            <div className="card">
              <div className="chart">
                <div className="chart-readout">
                  {yearIn > 0 ? (
                    <>
                      <strong className={stateOf(shown.in - shown.out).tone}>{stateOf(shown.in - shown.out).text}</strong>
                      <span className="muted">in {monthName(shown.ym, false)} · {euro(shown.in)} in − {euro(shown.out)} uit</span>
                    </>
                  ) : (
                    <><strong>{euro(shown.out)}</strong> <span className="muted">begroot in {monthName(shown.ym, false)}</span></>
                  )}
                  {past(shown.ym) && <span className="muted">· {euro(shown.spent)} uitgegeven</span>}
                </div>
                <div className="chart-plot" onMouseLeave={() => setHover(null)}>
                  {data.map((d) => (
                    <button key={d.ym} className={`chart-col plan-col${d.ym === shown.ym ? ' is-selected' : ''}`}
                      onMouseEnter={() => setHover(d.ym)} onFocus={() => setHover(d.ym)} onBlur={() => setHover(null)} onClick={() => setHover(d.ym)}
                      aria-label={`${monthName(d.ym)}: ${euro(d.out)} uitgaven begroot${yearIn > 0 ? `, ${euro(d.in)} inkomsten begroot` : ''}${past(d.ym) ? `, ${euro(d.spent)} uitgegeven` : ''}`}>
                      <span className="plan-bar" style={{ height: `${(d.out / max) * 100}%` }} />
                      {past(d.ym) && <span className="spent-bar" style={{ height: `${Math.max(0, d.spent / max) * 100}%` }} />}
                      {d.in > 0 && <span className="in-tick" style={{ bottom: `${(d.in / max) * 100}%` }} />}
                    </button>
                  ))}
                </div>
                <div className="chart-axis">
                  {data.map((d) => <span key={d.ym} className={d.ym === shown.ym ? 'is-selected' : ''}>{monthShort(d.ym)}</span>)}
                </div>
                <div className="chart-legends muted">
                  <span className="chart-legend"><span className="legend-box is-plan" /> uitgaven begroot</span>
                  {anyPast && <span className="chart-legend"><span className="legend-box is-spent" /> uitgegeven</span>}
                  {yearIn > 0 && <span className="chart-legend"><span className="in-key" /> inkomsten begroot</span>}
                </div>
                {top.out > usual * 1.05 && top.out - usual >= 5000 && (
                  <p className="muted small">
                    De duurste maand is {monthName(top.ym, false)}: {euro(top.out)}{top.extra.length > 0 && `, met ${top.extra.slice(0, 3).map((item) => item.name).join(', ')}`}.
                    Een gewone maand kost {euro(usual)}.
                  </p>
                )}
              </div>
            </div>
          </section>

          <section>
            <h2 className="section-title">Maand voor maand{chosenPlan && `, met ${chosenPlan.name}`}</h2>
            <div className="card list">
              {data.map((d) => {
                const state = stateOf(d.in - d.out)
                const more = d.out - usual
                return (
                  <a key={d.ym} className={`mo-row${d.ym === current ? ' is-current' : ''}`} href={past(d.ym) ? `#/?m=${d.ym}` : undefined}>
                    <span className="mo-name">{monthName(d.ym, false)}</span>
                    <span className="mo-main">
                      <span>
                        {yearIn > 0 ? `${euro(d.in)} in − ${euro(d.out)} uit` : `${euro(d.out)} begroot`}
                        {yearIn === 0 && more > usual * 0.05 && more >= 5000 && <span className="year-more"> {euro(more)} meer dan gewoon</span>}
                      </span>
                      {d.extra.length > 0 && <small>met {extraText(d)}</small>}
                      {past(d.ym) && <small>{euro(d.spent)} uitgegeven{d.received > 0 && ` · ${euro(d.received)} binnengekomen`}</small>}
                    </span>
                    {yearIn > 0 && <span className={`mo-state ${state.tone}`}><Icon name={state.icon} size={15} /> {state.text}</span>}
                  </a>
                )
              })}
            </div>
          </section>
        </>
      )}

      <section>
        <p className="muted small">
          {chosenPlan ? `${chosenPlan.name}: ${planSummary(s, chosenPlan) || 'verandert nog niets'}. Je budget zelf verandert pas als je het plan doorvoert.`
            : 'Wat niet elke maand komt, zoals een vakantie, een jaarpremie of vakantiegeld, zet je bij Budgetten in de categorie waar het bij hoort.'}
        </p>
        <div className="button-row button-row-left">
          <button className="button" onClick={() => go(`#/meer/budgetten${chosenPlan ? `?p=${chosenPlan.id}` : ''}`)}>{chosenPlan ? 'Naar het plan' : 'Naar Budgetten'}</button>
        </div>
      </section>
    </div>
  )
}
