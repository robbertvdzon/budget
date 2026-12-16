import { useState } from 'react'
import { active, averages, categoryMap, isFixed, itemsByCategory, monthBudget as monthBudgetOf, months, period, saveBudgets, UNKNOWN, useStore, yearBudget, type Category, type Item, type State } from '../store'
import { perMonth, recurringByCategory } from '../recurring'
import { daysInMonth, euro, monthName, monthShort, parseEuro, plural, today } from '../format'
import { budgetLevel, CategoryBadge, Empty, go, Icon, Meter, PageHeader, Sheet } from '../ui'
import { RecurringRow } from './Fixed'
import { ItemEditor, ItemRow, TakeOver, inBudget } from './Items'
import { TxnRow } from './TxnRow'

/**
 * Eén categorie over een heel kalenderjaar: het totaal, het gemiddelde per maand, de twaalf maanden
 * naast elkaar en wat er vast terugkomt. Daaronder de betalingen van de maand die je aantikt.
 */
export function CategoryDetail({ id, month }: { id: number; month: string }) {
  const s = useStore()
  const [editing, setEditing] = useState(false)
  const [post, setPost] = useState<Item | 'new' | 'takeover' | null>(null)
  const category = categoryMap(s).get(id)
  if (!category) {
    return (
      <div className="page">
        <PageHeader title="Categorie" backTo="#/" />
        <Empty icon="🤷" title="Deze categorie bestaat niet meer" />
      </div>
    )
  }
  const current = today().slice(0, 7)
  const year = month.slice(0, 4)
  const income = category.kind === 'INCOME'
  const sign = income ? -1 : 1
  const available = months(s)
  const oldest = available.at(-1) ?? current
  const firstYear = oldest.slice(0, 4)
  const lastYear = current.slice(0, 4)
  const data = Array.from({ length: 12 }, (_, i) => {
    const ym = `${year}-${String(i + 1).padStart(2, '0')}`
    return { ym, net: (period(s, ym).byCat.get(id)?.net ?? 0) * sign }
  })
  const yearNet = data.reduce((sum, d) => sum + d.net, 0)
  const monthNet = data.find((d) => d.ym === month)?.net ?? 0

  // Het gemiddelde gaat over volle maanden: niet de lopende maand en niet de eerste, halve maand met gegevens.
  const firstDate = active(s).at(-1)?.date
  const half = firstDate && Number(firstDate.slice(8, 10)) > 3 ? firstDate.slice(0, 7) : ''
  let counted = data.filter((d) => d.ym >= oldest && d.ym < current && d.ym !== half)
  if (counted.length === 0) counted = data.filter((d) => d.ym >= oldest && d.ym <= current)
  const average = counted.length > 0 ? counted.reduce((sum, d) => sum + d.net, 0) / counted.length : 0
  const span = counted.length === 0 ? '' : counted.length === 1 ? monthName(counted[0].ym, false)
    : `${monthShort(counted[0].ym)} t/m ${monthShort(counted.at(-1)!.ym)}`

  // Het budget is het wisselende bedrag plus wat er in de maand (of het jaar) vast valt.
  const yearly = category.period === 'Y'
  const budget = yearly ? yearBudget(s, category, year) : 0
  const budgets = data.map((d) => monthBudgetOf(s, category, d.ym))
  const monthBudget = monthBudgetOf(s, category, month)
  const hasBudget = yearly ? budget > 0 : budgets.some((value) => value > 0)
  const items = category.kind === 'EXPENSE' ? itemsByCategory(s).get(id) ?? [] : []
  const streams = category.kind === 'EXPENSE' ? recurringByCategory(s).get(id) ?? [] : []
  const fixed = streams.reduce((sum, r) => sum + perMonth(r), 0)
  const missing = streams.filter((r) => !inBudget(s, r)).length
  const txns = active(s).filter((t) => t.cat === id && t.ym === month)
  const dayPart = Number(today().slice(8, 10)) / daysInMonth(current)
  const yearMarker = year === lastYear ? (Number(current.slice(5, 7)) - 1 + dayPart) / 12 : undefined
  const yearLevel = yearly && budget ? budgetLevel(yearNet, budget, s.settings.warnAt) : 'ok'
  const monthLevel = monthBudget ? budgetLevel(monthNet, monthBudget, s.settings.warnAt) : 'ok'
  const toYear = (y: number) => go(`#/categorie/${id}?m=${String(y) === lastYear ? current : `${y}-12`}`, true)

  return (
    <div className="page">
      <PageHeader title={category.name} backTo="#/" />
      {(category.description || category.kind === 'EXPENSE') && (
        <p className="muted category-about">
          {category.kind === 'EXPENSE' && category.sys !== UNKNOWN && <span className={`nature${isFixed(s, category) ? ' is-fixed' : ''}`}>{isFixed(s, category) ? 'Vaste lasten' : 'Wisselend'}</span>}
          {category.description}
        </p>
      )}

      <div className="month-switch">
        <button className="icon-button" aria-label="Vorig jaar" disabled={year <= firstYear} onClick={() => toYear(Number(year) - 1)}>
          <Icon name="left" />
        </button>
        <strong>{year}</strong>
        <button className="icon-button" aria-label="Volgend jaar" disabled={year >= lastYear} onClick={() => toYear(Number(year) + 1)}>
          <Icon name="right" />
        </button>
      </div>

      <section className="card hero">
        <div className="hero-row">
          <CategoryBadge category={category} size={44} />
          <div>
            <div className="hero-label">{income ? 'Ontvangen' : 'Uitgegeven'} in {year}</div>
            <div className="hero-number hero-number-small">{euro(yearNet)}</div>
          </div>
        </div>
        <div className="stats">
          <div className="stat">
            <span className="stat-value">{euro(average)}</span>
            <span className="stat-label">gemiddeld per maand{span && ` (${span})`}</span>
          </div>
          {fixed > 0 && (
            <div className="stat">
              <span className="stat-value">{euro(fixed)}</span>
              <span className="stat-label">vast per maand</span>
            </div>
          )}
          {monthBudget > 0 && (
            <div className="stat">
              <span className="stat-value">{euro(monthBudget)}</span>
              <span className="stat-label">budget in {monthName(month, false)}</span>
            </div>
          )}
        </div>
        {category.kind === 'EXPENSE' && yearly && budget > 0 && (
          <>
            <Meter spent={yearNet} budget={budget} warnAt={s.settings.warnAt} marker={yearMarker} />
            <div className="hero-foot">
              <span className={`budget-state state-${yearLevel}`}>
                {yearLevel !== 'ok' && <Icon name="warn" size={14} />}
                {yearNet > budget ? `${euro(yearNet - budget)} boven het jaarbudget` : `Nog ${euro(budget - yearNet)} van ${euro(budget)} dit jaar`}
              </span>
            </div>
          </>
        )}
        {category.kind === 'EXPENSE' && (
          <div className="hero-foot">
            <span className="muted">{hasBudget ? '' : 'Geen budget ingesteld.'}</span>
            <button className="link" onClick={() => setEditing(true)}>{hasBudget ? 'Budget wijzigen' : 'Budget instellen'}</button>
          </div>
        )}
        {category.kind === 'EXCLUDED' && <p className="muted small">Deze categorie telt niet mee in het budget.</p>}
        {category.sys === UNKNOWN && (
          <>
            <p className="muted small">Hier staat wat de app niet herkent. Deel het in en het verhuist naar de goede categorie, ook de volgende keer.</p>
            <button className="button button-primary" onClick={() => go('#/nakijken')}>Indelen</button>
          </>
        )}
      </section>

      <section>
        <h2 className="section-title">Per maand in {year}</h2>
        <div className="card">
          <YearChart categoryId={id} data={data} month={month} current={current} average={average} budgets={budgets} />
        </div>
      </section>

      {streams.length > 0 && (
        <section>
          <h2 className="section-title">Terugkerend · {euro(fixed)} per maand</h2>
          <div className="card list">{streams.map((r) => <RecurringRow key={r.id} r={r} />)}</div>
        </section>
      )}

      {category.kind === 'EXPENSE' && category.sys !== UNKNOWN && (
        <section>
          <h2 className="section-title">Vast in het budget</h2>
          {items.length > 0
            ? <div className="card list">{items.map((item) => <ItemRow key={item.id} s={s} item={item} onEdit={setPost} />)}</div>
            : <p className="muted small">Hier komt wat vast terugkomt of in een bepaalde maand valt: de hypotheek, een jaarpremie, een kwartaalnota of een vakantie.</p>}
          <div className="button-row button-row-left">
            <button className="button" onClick={() => setPost('new')}><Icon name="plus" size={16} /> Toevoegen</button>
            {missing > 0 && <button className="button" onClick={() => setPost('takeover')}>Neem {plural(missing, 'vaste last', 'vaste lasten')} over</button>}
          </div>
        </section>
      )}

      <section>
        <h2 className="section-title">{monthName(month)} · {euro(monthNet)}</h2>
        {monthBudget > 0 && category.kind === 'EXPENSE' && (
          <div className="card month-budget">
            <div className="budget-top">
              <span className="row-title">{euro(monthNet)} van {euro(monthBudget)}</span>
              <span className={`budget-state state-${monthLevel}`}>
                {monthLevel !== 'ok' && <Icon name="warn" size={14} />}
                {monthNet > monthBudget ? `${euro(monthNet - monthBudget)} te veel` : `nog ${euro(monthBudget - monthNet)}`}
              </span>
            </div>
            <Meter spent={monthNet} budget={monthBudget} warnAt={s.settings.warnAt} marker={month === current ? dayPart : undefined} />
          </div>
        )}
        {txns.length > 0 && <div className="card list">{txns.map((t) => <TxnRow key={t.n} s={s} t={t} showCategory={false} />)}</div>}
        <p className="muted small center">
          {txns.length === 0 ? 'Geen betalingen in deze maand' : plural(txns.length, 'betaling', 'betalingen')}. Tik op een staaf voor een andere maand.
        </p>
      </section>

      {editing && <BudgetEditor s={s} category={category} onClose={() => setEditing(false)} />}
      {post === 'takeover' && <TakeOver s={s} categoryId={id} onClose={() => setPost(null)} />}
      {post !== null && post !== 'takeover' && (
        <ItemEditor s={s} item={post === 'new' ? undefined : post} categoryId={id} month={month} onClose={() => setPost(null)} />
      )}
    </div>
  )
}

/**
 * De twaalf maanden van het jaar. Eén reeks, dus één kleur; de gekozen maand is vol, de rest
 * teruggezet. De stippellijn is het gemiddelde; het streepje per maand is het budget van die maand,
 * dat hoger ligt in een maand waarin iets extra's valt.
 */
function YearChart({ categoryId, data, month, current, average, budgets }: {
  categoryId: number; data: { ym: string; net: number }[]; month: string; current: string; average: number; budgets: number[]
}) {
  const [hover, setHover] = useState<string | null>(null)
  const max = Math.max(average, ...budgets, ...data.map((d) => d.net), 1)
  const budget = budgets[data.findIndex((d) => d.ym === (hover ?? month))] ?? 0
  const shown = hover ?? month
  const value = data.find((d) => d.ym === shown)
  return (
    <div className="chart">
      <div className="chart-readout">
        <strong>{value ? euro(value.net) : '–'}</strong> <span className="muted">{monthName(shown)}</span>
      </div>
      <div className="chart-plot" onMouseLeave={() => setHover(null)}>
        {average > 0 && <div className="chart-line" style={{ bottom: `${(average / max) * 100}%` }} />}
        {data.map((d, index) => (
          <button key={d.ym} className={`chart-col${d.ym === month ? ' is-selected' : ''}`} disabled={d.ym > current}
            onMouseEnter={() => setHover(d.ym)} onFocus={() => setHover(d.ym)} onBlur={() => setHover(null)}
            onClick={() => go(`#/categorie/${categoryId}?m=${d.ym}`, true)}
            aria-label={`${monthName(d.ym)}: ${euro(d.net)}${budgets[index] > 0 ? `, budget ${euro(budgets[index])}` : ''}`} aria-pressed={d.ym === month}>
            <span className="chart-bar" style={{ height: `${Math.max(0, d.net / max) * 100}%` }} />
            {budgets[index] > 0 && <span className="chart-tick" style={{ bottom: `${(budgets[index] / max) * 100}%` }} />}
          </button>
        ))}
      </div>
      <div className="chart-axis">
        {data.map((d) => <span key={d.ym} className={d.ym === month ? 'is-selected' : d.ym > current ? 'is-future' : ''}>{monthShort(d.ym)}</span>)}
      </div>
      <div className="chart-legends muted">
        {average > 0 && <span className="chart-legend"><span className="chart-dash" /> gemiddeld {euro(average)}</span>}
        {budget > 0 && <span className="chart-legend"><span className="chart-solid" /> budget {monthShort(hover ?? month)} {euro(budget)}</span>}
      </div>
    </div>
  )
}

export function BudgetEditor({ s, category, onClose }: { s: State; category: Category; onClose: () => void }) {
  const [text, setText] = useState(category.budget ? String(category.budget).replace('.', ',') : '')
  const [per, setPer] = useState<'M' | 'Y'>(category.period)
  const average = averages(s)
  const monthly = (average.byCat.get(category.id) ?? 0) / 100
  // Wat al vast in het budget staat, hoeft niet nog eens in het wisselende bedrag.
  const inPosts = (itemsByCategory(s).get(category.id) ?? []).reduce((total, item) => total + (item.every > 0 ? item.amount / item.every : 0), 0)
  const rest = monthly - inPosts
  const suggestion = rest > 0 ? roundUp(per === 'Y' ? rest * 12 : rest) : 0
  const value = parseEuro(text)
  const save = async (budget: number | null) => {
    if (await saveBudgets([{ id: category.id, budget, period: per }], budget ? `Budget voor ${category.name}: € ${budget} per ${per === 'Y' ? 'jaar' : 'maand'}.` : `Budget voor ${category.name} verwijderd.`)) onClose()
  }
  return (
    <Sheet title={`Wisselend bedrag voor ${category.name}`} onClose={onClose}>
      <div className="field-row">
        <label className="field money">
          <span>Bedrag</span>
          <span className="money-input">
            <span aria-hidden="true">€</span>
            <input inputMode="decimal" value={text} onChange={(event) => setText(event.target.value)} placeholder="0" autoFocus
              onKeyDown={(event) => event.key === 'Enter' && value !== null && save(value || null)} />
          </span>
        </label>
        <div className="field">
          <span>Per</span>
          <div className="segmented">
            <button className={per === 'M' ? 'is-active' : ''} onClick={() => setPer('M')}>maand</button>
            <button className={per === 'Y' ? 'is-active' : ''} onClick={() => setPer('Y')}>jaar</button>
          </div>
        </div>
      </div>
      {suggestion > 0 && (
        <p className="muted small">
          Gemiddeld gaf je hier {euro(monthly * 100)} per maand aan uit (laatste {plural(average.months, 'maand', 'maanden')})
          {inPosts > 0 && `, waarvan ${euro(inPosts * 100)} al vast in het budget staat`}.{' '}
          <button className="link" onClick={() => setText(String(suggestion))}>Neem {euro(suggestion * 100)}</button>
        </p>
      )}
      <p className="muted small">Dit is wat je per {per === 'Y' ? 'jaar' : 'maand'} los uitgeeft. Wat vast in het budget staat, komt daar in zijn eigen maand bovenop.</p>
      <div className="button-row">
        {category.budget !== null && <button className="button" onClick={() => save(null)}>Geen budget</button>}
        <button className="button button-primary" disabled={value === null} onClick={() => save(value || null)}>Opslaan</button>
      </div>
    </Sheet>
  )
}

/** Een rond bedrag net boven het gemiddelde: op tientallen, boven de 500 op vijftigtallen. */
export function roundUp(amount: number): number {
  const step = amount >= 500 ? 50 : amount >= 100 ? 10 : 5
  return Math.ceil(amount / step) * step
}
