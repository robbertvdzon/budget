import { useState } from 'react'
import { itemsDue, planned, planView, reorderCategories, useStore, type Category, type Item, type SavingPlan, type State } from '../store'
import { chosenPlan, pastOf, pastYears, rowOf, setLook, useLook, type Row } from '../outlook'
import { euro, monthName, monthShort, monthSpan, plural } from '../format'
import { CategoryBadge, Icon, PageHeader } from '../ui'
import { CategoryEditor } from './CategoryEditor'
import { ApplySheet, ManageSheet, NewPlan, planSummary } from './Plans'
import { comingMonths, usual } from './budgetParts'

/** Een bedrag in een cel; wat op nul uitkomt is een streepje, zodat de gevulde cellen opvallen. */
const cell = (cents: number) => (Math.abs(cents) < 50 ? <span className="ct-none">–</span> : euro(cents))
/** Wat er per saldo overblijft: groen met een plus, rood met een min. */
const left = (cents: number) => (Math.abs(cents) < 50 ? <span className="ct-none">–</span>
  : <span className={cents < 0 ? 'is-short' : 'is-left'}>{cents > 0 ? '+ ' : ''}{euro(cents)}</span>)

/**
 * Alle categorieën in één tabel. Per categorie naast elkaar: wat er is uitgegeven, wat het blijft
 * kosten als er niets verandert, wat er in het budget staat en wat het gekozen besparingsplan ervan
 * maakt. Onderaan of dat samen uitkomt. Een regel opent de pagina van die categorie; daar vul je het
 * budget en het plan in. Op een telefoon blijven de twee kolommen over waar het om gaat.
 */
export function Categories() {
  const s = useStore()
  const look = useLook()
  const plan = chosenPlan(s, look)
  const past = pastOf(s, look.past)
  const ahead = comingMonths()
  const [adding, setAdding] = useState(false)
  const [ordering, setOrdering] = useState(false)
  const [naming, setNaming] = useState(false)
  const [managing, setManaging] = useState(false)
  const [applying, setApplying] = useState(false)
  const yearly = look.per === 'Y'
  const times = yearly ? 12 : 1
  const rows = (kind: Category['kind']) => s.categories.filter((c) => c.kind === kind).map((c) => rowOf(s, c, plan, past, ahead))
  const income = rows('INCOME')
  const expense = rows('EXPENSE')
  const excluded = rows('EXCLUDED')
  const spentOf = (row: Row) => (yearly ? row.spent.total : row.spent.average)
  /** Wat het budget (of het plan) scheelt met niets doen; zonder budget valt er niets te vergelijken. */
  const savingOf = (row: Row) => {
    const target = plan ? row.plan : row.budget
    return target < 50 ? 0 : (row.idle - target) * times
  }
  const sum = (list: Row[], value: (row: Row) => number) => list.reduce((total, row) => total + value(row), 0)
  const totals = (list: Row[]) => ({
    spent: sum(list, spentOf), idle: sum(list, (row) => row.idle) * times, budget: sum(list, (row) => row.budget) * times, plan: sum(list, (row) => row.plan) * times,
  })
  /** Categorieën waar wel geld heen gaat, maar waar nog geen budget voor staat: de optelling van het budget is dan niet af. */
  const bare = expense.filter((row) => row.budget < 50 && row.idle >= 50).length
  const totalIn = totals(income)
  const totalOut = totals(expense)
  const saving = sum(expense, savingOf)
  const pastText = past.key === 'last' ? 'laatste 12 maanden' : past.key
  const spentNote = yearly ? (past.key === 'last' ? 'in 12 maanden' : `in ${past.key}`) : 'gemiddeld per maand'
  const perNote = yearly ? 'per jaar' : 'per maand'
  const summary = plan ? planSummary(s, plan) : ''
  const move = (c: Category, delta: number) => {
    const same = s.categories.filter((x) => x.kind === c.kind)
    const other = same[same.indexOf(c) + delta]
    if (!other) return
    const ids = s.categories.map((x) => x.id)
    const a = ids.indexOf(c.id)
    const b = ids.indexOf(other.id)
    ids[a] = other.id
    ids[b] = c.id
    void reorderCategories(ids)
  }

  const head = (title: string, spent: string, idle: string, save: boolean) => (
    <div className="ct-row ct-head">
      <span className="ct-name">{title}</span>
      {!ordering && (
        <>
          <span className="ct-num c-spent">{spent}<small>{spentNote}</small></span>
          <span className="ct-num c-idle">{idle}<small>{perNote}</small></span>
          <span className="ct-num c-budget">Budget<small>{perNote}</small></span>
          {plan && <span className="ct-num c-plan">{plan.name}<small>plan, {perNote}</small></span>}
          <span className="ct-num c-save">{save && <>Besparing<small>naast niets doen</small></>}</span>
        </>
      )}
    </div>
  )
  const line = (row: Row, index: number, list: Row[]) => {
    const c = row.category
    const save = savingOf(row)
    const name = (
      <span className="ct-name">
        <CategoryBadge category={c} size={30} />
        <span className="ct-title">
          {c.name}
          {row.open > 0 && <small className="state-warn">{plural(row.open, 'betaling', 'betalingen')} niet herkend</small>}
        </span>
        {!ordering && row.uneven && (
          <span className="mini-bars" aria-hidden="true" title="Het budget verschilt per maand">
            {row.uneven.map((value, i) => <i key={ahead[i]} className={value > usual(row.uneven!) ? 'is-high' : ''} style={{ height: `${(value / Math.max(...row.uneven!, 1)) * 100}%` }} />)}
          </span>
        )}
      </span>
    )
    if (ordering) {
      return (
        <div key={c.id} className="ct-row">
          {name}
          <button className="icon-button" aria-label={`${c.name} omhoog`} disabled={index === 0 || s.busy > 0} onClick={() => move(c, -1)}><span className="rot-up"><Icon name="left" size={16} /></span></button>
          <button className="icon-button" aria-label={`${c.name} omlaag`} disabled={index === list.length - 1 || s.busy > 0} onClick={() => move(c, 1)}><span className="rot-down"><Icon name="left" size={16} /></span></button>
        </div>
      )
    }
    return (
      <a key={c.id} className="ct-row ct-link" href={`#/categorie/${c.id}`}>
        {name}
        <span className="ct-num c-spent">{cell(spentOf(row))}</span>
        {c.kind === 'EXCLUDED' ? <span className="ct-num ct-wide ct-none">telt niet mee in het budget</span> : (
          <>
            <span className="ct-num c-idle">{cell(row.idle * times)}</span>
            <span className="ct-num c-budget">{row.budget < 50 && row.idle >= 50 && c.kind === 'EXPENSE' ? <span className="state-warn ct-bare">geen</span> : cell(row.budget * times)}</span>
            {plan && <span className={`ct-num c-plan${Math.round(row.plan) !== Math.round(row.budget) ? ' is-changed' : ''}`}>{cell(row.plan * times)}</span>}
            <span className="ct-num c-save">
              {c.kind !== 'EXPENSE' || Math.abs(save) < 50 ? <span className="ct-none">–</span>
                : save > 0 ? <span className="is-left">{euro(save)}</span> : <span className="state-warn">{euro(-save)} meer</span>}
            </span>
          </>
        )}
      </a>
    )
  }
  const total = (label: string, t: ReturnType<typeof totals>, save?: number, note?: string) => (
    <div className="ct-row ct-total">
      <span className="ct-name"><span className="ct-title">{label}{note && <small className="state-warn">{note}</small>}</span></span>
      <span className="ct-num c-spent">{cell(t.spent)}</span>
      <span className="ct-num c-idle">{cell(t.idle)}</span>
      <span className="ct-num c-budget">{cell(t.budget)}</span>
      {plan && <span className="ct-num c-plan">{cell(t.plan)}</span>}
      <span className="ct-num c-save">{save === undefined || Math.abs(save) < 50 ? '' : save > 0 ? <span className="is-left">{euro(save)}</span> : <span className="state-warn">{euro(-save)} meer</span>}</span>
    </div>
  )

  return (
    <div className="page page-wide">
      <PageHeader title="Categorieën">
        <button className="button button-small" onClick={() => setOrdering(!ordering)}>{ordering ? 'Klaar' : 'Volgorde'}</button>
        <button className="button button-small" onClick={() => setAdding(true)}><Icon name="plus" size={16} /><span className="wide-only"> Categorie</span></button>
      </PageHeader>

      {!ordering && (
        <div className="toolbar ct-tools">
          <div className="segmented" role="group" aria-label="Per maand of per jaar">
            <button className={yearly ? '' : 'is-active'} aria-pressed={!yearly} onClick={() => setLook({ per: 'M' })}>per maand</button>
            <button className={yearly ? 'is-active' : ''} aria-pressed={yearly} onClick={() => setLook({ per: 'Y' })}>per jaar</button>
          </div>
          <label className="ct-pick">
            <span>Uitgegeven in</span>
            <select value={past.key} onChange={(event) => setLook({ past: event.target.value })}>
              <option value="last">de laatste 12 maanden</option>
              {pastYears(s).map((year) => <option key={year} value={year}>{year}</option>)}
            </select>
          </label>
          {s.plans.length > 0 && (
            <label className="ct-pick">
              <span>Plan</span>
              <select value={plan?.id ?? 0} onChange={(event) => setLook({ plan: Number(event.target.value) })}>
                {s.plans.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </label>
          )}
          <button className="link" disabled={s.plans.length >= 8} onClick={() => setNaming(true)}>+ {s.plans.length > 0 ? 'Nieuw plan' : 'Besparingsplan'}</button>
        </div>
      )}
      {ordering && <p className="muted">Zet de categorieën met de pijlen in de volgorde die je wilt. Die volgorde geldt overal in de app.</p>}

      <div className={`card ct${plan ? ' has-plan' : ''}${ordering ? ' is-ordering' : ''}`}>
        {income.length > 0 && head('Inkomsten', 'Ontvangen', 'Als er niets verandert', false)}
        {income.map(line)}
        {!ordering && income.length > 1 && total('Inkomsten samen', totalIn)}
        {head('Uitgaven', 'Uitgegeven', 'Als je niets doet', true)}
        {expense.map(line)}
        {!ordering && total('Uitgaven samen', totalOut, saving, bare > 0 ? `${plural(bare, 'categorie', 'categorieën')} nog zonder budget` : undefined)}
        {!ordering && income.length > 0 && (
          <div className="ct-row ct-total ct-balance">
            <span className="ct-name">Over of tekort</span>
            <span className="ct-num c-spent">{left(totalIn.spent - totalOut.spent)}</span>
            <span className="ct-num c-idle">{left(totalIn.idle - totalOut.idle)}</span>
            <span className="ct-num c-budget">{left(totalIn.budget - totalOut.budget)}</span>
            {plan && <span className="ct-num c-plan">{left(totalIn.plan - totalOut.plan)}</span>}
            <span className="ct-num c-save" />
          </div>
        )}
        {excluded.length > 0 && (
          <div className="ct-row ct-head">
            <span className="ct-name">Telt niet mee</span>
            {!ordering && <span className="ct-num c-spent">Per saldo eraf<small>{spentNote}</small></span>}
          </div>
        )}
        {excluded.map(line)}
      </div>

      {!ordering && (
        <p className="muted small">
          <strong>Uitgegeven</strong>: {yearly ? `alles in ${past.key === 'last' ? 'de laatste 12 maanden' : past.key}` : past.full.length > 0
            ? `het gemiddelde van de volle maanden (${monthSpan(past.full[0], past.full.at(-1)!, true)})` : `nog geen volle maand in ${pastText}`}.
          {' '}<strong>Als je niets doet</strong>: wat terugkomt tegen de prijs van nu, plus het gemiddelde van al het andere; een abonnement dat is opgehouden telt niet meer mee.
          {' '}<strong>Budget</strong>{plan && <> en <strong>{plan.name}</strong></>}: het gemiddelde over de komende twaalf maanden ({monthSpan(ahead[0], ahead[11], true)}).
          {' '}<strong>Besparing</strong>: wat het {plan ? 'plan' : 'budget'} scheelt met niets doen{bare > 0 && '; een categorie zonder budget telt daarin niet mee'}.
          {' '}Tik op een categorie om het budget{plan && ' en het plan'} in te vullen.
        </p>
      )}

      {!ordering && plan && (
        <section className="card plan-card">
          <div className="plan-head">
            <span className="plan-label">Besparingsplan</span>
            <strong>{plan.name}</strong>
          </div>
          <p className="muted small">
            {summary ? `${summary[0].toUpperCase()}${summary.slice(1)}. Dat is ${euro(Math.abs(totalOut.budget - totalOut.plan))} ${perNote} ${totalOut.plan <= totalOut.budget ? 'minder' : 'meer'} dan het budget. `
              : 'Dit plan verandert nog niets. Open een categorie en kies bij Budget en besparing wat je stopt of wat lager kan. '}
            Je budget zelf verandert pas als je het plan doorvoert.
          </p>
          <div className="plan-actions">
            <button className="button button-primary button-small" disabled={!summary || s.busy > 0} onClick={() => setApplying(true)}>Doorvoeren in het budget</button>
            <button className="link" onClick={() => setManaging(true)}>Naam wijzigen, kopie maken of verwijderen</button>
          </div>
        </section>
      )}

      {!ordering && <Coming s={plan ? planView(s, plan) : s} ahead={ahead} plan={plan} />}

      {adding && <CategoryEditor s={s} category={null} onClose={() => setAdding(false)} />}
      {naming && <NewPlan s={s} onClose={() => setNaming(false)} />}
      {managing && plan && <ManageSheet s={s} plan={plan} onClose={() => setManaging(false)} />}
      {applying && plan && <ApplySheet s={s} plan={plan} summary={summary} saved={(totalOut.budget - totalOut.plan) / times} onClose={() => setApplying(false)} />}
    </div>
  )
}

/**
 * De komende twaalf maanden naast elkaar: wat er volgens het budget (of het gekozen plan) per maand
 * uitgaat, met een streep voor wat er binnenkomt. Wat niet elke maand komt (een kwartaalnota, een
 * jaarpremie, een vakantie) maakt zichtbaar welke maanden duurder zijn; wijs een maand aan en je
 * ziet wat er dan bij komt.
 */
function Coming({ s, ahead, plan }: { s: State; ahead: string[]; plan?: SavingPlan }) {
  const [shown, setShown] = useState<string | null>(null)
  const expense = s.categories.filter((c) => c.kind === 'EXPENSE')
  const income = s.categories.filter((c) => c.kind === 'INCOME')
  const incomeIds = new Set(income.map((c) => c.id))
  const data = ahead.map((ym) => ({
    ym,
    out: expense.reduce((sum, c) => sum + planned(s, c, ym), 0),
    in: income.reduce((sum, c) => sum + planned(s, c, ym), 0),
    extra: [...income, ...expense].flatMap((c) => itemsDue(s, c.id, ym)).filter((item) => item.every !== 1).sort((a, b) => b.amount - a.amount),
  }))
  const max = Math.max(1, ...data.map((d) => Math.max(d.out, d.in)))
  if (data.every((d) => d.out === 0 && d.in === 0)) return null
  const common = usual(data.map((d) => d.out))
  const top = data.reduce((best, d) => (d.out > best.out ? d : best), data[0])
  const anyIn = data.some((d) => d.in > 0)
  const picked = data.find((d) => d.ym === shown)
  const label = (item: Item) => `${item.name} ${incomeIds.has(item.categoryId) ? '+ ' : ''}${euro(Math.round(item.amount * 100))}`
  return (
    <section>
      <h2 className="section-title">De komende twaalf maanden{plan && `, met ${plan.name}`}</h2>
      <div className="card">
        <div className="chart">
          <div className="chart-readout">
            {picked ? (
              <>
                <strong>{euro(picked.out)}</strong>
                <span className="muted">uit in {monthName(picked.ym)}{anyIn && ` · ${euro(picked.in)} in`}</span>
                {anyIn && <span className={picked.in - picked.out < 0 ? 'is-short' : 'is-left'}>{euro(Math.abs(picked.in - picked.out))} {picked.in - picked.out < 0 ? 'tekort' : 'over'}</span>}
              </>
            ) : top.out > common ? (
              <span className="muted">Een gewone maand kost <strong>{euro(common)}</strong>; de duurste is {monthName(top.ym, false)} met <strong>{euro(top.out)}</strong>. Wijs een maand aan om te zien wat er dan bij komt.</span>
            ) : (
              <span className="muted">Elke maand is even duur: <strong>{euro(common)}</strong>.</span>
            )}
          </div>
          <div className="chart-plot" onMouseLeave={() => setShown(null)}>
            {data.map((d) => (
              <button key={d.ym} className={`chart-col plan-col${d.ym === shown ? ' is-selected' : ''}`}
                onMouseEnter={() => setShown(d.ym)} onFocus={() => setShown(d.ym)} onBlur={() => setShown(null)} onClick={() => setShown(d.ym)}
                aria-label={`${monthName(d.ym)}: ${euro(d.out)} uitgaven${anyIn ? `, ${euro(d.in)} inkomsten` : ''}`}>
                <span className={`plan-bar${d.out > common ? ' is-high' : ''}`} style={{ height: `${(d.out / max) * 100}%` }} />
                {d.in > 0 && <span className="in-tick" style={{ bottom: `${(d.in / max) * 100}%` }} />}
              </button>
            ))}
          </div>
          <div className="chart-axis">
            {data.map((d) => <span key={d.ym} className={d.ym === shown ? 'is-selected' : ''}>{monthShort(d.ym)}</span>)}
          </div>
          <div className="chart-legends muted">
            <span className="chart-legend"><span className="legend-box is-plan" /> uitgaven volgens {plan ? 'het plan' : 'het budget'}</span>
            {top.out > common && <span className="chart-legend"><span className="legend-box is-spent" /> duurder dan een gewone maand</span>}
            {anyIn && <span className="chart-legend"><span className="in-key" /> inkomsten</span>}
          </div>
          {picked && (
            <p className="muted small">
              {picked.extra.length > 0 ? `In ${monthName(picked.ym, false)} komt erbij: ${picked.extra.map(label).join(' · ')}.` : `In ${monthName(picked.ym, false)} valt niets dat niet elke maand komt.`}
            </p>
          )}
        </div>
      </div>
    </section>
  )
}
