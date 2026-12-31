import { useState } from 'react'
import { activeBudget, categoryBudget, lineOf, period, postsOf, reorderCategories, useStore, type Budget, type Category, type State } from '../store'
import { pastOf, pastText, pastYears, setLook, shownBudgets, spentIn, sumOver, useLook, yearOf, type Spent } from '../outlook'
import { euro, monthName, monthShort, plural } from '../format'
import { CategoryBadge, GiftSwitch, go, Icon, PageHeader } from '../ui'
import { CategoryEditor } from './CategoryEditor'
import { BudgetsSheet } from './Budgets'
import { usual } from './budgetParts'

/** Een bedrag in een cel; wat op nul uitkomt is een streepje, zodat de gevulde cellen opvallen. */
const cell = (cents: number) => (Math.abs(cents) < 50 ? <span className="ct-none">–</span> : euro(cents))
/** Wat er per saldo overblijft: groen met een plus, rood met een min. */
const left = (cents: number) => (Math.abs(cents) < 50 ? <span className="ct-none">–</span>
  : <span className={cents < 0 ? 'is-short' : 'is-left'}>{cents > 0 ? '+ ' : ''}{euro(cents)}</span>)

/** Eén categorie in de tabel: wat er is uitgegeven en per getoond budget het bedrag over zijn hele jaar, in centen. */
interface Row {
  category: Category
  spent: Spent
  budgets: number[]
  open: number
}

/**
 * Alle categorieën in één tabel. Per categorie naast elkaar wat er werkelijk is uitgegeven en wat elk
 * gekozen budget ervoor reserveert. Bovenaan wat nog niet is ingedeeld, onderaan of het samen
 * uitkomt. Een regel opent de pagina van die categorie, met zijn posten.
 */
export function Categories() {
  const s = useStore()
  const look = useLook()
  const past = pastOf(s, look.past)
  const budgets = shownBudgets(s, look)
  const [adding, setAdding] = useState(false)
  const [ordering, setOrdering] = useState(false)
  const [managing, setManaging] = useState(false)
  const yearly = look.per === 'Y'
  const per = (yearTotal: number) => (yearly ? yearTotal : yearTotal / 12)
  const rowOf = (c: Category): Row => {
    let open = 0
    for (const ym of past.months) open += period(s, ym).byCat.get(c.id)?.open ?? 0
    return { category: c, spent: spentIn(s, c, past), budgets: budgets.map((b) => yearOf(s, b, { category: c.id })), open }
  }
  const rows = (kind: Category['kind']) => s.categories.filter((c) => c.kind === kind).map(rowOf)
  const income = rows('INCOME')
  const expense = rows('EXPENSE')
  const excluded = rows('EXCLUDED')
  const spentOf = (spent: Spent) => (yearly ? spent.total : spent.average)
  const unsorted = sumOver(past, (ym) => period(s, ym).unknownOut.net)
  const unsortedCount = past.months.reduce((sum, ym) => sum + period(s, ym).unknownOut.count + period(s, ym).unknownIn.count, 0)
  const totals = (list: Row[], extra = 0) => ({
    spent: list.reduce((sum, row) => sum + spentOf(row.spent), 0) + extra,
    budgets: budgets.map((_, i) => per(list.reduce((sum, row) => sum + row.budgets[i], 0))),
  })
  const totalIn = totals(income)
  const totalOut = totals(expense, spentOf(unsorted))
  const spentNote = yearly ? (past.key === 'last' ? 'in 12 maanden' : `in ${past.key}`) : 'gem. per maand'
  const perNote = yearly ? 'per jaar' : 'per maand'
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
  const cols = ` cols-${Math.min(5, 1 + budgets.length)}`
  const extra = (i: number) => (i === 0 ? '' : i === 1 ? ' c-extra' : ' c-extra c-more')

  const head = (title: string, spent: string) => (
    <div className="ct-row ct-head">
      <span className="ct-name">{title}</span>
      {!ordering && (
        <>
          <span className="ct-num c-spent">{spent}<small>{spentNote}</small></span>
          {budgets.map((b, i) => (
            <span key={b.id} className={`ct-num c-budget${extra(i)}`}>{b.active && '★ '}{b.name}<small>{perNote}</small></span>
          ))}
        </>
      )}
    </div>
  )
  const line = (row: Row, index: number, list: Row[]) => {
    const c = row.category
    const name = (
      <span className="ct-name">
        <CategoryBadge category={c} size={30} />
        <span className="ct-title">
          {c.name}
          {row.open > 0 && <small className="state-warn">{plural(row.open, 'betaling', 'betalingen')} niet herkend</small>}
        </span>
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
        <span className="ct-num c-spent">{cell(spentOf(row.spent))}</span>
        {c.kind === 'EXCLUDED' ? <span className="ct-num ct-wide ct-none">telt niet mee in het budget</span> : budgets.map((b, i) => (
          <span key={b.id} className={`ct-num c-budget${extra(i)}${i > 0 && Math.round(row.budgets[i]) !== Math.round(row.budgets[0]) ? ' is-changed' : ''}`}>
            {cell(per(row.budgets[i]))}
          </span>
        ))}
      </a>
    )
  }
  const total = (label: string, t: ReturnType<typeof totals>) => (
    <div className="ct-row ct-total">
      <span className="ct-name"><span className="ct-title">{label}</span></span>
      <span className="ct-num c-spent">{cell(t.spent)}</span>
      {budgets.map((b, i) => <span key={b.id} className={`ct-num c-budget${extra(i)}`}>{cell(t.budgets[i])}</span>)}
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
            <span>Werkelijk in</span>
            <select value={past.key} onChange={(event) => setLook({ past: event.target.value })}>
              <option value="last">de laatste 12 maanden</option>
              {pastYears(s).map((year) => <option key={year} value={year}>{year}</option>)}
            </select>
          </label>
          <GiftSwitch s={s} />
          <button className="link" onClick={() => setManaging(true)}>Budgetten en kolommen</button>
        </div>
      )}
      {ordering && <p className="muted">Zet de categorieën met de pijlen in de volgorde die je wilt. Die volgorde geldt overal in de app.</p>}

      {!ordering && unsortedCount > 0 && (
        <button className="card banner-warn" onClick={() => go('#/nakijken')}>
          <Icon name="warn" size={18} />
          <span>{plural(unsortedCount, 'betaling is', 'betalingen zijn')} in {pastText(past)} nog niet ingedeeld. Die tellen nog bij geen enkele categorie.</span>
          <strong>Indelen</strong>
        </button>
      )}

      <div className={`card ct${cols}${ordering ? ' is-ordering' : ''}`}>
        {income.length > 0 && head('Inkomsten', 'Ontvangen')}
        {income.map(line)}
        {!ordering && income.length > 1 && total('Inkomsten samen', totalIn)}
        {head('Uitgaven', 'Werkelijk')}
        {expense.map(line)}
        {!ordering && Math.abs(spentOf(unsorted)) >= 50 && (
          <a className="ct-row ct-link" href="#/nakijken">
            <span className="ct-name"><span className="badge-blank">?</span><span className="ct-title">Nog niet ingedeeld<small className="muted">tik om in te delen</small></span></span>
            <span className="ct-num c-spent">{cell(spentOf(unsorted))}</span>
            {budgets.map((b, i) => <span key={b.id} className={`ct-num c-budget${extra(i)}`}><span className="ct-none">–</span></span>)}
          </a>
        )}
        {!ordering && total('Uitgaven samen', totalOut)}
        {!ordering && income.length > 0 && (
          <div className="ct-row ct-total ct-balance">
            <span className="ct-name">Over of tekort</span>
            <span className="ct-num c-spent">{left(totalIn.spent - totalOut.spent)}</span>
            {budgets.map((b, i) => <span key={b.id} className={`ct-num c-budget${extra(i)}`}>{left(totalIn.budgets[i] - totalOut.budgets[i])}</span>)}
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
          <strong>Werkelijk</strong>: {yearly ? `alles in ${pastText(past)}` : past.full.length > 0
            ? `het gemiddelde van de volle maanden in ${pastText(past)}` : `nog geen volle maand in ${pastText(past)}`}.
          {' '}<strong>Budgetten</strong>: {yearly ? 'het hele jaar van het budget' : 'het gemiddelde per maand over het jaar van het budget'}; ★ is het actieve budget.
          {budgets.length > 1 && ' Een afwijkend bedrag in een ander budget is gekleurd.'}
          {' '}Tik op een categorie voor de posten en om het budget in te vullen.
        </p>
      )}

      {!ordering && <Coming s={s} budget={activeBudget(s)} />}

      {adding && <CategoryEditor s={s} category={null} onClose={() => setAdding(false)} />}
      {managing && <BudgetsSheet s={s} onClose={() => setManaging(false)} />}
    </div>
  )
}

/**
 * De twaalf maanden van het actieve budget naast elkaar: wat er per maand uitgaat, met een streep voor
 * wat er binnenkomt. Wat niet elke maand komt (een kwartaalnota, een jaarpremie, een vakantie) maakt
 * zichtbaar welke maanden duurder zijn; wijs een maand aan en je ziet wat er dan bij komt.
 */
function Coming({ s, budget }: { s: State; budget: Budget | undefined }) {
  const [shown, setShown] = useState<string | null>(null)
  if (!budget) return null
  const expense = s.categories.filter((c) => c.kind === 'EXPENSE')
  const income = s.categories.filter((c) => c.kind === 'INCOME')
  const ahead = Array.from({ length: 12 }, (_, i) => `${budget.year}-${String(i + 1).padStart(2, '0')}`)
  // Wat niet elke maand hetzelfde is: die posten maken een maand duurder (of rijker).
  const uneven = [...income, ...expense].flatMap((c) => postsOf(s, c.id).map((p) => ({ p, c, line: lineOf(s, budget, p.id) })))
    .filter((x) => x.line && new Set(x.line).size > 1)
  const data = ahead.map((ym, i) => ({
    ym,
    out: expense.reduce((sum, c) => sum + categoryBudget(s, budget, c.id, ym), 0),
    in: income.reduce((sum, c) => sum + categoryBudget(s, budget, c.id, ym), 0),
    extra: uneven.filter((x) => x.line![i] > usual(x.line!)).sort((a, b) => b.line![i] - a.line![i])
      .map((x) => `${x.p.type === 'O' ? `${x.c.name} (overig)` : x.p.name} ${x.c.kind === 'INCOME' ? '+ ' : ''}${euro(x.line![i])}`),
  }))
  const max = Math.max(1, ...data.map((d) => Math.max(d.out, d.in)))
  if (data.every((d) => d.out === 0 && d.in === 0)) return null
  const common = usual(data.map((d) => d.out))
  const top = data.reduce((best, d) => (d.out > best.out ? d : best), data[0])
  const anyIn = data.some((d) => d.in > 0)
  const picked = data.find((d) => d.ym === shown)
  return (
    <section>
      <h2 className="section-title">{budget.name}, per maand</h2>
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
            <span className="chart-legend"><span className="legend-box is-plan" /> uitgaven volgens het budget</span>
            {top.out > common && <span className="chart-legend"><span className="legend-box is-spent" /> duurder dan een gewone maand</span>}
            {anyIn && <span className="chart-legend"><span className="in-key" /> inkomsten</span>}
          </div>
          {picked && (
            <p className="muted small">
              {picked.extra.length > 0 ? `In ${monthName(picked.ym, false)} komt erbij: ${picked.extra.join(' · ')}.` : `In ${monthName(picked.ym, false)} valt niets extra's.`}
            </p>
          )}
        </div>
      </div>
    </section>
  )
}
