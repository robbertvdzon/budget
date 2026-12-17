import { useState } from 'react'
import { categoryMap, deleteItem, pickable, saveItems, setNotFixed, type BudgetChange, type Item, type ItemDraft, type State } from '../store'
import { allRecurring, budgetedStreams, everyText, perMonth, skipLabel, stoppedOf, type Recurring } from '../recurring'
import { count, day, euro, euroExact, monthName, monthShort, parseEuro, plural, today } from '../format'
import { CategoryBadge, Icon, Sheet } from '../ui'

const RHYTHMS = [
  { every: 0, title: 'Eenmalig' },
  { every: 1, title: 'Maand' },
  { every: 3, title: 'Kwartaal' },
  { every: 6, title: 'Halfjaar' },
  { every: 12, title: 'Jaar' },
]
const monthOf = (index: number) => `2000-${String(index + 1).padStart(2, '0')}`

/** Wanneer een bedrag valt, in gewone woorden: "eenmalig in juli 2027", "elk kwartaal (jan, apr, jul, okt)". */
export function itemWhen(item: Pick<Item, 'every' | 'start'>): string {
  if (item.every === 0) return `eenmalig in ${monthName(item.start)}`
  if (item.every === 1) return 'elke maand'
  const first = Number(item.start.slice(5, 7)) - 1
  if (item.every === 12) return `elk jaar in ${monthName(monthOf(first), false)}`
  const months = Array.from({ length: 12 / item.every }, (_, i) => (first + i * item.every) % 12).sort((a, b) => a - b)
  return `${everyText(item.every)} (${months.map((m) => monthShort(monthOf(m))).join(', ')})`
}

/** Het ritme van een bedrag dat niet elke maand komt, als kort label. */
export const rhythmLabel = (every: number) => (every === 0 ? 'eenmalig' : every === 3 ? 'kwartaal' : every === 6 ? 'halfjaar' : 'jaar')
/** In welke maanden een bedrag valt dat niet elke maand komt: "mrt, jun, sep, dec", "januari" of "juli 2027". */
export function itemMonths(item: Pick<Item, 'every' | 'start'>): string {
  if (item.every === 0) return monthName(item.start)
  const first = Number(item.start.slice(5, 7)) - 1
  if (item.every === 12) return monthName(monthOf(first), false)
  return Array.from({ length: 12 / item.every }, (_, i) => (first + i * item.every) % 12).sort((a, b) => a - b).map((m) => monthShort(monthOf(m))).join(', ')
}

/** Een tegenpartij uit de betalingen waarvoor een nieuw vast bedrag wordt gemaakt: het venster is er al mee ingevuld. */
export interface Preset {
  merchantKey: string
  name: string
  /** Bedrag per keer, in euro's. */
  amount: number
  /** Hoe vaak het voorstel terugkomt en in welke maand het voor het eerst valt; anders elke maand vanaf nu. */
  every?: number
  start?: string
  /** Waar het voorstel op gebaseerd is, in gewone woorden. */
  note: string
  /** De betalingen zelf, als elk daarvan een eigen jaarbedrag kan worden. */
  payments?: { date: string; cents: number; detail: string; card: boolean }[]
  /** Staat het venster eerst op "per betaling"? */
  perPayment?: boolean
}

/**
 * Een vast bedrag toevoegen of wijzigen: naam, bedrag, hoe vaak en in welke maand. [every] is het ritme
 * waarmee een nieuw bedrag begint. Met [preset] gaat het om een tegenpartij waar al aan betaald wordt;
 * dat zat dus al in het wisselende bedrag van de categorie.
 */
export function ItemEditor({ s, item, categoryId, month, every: initialEvery = 0, preset, onClose }: {
  s: State; item?: Item; categoryId?: number; month?: string; every?: number; preset?: Preset; onClose: () => void
}) {
  const current = today().slice(0, 7)
  // Een bedrag blijft bij zijn soort: een uitgave verhuist niet naar een inkomstencategorie.
  const kind = categoryMap(s).get(item?.categoryId ?? categoryId ?? 0)?.kind === 'INCOME' ? 'INCOME' : 'EXPENSE'
  const categories = s.categories.filter((c) => c.kind === kind && (pickable(c) || c.id === item?.categoryId))
  const [name, setName] = useState(item?.name ?? preset?.name.slice(0, 80) ?? '')
  const [text, setText] = useState(item ? String(item.amount).replace('.', ',') : preset ? String(preset.amount).replace('.', ',') : '')
  const [lower, setLower] = useState(true)
  const [every, setEvery] = useState(item?.every ?? preset?.every ?? initialEvery)
  const [category, setCategory] = useState(item?.categoryId ?? categoryId ?? categories[0]?.id ?? 0)
  const [start, setStart] = useState(item?.start ?? preset?.start ?? month ?? current)
  // Een paar losse betalingen: elk kan een eigen bedrag worden dat elk jaar in dezelfde maand terugkomt.
  const payments = (!item && preset?.payments) || []
  const [split, setSplit] = useState(payments.length > 1 && !!preset?.perPayment)
  // Wat aan de kassa is gepind, is zelden een vaste last: dat staat uit, tenzij alles gepind is.
  const pinned = payments.some((p) => p.card) && payments.some((p) => !p.card)
  const [parts, setParts] = useState(() => payments.map((p) => ({ on: !(pinned && p.card), name: preset?.name.slice(0, 80) ?? '' })))
  const setPart = (index: number, change: Partial<{ on: boolean; name: string }>) => setParts(parts.map((part, i) => (i === index ? { ...part, ...change } : part)))
  const amount = parseEuro(text)
  const valid = name.trim().length > 0 && amount !== null && amount > 0 && category > 0
  const year = Number(start.slice(0, 4))
  const thisYear = Number(current.slice(0, 4))
  const years = [...new Set([thisYear - 1, thisYear, thisYear + 1, thisYear + 2, year])].sort()
  const draft: ItemDraft = { id: item?.id, categoryId: category, name: name.trim(), amount: amount ?? 0, every, start, merchantKey: item?.merchantKey ?? preset?.merchantKey ?? '' }
  const drafts: ItemDraft[] = payments.flatMap((payment, i) => (parts[i].on
    ? [{ categoryId: category, name: parts[i].name.trim(), amount: payment.cents / 100, every: 12, start: payment.date.slice(0, 7), merchantKey: preset?.merchantKey ?? '' }] : []))
  const splitTotal = drafts.reduce((sum, d) => sum + Math.round(d.amount * 100), 0)
  const splitValid = drafts.length > 0 && drafts.every((d) => d.name.length > 0) && category > 0
  // Waar al aan betaald werd, zit al in het wisselende bedrag: dat gaat evenveel omlaag, anders telt het dubbel.
  const chosen = categoryMap(s).get(category)
  const monthly = split ? (splitValid ? splitTotal / 1200 : 0) : valid && every > 0 ? amount / every : 0
  const lowered: BudgetChange[] = preset && !item && chosen?.budget && monthly > 0
    ? [{ id: chosen.id, budget: Math.max(0, Math.round(chosen.budget - (chosen.period === 'Y' ? monthly * 12 : monthly))) || null, period: chosen.period }] : []
  const save = async () => {
    const budgets = lower ? lowered : []
    if (split) {
      if (!splitValid) return
      const what = drafts.length === 1 ? `${drafts[0].name} staat` : `${plural(drafts.length, 'bedrag', 'bedragen')} van ${preset!.name} staan`
      if (await saveItems(drafts, budgets, `${what} in het budget.${budgets.length > 0 ? ' Het wisselende bedrag is evenveel verlaagd.' : ''}`)) onClose()
      return
    }
    if (!valid) return
    const message = item ? `${draft.name} gewijzigd.` : `${draft.name} staat in het budget.${budgets.length > 0 ? ' Het wisselende bedrag is evenveel verlaagd.' : ''}`
    if (await saveItems([draft], budgets, message)) onClose()
  }
  return (
    <Sheet title={item ? 'Bedrag wijzigen' : 'Toevoegen aan het budget'} onClose={onClose}>
      {preset && !item && <p className="sheet-sub">{preset.note}</p>}
      {payments.length > 1 && (
        <div className="segmented segmented-wide" role="group" aria-label="Hoe het in het budget komt">
          <button className={split ? 'is-active' : ''} onClick={() => setSplit(true)}>Per betaling, elk jaar</button>
          <button className={split ? '' : 'is-active'} onClick={() => setSplit(false)}>Eén bedrag</button>
        </div>
      )}
      {split && (
        <>
          <div className="pay-list">
            {payments.map((payment, i) => (
              <div key={i} className={`pay-row${parts[i].on ? '' : ' is-off'}`}>
                <input type="checkbox" checked={parts[i].on} aria-label={`${day(payment.date)}, ${euroExact(payment.cents)} meenemen`} onChange={() => setPart(i, { on: !parts[i].on })} />
                <input className="pay-name" value={parts[i].name} maxLength={80} disabled={!parts[i].on} aria-label="Waarvoor" onChange={(event) => setPart(i, { name: event.target.value })} />
                <span className="pay-amount">{euroExact(payment.cents)}</span>
                <span className="pay-sub">{day(payment.date)}{payment.card ? ' · gepind' : ''}{payment.detail ? ` · ${payment.detail}` : ''}</span>
              </div>
            ))}
          </div>
          <p className="muted small">
            {drafts.length === 0 ? 'Vink aan wat in het budget moet komen.'
              : `${drafts.length === 1 ? 'Dit komt als bedrag' : `Deze ${count(drafts.length)} komen elk als eigen bedrag`} in het budget, elk jaar in de maand waarin het werd betaald.${drafts.length === 1 ? '' : ` Samen ${euroExact(splitTotal)} per jaar.`}`}
            {' '}De naam kun je aanpassen, bijvoorbeeld naar waar de betaling voor is.
            {pinned && ' Wat aan de kassa is gepind staat uit: dat is zelden een vaste last.'}
          </p>
        </>
      )}
      {!split && (<>
      <label className="field">
        <span>Waarvoor</span>
        <input value={name} maxLength={80} autoFocus={!item && !preset}
          placeholder={kind === 'INCOME' ? 'Bijvoorbeeld salaris, vakantiegeld of teruggave van de belasting' : 'Bijvoorbeeld hypotheek, opstalverzekering of zomervakantie'}
          onChange={(event) => setName(event.target.value)} />
      </label>
      <div className="field-row">
        <label className="field money">
          <span>Bedrag per keer</span>
          <span className="money-input">
            <span aria-hidden="true">€</span>
            <input inputMode="decimal" value={text} placeholder="0" onChange={(event) => setText(event.target.value)}
              onKeyDown={(event) => event.key === 'Enter' && save()} />
          </span>
        </label>
        <label className="field">
          <span>Categorie</span>
          <select className="select" value={category} onChange={(event) => setCategory(Number(event.target.value))}>
            {categories.map((c) => <option key={c.id} value={c.id}>{c.icon} {c.name}</option>)}
          </select>
        </label>
      </div>
      <div className="field">
        <span>Hoe vaak</span>
        <div className="segmented segmented-wide">
          {RHYTHMS.map((r) => <button key={r.every} className={every === r.every ? 'is-active' : ''} onClick={() => setEvery(r.every)}>{r.title}</button>)}
        </div>
      </div>
      <div className="field">
        <span>{every === 0 ? 'In welke maand' : every === 1 ? 'Vanaf' : 'Eerste keer in'}</span>
        <div className="field-row">
          <select className="select" value={start.slice(5, 7)} aria-label="Maand" onChange={(event) => setStart(`${start.slice(0, 4)}-${event.target.value}`)}>
            {Array.from({ length: 12 }, (_, i) => <option key={i} value={String(i + 1).padStart(2, '0')}>{monthName(monthOf(i), false)}</option>)}
          </select>
          <select className="select" value={year} aria-label="Jaar" onChange={(event) => setStart(`${event.target.value}-${start.slice(5, 7)}`)}>
            {years.map((y) => <option key={y} value={y}>{y}</option>)}
          </select>
        </div>
      </div>
      <p className="muted small">
        {valid ? `${euroExact(Math.round(amount * 100))}, ${itemWhen({ every, start })}. ` : ''}
        Het telt mee in de maanden waarin het valt, bovenop het wisselende bedrag van de categorie.
        {item?.merchantKey && <> <a className="link" href={`#/betalingen?t=${encodeURIComponent(item.merchantKey)}&c=${item.categoryId}`}>Bekijk de betalingen</a></>}
      </p>
      </>)}
      {lowered.length > 0 && (
        <label className="row check-row lower-row">
          <input type="checkbox" checked={lower} onChange={() => setLower(!lower)} />
          <span className="row-main">
            <span className="row-title wrap">Wisselend bedrag evenveel verlagen</span>
            <span className="row-sub full">
              Dit zit nu al in het wisselende bedrag van de categorie. Laat dit aan staan, anders telt het dubbel.
              {` Het wordt ${lowered[0].budget ? euro(lowered[0].budget * 100) : '€ 0'} per ${lowered[0].period === 'Y' ? 'jaar' : 'maand'}.`}
            </span>
          </span>
        </label>
      )}
      <div className="button-row">
        {item && (
          <button className="button button-danger" onClick={async () => {
            if (await deleteItem(item.id)) onClose()
          }}>
            <Icon name="trash" size={16} /> Verwijderen
          </button>
        )}
        <button className="button button-primary" disabled={!(split ? splitValid : valid) || s.busy > 0} onClick={save}>Opslaan</button>
      </div>
    </Sheet>
  )
}

/** Een bedrag dat te vaak in het budget stond, komt voortaan eens per jaar, in de maand waarin het werd betaald. */
export const makeYearly = (item: Item, ym: string) =>
  saveItems([{ ...item, every: 12, start: ym }], [], `${item.name} staat nu op elk jaar in ${monthName(ym, false)}.`)

/** Staat deze herkende vaste last al in het budget? Dezelfde koppeling als de lijst "Vast" bij een categorie. */
export const inBudget = (s: State, r: Recurring): boolean => budgetedStreams(s).has(r.id)

/** De herkende vaste last als bedrag in het budget: de eerste maand waarin hij voorkwam bepaalt in welke maanden hij valt. */
function draftOf(r: Recurring): ItemDraft {
  const first = r.txns.reduce((earliest, t) => (t.ym < earliest ? t.ym : earliest), r.txns[0].ym)
  return {
    categoryId: r.categoryId, name: (r.label ? `${r.name} · ${r.label}` : r.name).slice(0, 80),
    amount: Math.round(r.cents) / 100, every: r.every, start: first, merchantKey: r.key,
  }
}

export const streamName = (r: Recurring) => (r.label ? `${r.name} · ${r.label}` : r.name)

/** Een ritme kan toeval zijn (een bestelling die elke maand terugkomt): dan haal je de reeks weg bij de vaste bedragen. */
export function dismissStream(s: State, r: Recurring) {
  const income = categoryMap(s).get(r.categoryId)?.kind === 'INCOME'
  const budget = inBudget(s, r) ? ' Het bedrag staat nog wel in je budget.' : ''
  void setNotFixed({ merchantKey: r.key, categoryId: r.categoryId, label: skipLabel(r) }, true,
    `${streamName(r)} ${income ? 'telt niet meer als vaste inkomst' : 'staat niet meer bij de vaste lasten'}.${budget}`)
}

/**
 * Eén herkende reeks in het budget zetten. Heeft de categorie een wisselend bedrag, dan vraagt de app
 * eerst (via [ask], het venster TakeOver met alleen deze reeks) of dat evenveel omlaag moet.
 */
export function putInBudget(s: State, r: Recurring, ask: (streamId: string) => void) {
  if (categoryMap(s).get(r.categoryId)?.budget) ask(r.id)
  else void saveItems([draftOf(r)], [], `${streamName(r)} staat in het budget.`)
}

/** Het budget gelijk maken aan wat er nu betaald wordt, na een prijswijziging. */
export const followPrice = (item: Item, r: Recurring) =>
  saveItems([{ ...item, amount: Math.round(r.cents) / 100 }], [], `${item.name} staat nu voor ${euroExact(r.cents)} in het budget.`)

/**
 * Herkende vaste lasten en vaste inkomsten overnemen in het budget. Ze zaten al in het gemiddelde waarop
 * het wisselende bedrag is gebaseerd; daarom gaat dat bedrag standaard evenveel omlaag. Met [only]
 * gaat het om één reeks.
 */
export function TakeOver({ s, categoryId, only, onClose }: { s: State; categoryId?: number; only?: string; onClose: () => void }) {
  // Waarmee bewust gestopt is, komt alleen terug als je er zelf om vraagt (met [only]).
  const fresh = allRecurring(s).filter((r) => (only ? r.id === only : (categoryId === undefined || r.categoryId === categoryId) && !stoppedOf(s, r)) && !inBudget(s, r))
  const kinds = new Set(fresh.map((r) => categoryMap(s).get(r.categoryId)?.kind))
  const [one, many] = kinds.size > 1 ? ['vast bedrag', 'vaste bedragen'] : kinds.has('INCOME') ? ['vaste inkomst', 'vaste inkomsten'] : ['vaste last', 'vaste lasten']
  const [picked, setPicked] = useState(() => new Set(fresh.map((r) => r.id)))
  const [lower, setLower] = useState(true)
  const chosen = fresh.filter((r) => picked.has(r.id)).slice(0, 60)
  const sections = s.categories.map((category) => ({ category, list: fresh.filter((r) => r.categoryId === category.id) })).filter((x) => x.list.length > 0)
  // Per categorie het nieuwe wisselende bedrag: wat er was, min wat nu vast in het budget komt.
  const budgets: BudgetChange[] = []
  for (const { category, list } of sections) {
    if (!category.budget) continue
    const monthly = list.filter((r) => picked.has(r.id)).reduce((sum, r) => sum + perMonth(r), 0) / 100
    if (monthly <= 0) continue
    const next = Math.max(0, Math.round(category.budget - (category.period === 'Y' ? monthly * 12 : monthly)))
    budgets.push({ id: category.id, budget: next || null, period: category.period })
  }
  const toggle = (id: string) => setPicked((old) => {
    const next = new Set(old)
    if (!next.delete(id)) next.add(id)
    return next
  })
  const save = async () => {
    const lowered = lower ? budgets : []
    const message = `${plural(chosen.length, one, many)} in het budget gezet.${lowered.length > 0 ? ' Het wisselende bedrag is evenveel verlaagd.' : ''}`
    if (await saveItems(chosen.map(draftOf), lowered, message)) onClose()
  }
  return (
    <Sheet title={only ? 'In het budget zetten' : `${many[0].toUpperCase()}${many.slice(1)} in het budget`} onClose={onClose}>
      {fresh.length === 0 ? (
        <p className="muted">Alles wat de app herkent, staat al in het budget.</p>
      ) : (
        <>
          <p className="sheet-sub">{only ? 'Dit bedrag telt mee in de maanden waarin het valt.' : 'Kies wat je vast in het budget wilt. Elk bedrag telt mee in de maanden waarin het valt.'}</p>
          {sections.map(({ category, list }) => (
            <div key={category.id}>
              {categoryId === undefined && !only && (
                <div className="fixed-head">
                  <CategoryBadge category={category} size={26} />
                  <span className="fixed-head-name">{category.name}</span>
                </div>
              )}
              <div className="sheet-section">
                {list.map((r) => (
                  <label key={r.id} className="row check-row">
                    <input type="checkbox" checked={picked.has(r.id)} onChange={() => toggle(r.id)} />
                    <span className="row-main">
                      <span className="row-title wrap">{r.name}{r.label && <span className="fixed-label"> · {r.label}</span>}</span>
                      <span className="row-sub">{everyText(r.every)}{r.varying ? ' · wisselend bedrag' : ''}</span>
                    </span>
                    <span className="txn-value">{r.varying ? `± ${euro(r.cents)}` : euroExact(r.cents)}</span>
                  </label>
                ))}
              </div>
            </div>
          ))}
          {budgets.length > 0 && (
            <label className="row check-row lower-row">
              <input type="checkbox" checked={lower} onChange={() => setLower(!lower)} />
              <span className="row-main">
                <span className="row-title wrap">Wisselend bedrag evenveel verlagen</span>
                <span className="row-sub full">
                  Dit zit nu al in het wisselende bedrag van de categorie. Laat dit aan staan, anders telt het dubbel.
                  {budgets.length === 1 && ` Het wordt ${budgets[0].budget ? euro(budgets[0].budget * 100) : '€ 0'} per ${budgets[0].period === 'Y' ? 'jaar' : 'maand'}.`}
                </span>
              </span>
            </label>
          )}
          <div className="button-row">
            <button className="button" onClick={onClose}>Annuleren</button>
            <button className="button button-primary" disabled={chosen.length === 0 || s.busy > 0} onClick={save}>
              {only ? 'Zet in het budget' : `${plural(chosen.length, one, many)} toevoegen`}
            </button>
          </div>
        </>
      )}
    </Sheet>
  )
}
