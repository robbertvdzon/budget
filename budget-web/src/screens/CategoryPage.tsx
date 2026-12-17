import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  assign, categoryMap, holdings, isFixed, itemsDue, monthBudget as monthBudgetOf, months, period, planMove, span, UNKNOWN, useStore, yearBudget,
  type Category, type Holding, type Source, type State,
} from '../store'
import { chosenPlan, pastOf, rowOf, setLook, useLook } from '../outlook'
import { addMonths, amount, count, day, daysInMonth, euro, monthName, monthShort, monthSpan, plural, today } from '../format'
import { budgetLevel, budgetState, CategoryBadge, CategoryPicker, Empty, go, Icon, Meter, PageHeader, showTxn, type Route } from '../ui'
import { CategoryBudget } from './CategoryBudget'
import { CategoryEditor } from './CategoryEditor'
import { CategoryPayments } from './CategoryPayments'
import { itemWhen, putInBudget, TakeOver } from './Items'
import { NewPlan } from './Plans'
import { everyText, fixedLines, type FixedLine } from '../recurring'

const how: Record<Source, string> = { R: 'jouw regel', S: 'door de app herkend', M: 'zelf gekozen', I: 'tussen eigen rekeningen', N: 'niet herkend' }
/** Opengeklapt staan eerst alleen de laatste betalingen van een tegenpartij. */
const SHORT = 6

type Tab = 'overzicht' | 'budget' | 'betalingen'

/**
 * De pagina van één categorie, om die helemaal uit te pluizen. Bovenaan staan altijd de vier bedragen
 * uit de tabel: uitgegeven, als je niets doet, budget en plan. Daaronder drie tabbladen: Overzicht
 * (waar ging het geld heen, per maand en per tegenpartij), Budget en besparing (alles wat terugkomt,
 * met het bedrag in het budget en in het plan) en Betalingen (alles wat erin zit, om te verplaatsen).
 * Het tabblad, de maand en de tegenpartij staan in het adres, zodat "terug" en een koppeling werken.
 */
export function CategoryPage({ id, route }: { id: number; route: Route }) {
  const s = useStore()
  const look = useLook()
  const [editing, setEditing] = useState(false)
  const [naming, setNaming] = useState(false)
  const tabsRef = useRef<HTMLDivElement>(null)
  const category = categoryMap(s).get(id)
  const current = today().slice(0, 7)
  const asked = route.query.get('m') ?? ''
  const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(asked) ? (asked > current ? current : asked) : ''
  const merchant = route.query.get('t') ?? ''
  const wanted = route.query.get('v') ?? ''
  const budgetable = !!category && category.kind !== 'EXCLUDED'
  const tab: Tab = wanted === 'betalingen' ? 'betalingen' : wanted === 'budget' && budgetable ? 'budget' : 'overzicht'
  /** Naar een ander tabblad of een andere keuze. Met [push] komt er een stap bij, zodat "terug" hier weer uitkomt. */
  const to = (change: { v?: string; m?: string; t?: string }, push = false) => {
    const query = new URLSearchParams(route.query)
    for (const [name, value] of Object.entries(change)) {
      if (value) query.set(name, value)
      else query.delete(name)
    }
    const text = query.toString()
    go(`#/categorie/${id}${text ? `?${text}` : ''}`, !push)
  }
  // Wissel je onderaan de pagina van tabblad, dan begint het nieuwe tabblad bovenaan.
  const first = useRef(true)
  useLayoutEffect(() => {
    if (first.current) first.current = false
    else if (tabsRef.current && tabsRef.current.getBoundingClientRect().top < 0) tabsRef.current.scrollIntoView()
  }, [tab])
  // Is de categorie hier net verwijderd, dan valt er niets meer te zien.
  const seen = useRef(false)
  useEffect(() => {
    if (category) seen.current = true
    else if (seen.current) go('#/categorieen', true)
  }, [category])
  if (!category) {
    return (
      <div className="page">
        <PageHeader title="Categorie" backTo="#/categorieen" />
        <Empty icon="🤷" title="Deze categorie bestaat niet meer" />
      </div>
    )
  }

  const expense = category.kind === 'EXPENSE'
  const income = category.kind === 'INCOME'
  const unsorted = category.sys === UNKNOWN
  const fixed = isFixed(s, category)
  const plan = expense ? chosenPlan(s, look) : undefined
  const past = pastOf(s, look.past)
  const row = rowOf(s, category, plan, past)
  const pastText = past.key === 'last' ? 'de laatste 12 maanden' : past.key
  const less = row.budget - row.plan
  // Op een smal scherm heet het tabblad kortweg Budget, zodat de drie naast elkaar passen.
  const tabs: { id: Tab; label: ReactNode }[] = [
    { id: 'overzicht', label: 'Overzicht' },
    ...(budgetable ? [{ id: 'budget' as const, label: income ? 'Budget' : <>Budget<span className="wide-only"> en besparing</span></> }] : []),
    { id: 'betalingen', label: 'Betalingen' },
  ]

  return (
    <div className={`page page-wide${tab === 'betalingen' ? ' has-footer' : ''}`}>
      <PageHeader title={category.name} backTo="#/categorieen" wrap>
        <button className="button" aria-label="Naam en toelichting wijzigen" onClick={() => setEditing(true)}>
          <Icon name="edit" size={16} /><span className="wide-only"> Wijzig</span>
        </button>
      </PageHeader>
      {(category.description || (expense && !unsorted)) && (
        <p className="muted category-about">
          {expense && !unsorted && <span className={`nature${fixed ? ' is-fixed' : ''}`}>{fixed ? 'Vaste lasten' : 'Wisselend'}</span>}
          {category.description}
        </p>
      )}

      {budgetable ? (
        <div className={`kpis${expense ? '' : ' is-three'}`}>
          <div className="card kpi">
            <span className="kpi-label">{income ? 'Ontvangen' : 'Uitgegeven'}</span>
            <strong>{euro(row.spent.average)}</strong>
            <small>gemiddeld per maand · {euro(row.spent.total)} in {pastText}</small>
          </div>
          <div className="card kpi">
            <span className="kpi-label">{income ? 'Als er niets verandert' : 'Als je niets doet'}</span>
            <strong>{euro(row.idle)}</strong>
            <small>per maand · {euro(row.idle * 12)} per jaar</small>
          </div>
          <div className="card kpi">
            <span className="kpi-label">Budget</span>
            <strong>{row.budget < 50 ? '–' : euro(row.budget)}</strong>
            <small>{row.budget < 50 ? 'nog niets ingevuld' : `per maand · ${euro(row.budget * 12)} per jaar`}</small>
          </div>
          {expense && (
            <div className="card kpi kpi-plan">
              {plan ? (
                <>
                  <span className="kpi-label">
                    {s.plans.length > 1 ? (
                      <select value={plan.id} aria-label="Besparingsplan" onChange={(event) => setLook({ plan: Number(event.target.value) })}>
                        {s.plans.map((p) => <option key={p.id} value={p.id}>Plan: {p.name}</option>)}
                      </select>
                    ) : `Plan: ${plan.name}`}
                  </span>
                  <strong>{row.plan < 50 ? '–' : euro(row.plan)}</strong>
                  <small className={less >= 50 ? 'is-left' : less <= -50 ? 'state-warn' : ''}>
                    {Math.abs(less) < 50 ? 'gelijk aan het budget' : `${euro(Math.abs(less))} per maand ${less > 0 ? 'minder' : 'meer'} dan het budget`}
                  </small>
                </>
              ) : (
                <>
                  <span className="kpi-label">Plan</span>
                  <button className="link" onClick={() => setNaming(true)}>+ Maak een besparingsplan</button>
                  <small>een proef met je budget: wat stopt, wat kan lager?</small>
                </>
              )}
            </div>
          )}
        </div>
      ) : (
        <p className="muted small">Deze categorie telt niet mee in het budget: het zijn verschuivingen, zoals sparen en overboekingen tussen eigen rekeningen.</p>
      )}

      <div className="tabs" role="tablist" ref={tabsRef}>
        {tabs.map((item) => (
          <button key={item.id} role="tab" aria-selected={tab === item.id} className={tab === item.id ? 'is-active' : ''}
            onClick={() => tab !== item.id && to({ v: item.id === 'overzicht' ? '' : item.id, t: '' })}>
            {item.label}
          </button>
        ))}
      </div>

      {tab === 'overzicht' && <Summary s={s} category={category} month={month} onMonth={(ym) => to({ m: ym })} onBudget={() => to({ v: 'budget' })} onPayments={(key) => to({ v: 'betalingen', t: key }, true)} />}
      {tab === 'budget' && <CategoryBudget s={s} category={category} plan={plan} onPayments={(key) => to({ v: 'betalingen', t: key, m: '' }, true)} onNewPlan={() => setNaming(true)} />}
      {tab === 'betalingen' && <CategoryPayments s={s} category={category} month={month} merchant={merchant} onFilter={(change) => to(change)} />}

      {editing && <CategoryEditor s={s} category={category} onClose={() => setEditing(false)} />}
      {naming && <NewPlan s={s} onClose={() => setNaming(false)} />}
    </div>
  )
}

/**
 * Het tabblad Overzicht: waar ging het geld heen? Je kiest de laatste twaalf maanden of één maand; de
 * staven per maand zijn zelf de keuze van de maand. Daaronder de tegenpartijen van de gekozen periode,
 * de duurste bovenaan. Een tegenpartij klapt open voor de laatste betalingen en om alles van die
 * tegenpartij naar een andere categorie te zetten.
 */
function Summary({ s, category, month, onMonth, onBudget, onPayments }: {
  s: State; category: Category; month: string
  onMonth: (ym: string) => void; onBudget: () => void; onPayments: (key: string) => void
}) {
  const id = category.id
  const [open, setOpen] = useState<string | null>(null)
  const [moving, setMoving] = useState<Holding | null>(null)
  const [taking, setTaking] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [limit, setLimit] = useState(60)
  const current = today().slice(0, 7)
  // De staven tonen de laatste twaalf maanden; een oudere maand schuift het venster mee terug.
  const until = month && month < addMonths(current, -11) ? month : current
  const from = addMonths(until, -11)
  const view = span(s, id, until)
  // Bij inkomsten telt wat er binnenkwam. Wat niet meetelt in het budget (sparen, eigen rekeningen)
  // kan beide kanten op gaan: daar bepaalt het saldo van de twaalf maanden hoe je het leest.
  const income = category.kind === 'INCOME' || (category.kind === 'EXCLUDED' && view.total < 0)
  const rangeFrom = month || from
  const rangeTo = month || until
  const all = useMemo(() => holdings(s, id, { from: rangeFrom, to: rangeTo }, income), [s.rev, id, rangeFrom, rangeTo, income])

  const sign = income ? -1 : 1
  const expense = category.kind === 'EXPENSE'
  // De restpost vult de app zelf; wat daar staat is nog niet ingedeeld.
  const unsorted = category.sys === UNKNOWN
  const fixed = isFixed(s, category)
  // Per tegenpartij wat er vast terugkomt en of dat in het budget staat.
  const fixedOf = new Map<string, FixedLine[]>()
  for (const l of fixedLines(s).get(category.id) ?? []) {
    const key = l.stream?.key ?? l.item!.merchantKey
    if (key) fixedOf.set(key, [...(fixedOf.get(key) ?? []), l])
  }
  const oldest = months(s).at(-1) ?? current
  const bars = view.months.map((m) => ({ ym: m.ym, net: m.net * sign }))
  // Eén volle maand is nog geen gemiddelde.
  const average = view.counted.length > 1 ? view.average * sign : 0
  const spent = month ? (period(s, month).byCat.get(id)?.net ?? 0) * sign : view.total * sign
  const more = spent - average
  const verb = category.kind === 'EXCLUDED' ? (income ? 'Per saldo erbij' : 'Per saldo eraf') : income ? 'Ontvangen' : 'Uitgegeven'
  const toMonth = onMonth
  const toBudget = onBudget

  // Het budget hoort bij de gekozen maand: het wisselende bedrag plus wat er die maand vast valt.
  const monthBudget = month ? monthBudgetOf(s, category, month) : 0
  const year = (month || current).slice(0, 4)
  const yearly = month ? yearBudget(s, category, year) : 0
  const yearSpent = period(s, year).byCat.get(id)?.net ?? 0
  const dayPart = Number(today().slice(8, 10)) / daysInMonth(current)
  const state = monthBudget > 0 ? budgetState(spent, monthBudget, s.settings.warnAt, fixed ? (month === current ? 'now' : 'past') : undefined) : null
  const yearLevel = yearly > 0 ? budgetLevel(yearSpent, yearly, s.settings.warnAt) : 'ok'
  const extra = month ? itemsDue(s, id, month).filter((item) => item.every !== 1).map((item) => item.name).join(', ') : ''

  const needle = query.trim().toLowerCase()
  const list = needle ? all.filter((h) => h.name.toLowerCase().includes(needle)) : all
  const payments = all.reduce((sum, h) => sum + h.txns.length, 0)
  const cost = (h: Holding) => {
    const value = h.total * (income ? 1 : -1)
    return value < 0 && !income ? `+ ${euro(-value)}` : euro(value)
  }
  // Verplaatsen gaat over alles van de tegenpartij in deze categorie, niet alleen over de gekozen periode.
  const whole = moving ? holdings(s, id).find((h) => h.key === moving.key) ?? moving : null
  const move = (holding: Holding, target: Category) => {
    const p = planMove(s, holding.key, category.id, target.id)
    const label = `${target.icon} ${target.name}`
    assign(p.items, p.rules, p.lasting
      ? `${holding.name} → ${label}. Geldt ook voor nieuwe betalingen.`
      : `${plural(holding.txns.length, 'betaling', 'betalingen')} van ${holding.name} → ${label}. Alleen deze; nieuwe betalingen deelt de app weer zelf in.`, [], p.moves)
  }

  return (
    <>
      <div className="period">
        <div className="segmented" role="group" aria-label="Periode">
          <button className={month ? '' : 'is-active'} aria-pressed={!month} onClick={() => month && toMonth('')}>Laatste 12 maanden</button>
          <button className={month ? 'is-active' : ''} aria-pressed={!!month} onClick={() => !month && toMonth(current)}>Eén maand</button>
        </div>
        {month && (
          <div className="month-switch">
            <button className="icon-button" aria-label="Vorige maand" disabled={month <= oldest} onClick={() => toMonth(addMonths(month, -1))}>
              <Icon name="left" />
            </button>
            <strong>{monthName(month)}</strong>
            <button className="icon-button" aria-label="Volgende maand" disabled={month >= current} onClick={() => toMonth(addMonths(month, 1))}>
              <Icon name="right" />
            </button>
          </div>
        )}
      </div>

      <section className="card hero">
        <div className="hero-row">
          <CategoryBadge category={category} size={44} />
          <div>
            <div className="hero-label">
              {month ? `${verb} in ${monthName(month)}` : `${verb}, ${monthSpan(from < oldest && oldest <= until ? oldest : from, until, true)}`}
            </div>
            <div className="hero-number hero-number-small">{euro(spent)}</div>
          </div>
        </div>
        <MonthBars bars={bars} month={month} average={average} oldest={oldest} onPick={toMonth} />
        {average > 0 && (
          <div className="chart-legends muted">
            <span className="chart-legend">
              <span className="chart-dash" /> gemiddeld {euro(average)} per maand{!month && ` (${monthSpan(view.counted[0], view.counted.at(-1)!)})`}
            </span>
            {month && month < current && Math.abs(more) >= 100 && <span>in {monthName(month, false)} {euro(Math.abs(more))} {more > 0 ? 'meer' : 'minder'}</span>}
            {month === current && more >= 100 && <span>deze maand al {euro(more)} meer</span>}
          </div>
        )}

        {state && (
          <div className="hero-split">
            <div className="budget-top">
              <span className="row-title">Budget {monthName(month, false)}</span>
              <span className={`budget-state state-${state.level}`}>
                {state.icon && <Icon name={state.icon} size={14} />}
                {state.text}
              </span>
            </div>
            <Meter spent={spent} budget={monthBudget} warnAt={fixed ? 0 : s.settings.warnAt} marker={!fixed && month === current ? dayPart : undefined} />
            <div className="hero-foot">
              <span>{euro(spent)} van {euro(monthBudget)}{fixed && ' afgeschreven'}{extra && ` · met ${extra}`}</span>
              <button className="link" onClick={toBudget}>Budget aanpassen</button>
            </div>
          </div>
        )}
        {yearly > 0 && (
          <div className="hero-split">
            <div className="budget-top">
              <span className="row-title">Jaarbudget {year}</span>
              <span className={`budget-state state-${yearLevel}`}>
                {yearLevel !== 'ok' && <Icon name="warn" size={14} />}
                {yearSpent > yearly ? `${euro(yearSpent - yearly)} te veel` : `nog ${euro(yearly - yearSpent)}`}
              </span>
            </div>
            <Meter spent={yearSpent} budget={yearly} warnAt={s.settings.warnAt}
              marker={year === current.slice(0, 4) ? (Number(current.slice(5, 7)) - 1 + dayPart) / 12 : undefined} />
            <div className="hero-foot">
              <span>{euro(yearSpent)} van {euro(yearly)} in {year}</span>
              <button className="link" onClick={toBudget}>Budget aanpassen</button>
            </div>
          </div>
        )}
        {!state && yearly === 0 && (!month || expense) && (
          <div className="hero-foot">
            <span>{month ? 'Geen budget voor deze maand.' : 'Tik op een staaf voor één maand.'}</span>
            {expense && <button className="link" onClick={toBudget}>{month ? 'Budget instellen' : 'Budget aanpassen'}</button>}
          </div>
        )}
        {category.kind === 'EXCLUDED' && <p className="muted small">Deze categorie telt niet mee in het budget.</p>}
        {unsorted && (
          <>
            <p className="muted small">Hier staat wat de app niet herkent. Deel het in en het verhuist naar de goede categorie, ook de volgende keer.</p>
            <button className="button button-primary" onClick={() => go('#/nakijken')}>Indelen</button>
          </>
        )}
      </section>

      <section>
        <h2 className="section-title">Tegenpartijen{month && ` in ${monthName(month, false)}`}</h2>
        {all.length === 0 ? (
          <div className="card"><p className="muted center">Geen betalingen in {month ? monthName(month) : 'de laatste 12 maanden'}.</p></div>
        ) : (
          <>
            {all.length > 8 && (
              <div className="search">
                <Icon name="search" size={18} />
                <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Zoek een tegenpartij" aria-label="Zoek een tegenpartij" />
              </div>
            )}
            {list.length === 0 && <p className="muted center">Niets gevonden met “{query}”.</p>}
            {list.length > 0 && (
              <div className="card bulk-card contents">
                {list.slice(0, limit).map((h) => {
                  const isOpen = open === h.key
                  const toggle = () => setOpen(isOpen ? null : h.key)
                  const name = (
                    <>
                      <span>{h.name}</span>
                      <span className="muted small">{h.txns.length === 1 ? `1× · ${day(h.last)}` : `${count(h.txns.length)}× · laatste ${day(h.last)}`}</span>
                    </>
                  )
                  return (
                    <div key={h.key} className={`contents-item${isOpen ? ' is-open' : ''}`}>
                      {unsorted ? (
                        // Wat de app niet herkent, deel je meteen in: de keuze staat op de regel zelf.
                        <div className="bulk-row">
                          <button className="bulk-name" onClick={toggle} aria-expanded={isOpen}>{name}</button>
                          <span className="bulk-amount">{cost(h)}</span>
                          <button className="button button-small" onClick={() => setMoving(h)}>Kies…</button>
                        </div>
                      ) : (
                        <button className="bulk-row" onClick={toggle} aria-expanded={isOpen}>
                          <span className="bulk-name">{name}</span>
                          <span className="bulk-amount">{cost(h)}</span>
                          <span className="bulk-chevron"><Icon name="down" size={18} /></span>
                        </button>
                      )}
                      {isOpen && (
                        <div className="review-more">
                          {h.txns.slice(0, SHORT).map((t) => (
                            <button key={t.n} className="mini-row" onClick={() => showTxn(t.n)}>
                              <span className="mini-date">{day(t.date)}</span>
                              <span className="mini-text">{t.detail || t.name}</span>
                              <span className={t.cents > 0 ? 'is-in' : ''}>{amount(t.cents)}</span>
                            </button>
                          ))}
                          {(h.txns.length > SHORT || !unsorted) && (
                            <p className="why">
                              {h.txns.length > SHORT && `De laatste ${SHORT} van ${count(h.txns.length)} betalingen. `}
                              {!unsorted && `Staat in ${category.name}: ${h.sources.map((source) => how[source]).join(', ')}.`}
                            </p>
                          )}
                          {(fixedOf.get(h.key) ?? []).map((l) => (
                            <p key={l.item ? `i${l.item.id}` : l.stream!.id} className="why">
                              {l.stream ? `${income ? 'Komt vast binnen' : 'Vaste last'}: ${l.stream.varying ? 'ongeveer ' : ''}${euro(l.stream.cents)} ${everyText(l.stream.every)}${l.stream.label ? ` (${l.stream.label})` : ''}. `
                                : `In het budget: ${euro(Math.round(l.item!.amount * 100))}, ${itemWhen(l.item!)}. `}
                              {l.item && l.stream && `Staat in het budget${Math.round(l.item.amount * 100) === Math.round(l.stream.cents) ? '' : ` voor ${euro(Math.round(l.item.amount * 100))}`}.`}
                              {l.item && !l.stream && l.stopped && `Wordt niet meer ${income ? 'ontvangen' : 'afgeschreven'}. `}
                              {!l.item && l.stream && (
                                <>Staat niet in het budget. <button className="link" disabled={s.busy > 0} onClick={() => putInBudget(s, l.stream!, setTaking)}>Zet in het budget</button></>
                              )}
                              {l.item && !l.stream && <button className="link" onClick={onBudget}>Bekijk het budget</button>}
                            </p>
                          ))}
                          <div className="review-links">
                            {!unsorted && <button className="button button-small" onClick={() => setMoving(h)}>Andere categorie…</button>}
                            <button className="link" onClick={() => onPayments(h.key)}>Alle betalingen van {h.name}</button>
                          </div>
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            )}
            {list.length > limit && (
              <button className="button button-block" onClick={() => setLimit(limit + 100)}>Toon meer ({count(list.length - limit)})</button>
            )}
            <p className="muted small">
              {plural(all.length, 'tegenpartij', 'tegenpartijen')} · {plural(payments, 'betaling', 'betalingen')}, {income ? 'de grootste' : 'de duurste'} bovenaan.{' '}
              {unsorted
                ? 'Dit herkent de app niet. Kies per tegenpartij een categorie, of loop ze langs bij Indelen.'
                : 'Tik op een tegenpartij voor de betalingen, of om die in een andere categorie te zetten.'}
            </p>
          </>
        )}
      </section>

      {moving && whole && (
        <CategoryPicker title={moving.name}
          subtitle={<>{plural(whole.txns.length, 'betaling', 'betalingen')} · {euro(Math.abs(whole.total))}{unsorted ? '' : ` · nu in ${category.name}`}</>}
          current={unsorted ? null : category.id}
          incoming={whole.txns.every((t) => t.cents > 0)}
          onPick={(target) => {
            if (target.id !== category.id) move(whole, target)
            setMoving(null)
          }}
          onClose={() => setMoving(null)} />
      )}
      {taking && <TakeOver s={s} only={taking} onClose={() => setTaking(null)} />}
    </>
  )
}

/** De hoogte van het vlak waarin de staven staan, in pixels. */
const PLOT = 120

/**
 * Twaalf maanden naast elkaar. Eén reeks, dus één kleur. Zonder gekozen maand tellen alle staven mee
 * en zijn ze allemaal vol; met een gekozen maand is alleen die vol en de rest teruggezet, zodat de
 * kleur zegt waar de lijst eronder over gaat. Een tik op een staaf kiest die maand. De stippellijn
 * is het gemiddelde; boven de hoogste staaf, of de staaf die je aanwijst, staat het bedrag.
 */
function MonthBars({ bars, month, average, oldest, onPick }: {
  bars: { ym: string; net: number }[]; month: string; average: number; oldest: string; onPick: (ym: string) => void
}) {
  const [hover, setHover] = useState<string | null>(null)
  const max = Math.max(average, ...bars.map((bar) => bar.net), 1)
  const px = (value: number) => Math.round((Math.max(0, value) / max) * PLOT * 10) / 10
  const top = bars.reduce((best, bar) => (bar.net > best.net ? bar : best), bars[0])
  const capped = hover ?? (month || top.net <= 0 ? null : top.ym)
  return (
    <div className={`chart${month ? '' : ' is-all'}`}>
      <div className="chart-plot has-caps" onPointerLeave={() => setHover(null)}>
        {bars.map((bar) => (
          <button key={bar.ym} className={`chart-col${bar.ym === month ? ' is-selected' : ''}`} disabled={bar.ym < oldest}
            onPointerEnter={(event) => event.pointerType === 'mouse' && setHover(bar.ym)}
            onFocus={(event) => event.currentTarget.matches(':focus-visible') && setHover(bar.ym)} onBlur={() => setHover(null)}
            onClick={() => onPick(bar.ym)} aria-label={`${monthName(bar.ym)}: ${euro(bar.net)}`} aria-pressed={bar.ym === month}>
            {bar.net > 0 && <span className="chart-bar" style={{ height: px(bar.net) }} />}
            {capped === bar.ym && <span className="chart-cap" style={{ bottom: px(bar.net) + 4 }}>{euro(bar.net)}</span>}
          </button>
        ))}
        {average > 0 && <div className="chart-line" style={{ bottom: px(average) }} />}
      </div>
      <div className="chart-axis">
        {bars.map((bar) => <span key={bar.ym} className={bar.ym === month ? 'is-selected' : bar.ym < oldest ? 'is-off' : ''}>{monthShort(bar.ym)}</span>)}
      </div>
    </div>
  )
}
