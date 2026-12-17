import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  averages, categoryMap, deleteItem, holdings, isFixed, itemDue, itemsByCategory, itemsDue, postsPerMonth, saveBudgets, saveCategory, unwatch, UNKNOWN,
  type Category, type Item, type State,
} from '../store'
import { everyText, fixedLines, looseByCategory, perMonth, stoppedOf, unbudgeted, watched, type FixedLine, type Loose } from '../recurring'
import { dismissStream, followPrice, ItemEditor, itemMonths, makeYearly, putInBudget, rhythmLabel, TakeOver, type Preset } from './Items'
import { addMonths, count, day, euro, monthName, monthShort, monthSpan, parseEuro, plural, roundUp, today } from '../format'
import { CategoryBadge, Icon, landingPlace, PageHeader, Sheet, useRoute } from '../ui'
import { balance, comingMonths, entryOf, opened, planOf, unsaved, type Entry } from './budgetParts'
import { NewPlan, PlanBudget, Variants } from './Plans'

/** Het venster om herkende bedragen over te nemen: alles, één categorie of één reeks. */
type Taking = { categoryId?: number; only?: string }

/**
 * Budgetten, met bovenaan de keuze tussen het budget zelf en de bezuinigingsplannen. Een plan is
 * hetzelfde scherm met dezelfde categorieën, waarin je kiest wat stopt en wat lager kan.
 */
export function Budgets({ s }: { s: State }) {
  const planId = Number(useRoute().query.get('p')) || 0
  const plan = s.plans.find((p) => p.id === planId)
  const [naming, setNaming] = useState(false)
  return (
    <div className="page has-footer">
      <PageHeader title="Budgetten" backTo="#/meer">
        <button className="button button-small" onClick={() => setNaming(true)}>+ Plan</button>
      </PageHeader>
      {s.plans.length > 0 && <Variants s={s} current={plan?.id ?? 0} href={(id) => `#/meer/budgetten${id ? `?p=${id}` : ''}`} />}
      {plan ? <PlanBudget key={plan.id} s={s} plan={plan} /> : <OwnBudget s={s} onPlan={() => setNaming(true)} />}
      {naming && <NewPlan s={s} onClose={() => setNaming(false)} />}
    </div>
  )
}

/**
 * Het budget zelf: wat er binnenkomt en wat eruit gaat, per categorie één regel met wat er per maand begroot
 * is. Bovenaan staat of dat samen uitkomt. Opengeklapt staat waar een budget uit bestaat: de vaste
 * bedragen (met ernaast wat er in werkelijkheid betaald wordt) en wat wisselt. Alleen het wisselende
 * bedrag vul je in; de rest telt de app erbij in de maand waarin het valt. Eronder staat aan wie het
 * geld de laatste twaalf maanden ging. Met `?c=` in het adres (de link "Budget aanpassen" bij een
 * categorie) staat die categorie open en in beeld.
 */
function OwnBudget({ s, onPlan }: { s: State; onPlan: () => void }) {
  const income = s.categories.filter((c) => c.kind === 'INCOME')
  const expense = s.categories.filter((c) => c.kind === 'EXPENSE')
  const budgeted = [...income, ...expense]
  const average = averages(s)
  const ahead = comingMonths()
  const asked = Number(useRoute().query.get('c')) || 0
  const askedRow = useRef<HTMLDivElement>(null)
  const [form, setForm] = useState<Record<number, Entry>>(() => Object.fromEntries(budgeted.map((c) => [c.id, unsaved.get(c.id) ?? entryOf(c)])))
  const [open, setOpen] = useState<Set<number>>(() => new Set(asked ? [...opened, asked] : opened))
  const [editing, setEditing] = useState<{ item?: Item; categoryId: number; every?: number; preset?: Preset } | null>(null)
  const [takeOver, setTakeOver] = useState<Taking | null>(null)
  const [nature, setNature] = useState<Category | null>(null)
  const [per, setPer] = useState(balance.per)
  // Na het tekenen, en alleen bij aankomst bovenaan: wie teruggaat, komt terug waar hij was.
  useEffect(() => {
    if (asked && (landingPlace() ?? 0) === 0) askedRow.current?.scrollIntoView({ block: 'start' })
  }, [asked])
  // Na een wijziging ververst alleen wat op de server veranderd is; een bedrag dat je net hebt getypt blijft staan.
  const stored = useRef(new Map(budgeted.map((c) => [c.id, `${c.budget}|${c.period}`])))
  useEffect(() => setForm((old) => {
    const next = { ...old }
    for (const c of budgeted) {
      const key = `${c.budget}|${c.period}`
      if (stored.current.get(c.id) !== key || !next[c.id]) next[c.id] = entryOf(c)
      stored.current.set(c.id, key)
    }
    return next
  }), [s.rev])
  const items = itemsByCategory(s)
  const lines = fixedLines(s)
  const loose = looseByCategory(s)
  const missing = unbudgeted(s)
  const missingIncome = missing.filter((r) => categoryMap(s).get(r.categoryId)?.kind === 'INCOME').length

  const entry = (c: Category): Entry => form[c.id] ?? { text: '', per: c.period }
  const isChanged = (c: Category) => {
    const value = parseEuro(entry(c).text) || null
    return value !== (c.budget || null) || (value !== null && entry(c).per !== c.period)
  }
  const changed = budgeted.filter(isChanged)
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
  /** Wat er in een categorie gemiddeld per maand uitging, of bij inkomsten binnenkwam, in centen. */
  const usualOf = (c: Category) => (c.kind === 'INCOME' ? -1 : 1) * (average.byCat.get(c.id) ?? 0)
  /** Een voorstel voor het wisselende bedrag: het gemiddelde, min wat al vast in het budget staat. Inkomsten ronden we naar beneden af. */
  const suggestion = (c: Category, per: 'M' | 'Y') => {
    const monthly = (usualOf(c) - postsPerMonth(s, c.id)) / 100
    const amount = per === 'Y' ? monthly * 12 : monthly
    if (amount <= 0) return 0
    return c.kind === 'INCOME' ? Math.floor(amount / (amount >= 100 ? 10 : 5)) * (amount >= 100 ? 10 : 5) : roundUp(amount)
  }
  const empty = budgeted.filter((c) => !entry(c).text && suggestion(c, entry(c).per) > 0)
  const fillAll = () => setForm((f) => {
    const next = { ...f }
    for (const c of empty) next[c.id] = { ...entry(c), text: String(suggestion(c, entry(c).per)) }
    return next
  })
  const save = async () => {
    const budgets = changed.map((c) => ({ id: c.id, budget: parseEuro(entry(c).text) || null, period: entry(c).per }))
    await saveBudgets(budgets, `${plural(budgets.length, 'budget', 'budgetten')} opgeslagen.`)
  }

  const plans = new Map(budgeted.map((c) => [c.id, planOf(s, c, entry(c), ahead)]))
  const yearOf = (list: Category[]) => list.reduce((sum, c) => sum + plans.get(c.id)!.total, 0)
  const yearIn = yearOf(income)
  const yearOut = yearOf(expense)
  const total = yearOut / 12
  const variable = expense.reduce((sum, c) => sum + plans.get(c.id)!.variable / (plans.get(c.id)!.yearly ? 12 : 1), 0)
  const times = per === 'Y' ? 1 : 1 / 12
  const left = yearIn - yearOut
  const state = left < 0 ? { word: 'tekort', tone: 'is-short', icon: 'warn' } : { word: 'over', tone: 'is-left', icon: 'check' }
  const choosePer = (value: 'M' | 'Y') => {
    balance.per = value
    setPer(value)
  }
  const missingText = missingIncome === 0 ? plural(missing.length, 'vaste last', 'vaste lasten')
    : missingIncome === missing.length ? plural(missing.length, 'vaste inkomst', 'vaste inkomsten') : plural(missing.length, 'vast bedrag', 'vaste bedragen')

  const row = (c: Category) => {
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
                    {plan.total === 0 ? <span className="muted">{c.kind === 'INCOME' ? 'nog niets ingevuld' : 'geen budget'}</span>
                      : plan.yearly ? <span>{euro(plan.total)} per jaar</span>
                        : uneven ? <span>{euro(plan.min)} tot {euro(plan.max)}</span>
                          : <span>{euro(plan.max)} per maand</span>}
                    {plan.total > 0 && (plan.yearly || uneven) && <small>gemiddeld {euro(plan.total / 12)} per maand</small>}
                  </span>
                </span>
                <span className="budget-chevron"><Icon name="down" size={18} /></span>
              </button>
              {isOpen && (
                <BudgetOpen s={s} category={c} entry={entry(c)} ahead={ahead} plan={plan} items={items.get(c.id) ?? []} lines={lines.get(c.id) ?? []}
                  usualSpent={usualOf(c)} usualOver={average} hint={suggestion(c, entry(c).per)} loose={loose.get(c.id) ?? []}
                  onChange={(patch) => set(c.id, patch)} onEdit={(item, every) => setEditing({ item, categoryId: c.id, every })}
                  onFix={(preset) => setEditing({ categoryId: c.id, preset })}
                  onTakeOver={(only) => setTakeOver({ categoryId: c.id, only })} onNature={() => setNature(c)} />
              )}
            </div>
          )
  }

  return (
    <>
      <section className="card balance">
        <div className="balance-head">
          <span className="hero-label">Komen we uit?</span>
          <div className="segmented" role="group" aria-label="Per maand of per jaar">
            <button className={per === 'M' ? 'is-active' : ''} aria-pressed={per === 'M'} onClick={() => choosePer('M')}>maand</button>
            <button className={per === 'Y' ? 'is-active' : ''} aria-pressed={per === 'Y'} onClick={() => choosePer('Y')}>jaar</button>
          </div>
        </div>
        <div className="balance-body">
          {yearIn === 0 ? (
            <div className="balance-number">{euro(yearOut * times)} <small>uitgaven per {per === 'Y' ? 'jaar' : 'maand'}</small></div>
          ) : (
            <div className={`balance-number ${state.tone}`}>
              <Icon name={state.icon} size={24} /> {euro(Math.abs(left) * times)} {state.word} <small>per {per === 'Y' ? 'jaar' : 'maand'}</small>
            </div>
          )}
          <div className="balance-lines">
            <div className="hero-line"><span>Inkomsten</span><strong>{euro(yearIn * times)}</strong></div>
            <div className="hero-line"><span>Uitgaven</span><strong>{euro(yearOut * times)}</strong></div>
          </div>
        </div>
        <p className="muted small">
          {yearIn === 0 ? 'Er staan nog geen inkomsten in het budget. Vul hieronder in wat er binnenkomt; dan zie je hier of het uitkomt. '
            : per === 'Y' ? `De komende twaalf maanden samen (${monthSpan(ahead[0], ahead[11], true)}). ` : `Gemiddeld over de komende twaalf maanden (${monthSpan(ahead[0], ahead[11], true)}). `}
          <a className="link" href={`#/jaar?j=${ahead[5].slice(0, 4)}`}>Maand voor maand bekijken</a>
          {yearIn > 0 && left < 0 && s.plans.length === 0 && <> · <button className="link" onClick={onPlan}>Maak een bezuinigingsplan</button></>}
        </p>
      </section>
      <p className="muted">
        Per categorie zie je wat er per maand begroot is. Klap een categorie open om te zien wat daar vast in zit, wat wisselt en aan wie het geld ging.
      </p>
      {(empty.length > 0 || missing.length > 0) && (
        <div className="button-row button-row-left">
          {empty.length > 0 && <button className="button" onClick={fillAll}>Vul lege budgetten met het gemiddelde</button>}
          {missing.length > 0 && <button className="button" onClick={() => setTakeOver({})}>Neem {missingText} over</button>}
        </div>
      )}
      {income.length > 0 && (
        <section>
          <h2 className="section-title split"><span>Inkomsten</span><span>{euro(yearIn / 12)} per maand</span></h2>
          <div className="card list">{income.map(row)}</div>
        </section>
      )}
      <section>
        <h2 className="section-title split"><span>Uitgaven</span><span>{euro(yearOut / 12)} per maand</span></h2>
        <div className="card list">{expense.map(row)}</div>
      </section>
      <div className="footer-bar">
        {yearIn === 0 ? (
          <span className="footer-total">
            <span>Gemiddeld <strong>{euro(total)}</strong> per maand</span>
            {total > 0 && <span className="small muted">{euro(total - variable)} vast + {euro(variable)} wisselend</span>}
          </span>
        ) : (
          <span className="footer-total">
            <span><strong className={state.tone}>{euro(Math.abs(left) / 12)} {state.word}</strong> per maand</span>
            <span className="small muted">{euro(yearIn / 12)} in − {euro(yearOut / 12)} uit</span>
          </span>
        )}
        <button className="button button-primary" disabled={changed.length === 0 || s.busy > 0} onClick={save}>Opslaan</button>
      </div>
      {nature && <NatureSheet s={s} category={categoryMap(s).get(nature.id) ?? nature} onClose={() => setNature(null)} />}
      {editing && <ItemEditor s={s} item={editing.item} categoryId={editing.categoryId} every={editing.every} preset={editing.preset} onClose={() => setEditing(null)} />}
      {takeOver !== null && <TakeOver s={s} categoryId={takeOver.categoryId} only={takeOver.only} onClose={() => setTakeOver(null)} />}
    </>
  )
}

/** Eén opengeklapte categorie: de maanden naast elkaar, de vaste bedragen en het wisselende bedrag. */
function BudgetOpen({ s, category, entry, ahead, plan, items, lines, usualSpent, usualOver, hint, loose, onChange, onEdit, onFix, onTakeOver, onNature }: {
  s: State; category: Category; entry: Entry; ahead: string[]; plan: ReturnType<typeof planOf>; items: Item[]
  /** De vaste bedragen van deze categorie: wat in het budget staat naast wat de app in de betalingen herkent. */
  lines: FixedLine[]
  /** Wat hier gemiddeld per maand uitging (of bij inkomsten binnenkwam), in centen, en over welke volle maanden dat gemiddelde gaat. */
  usualSpent: number
  usualOver: { months: number; from: string; to: string }
  hint: number
  /** De tegenpartijen van deze categorie die niet in de lijst "Vast" staan, de duurste bovenaan. */
  loose: Loose[]
  onChange: (patch: Partial<Entry>) => void
  onEdit: (item: Item | undefined, every: number) => void
  /** Van een tegenpartij uit de betalingen een vast bedrag maken. */
  onFix: (preset: Preset) => void
  /** Herkende bedragen overnemen: alle van deze categorie, of alleen de reeks [only]. */
  onTakeOver: (only?: string) => void
  onNature: () => void
}) {
  const unknown = category.sys === UNKNOWN
  const income = category.kind === 'INCOME'
  const fixed = isFixed(s, category)
  const times = entry.per === 'Y' ? 12 : 1
  const inBudgetAlready = postsPerMonth(s, category.id) * times
  const span = usualOver.months === 1 ? monthName(usualOver.from, false) : monthSpan(usualOver.from, usualOver.to)
  // Aan wie het geld ging: dezelfde twaalf maanden als op de pagina van de categorie, de duurste bovenaan.
  const until = today().slice(0, 7)
  const paid = useMemo(() => holdings(s, category.id, { from: addMonths(until, -11), to: until }, income), [s.rev, category.id, until, income])
  const sign = income ? 1 : -1
  const paidTotal = paid.reduce((sum, h) => sum + sign * h.total, 0)
  // Wat niet bij Vast staat, heeft alleen zin naast een lijst Vast: anders is het gewoon alles van de categorie.
  // Waar het meeste toch wisselt (boodschappen, winkelen) blijft de lijst dicht tot je erom vraagt.
  const [looseOpen, setLooseOpen] = useState(fixed || income)
  const [allLoose, setAllLoose] = useState(false)
  const showLoose = !unknown && lines.length > 0 && loose.length > 0
  const looseTotal = loose.reduce((sum, l) => sum + l.perMonth, 0)
  const fix = (l: Loose) => {
    // Viel alles in één maand, dan is het een jaarbedrag in die maand; anders een bedrag per maand.
    const oneMonth = new Set(l.payments.map((p) => p.date.slice(0, 7))).size === 1
    // Bij een paar betalingen kan elk ook een eigen jaarbedrag worden, in de maand waarin het werd betaald.
    const each = l.payments.length > 1 && l.payments.length <= 12
    onFix({
      merchantKey: l.key, name: l.name,
      ...(oneMonth ? { amount: l.total / 100, every: 12, start: l.payments[0].date.slice(0, 7) } : { amount: Math.max(1, Math.round(l.perMonth / 100)), every: 1 }),
      note: `${l.name}: ${plural(l.payments.length, 'betaling', 'betalingen')} in ${span}, samen ${euro(l.total)}; dat is gemiddeld ${euro(l.perMonth)} per maand.${each ? '' : ' Pas het bedrag en hoe vaak aan als het anders loopt.'}`,
      payments: each ? l.payments : undefined, perPayment: l.yearly,
    })
  }
  // Waar het gemiddelde per maand uit bestaat: wat elke maand vast komt, wat in sommige maanden valt en het wisselende bedrag.
  const build = [
    { cents: items.filter((item) => item.every === 1).reduce((sum, item) => sum + spread(item, ahead), 0), label: 'elke maand' },
    { cents: items.filter((item) => item.every !== 1).reduce((sum, item) => sum + spread(item, ahead), 0), label: 'periodiek' },
    { cents: plan.yearly ? plan.variable / 12 : plan.variable, label: 'wisselend' },
  ].filter((part) => part.cents >= 50)
  // Als opsomming, niet als som: elk deel is afgerond zoals het eronder staat, en samen kan dat een euro schelen.
  const even = build.every((part) => part.label !== 'periodiek') && !plan.yearly
  const pieces = build.map((part) => `${euro(part.cents)} ${part.label}`)
  const summary = build.length > 1 && (
    <>
      <strong>{even ? '' : 'Gemiddeld '}{euro(plan.total / 12)}</strong> per maand: {pieces.slice(0, -1).join(', ')} en {pieces.at(-1)}.
    </>
  )
  const strip = !plan.yearly && plan.min !== plan.max
  return (
    <div className="budget-open">
      {category.description && <p className="muted small">{category.description}</p>}
      {strip && <MonthStrip s={s} categoryId={category.id} ahead={ahead} values={plan.values} typical={plan.typical} summary={summary} />}
      {!strip && summary && <p className="strip-readout">{summary}</p>}
      {!unknown && <FixedList s={s} categoryId={category.id} income={income} lines={lines} ahead={ahead} onEdit={onEdit} onTakeOver={onTakeOver} />}
      <section className="budget-group">
        <h3><span>Wisselend</span></h3>
        <div className="budget-var">
          <span className="muted small">
            {unknown ? 'Een bedrag voor wat de app niet herkent.'
              : income ? (items.length > 0 ? 'Wat hier daarnaast binnenkomt.' : 'Wat hier binnenkomt.')
                : items.length > 0 ? 'Wat je hier daarnaast uitgeeft.' : 'Wat je hier uitgeeft.'}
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
          {usualSpent <= 0 ? (income ? 'Hier kwam nog niets binnen.' : 'Nog geen uitgaven in deze categorie.')
            : income ? (entry.per === 'Y' ? `Omgerekend kwam hier ${euro(usualSpent * times)} per jaar binnen (het gemiddelde van ${span})`
              : `Hier kwam gemiddeld ${euro(usualSpent)} per maand binnen (${span})`)
              : entry.per === 'Y' ? `Omgerekend gaf je hier ${euro(usualSpent * times)} per jaar uit (het gemiddelde van ${span})`
                : `Je gaf hier gemiddeld ${euro(usualSpent)} per maand uit (${span})`}
          {usualSpent > 0 && `${inBudgetAlready > 0 ? `, waarvan ${euro(inBudgetAlready)} vast in het budget staat` : ''}.`}
          {hint > 0 && String(hint) !== entry.text.trim() && (
            <> <button className="link" onClick={() => onChange({ text: String(hint) })}>Neem {euro(hint * 100)}</button></>
          )}
        </p>
        {showLoose && (
          <div className="fx-sub loose-head">
            <span>Niet bij Vast</span>
            <span>{euro(looseTotal)} per maand</span>
          </div>
        )}
        {showLoose && !looseOpen && (
          <button className="link budget-add" onClick={() => setLooseOpen(true)}>
            Toon {loose.length === 1 ? 'de tegenpartij' : `de ${count(loose.length)} tegenpartijen`} die niet bij Vast {loose.length === 1 ? 'staat' : 'staan'}
          </button>
        )}
        {showLoose && looseOpen && (
          <>
            <p className="muted small">
              {income ? 'Hiervan kwam in deze categorie ook geld binnen' : 'Hieraan gaf je in deze categorie ook geld uit'}, gemiddeld per maand ({span}).
              {' '}Komt iets vast terug, zet het dan bij Vast.
            </p>
            {(allLoose ? loose : loose.slice(0, 6)).map((l) => (
              <div key={l.key} className="loose-row">
                <a className="loose-name" href={`#/betalingen?t=${encodeURIComponent(l.key)}&c=${category.id}`}>
                  {l.name}<span className="muted"> · {count(l.count)}×</span>
                </a>
                <span className="fx-num">{euro(l.perMonth)}</span>
                <button className="link" disabled={s.busy > 0} onClick={() => fix(l)}>+ Zet bij Vast</button>
              </div>
            ))}
            {loose.length > 6 && (
              <button className="link budget-add" onClick={() => setAllLoose(!allLoose)}>
                {allLoose ? 'Toon alleen de grootste' : `Toon alle ${count(loose.length)} tegenpartijen`}
              </button>
            )}
          </>
        )}
      </section>
      {paid.length > 0 && (
        <section className="budget-group">
          <h3><span>{income ? 'Ontvangen' : 'Uitgegeven'}, laatste 12 maanden</span><span>{euro(paidTotal)}</span></h3>
          {paid.slice(0, 5).map((h) => (
            <a key={h.key} className="budget-line" href={`#/betalingen?t=${encodeURIComponent(h.key)}&c=${category.id}`}>
              <span>{h.name}<span className="muted"> · {count(h.txns.length)}×</span></span>
              <span>{sign * h.total < 0 ? `${income ? '−' : '+'} ${euro(Math.abs(h.total))}` : euro(Math.abs(h.total))}</span>
            </a>
          ))}
          <a className="link budget-add" href={`#/categorie/${category.id}`}>
            {paid.length > 5 ? `Alle ${count(paid.length)} tegenpartijen en de staven per maand` : 'De staven per maand en alle betalingen'}
          </a>
        </section>
      )}
      {!unknown && !income && (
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

const centsOf = (item: Item) => Math.round(item.amount * 100)
/** Wat een vast bedrag de komende twaalf maanden gemiddeld per maand kost, in centen; iets eenmaligs telt mee als het in die maanden valt. */
const spread = (item: Item, ahead: string[]) => (centsOf(item) * ahead.filter((ym) => itemDue(item, ym)).length) / 12

/**
 * De vaste bedragen van een categorie in één lijst, met twee kolommen: wat er in werkelijkheid betaald
 * wordt en wat er in het budget staat. Zo zie je wat nog niet begroot is (overnemen met één tik) en
 * wat wel begroot is maar niet meer wordt afgeschreven.
 */
function FixedList({ s, categoryId, income, lines, ahead, onEdit, onTakeOver }: {
  s: State; categoryId: number; income: boolean; lines: FixedLine[]; ahead: string[]
  onEdit: (item: Item | undefined, every: number) => void
  onTakeOver: (only?: string) => void
}) {
  const perMonthOf = (line: FixedLine) => (line.item ? centsOf(line.item) / line.item.every : perMonth(line.stream!))
  const regular = lines.filter((l) => l.item && l.item.every > 0).sort((a, b) => perMonthOf(b) - perMonthOf(a))
  const once = lines.filter((l) => l.item?.every === 0).sort((a, b) => a.item!.start.localeCompare(b.item!.start))
  // Twee groepen, elk met een eigen som: wat elke maand komt, en wat in sommige maanden valt.
  const monthly = regular.filter((l) => l.item!.every === 1)
  const periodic = [...regular.filter((l) => l.item!.every > 1), ...once]
  // Waarmee bij het doorvoeren van een plan gestopt is, staat apart: dat hoort niet meer in het budget.
  const fresh = lines.filter((l) => !l.item && !stoppedOf(s, l.stream!)).sort((a, b) => perMonthOf(b) - perMonthOf(a))
  const gone = watched(s).get(categoryId) ?? []
  const paidWord = income ? 'ontvangen' : 'betaald'
  const thisYear = today().slice(0, 4)
  const cols = <span className="fx-cols"><span>{paidWord}</span><span>budget</span></span>
  // De som van een groep, per maand: wat er betaald wordt en wat er de komende twaalf maanden in het budget valt.
  const total = (label: string, list: FixedLine[]) => {
    const paid = list.reduce((sum, l) => sum + (l.stream ? perMonth(l.stream) : l.item && l.item.every > 0 && l.paid ? l.paid.cents / l.item.every : 0), 0)
    return (
      <div className="fx-row fx-total">
        <span className="fx-main">
          <span className="fx-name">{label}</span>
          <span className="fx-num">{paid > 0 ? euro(paid) : '–'}</span>
          <span className="fx-num">{euro(list.reduce((sum, l) => sum + spread(l.item!, ahead), 0))}</span>
        </span>
      </div>
    )
  }

  const line = (l: FixedLine) => {
    const { item, stream } = l
    const last = stream?.last ?? l.paid?.date ?? l.lastPaid
    // Bij een bedrag in het budget zegt de groep al of het elke maand komt; wat niet elke maand komt, toont zijn maanden.
    const parts = item ? (item.every === 1 ? [] : [itemMonths(item)]) : [everyText(stream!.every), `${count(stream!.count)} keer`]
    if (last && !l.stopped) parts.push(`laatst ${day(last)}`)
    const perMonthToo = item && item.every !== 1 ? spread(item, ahead) : 0
    const changed = item && stream && !stream.varying && Math.abs(stream.cents - centsOf(item)) >= Math.max(100, centsOf(item) * 0.02)
    const wrong = item && !l.stopped ? l.mismatch : undefined
    const body = (
      <>
        <span className="fx-name">
          {item ? <>{item.name}{item.every !== 1 && <span className="fx-chip">{rhythmLabel(item.every)}</span>}</>
            : <>{stream!.name}{stream!.label && <span className="fixed-label"> · {stream!.label}</span>}</>}
        </span>
        <span className={`fx-num${stream || l.paid ? '' : ' is-none'}`}>{stream ? `${stream.varying ? '± ' : ''}${euro(stream.cents)}` : l.paid ? euro(l.paid.cents) : '–'}</span>
        <span className={`fx-num${item ? '' : ' is-none'}`}>{item ? euro(centsOf(item)) : '–'}</span>
        {(parts.length > 0 || perMonthToo > 0) && (
          <small><span>{parts.join(' · ')}</span>{perMonthToo > 0 && <span className="fx-per">{euro(perMonthToo)} per maand</span>}</small>
        )}
      </>
    )
    return (
      <div key={item ? `i${item.id}` : `s${stream!.id}`} className="fx-row">
        {item ? <button className="fx-main" onClick={() => onEdit(item, item.every)}>{body}</button>
          : <a className="fx-main" href={`#/betalingen?t=${encodeURIComponent(stream!.key)}&c=${stream!.categoryId}`}>{body}</a>}
        {l.stopped && last && item && (
          <span className="fx-actions">
            <small className="state-warn">
              <Icon name="warn" size={14} /> na {monthName(last.slice(0, 7), last.slice(0, 4) !== thisYear)} niet meer {income ? 'ontvangen' : 'afgeschreven'}
            </small>
            <button className="link" disabled={s.busy > 0} onClick={() => void deleteItem(item.id)}>Haal uit het budget</button>
          </span>
        )}
        {changed && (
          <span className="fx-actions">
            <button className="link" disabled={s.busy > 0} onClick={() => void followPrice(item, stream)}>Zet het budget op {euro(stream.cents)}</button>
          </span>
        )}
        {wrong && item && (
          <span className="fx-actions">
            <small className="state-warn">
              <Icon name="warn" size={14} />
              <span>
                {wrong.whole ? 'In de laatste 12 maanden' : `Sinds ${monthName(wrong.since.slice(0, 7), wrong.since.slice(0, 4) !== thisYear)}`}
                {income ? ` kwam hier ${euro(wrong.paid)} binnen` : ` ging hier ${euro(wrong.paid)} heen`}; het budget rekent over die tijd met {euro(wrong.expected)}.
              </span>
            </small>
            {wrong.yearly
              ? <button className="link" disabled={s.busy > 0} onClick={() => void makeYearly(item, wrong.yearly!)}>Zet op elk jaar in {monthName(wrong.yearly, false)}</button>
              : <button className="link" onClick={() => onEdit(item, item.every)}>Pas het ritme aan</button>}
          </span>
        )}
        {!item && stream && (
          <span className="fx-actions">
            <button className="link" disabled={s.busy > 0} onClick={() => putInBudget(s, stream, onTakeOver)}>+ Zet in het budget</button>
            <button className="link is-quiet" disabled={s.busy > 0} onClick={() => dismissStream(s, stream)}>{income ? 'Geen vaste inkomst' : 'Geen vaste last'}</button>
          </span>
        )}
      </div>
    )
  }

  return (
    <section className="budget-group">
      {monthly.length === 0 && periodic.length === 0 && <h3><span>Vast</span>{lines.length > 0 && cols}</h3>}
      {lines.length === 0 && gone.length === 0 && (
        <p className="muted small">
          {income ? 'Bijvoorbeeld salaris, vakantiegeld in mei of een teruggave van de belasting. Je kiest zelf de maand.'
            : 'Bijvoorbeeld de huur, een jaarpremie of een vakantie. Je kiest zelf de maand.'}
        </p>
      )}
      {monthly.length > 0 && <h3><span>Vast, elke maand</span>{cols}</h3>}
      {monthly.map(line)}
      {monthly.length > 0 && monthly.length + periodic.length > 1 && total('Samen, per maand', monthly)}
      {periodic.length > 0 && <h3 className={monthly.length > 0 ? 'fx-next' : undefined}><span>Vast, niet elke maand</span>{cols}</h3>}
      {periodic.map(line)}
      {periodic.length > 0 && monthly.length + periodic.length > 1 && total('Samen, gemiddeld per maand', periodic)}
      {fresh.length > 0 && (
        <div className="fx-sub">
          <span>Nog niet in het budget</span>
          {fresh.length > 1 && <button className="link" onClick={() => onTakeOver()}>Alles overnemen</button>}
        </div>
      )}
      {fresh.map(line)}
      {gone.length > 0 && <div className="fx-sub"><span>Gestopt</span></div>}
      {gone.map(({ row, again, stream }) => (
        <div key={`g${row.id}`} className="fx-row">
          <a className="fx-main" href={`#/betalingen?t=${encodeURIComponent(row.merchantKey)}&c=${row.categoryId}`}>
            <span className="fx-name">{row.name}</span>
            <span className={`fx-num${again ? '' : ' is-none'}`}>{again ? euro(-again.cents) : '–'}</span>
            <span className="fx-num is-none">–</span>
            <small>gestopt op {day(row.stoppedAt)} · was {euro(row.amount * 100)}</small>
          </a>
          <span className="fx-actions">
            {again && <small className="state-warn"><Icon name="warn" size={14} /> toch weer afgeschreven op {day(again.date)}</small>}
            {stream && <button className="link" disabled={s.busy > 0} onClick={() => putInBudget(s, stream, onTakeOver)}>Zet terug in het budget</button>}
            <button className="link is-quiet" disabled={s.busy > 0} onClick={() => void unwatch(row.id)}>Niet meer volgen</button>
          </span>
        </div>
      ))}
      <div className="fx-add">
        <button className="link" onClick={() => onEdit(undefined, 1)}>+ Vast bedrag</button>
        <button className="link" onClick={() => onEdit(undefined, 0)}>+ Eenmalig bedrag</button>
      </div>
    </section>
  )
}

/**
 * De komende twaalf maanden van één categorie. Eén reeks, dus één kleur; een maand die duurder is
 * dan een gewone maand is voller gekleurd. Aanwijzen of aantikken toont het bedrag en wat er dan valt.
 */
function MonthStrip({ s, categoryId, ahead, values, typical, summary }: {
  s: State; categoryId: number; ahead: string[]; values: number[]; typical: number
  /** Waar het gemiddelde per maand uit bestaat; staat er zolang er geen maand is aangewezen. */
  summary?: ReactNode
}) {
  const [shown, setShown] = useState<string | null>(null)
  const scale = Math.max(...values, 1)
  const index = shown ? ahead.indexOf(shown) : -1
  const odd = ahead.map((ym, i) => ({ ym, value: values[i] })).filter((m) => m.value !== typical)
  let readout: ReactNode
  if (shown && index >= 0) {
    const names = itemsDue(s, categoryId, shown).filter((item) => item.every !== 1).map((item) => item.name)
    readout = <><strong>{euro(values[index])}</strong> in {monthName(shown)}{names.length > 0 && ` · met ${names.join(', ')}`}</>
  } else if (summary) {
    readout = summary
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
