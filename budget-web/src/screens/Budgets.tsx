import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  averages, categoryMap, dueCents, holdings, isFixed, itemDue, itemsByCategory, itemsDue, postsPerMonth, saveBudgets, saveCategory, UNKNOWN,
  type Category, type Item, type State,
} from '../store'
import { recurring } from '../recurring'
import { inBudget, ItemEditor, itemWhen, TakeOver } from './Items'
import { addMonths, count, euro, monthName, monthShort, monthSpan, parseEuro, plural, roundUp, today } from '../format'
import { CategoryBadge, Icon, landingPlace, PageHeader, Sheet, useRoute } from '../ui'

type Entry = { text: string; per: 'M' | 'Y' }

// Wie vanaf hier naar een categorie of haar betalingen gaat en terugkomt, vindt het scherm zoals het
// was: dezelfde categorieën open, en de bedragen die nog niet waren opgeslagen.
const unsaved = new Map<number, Entry>()
const opened = new Set<number>()

/** De komende twaalf maanden, te beginnen bij de lopende: daar gaat een budget over. */
function comingMonths(): string[] {
  const now = today()
  const first = Number(now.slice(0, 4)) * 12 + Number(now.slice(5, 7)) - 1
  return Array.from({ length: 12 }, (_, i) => `${Math.floor((first + i) / 12)}-${String(((first + i) % 12) + 1).padStart(2, '0')}`)
}

/** De waarde die het vaakst voorkomt: zo ziet een gewone maand eruit. Bij gelijke stand de laagste. */
function usual(values: number[]): number {
  const seen = new Map<number, number>()
  for (const value of values) seen.set(value, (seen.get(value) ?? 0) + 1)
  return [...seen].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]?.[0] ?? 0
}

/** Wat een categorie de komende twaalf maanden kost, met het wisselende bedrag zoals het nu in het vak staat. */
function planOf(s: State, c: Category, entry: Entry, ahead: string[]) {
  const variable = Math.round((parseEuro(entry.text) ?? 0) * 100)
  const yearly = entry.per === 'Y'
  const due = ahead.map((ym) => dueCents(s, c.id, ym))
  const total = (yearly ? variable : variable * 12) + due.reduce((sum, value) => sum + value, 0)
  // Bij een jaarbudget is er geen grens per maand; de staafjes tonen dan alleen wat er vast in een maand valt.
  const values = due.map((value) => (yearly ? value : variable + value))
  return { variable, yearly, total, values, min: Math.min(...values), max: Math.max(...values), typical: usual(values) }
}

/**
 * Budgetten: per categorie één regel met wat er per maand begroot is. Opengeklapt staat waar dat
 * uit bestaat: wat elke maand vast terugkomt, wat in een bepaalde maand valt, en wat wisselt.
 * Alleen het wisselende bedrag vul je in; de rest telt de app erbij in de maand waarin het valt.
 * Eronder staat aan wie het geld de laatste twaalf maanden ging. Met `?c=` in het adres (de link
 * "Budget aanpassen" bij een categorie) staat die categorie open en in beeld.
 */
export function Budgets({ s }: { s: State }) {
  const expense = s.categories.filter((c) => c.kind === 'EXPENSE')
  const average = averages(s)
  const ahead = comingMonths()
  const entryOf = (c: Category): Entry => ({ text: c.budget ? String(c.budget).replace('.', ',') : '', per: c.period })
  const asked = Number(useRoute().query.get('c')) || 0
  const askedRow = useRef<HTMLDivElement>(null)
  const [form, setForm] = useState<Record<number, Entry>>(() => Object.fromEntries(expense.map((c) => [c.id, unsaved.get(c.id) ?? entryOf(c)])))
  const [open, setOpen] = useState<Set<number>>(() => new Set(asked ? [...opened, asked] : opened))
  const [editing, setEditing] = useState<{ item?: Item; categoryId: number; every?: number } | null>(null)
  const [takeOver, setTakeOver] = useState<number | 'all' | null>(null)
  const [nature, setNature] = useState<Category | null>(null)
  // Na het tekenen, en alleen bij aankomst bovenaan: wie teruggaat, komt terug waar hij was.
  useEffect(() => {
    if (asked && (landingPlace() ?? 0) === 0) askedRow.current?.scrollIntoView({ block: 'start' })
  }, [asked])
  // Na een wijziging ververst alleen wat op de server veranderd is; een bedrag dat je net hebt getypt blijft staan.
  const stored = useRef(new Map(expense.map((c) => [c.id, `${c.budget}|${c.period}`])))
  useEffect(() => setForm((old) => {
    const next = { ...old }
    for (const c of expense) {
      const key = `${c.budget}|${c.period}`
      if (stored.current.get(c.id) !== key || !next[c.id]) next[c.id] = entryOf(c)
      stored.current.set(c.id, key)
    }
    return next
  }), [s.rev])
  const items = itemsByCategory(s)
  const missing = recurring(s).filter((r) => !inBudget(s, r))

  const entry = (c: Category): Entry => form[c.id] ?? { text: '', per: c.period }
  const isChanged = (c: Category) => {
    const value = parseEuro(entry(c).text) || null
    return value !== (c.budget || null) || (value !== null && entry(c).per !== c.period)
  }
  const changed = expense.filter(isChanged)
  useEffect(() => {
    unsaved.clear()
    for (const c of changed) unsaved.set(c.id, entry(c))
    opened.clear()
    open.forEach((id) => opened.add(id))
  })
  const set = (id: number, patch: Partial<Entry>) => setForm((f) => ({ ...f, [id]: { ...f[id], ...patch } }))
  const toggle = (id: number) => setOpen((old) => {
    const next = new Set(old)
    if (!next.delete(id)) next.add(id)
    return next
  })
  /** Een voorstel voor het wisselende bedrag: wat je gemiddeld uitgaf, min wat al vast in het budget staat. */
  const suggestion = (c: Category, per: 'M' | 'Y') => {
    const monthly = ((average.byCat.get(c.id) ?? 0) - postsPerMonth(s, c.id)) / 100
    return monthly > 0 ? roundUp(per === 'Y' ? monthly * 12 : monthly) : 0
  }
  const empty = expense.filter((c) => !entry(c).text && suggestion(c, entry(c).per) > 0)
  const fillAll = () => setForm((f) => {
    const next = { ...f }
    for (const c of empty) next[c.id] = { ...entry(c), text: String(suggestion(c, entry(c).per)) }
    return next
  })
  const save = async () => {
    const budgets = changed.map((c) => ({ id: c.id, budget: parseEuro(entry(c).text) || null, period: entry(c).per }))
    await saveBudgets(budgets, `${plural(budgets.length, 'budget', 'budgetten')} opgeslagen.`)
  }

  const plans = new Map(expense.map((c) => [c.id, planOf(s, c, entry(c), ahead)]))
  const total = expense.reduce((sum, c) => sum + plans.get(c.id)!.total, 0) / 12
  const variable = expense.reduce((sum, c) => sum + plans.get(c.id)!.variable / (plans.get(c.id)!.yearly ? 12 : 1), 0)

  return (
    <div className="page has-footer">
      <PageHeader title="Budgetten" backTo="#/meer" />
      <p className="muted">
        Per categorie zie je wat er per maand begroot is, gerekend over de komende twaalf maanden. Klap een categorie open om te zien
        wat daar vast in zit, wat wisselt en aan wie het geld ging.
      </p>
      {(empty.length > 0 || missing.length > 0) && (
        <div className="button-row button-row-left">
          {empty.length > 0 && <button className="button" onClick={fillAll}>Vul lege budgetten met het gemiddelde</button>}
          {missing.length > 0 && (
            <button className="button" onClick={() => setTakeOver('all')}>Neem {plural(missing.length, 'vaste last', 'vaste lasten')} over</button>
          )}
        </div>
      )}
      <div className="card list">
        {expense.map((c) => {
          const plan = plans.get(c.id)!
          const isOpen = open.has(c.id)
          const uneven = !plan.yearly && plan.min !== plan.max
          const scale = Math.max(plan.max, 1)
          return (
            <div key={c.id} className={`budget-cat${isOpen ? ' is-open' : ''}`} ref={c.id === asked ? askedRow : undefined}>
              <button className="budget-toggle" aria-expanded={isOpen} onClick={() => toggle(c.id)}>
                <CategoryBadge category={c} size={32} />
                {/* Op de telefoon staat het bedrag onder de naam, op een breed scherm ernaast. */}
                <span className="budget-main">
                  <span className="budget-name">
                    {c.name}
                    {isChanged(c) && <small className="budget-dirty">nog niet opgeslagen</small>}
                  </span>
                  {uneven && (
                    <span className="mini-bars" aria-hidden="true">
                      {plan.values.map((value, index) => (
                        <i key={ahead[index]} className={value > plan.typical ? 'is-high' : ''} style={{ height: `${(value / scale) * 100}%` }} />
                      ))}
                    </span>
                  )}
                  <span className="budget-amount">
                    {plan.total === 0 ? <span className="muted">geen budget</span>
                      : plan.yearly ? <span>{euro(plan.total)} per jaar</span>
                        : uneven ? <span>{euro(plan.min)} tot {euro(plan.max)}</span>
                          : <span>{euro(plan.max)} per maand</span>}
                    {plan.total > 0 && (plan.yearly || uneven) && <small>gemiddeld {euro(plan.total / 12)} per maand</small>}
                  </span>
                </span>
                <span className="budget-chevron"><Icon name="down" size={18} /></span>
              </button>
              {isOpen && (
                <BudgetOpen s={s} category={c} entry={entry(c)} ahead={ahead} plan={plan} items={items.get(c.id) ?? []}
                  missing={missing.filter((r) => r.categoryId === c.id).length}
                  usualSpent={average.byCat.get(c.id) ?? 0} usualOver={average} hint={suggestion(c, entry(c).per)}
                  onChange={(patch) => set(c.id, patch)} onEdit={(item, every) => setEditing({ item, categoryId: c.id, every })}
                  onTakeOver={() => setTakeOver(c.id)} onNature={() => setNature(c)} />
              )}
            </div>
          )
        })}
      </div>
      <div className="footer-bar">
        <span className="footer-total">
          <span>Gemiddeld <strong>{euro(total)}</strong> per maand</span>
          {total > 0 && <span className="small muted">{euro(total - variable)} vast + {euro(variable)} wisselend</span>}
        </span>
        <button className="button button-primary" disabled={changed.length === 0 || s.busy > 0} onClick={save}>Opslaan</button>
      </div>
      {nature && <NatureSheet s={s} category={categoryMap(s).get(nature.id) ?? nature} onClose={() => setNature(null)} />}
      {editing && <ItemEditor s={s} item={editing.item} categoryId={editing.categoryId} every={editing.every} onClose={() => setEditing(null)} />}
      {takeOver !== null && <TakeOver s={s} categoryId={takeOver === 'all' ? undefined : takeOver} onClose={() => setTakeOver(null)} />}
    </div>
  )
}

/** Eén opengeklapte categorie: de maanden naast elkaar en de drie soorten bedragen waar het budget uit bestaat. */
function BudgetOpen({ s, category, entry, ahead, plan, items, missing, usualSpent, usualOver, hint, onChange, onEdit, onTakeOver, onNature }: {
  s: State; category: Category; entry: Entry; ahead: string[]; plan: ReturnType<typeof planOf>; items: Item[]
  /** Herkende vaste lasten in deze categorie die nog niet in het budget staan. */
  missing: number
  /** Wat hier gemiddeld per maand is uitgegeven, in centen, en over welke volle maanden dat gemiddelde gaat. */
  usualSpent: number
  usualOver: { months: number; from: string; to: string }
  hint: number
  onChange: (patch: Partial<Entry>) => void
  onEdit: (item: Item | undefined, every: number) => void
  onTakeOver: () => void; onNature: () => void
}) {
  const unknown = category.sys === UNKNOWN
  const monthly = items.filter((item) => item.every === 1)
  const other = items.filter((item) => item.every !== 1)
  const cents = (item: Item) => Math.round(item.amount * 100)
  const monthlyTotal = monthly.reduce((sum, item) => sum + cents(item), 0)
  // Wat niet elke maand komt, uitgesmeerd over de komende twaalf maanden.
  const otherAverage = other.reduce((sum, item) => sum + cents(item) * ahead.filter((ym) => itemDue(item, ym)).length, 0) / 12
  const fixed = isFixed(s, category)
  const times = entry.per === 'Y' ? 12 : 1
  const inBudgetAlready = postsPerMonth(s, category.id) * times
  const span = usualOver.months === 1 ? monthName(usualOver.from, false) : monthSpan(usualOver.from, usualOver.to)
  // Aan wie het geld ging: dezelfde twaalf maanden als op de pagina van de categorie, de duurste bovenaan.
  const until = today().slice(0, 7)
  const paid = useMemo(() => holdings(s, category.id, { from: addMonths(until, -11), to: until }), [s.rev, category.id, until])
  const paidTotal = paid.reduce((sum, h) => sum - h.total, 0)
  const line = (item: Item) => (
    <button key={item.id} className="budget-line" onClick={() => onEdit(item, item.every)}>
      <span>{item.name}{item.every !== 1 && <span className="muted"> · {itemWhen(item)}</span>}</span>
      <span>{euro(cents(item))}</span>
    </button>
  )
  return (
    <div className="budget-open">
      {category.description && <p className="muted small">{category.description}</p>}
      {!plan.yearly && plan.min !== plan.max && <MonthStrip s={s} categoryId={category.id} ahead={ahead} values={plan.values} typical={plan.typical} />}
      {!unknown && missing > 0 && (
        <p className="budget-notice">
          De app herkent hier {missing === 1 ? 'nog een vaste last die' : `nog ${missing} vaste lasten die`} niet in het budget {missing === 1 ? 'staat' : 'staan'}.{' '}
          <button className="link" onClick={onTakeOver}>Overnemen</button>
        </p>
      )}
      {!unknown && (
        <>
          <section className="budget-group">
            <h3><span>Vast, elke maand</span>{monthly.length > 0 && <span>{euro(monthlyTotal)}</span>}</h3>
            {monthly.map(line)}
            <button className="link budget-add" onClick={() => onEdit(undefined, 1)}>+ Toevoegen</button>
          </section>
          <section className="budget-group">
            <h3><span>Niet elke maand</span>{other.length > 0 && <span>gemiddeld {euro(otherAverage)}</span>}</h3>
            {other.length === 0 && <p className="muted small">Bijvoorbeeld een jaarpremie, een kwartaalnota of een vakantie. Je kiest zelf de maand.</p>}
            {other.map(line)}
            <button className="link budget-add" onClick={() => onEdit(undefined, 12)}>+ Toevoegen</button>
          </section>
        </>
      )}
      <section className="budget-group">
        <h3><span>Wisselend</span></h3>
        <div className="budget-var">
          <span className="muted small">
            {unknown ? 'Een bedrag voor wat de app niet herkent.' : items.length > 0 ? 'Wat je hier daarnaast uitgeeft.' : 'Wat je hier uitgeeft.'}
          </span>
          <span className="money-input">
            <span aria-hidden="true">€</span>
            <input inputMode="decimal" value={entry.text} placeholder="–" aria-label={`Wisselend bedrag voor ${category.name}`}
              onChange={(event) => onChange({ text: event.target.value })} />
          </span>
          <div className="segmented" role="group" aria-label="Per maand of per jaar">
            <button className={entry.per === 'M' ? 'is-active' : ''} aria-pressed={entry.per === 'M'} onClick={() => onChange({ per: 'M' })}>maand</button>
            <button className={entry.per === 'Y' ? 'is-active' : ''} aria-pressed={entry.per === 'Y'} onClick={() => onChange({ per: 'Y' })}>jaar</button>
          </div>
        </div>
        <p className="muted small">
          {usualSpent <= 0 ? 'Nog geen uitgaven in deze categorie.'
            : entry.per === 'Y' ? `Omgerekend gaf je hier ${euro(usualSpent * times)} per jaar uit (het gemiddelde van ${span})`
              : `Je gaf hier gemiddeld ${euro(usualSpent)} per maand uit (${span})`}
          {usualSpent > 0 && `${inBudgetAlready > 0 ? `, waarvan ${euro(inBudgetAlready)} vast in het budget staat` : ''}.`}
          {hint > 0 && String(hint) !== entry.text.trim() && (
            <> <button className="link" onClick={() => onChange({ text: String(hint) })}>Neem {euro(hint * 100)}</button></>
          )}
        </p>
      </section>
      {paid.length > 0 && (
        <section className="budget-group">
          <h3><span>Uitgegeven, laatste 12 maanden</span><span>{euro(paidTotal)}</span></h3>
          {paid.slice(0, 5).map((h) => (
            <a key={h.key} className="budget-line" href={`#/betalingen?t=${encodeURIComponent(h.key)}&c=${category.id}`}>
              <span>{h.name}<span className="muted"> · {count(h.txns.length)}×</span></span>
              <span>{h.total > 0 ? `+ ${euro(h.total)}` : euro(-h.total)}</span>
            </a>
          ))}
          <a className="link budget-add" href={`#/categorie/${category.id}`}>
            {paid.length > 5 ? `Alle ${count(paid.length)} tegenpartijen en de staven per maand` : 'De staven per maand en alle betalingen'}
          </a>
        </section>
      )}
      {!unknown && (
        <div className="budget-foot">
          <span className="muted">
            Op het overzicht bij{' '}
            <button className={`nature${fixed ? ' is-fixed' : ''}`} onClick={onNature}
              aria-label={`${category.name} staat op het overzicht bij ${fixed ? 'vaste lasten' : 'wisselende uitgaven'}; tik om te wijzigen`}>
              {fixed ? 'Vaste lasten' : 'Wisselend'}
            </button>
          </span>
        </div>
      )}
    </div>
  )
}

/**
 * De komende twaalf maanden van één categorie. Eén reeks, dus één kleur; een maand die duurder is
 * dan een gewone maand is voller gekleurd. Aanwijzen of aantikken toont het bedrag en wat er dan valt.
 */
function MonthStrip({ s, categoryId, ahead, values, typical }: { s: State; categoryId: number; ahead: string[]; values: number[]; typical: number }) {
  const [shown, setShown] = useState<string | null>(null)
  const scale = Math.max(...values, 1)
  const index = shown ? ahead.indexOf(shown) : -1
  const odd = ahead.map((ym, i) => ({ ym, value: values[i] })).filter((m) => m.value !== typical)
  let readout: ReactNode
  if (shown && index >= 0) {
    const names = itemsDue(s, categoryId, shown).filter((item) => item.every !== 1).map((item) => item.name)
    readout = <><strong>{euro(values[index])}</strong> in {monthName(shown)}{names.length > 0 && ` · met ${names.join(', ')}`}</>
  } else {
    const names = odd.map((m) => (odd.length <= 3 ? monthName(m.ym, false) : monthShort(m.ym)))
    const list = names.length > 1 ? `${names.slice(0, -1).join(', ')} en ${names.at(-1)}` : names[0]
    const same = odd.every((m) => m.value === odd[0].value)
    readout = (
      <>
        De meeste maanden <strong>{euro(typical)}</strong>
        {same ? `, in ${list} ${euro(odd[0].value)}`
          : odd.length <= 3 ? odd.map((m) => `, in ${monthName(m.ym, false)} ${euro(m.value)}`).join('') : `, anders in ${list}`}.
      </>
    )
  }
  return (
    <div className="strip">
      <div className="strip-plot" onMouseLeave={() => setShown(null)}>
        {ahead.map((ym, i) => (
          <button key={ym} className={`strip-col${values[i] > typical ? ' is-high' : ''}${shown === ym ? ' is-shown' : ''}`}
            onMouseEnter={() => setShown(ym)} onFocus={() => setShown(ym)} onBlur={() => setShown(null)} onClick={() => setShown(ym)}
            aria-label={`${monthName(ym)}: ${euro(values[i])}`}>
            <span className="strip-bar" style={{ height: `${(values[i] / scale) * 100}%` }} />
          </button>
        ))}
      </div>
      <div className="chart-axis">{ahead.map((ym) => <span key={ym}>{monthShort(ym)}</span>)}</div>
      <p className="strip-readout">{readout}</p>
    </div>
  )
}

/** De drie keuzes voor "vaste lasten of wisselend"; bij automatisch staat erbij wat de app er nu van maakt. */
export function NatureChoice({ s, category, value, onChange }: { s: State; category: Category | null; value: Category['nature']; onChange: (value: Category['nature']) => void }) {
  const derived = category && isFixed(s, { ...category, nature: '' }) ? 'vaste lasten' : 'wisselend'
  return (
    <>
      <div className="segmented segmented-wide">
        <button className={value === '' ? 'is-active' : ''} onClick={() => onChange('')}>Automatisch</button>
        <button className={value === 'F' ? 'is-active' : ''} onClick={() => onChange('F')}>Vaste lasten</button>
        <button className={value === 'V' ? 'is-active' : ''} onClick={() => onChange('V')}>Wisselend</button>
      </div>
      {category && <span className="field-help">Automatisch maakt hier nu <strong>{derived}</strong> van.</span>}
    </>
  )
}
export const natureHelp = 'Vaste lasten worden vanzelf afgeschreven: de app laat zien wat er al af is en waarschuwt alleen als het meer wordt dan begroot. '
  + 'Bij wisselende uitgaven zie je wat je nog kunt besteden. Automatisch noemt een categorie vast als wat er vast in het budget staat minstens zo groot is als het wisselende bedrag.'

export function NatureSheet({ s, category, onClose }: { s: State; category: Category; onClose: () => void }) {
  return (
    <Sheet title={`${category.name}: vast of wisselend?`} onClose={onClose}>
      <NatureChoice s={s} category={category} value={category.nature} onChange={async (nature) => {
        if (nature === category.nature) return onClose()
        if (await saveCategory({ ...category, nature })) onClose()
      }} />
      <p className="muted small">{natureHelp}</p>
    </Sheet>
  )
}
