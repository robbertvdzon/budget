import { useEffect, useRef, useState } from 'react'
import {
  applyPlan, averages, changePlan, deletePlan, planCounts, planView, postsPerMonth, savePlan,
  type Category, type Item, type PlanBudgetChange, type SavingPlan, type State,
} from '../store'
import { itemWhen } from './Items'
import { euro, monthName, monthSpan, parseEuro, plural } from '../format'
import { CategoryBadge, go, Icon, Sheet } from '../ui'
import { balance, comingMonths, entryOf, opened, planOf, type Entry } from './budgetParts'

const centsOf = (item: Item) => Math.round(item.amount * 100)
const listing = (parts: string[]) => (parts.length > 1 ? `${parts.slice(0, -1).join(', ')} en ${parts.at(-1)}` : parts[0] ?? '')

/** In woorden wat een plan verandert, of een lege tekst als het nog niets verandert. */
export function planSummary(s: State, plan: SavingPlan): string {
  const n = planCounts(s, plan)
  const parts: string[] = []
  if (n.stopped > 0) parts.push(`${plural(n.stopped, 'vaste last', 'vaste lasten')} stoppen`)
  if (n.lowered > 0) parts.push(`${plural(n.lowered, 'vast bedrag', 'vaste bedragen')} verlagen`)
  if (n.categories > 0) parts.push(`${plural(n.categories, 'wisselend bedrag', 'wisselende bedragen')} aanpassen`)
  return listing(parts)
}

/** De keuze bovenaan: het budget zelf of een van de bezuinigingsplannen. Wisselen laat geen spoor na in de geschiedenis. */
export function Variants({ s, current, href }: { s: State; current: number; href: (planId: number) => string }) {
  const tab = (id: number, name: string) => (
    <a key={id} className={current === id ? 'is-active' : ''} href={href(id)} aria-current={current === id ? 'page' : undefined}
      onClick={(event) => {
        event.preventDefault()
        if (current !== id) go(href(id), true)
      }}>
      {name}
    </a>
  )
  return (
    <nav className="variants" aria-label="Budget of bezuinigingsplan">
      {tab(0, 'Budget')}
      {s.plans.map((plan) => tab(plan.id, plan.name))}
    </nav>
  )
}

/** Een nieuw plan, of een kopie van een bestaand plan om een tweede variant uit te proberen. */
export function NewPlan({ s, copyOf, onClose }: { s: State; copyOf?: SavingPlan; onClose: () => void }) {
  const [name, setName] = useState(() => {
    const taken = new Set(s.plans.map((p) => p.name.toLowerCase()))
    const base = copyOf ? `${copyOf.name.slice(0, 28)} (kopie)` : 'Bezuinigingsplan'
    if (!taken.has(base.toLowerCase())) return base
    for (let n = 2; ; n++) if (!taken.has(`${base} ${n}`.toLowerCase())) return `${base} ${n}`
  })
  const create = async () => {
    const plan = await savePlan({ name, copyOf: copyOf?.id })
    if (!plan) return
    onClose()
    go(`#/meer/budgetten?p=${plan.id}`, true)
  }
  return (
    <Sheet title={copyOf ? `Kopie van ${copyOf.name}` : 'Nieuw bezuinigingsplan'} onClose={onClose}>
      <p className="sheet-sub">
        {copyOf ? 'De kopie begint met dezelfde keuzes. Zo kun je een tweede variant uitproberen naast de eerste.'
          : 'Een plan is een proef met je budget: je kiest wat je stopt en wat lager kan, en ziet meteen of je dan uitkomt. Je budget zelf verandert pas als je het plan doorvoert.'}
      </p>
      <label className="field">
        Naam
        <input value={name} maxLength={40} autoFocus onChange={(event) => setName(event.target.value)}
          onKeyDown={(event) => { if (event.key === 'Enter' && name.trim()) void create() }} />
      </label>
      <div className="button-row">
        <button className="button" onClick={onClose}>Annuleren</button>
        <button className="button button-primary" disabled={!name.trim() || s.busy > 0} onClick={create}>{copyOf ? 'Maak de kopie' : 'Maak het plan'}</button>
      </div>
    </Sheet>
  )
}

/**
 * Eén bezuinigingsplan: hetzelfde scherm als het budget, maar alles wat je hier kiest blijft in het
 * plan. Per categorie zie je wat het budget nu is en wat het in dit plan wordt. Opengeklapt zet je
 * een vast bedrag op stoppen of tik je het bedrag aan om het te verlagen (dat wordt meteen bewaard);
 * het wisselende bedrag van het plan typ je in en sla je onderaan op.
 */
export function PlanBudget({ s, plan }: { s: State; plan: SavingPlan }) {
  const view = planView(s, plan)
  const income = s.categories.filter((c) => c.kind === 'INCOME')
  const expense = s.categories.filter((c) => c.kind === 'EXPENSE')
  const inPlan = new Map(view.categories.map((c) => [c.id, c]))
  const ahead = comingMonths()
  const average = averages(s)
  const [form, setForm] = useState<Record<number, Entry>>(() => Object.fromEntries(expense.map((c) => [c.id, entryOf(inPlan.get(c.id)!)])))
  const [open, setOpen] = useState<Set<number>>(() => new Set(opened))
  const [per, setPer] = useState(balance.per)
  const [lowering, setLowering] = useState<Item | null>(null)
  const [managing, setManaging] = useState(false)
  const [applying, setApplying] = useState(false)
  // Na een wijziging ververst alleen wat op de server veranderd is; een bedrag dat je net hebt getypt blijft staan.
  const keyOf = (c: Category) => `${inPlan.get(c.id)!.budget}|${inPlan.get(c.id)!.period}`
  const stored = useRef(new Map(expense.map((c) => [c.id, keyOf(c)])))
  useEffect(() => setForm((old) => {
    const next = { ...old }
    for (const c of expense) {
      if (stored.current.get(c.id) !== keyOf(c) || !next[c.id]) next[c.id] = entryOf(inPlan.get(c.id)!)
      stored.current.set(c.id, keyOf(c))
    }
    return next
  }), [s.rev])
  useEffect(() => {
    opened.clear()
    open.forEach((id) => opened.add(id))
  })

  const entry = (c: Category): Entry => form[c.id] ?? entryOf(inPlan.get(c.id)!)
  const isChanged = (c: Category) => (parseEuro(entry(c).text) || null) !== (inPlan.get(c.id)!.budget || null)
  const changed = expense.filter(isChanged)
  const toggle = (id: number) => setOpen((old) => {
    const next = new Set(old)
    if (!next.delete(id)) next.add(id)
    return next
  })
  const save = async () => {
    // Hetzelfde bedrag als in het budget is geen wijziging: dan volgt het plan het budget weer.
    const budgets: PlanBudgetChange[] = changed.map((c) => {
      const value = parseEuro(entry(c).text) ?? 0
      const same = (value || null) === (c.budget || null) && entry(c).per === c.period
      return { categoryId: c.id, budget: same ? null : value, period: entry(c).per }
    })
    await changePlan(plan.id, [], budgets, 'Plan opgeslagen.')
  }

  const before = new Map([...income, ...expense].map((c) => [c.id, planOf(s, c, entryOf(c), ahead)]))
  const after = new Map(expense.map((c) => [c.id, planOf(view, c, entry(c), ahead)]))
  const yearIn = income.reduce((sum, c) => sum + before.get(c.id)!.total, 0)
  const outBefore = expense.reduce((sum, c) => sum + before.get(c.id)!.total, 0)
  const outAfter = expense.reduce((sum, c) => sum + after.get(c.id)!.total, 0)
  const saved = outBefore - outAfter
  const times = per === 'Y' ? 1 : 1 / 12
  const perText = per === 'Y' ? 'jaar' : 'maand'
  const stateOf = (left: number) => (left < 0 ? { word: 'tekort', tone: 'is-short', icon: 'warn' } : { word: 'over', tone: 'is-left', icon: 'check' })
  const state = stateOf(yearIn - outAfter)
  const stateBefore = stateOf(yearIn - outBefore)
  const summary = planSummary(s, plan)
  const choosePer = (value: 'M' | 'Y') => {
    balance.per = value
    setPer(value)
  }

  const row = (c: Category) => {
    const was = before.get(c.id)!.total / 12
    const now = after.get(c.id)!.total / 12
    const less = Math.round(was) - Math.round(now)
    const isOpen = open.has(c.id)
    return (
      <div key={c.id} className={`budget-cat${isOpen ? ' is-open' : ''}`}>
        <button className="budget-toggle" aria-expanded={isOpen} onClick={() => toggle(c.id)}>
          <CategoryBadge category={c} size={32} />
          <span className="budget-main">
            <span className="budget-name">
              {c.name}
              {isChanged(c) && <small className="budget-dirty">nog niet opgeslagen</small>}
            </span>
            <span className="budget-amount">
              {less !== 0 ? <span><s className="was">{euro(was)}</s> {euro(now)} per maand</span>
                : was === 0 ? <span className="muted">geen budget</span> : <span>{euro(was)} per maand</span>}
              {less !== 0 && <small className={less > 0 ? 'less' : 'more'}>{euro(Math.abs(less))} per maand {less > 0 ? 'minder' : 'meer'}</small>}
            </span>
          </span>
          <span className="budget-chevron"><Icon name="down" size={18} /></span>
        </button>
        {isOpen && (
          <PlanOpen s={s} plan={plan} category={c} entry={entry(c)} usualSpent={average.byCat.get(c.id) ?? 0} usualOver={average}
            onChange={(text) => setForm((f) => ({ ...f, [c.id]: { ...entry(c), text } }))} onLower={setLowering} />
        )}
      </div>
    )
  }

  return (
    <>
      <section className="card balance">
        <div className="balance-head">
          <span className="plan-label">Bezuinigingsplan</span>
          <div className="segmented" role="group" aria-label="Per maand of per jaar">
            <button className={per === 'M' ? 'is-active' : ''} aria-pressed={per === 'M'} onClick={() => choosePer('M')}>maand</button>
            <button className={per === 'Y' ? 'is-active' : ''} aria-pressed={per === 'Y'} onClick={() => choosePer('Y')}>jaar</button>
          </div>
        </div>
        <div className="balance-body">
          {yearIn === 0 ? (
            <div className="balance-number">{euro(outAfter * times)} <small>uitgaven per {perText}</small></div>
          ) : (
            <div className={`balance-number ${state.tone}`}>
              <Icon name={state.icon} size={24} /> {euro(Math.abs(yearIn - outAfter) * times)} {state.word} <small>per {perText}</small>
            </div>
          )}
          <div className="balance-lines">
            <div className="hero-line">
              <span>Zonder dit plan</span>
              <strong>{yearIn === 0 ? euro(outBefore * times) : `${euro(Math.abs(yearIn - outBefore) * times)} ${stateBefore.word}`}</strong>
            </div>
            <div className="hero-line">
              <span>{saved < 0 ? 'Dit plan kost' : 'Dit plan bespaart'}</span>
              <strong>{euro(Math.abs(saved) * times)}{saved < 0 ? ' meer' : ''}</strong>
            </div>
          </div>
        </div>
        <p className="muted small">
          {summary ? `${summary[0].toUpperCase()}${summary.slice(1)}. ` : 'Dit plan verandert nog niets. Klap hieronder een categorie open en kies wat je stopt of wat lager kan. '}
          Je budget zelf verandert pas als je het plan doorvoert.{' '}
          <a className="link" href={`#/jaar?j=${ahead[5].slice(0, 4)}&p=${plan.id}`}>Maand voor maand bekijken</a>
        </p>
        <div className="plan-actions">
          <button className="button button-primary" disabled={!summary || changed.length > 0 || s.busy > 0} onClick={() => setApplying(true)}>Doorvoeren in het budget</button>
          <button className="link" onClick={() => setManaging(true)}>Naam wijzigen, kopie maken of verwijderen</button>
        </div>
        {changed.length > 0 && <p className="muted small">Sla eerst onderaan je wijzigingen op; daarna kun je het plan doorvoeren.</p>}
      </section>
      <p className="muted">
        Een plan verandert alleen de uitgaven; de inkomsten blijven zoals in het budget{yearIn > 0 && ` (${euro(yearIn / 12)} per maand)`}.
        Klap een categorie open om een vaste last te stoppen of een bedrag te verlagen.
      </p>
      <section>
        <h2 className="section-title split"><span>Uitgaven in dit plan</span><span>{euro(outAfter / 12)} per maand</span></h2>
        <div className="card list">{expense.map(row)}</div>
      </section>
      <div className="footer-bar">
        <span className="footer-total">
          {yearIn === 0 ? <span>Gemiddeld <strong>{euro(outAfter / 12)}</strong> per maand</span>
            : <span><strong className={state.tone}>{euro(Math.abs(yearIn - outAfter) / 12)} {state.word}</strong> per maand</span>}
          <span className="small muted">{saved === 0 ? 'nog niets bespaard' : `${euro(Math.abs(saved) / 12)} per maand ${saved > 0 ? 'minder' : 'meer'} dan het budget`}</span>
        </span>
        <button className="button button-primary" disabled={changed.length === 0 || s.busy > 0} onClick={save}>Opslaan</button>
      </div>
      {lowering && <LowerSheet s={s} plan={plan} item={lowering} onClose={() => setLowering(null)} />}
      {managing && <ManageSheet s={s} plan={plan} onClose={() => setManaging(false)} />}
      {applying && <ApplySheet s={s} plan={plan} summary={summary} saved={saved / 12} onClose={() => setApplying(false)} />}
    </>
  )
}

/** Eén opengeklapte categorie in een plan: per vast bedrag stoppen of verlagen, en het wisselende bedrag van het plan. */
function PlanOpen({ s, plan, category, entry, usualSpent, usualOver, onChange, onLower }: {
  s: State; plan: SavingPlan; category: Category; entry: Entry
  /** Wat hier gemiddeld per maand uitging, in centen, en over welke volle maanden dat gemiddelde gaat. */
  usualSpent: number
  usualOver: { months: number; from: string; to: string }
  onChange: (text: string) => void
  onLower: (item: Item) => void
}) {
  const amounts = new Map(plan.items.map((i) => [i.itemId, i.amount]))
  const items = s.items.filter((item) => item.categoryId === category.id)
    .sort((a, b) => Number(a.every === 0) - Number(b.every === 0) || (a.every === 0 ? a.start.localeCompare(b.start) : centsOf(b) / b.every - centsOf(a) / a.every))
  const span = usualOver.months === 1 ? monthName(usualOver.from, false) : monthSpan(usualOver.from, usualOver.to)
  const fixedNow = postsPerMonth(planView(s, plan), category.id)
  const perText = entry.per === 'Y' ? 'jaar' : 'maand'
  return (
    <div className="budget-open">
      {category.description && <p className="muted small">{category.description}</p>}
      <section className="budget-group">
        <h3><span>Vast</span>{items.length > 0 && <span className="px-cols"><span>bedrag</span><span>stoppen</span></span>}</h3>
        {items.length === 0 && <p className="muted small">Hier staat niets vast in het budget.</p>}
        {items.map((item) => {
          const amount = amounts.get(item.id)
          const stopped = amount !== undefined && amount <= 0
          // Staat het bedrag inmiddels net zo in het budget, dan verandert het plan er niets meer aan.
          const lowered = amount !== undefined && amount > 0 && amount !== item.amount
          const label = !lowered ? '' : amount < item.amount ? ' · verlaagd' : ' · hoger dan in het budget'
          return (
            <div key={item.id} className={`px-row${stopped ? ' is-stopped' : ''}`}>
              <span className="px-name">
                <span>{item.name}</span>
                <small>{stopped ? (item.every === 0 ? 'vervalt in dit plan' : 'stopt in dit plan') : `${itemWhen(item)}${label}`}</small>
              </span>
              <button className="px-amount" disabled={stopped || s.busy > 0} onClick={() => onLower(item)}
                aria-label={`${item.name}: ${euro((lowered ? amount : item.amount) * 100)}; tik om te verlagen`}>
                {lowered && <s className="was">{euro(centsOf(item))}</s>}
                <span>{euro((lowered ? amount : item.amount) * 100)}</span>
              </button>
              <input type="checkbox" className="switch" checked={stopped} disabled={s.busy > 0} aria-label={`Stoppen met ${item.name}`}
                onChange={(event) => void changePlan(plan.id, [{ itemId: item.id, amount: event.target.checked ? 0 : null }])} />
            </div>
          )
        })}
        {items.length > 0 && <p className="muted small px-help">Tik een bedrag aan om het te verlagen.</p>}
      </section>
      <section className="budget-group">
        <h3><span>Wisselend</span></h3>
        <div className="budget-var">
          <span className="muted small">
            Nu in het budget {category.budget ? <strong>{euro(category.budget * 100)} per {category.period === 'Y' ? 'jaar' : 'maand'}</strong> : <strong>niets</strong>}
          </span>
          <span className="money-input">
            <span aria-hidden="true">€</span>
            <input inputMode="decimal" value={entry.text} placeholder="–" aria-label={`Wisselend bedrag voor ${category.name} in dit plan`}
              onChange={(event) => onChange(event.target.value)} />
          </span>
          <span className="muted small">in dit plan, per {perText}</span>
        </div>
        <p className="muted small">
          {usualSpent <= 0 ? 'Nog geen uitgaven in deze categorie.'
            : `Je gaf hier gemiddeld ${euro(usualSpent)} per maand uit (${span})${fixedNow > 0 ? `, waarvan in dit plan ${euro(fixedNow)} vast is` : ''}.`}
          {' '}<a className="link" href={`#/categorie/${category.id}`}>Bekijk waar het aan opging</a>
        </p>
      </section>
    </div>
  )
}

/** Een vast bedrag lager maken in een plan, bijvoorbeeld een goedkoper abonnement. */
function LowerSheet({ s, plan, item, onClose }: { s: State; plan: SavingPlan; item: Item; onClose: () => void }) {
  const current = plan.items.find((i) => i.itemId === item.id)?.amount
  const [text, setText] = useState(() => String(current && current > 0 ? current : item.amount).replace('.', ','))
  const value = parseEuro(text)
  const valid = value !== null && value <= item.amount
  const save = async (amount: number | null) => {
    if (await changePlan(plan.id, [{ itemId: item.id, amount }])) onClose()
  }
  return (
    <Sheet title={`${item.name} verlagen`} onClose={onClose}>
      <p className="sheet-sub">In het budget staat {euro(centsOf(item))}, {itemWhen(item)}. Wat wordt het in dit plan?</p>
      <label className="field money">
        In dit plan
        <span className="money-input">
          <span aria-hidden="true">€</span>
          <input inputMode="decimal" value={text} autoFocus onChange={(event) => setText(event.target.value)}
            onKeyDown={(event) => { if (event.key === 'Enter' && valid) void save(value) }} />
        </span>
        {value !== null && value > item.amount && <span className="field-help error">Vul een bedrag in van hoogstens {euro(centsOf(item))}.</span>}
        {value === 0 && <span className="field-help">Met € 0 stopt dit bedrag in het plan.</span>}
      </label>
      <div className="button-row">
        {current !== undefined && <button className="button" disabled={s.busy > 0} onClick={() => save(null)}>Terug naar het budget</button>}
        <button className="button button-primary" disabled={!valid || s.busy > 0} onClick={() => save(value)}>Opslaan</button>
      </div>
    </Sheet>
  )
}

/** Naam wijzigen, een kopie maken of het plan verwijderen. */
function ManageSheet({ s, plan, onClose }: { s: State; plan: SavingPlan; onClose: () => void }) {
  const [name, setName] = useState(plan.name)
  const [copying, setCopying] = useState(false)
  if (copying) return <NewPlan s={s} copyOf={plan} onClose={onClose} />
  const rename = async () => {
    if (await savePlan({ id: plan.id, name }, 'Naam gewijzigd.')) onClose()
  }
  const remove = async () => {
    if (!(await deletePlan(plan))) return
    onClose()
    go('#/meer/budgetten', true)
  }
  return (
    <Sheet title={plan.name} onClose={onClose}>
      <label className="field">
        Naam
        <input value={name} maxLength={40} onChange={(event) => setName(event.target.value)}
          onKeyDown={(event) => { if (event.key === 'Enter' && name.trim() && name.trim() !== plan.name) void rename() }} />
      </label>
      <div className="button-row">
        <button className="button button-danger" disabled={s.busy > 0} onClick={remove}>Plan verwijderen</button>
        <button className="button" disabled={s.busy > 0 || s.plans.length >= 8} onClick={() => setCopying(true)}>Kopie maken</button>
        <button className="button button-primary" disabled={!name.trim() || name.trim() === plan.name || s.busy > 0} onClick={rename}>Naam opslaan</button>
      </div>
    </Sheet>
  )
}

/** De laatste vraag voor het doorvoeren: wat er met het budget gebeurt, en wat de app daarna in de gaten houdt. */
function ApplySheet({ s, plan, summary, saved, onClose }: { s: State; plan: SavingPlan; summary: string; saved: number; onClose: () => void }) {
  const stops = plan.items.filter((i) => i.amount <= 0).map((i) => s.items.find((item) => item.id === i.itemId)).filter((item): item is Item => !!item)
  const watchedAfter = stops.filter((item) => item.merchantKey && item.every > 0)
  const apply = async () => {
    if (!(await applyPlan(plan))) return
    onClose()
    go('#/meer/budgetten', true)
  }
  return (
    <Sheet title={`${plan.name} doorvoeren?`} onClose={onClose}>
      <p className="sheet-sub">
        Het budget wordt zoals in dit plan: {summary}. {saved > 0 && `Dat is ${euro(saved)} per maand minder. `}Het plan zelf verdwijnt daarna; andere plannen blijven staan.
      </p>
      {stops.length > 0 && (
        <p className="sheet-sub">
          Uit het budget {stops.length === 1 ? 'gaat' : 'gaan'}: {listing(stops.map((item) => item.name))}.
          {' '}Opzeggen doe je zelf{watchedAfter.length > 0 && '; de app stuurt een melding als er daarna toch weer wordt afgeschreven'}.
        </p>
      )}
      <p className="muted small">Direct na het doorvoeren kun je het nog ongedaan maken.</p>
      <div className="button-row">
        <button className="button" onClick={onClose}>Annuleren</button>
        <button className="button button-primary" disabled={s.busy > 0} onClick={apply}>Doorvoeren</button>
      </div>
    </Sheet>
  )
}
