import { useEffect, useRef, useState } from 'react'
import {
  changePlan, deleteItem, isFixed, itemDue, itemsDue, planView, saveBudgets, saveItems, setNotFixed, unwatch, UNKNOWN,
  type Category, type Item, type SavingPlan, type State,
} from '../store'
import { outlooks, type Line, type Party } from '../outlook'
import { everyText, perMonth, skipLabel, skippedRecurring, watched, type Recurring } from '../recurring'
import { dismissStream, followPrice, ItemEditor, itemMonths, makeYearly, putInBudget, rhythmLabel, streamName, TakeOver, type Preset } from './Items'
import { NatureSheet } from './CategoryEditor'
import { count, day, euro, euroExact, monthName, monthShort, monthSpan, parseEuro, plural, roundUp, today } from '../format'
import { Icon } from '../ui'
import { comingMonths, entryOf, planOf } from './budgetParts'

const centsOf = (item: Pick<Item, 'amount'>) => Math.round(item.amount * 100)
/** Een bedrag in euro's zoals het in een invulvak staat. */
const typed = (amount: number) => String(amount).replace('.', ',')
/** Hoe vaak een bedrag per keer terugkomt, achter het bedrag: "per kwartaal". */
const perText = (every: number) => (every === 0 ? 'eenmalig' : every === 1 ? 'per maand' : every === 3 ? 'per kwartaal' : every === 6 ? 'per halfjaar' : 'per jaar')
const none = <span className="ct-none">–</span>

/**
 * Een invulvak voor een bedrag in de tabel. Het bewaart zodra je het vak verlaat of op Enter drukt;
 * Escape zet terug wat er stond. [value] is wat er nu geldt; zonder waarde toont het vak [placeholder].
 */
function MoneyField({ value, placeholder, label, disabled, onCommit }: {
  value: number | null; placeholder?: string; label: string; disabled?: boolean
  /** Krijgt het getypte bedrag, of `null` als het vak leeg is gemaakt. */
  onCommit: (value: number | null) => unknown
}) {
  const shown = value === null ? '' : typed(value)
  const [text, setText] = useState(shown)
  const [busy, setBusy] = useState(false)
  const focused = useRef(false)
  const cancelled = useRef(false)
  useEffect(() => {
    if (!focused.current && !busy) setText(shown)
  }, [shown, busy])
  const commit = async () => {
    focused.current = false
    if (cancelled.current) {
      cancelled.current = false
      return setText(shown)
    }
    const parsed = text.trim() === '' ? null : parseEuro(text)
    if ((text.trim() !== '' && parsed === null) || parsed === value) return setText(shown)
    setBusy(true)
    await onCommit(parsed)
    setBusy(false)
  }
  return (
    <span className="money-input money-small">
      <span aria-hidden="true">€</span>
      <input inputMode="decimal" value={text} placeholder={placeholder ?? '–'} aria-label={label} disabled={disabled}
        onFocus={(event) => {
          focused.current = true
          event.currentTarget.select()
        }}
        onBlur={() => void commit()} onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') event.currentTarget.blur()
          if (event.key === 'Escape') {
            cancelled.current = true
            event.currentTarget.blur()
          }
        }} />
    </span>
  )
}

/**
 * Het tabblad Budget en besparing van één categorie: alles wat terugkomt in één tabel, gesplitst in
 * wat elke maand komt en wat per kwartaal, halfjaar of jaar valt. Per regel wat er betaald wordt, wat
 * dat per maand is, wat er in het budget staat en wat het gekozen besparingsplan ervan maakt. Daaronder
 * één regel voor al het andere. Een bedrag bewaart zodra je het vak verlaat.
 */
export function CategoryBudget({ s, category, plan, onPayments, onNewPlan }: {
  s: State; category: Category; plan?: SavingPlan
  /** Toon de betalingen van deze tegenpartij. */
  onPayments: (key: string) => void
  onNewPlan: () => void
}) {
  const [editing, setEditing] = useState<{ item?: Item; every?: number; preset?: Preset } | null>(null)
  const [taking, setTaking] = useState<string | null>(null)
  const [nature, setNature] = useState(false)
  const [allParties, setAllParties] = useState(false)
  const income = category.kind === 'INCOME'
  const unknown = category.sys === UNKNOWN
  const ahead = comingMonths()
  const outlook = outlooks(s).get(category.id)
  const lines = outlook?.lines ?? []
  const parties = outlook?.parties ?? []
  const rest = Math.max(0, outlook?.rest ?? 0)
  // Een plan gaat alleen over uitgaven.
  const active = plan && !income ? plan : undefined
  const view = active ? planView(s, active) : undefined
  const inPlan = view?.categories.find((c) => c.id === category.id)
  const own = planOf(s, category, entryOf(category), ahead)
  const planned = view && inPlan ? planOf(view, inPlan, entryOf(inPlan), ahead) : undefined
  const amounts = new Map((active?.items ?? []).map((i) => [i.itemId, i.amount]))
  const planBudget = active?.categories.find((c) => c.categoryId === category.id)
  const thisYear = today().slice(0, 4)
  const paidWord = income ? 'Ontvangen' : 'Betaald'

  /** Wat een bedrag de komende twaalf maanden gemiddeld per maand kost, in centen; iets eenmaligs telt mee als het in die maanden valt. */
  const spread = (item: Pick<Item, 'amount' | 'every' | 'start'>) => (centsOf(item) * ahead.filter((ym) => itemDue(item, ym)).length) / 12
  /** Hetzelfde met het bedrag van het plan; 0 als het in het plan stopt. */
  const spreadInPlan = (item: Item) => {
    const amount = amounts.get(item.id)
    return amount === undefined ? spread(item) : amount <= 0 ? 0 : spread({ ...item, amount })
  }
  const budgetOf = (line: Line) => (line.item ? spread(line.item) : 0)
  const order = (a: Line, b: Line) => Math.max(budgetOf(b), b.idle) - Math.max(budgetOf(a), a.idle) || a.name.localeCompare(b.name, 'nl')
  const monthly = lines.filter((line) => line.every === 1).sort(order)
  const periodic = lines.filter((line) => line.every !== 1).sort((a, b) => Number(a.every === 0) - Number(b.every === 0) || order(a, b))

  /** Een herkende reeks in het budget zetten. Zit die waarschijnlijk al in het bedrag voor al het andere, dan vraagt de app eerst of dat evenveel omlaag moet. */
  const take = (stream: Recurring) => {
    const other = ((category.budget ?? 0) * 100) / (category.period === 'Y' ? 12 : 1)
    if (other - rest >= perMonth(stream) / 2) putInBudget(s, stream, setTaking)
    else void saveItems([draftFrom(stream)], [], `${streamName(stream)} staat in het budget.`)
  }
  const fix = (p: Party) => {
    // Viel alles in één maand, dan is het een jaarbedrag in die maand; anders een bedrag per maand.
    const oneMonth = new Set(p.payments.map((payment) => payment.date.slice(0, 7))).size === 1
    // Bij een paar betalingen kan elk ook een eigen jaarbedrag worden, in de maand waarin het werd betaald.
    const each = p.payments.length > 1 && p.payments.length <= 12
    const over = outlook && outlook.months.length > 0 ? monthSpan(outlook.months[0], outlook.months.at(-1)!) : ''
    setEditing({
      preset: {
        merchantKey: p.key, name: p.name,
        ...(oneMonth ? { amount: p.total / 100, every: 12, start: p.payments[0].date.slice(0, 7) } : { amount: Math.max(1, Math.round(p.perMonth / 100)), every: 1 }),
        note: `${p.name}: ${plural(p.payments.length, 'betaling', 'betalingen')} in ${over}, samen ${euro(p.total)}; dat is gemiddeld ${euro(p.perMonth)} per maand.${each ? '' : ' Pas het bedrag en hoe vaak aan als het anders loopt.'}`,
        payments: each ? p.payments : undefined, perPayment: p.yearly,
      },
    })
  }

  const row = (line: Line) => {
    const { item, stream, source } = line
    const periodic = line.every !== 1
    const first = stream ? stream.txns.reduce((ym, t) => (t.ym < ym ? t.ym : ym), stream.txns[0].ym) : ''
    const when = !periodic ? '' : item ? itemMonths(item) : first ? itemMonths({ every: line.every, start: first }) : ''
    const sub = [when, line.last && !source.stopped ? `laatst ${day(line.last)}` : ''].filter(Boolean).join(' · ')
    const planAmount = item ? amounts.get(item.id) : undefined
    const stops = planAmount !== undefined && planAmount <= 0
    const inPlanNow = item && planAmount !== undefined && planAmount > 0 && planAmount !== item.amount ? planAmount : null
    const less = item ? spread(item) - spreadInPlan(item) : 0
    const priceChanged = item && stream && !stream.varying && Math.abs(stream.cents - centsOf(item)) >= Math.max(100, centsOf(item) * 0.02)
    const wrong = item && !source.stopped ? source.mismatch : undefined
    return (
      <div key={line.id} className={`bt-row${stops ? ' is-stopped' : ''}`}>
        <div className="bt-name">
          <span className="bt-title">
            {item ? <button className="bt-edit" onClick={() => setEditing({ item })} title="Naam, ritme en maand wijzigen">{line.name}</button>
              : <span>{line.name}{line.label && <span className="fixed-label"> · {line.label}</span>}</span>}
            {periodic && <span className="fx-chip">{rhythmLabel(line.every)}</span>}
          </span>
          <small>
            {sub}{sub && line.key && ' · '}
            {line.key && <button className="link" onClick={() => onPayments(line.key)}>betalingen</button>}
          </small>
        </div>
        <div className="bt-num bt-paid">
          <span className="bt-label">{paidWord}</span>
          {line.paid === undefined ? none : <span>{line.varying ? '± ' : ''}{euro(line.paid)}</span>}
          {line.paid !== undefined && periodic && <small>{perText(line.every)}</small>}
        </div>
        <div className="bt-num bt-month">
          <span className="bt-label">Per maand</span>
          {line.idle < 50 ? none : <span>{line.paid === undefined && line.varying ? '± ' : ''}{euro(line.idle)}</span>}
        </div>
        <div className="bt-cell bt-budget">
          <span className="bt-label">Budget</span>
          {item ? (
            <>
              <MoneyField value={item.amount} label={`Budget voor ${item.name}, ${perText(item.every)}`} disabled={s.busy > 0}
                onCommit={(value) => (value ? saveItems([{ ...item, amount: value }], [], `${item.name} staat nu voor ${euroExact(value * 100)} ${perText(item.every)} in het budget.`) : undefined)} />
              {periodic && <small>{perText(item.every)}</small>}
              {periodic && spread(item) >= 50 && <small>{euro(spread(item))} per maand</small>}
            </>
          ) : (
            <button className="link" disabled={s.busy > 0} onClick={() => take(stream!)}>+ Neem over</button>
          )}
        </div>
        {active && (
          <div className="bt-cell bt-plan">
            <span className="bt-label">{active.name}</span>
            {!item ? none : stops ? (
              <span className="bt-stop">
                <span className="is-short">{item.every === 0 ? 'vervalt' : 'stopt'}</span>
                <button className="link" disabled={s.busy > 0} onClick={() => void changePlan(active.id, [{ itemId: item.id, amount: null }])}>toch niet</button>
              </span>
            ) : (
              <>
                <span className="bt-field">
                  <MoneyField value={inPlanNow} placeholder={typed(item.amount)} label={`${item.name} in ${active.name}, ${perText(item.every)}`} disabled={s.busy > 0}
                    onCommit={(value) => changePlan(active.id, [{ itemId: item.id, amount: value }], [], value === 0 ? `${active.name}: ${item.name} stopt.` : undefined)} />
                  <button className="link is-quiet" disabled={s.busy > 0} aria-label={`Stoppen met ${item.name} in ${active.name}`}
                    onClick={() => void changePlan(active.id, [{ itemId: item.id, amount: 0 }])}>stop</button>
                </span>
                {periodic && <small>{perText(item.every)}</small>}
                {Math.abs(less) >= 50 && <small className={less > 0 ? 'is-left' : 'state-warn'}>{euro(Math.abs(less))} per maand {less > 0 ? 'minder' : 'meer'}</small>}
              </>
            )}
            {stops && less >= 50 && <small className="is-left">{euro(less)} per maand minder</small>}
          </div>
        )}
        {source.stopped && item && line.last && (
          <div className="bt-notes">
            <small className="state-warn"><Icon name="warn" size={14} /> na {monthName(line.last.slice(0, 7), line.last.slice(0, 4) !== thisYear)} niet meer {income ? 'ontvangen' : 'afgeschreven'}</small>
            <button className="link" disabled={s.busy > 0} onClick={() => void deleteItem(item.id)}>Haal uit het budget</button>
          </div>
        )}
        {priceChanged && (
          <div className="bt-notes">
            <small className="muted">Er wordt nu {euro(stream.cents)} {income ? 'ontvangen' : 'betaald'}.</small>
            <button className="link" disabled={s.busy > 0} onClick={() => void followPrice(item, stream)}>Zet het budget op {euro(stream.cents)}</button>
          </div>
        )}
        {wrong && item && (
          <div className="bt-notes">
            <small className="state-warn">
              <Icon name="warn" size={14} />
              <span>
                {wrong.whole ? 'In de laatste 12 maanden' : `Sinds ${monthName(wrong.since.slice(0, 7), wrong.since.slice(0, 4) !== thisYear)}`}
                {income ? ` kwam hier ${euro(wrong.paid)} binnen` : ` ging hier ${euro(wrong.paid)} heen`}; het budget rekent over die tijd met {euro(wrong.expected)}.
              </span>
            </small>
            {wrong.yearly
              ? <button className="link" disabled={s.busy > 0} onClick={() => void makeYearly(item, wrong.yearly!)}>Zet op elk jaar in {monthName(wrong.yearly, false)}</button>
              : <button className="link" onClick={() => setEditing({ item })}>Pas het ritme aan</button>}
          </div>
        )}
        {!item && stream && (
          <div className="bt-notes">
            <small className="muted">Herkend in de betalingen: {everyText(stream.every)}, {count(stream.count)} keer. Staat nog niet in het budget.</small>
            <button className="link is-quiet" disabled={s.busy > 0} onClick={() => dismissStream(s, stream)}>{income ? 'Komt niet vast terug' : 'Geen vaste last'}</button>
          </div>
        )}
      </div>
    )
  }
  const head = (title: string) => (
    <div className="bt-row bt-head">
      <div className="bt-name">{title}</div>
      <div className="bt-num">{paidWord}</div>
      <div className="bt-num">Per maand</div>
      <div className="bt-cell">Budget</div>
      {active && <div className="bt-cell">{active.name}</div>}
    </div>
  )
  const total = (label: string, idle: number, budget: number, inPlanTotal: number | undefined, strong = false) => (
    <div className={`bt-row bt-total${strong ? ' is-grand' : ''}`}>
      <div className="bt-name">{label}</div>
      <div className="bt-num bt-paid" />
      <div className="bt-num bt-month"><span className="bt-label">{income ? 'Als er niets verandert' : 'Als je niets doet'}</span>{euro(idle)}</div>
      <div className="bt-cell bt-budget"><span className="bt-label">Budget</span>{euro(budget)}</div>
      {active && <div className="bt-cell bt-plan"><span className="bt-label">{active.name}</span>{euro(inPlanTotal ?? budget)}</div>}
    </div>
  )
  const group = (title: string, list: Line[], sumLabel: string) => list.length > 0 && (
    <>
      {head(title)}
      {list.map(row)}
      {list.length > 1 && total(sumLabel, list.reduce((sum, line) => sum + line.idle, 0), list.reduce((sum, line) => sum + budgetOf(line), 0),
        active ? list.reduce((sum, line) => sum + (line.item ? spreadInPlan(line.item) : 0), 0) : undefined)}
    </>
  )

  // Al het andere: één bedrag, per maand of per jaar.
  const yearly = category.period === 'Y'
  const hint = (() => {
    const amount = (rest / 100) * (yearly ? 12 : 1)
    if (amount <= 0) return 0
    return income ? Math.floor(amount / (amount >= 100 ? 10 : 5)) * (amount >= 100 ? 10 : 5) : roundUp(amount)
  })()
  const restLabel = unknown ? 'Wat de app niet herkent' : lines.length > 0 ? 'Al het andere' : income ? 'Wat hier binnenkomt' : 'Wat je hier uitgeeft'
  const over = outlook && outlook.months.length > 0 ? (outlook.months.length === 1 ? monthName(outlook.months[0], false) : monthSpan(outlook.months[0], outlook.months.at(-1)!)) : ''
  const shownParties = allParties ? parties : parties.slice(0, 5)
  /** Wat het plan voor al het andere per maand scheelt met het budget, in centen. */
  const monthlyOf = (budget: number | null, per: 'M' | 'Y') => Math.round(((budget ?? 0) * 100) / (per === 'Y' ? 12 : 1))
  const restLess = planBudget ? monthlyOf(category.budget, category.period) - monthlyOf(planBudget.budget, planBudget.period) : 0
  const gone = watched(s).get(category.id) ?? []
  const skipped = skippedRecurring(s).filter((r) => r.categoryId === category.id)
  const strip = !own.yearly && own.min !== own.max

  return (
    <>
      {strip && <MonthStrip s={s} categoryId={category.id} ahead={ahead} values={own.values} typical={own.typical} />}
      <div className={`card bt${active ? ' has-plan' : ''}`}>
        {group(income ? 'Komt elke maand binnen' : 'Terugkerend, elke maand', monthly, 'Samen per maand')}
        {group(income ? 'Komt niet elke maand binnen' : 'Terugkerend, niet elke maand', periodic, 'Samen, gemiddeld per maand')}
        {!unknown && (
          <div className="bt-add">
            <button className="link" onClick={() => setEditing({ every: 1 })}>+ Terugkerend bedrag</button>
            <button className="link" onClick={() => setEditing({ every: 0 })}>+ Eenmalig bedrag</button>
            {lines.length === 0 && (
              <span className="muted small">
                {income ? 'Bijvoorbeeld salaris, vakantiegeld in mei of een teruggave van de belasting.' : 'Bijvoorbeeld de huur, een jaarpremie of een vakantie. Je kiest zelf de maand.'}
              </span>
            )}
          </div>
        )}

        {head(lines.length > 0 ? 'Niet terugkerend' : income ? 'Inkomsten' : 'Uitgaven')}
        <div className="bt-row">
          <div className="bt-name">
            <span className="bt-title"><span>{restLabel}</span></span>
            <small>
              {parties.length > 0 ? `${plural(parties.length, 'tegenpartij', 'tegenpartijen')}, gemiddeld over ${over}` : over ? `gemiddeld over ${over}` : 'nog geen volle maand met betalingen'}
            </small>
          </div>
          <div className="bt-num bt-paid">{none}</div>
          <div className="bt-num bt-month"><span className="bt-label">Per maand</span>{rest < 50 ? none : euro(rest)}</div>
          <div className="bt-cell bt-budget">
            <span className="bt-label">Budget</span>
            <MoneyField value={category.budget} label={`Budget voor ${restLabel.toLowerCase()} in ${category.name}`} disabled={s.busy > 0}
              onCommit={(value) => saveBudgets([{ id: category.id, budget: value || null, period: category.period }], `${category.name}: ${restLabel.toLowerCase()} ${value ? `${euro(value * 100)} ${yearly ? 'per jaar' : 'per maand'}` : 'zonder bedrag'}.`)} />
            <select className="bt-per" value={category.period} aria-label="Per maand of per jaar" disabled={s.busy > 0}
              onChange={(event) => void saveBudgets([{ id: category.id, budget: category.budget, period: event.target.value as 'M' | 'Y' }])}>
              <option value="M">per maand</option>
              <option value="Y">per jaar</option>
            </select>
            {hint > 0 && hint !== (category.budget ?? 0) && (
              <button className="link bt-hint" disabled={s.busy > 0}
                onClick={() => void saveBudgets([{ id: category.id, budget: hint, period: category.period }], `${category.name}: ${restLabel.toLowerCase()} ${euro(hint * 100)} ${yearly ? 'per jaar' : 'per maand'}.`)}>
                Neem {euro(hint * 100)}
              </button>
            )}
          </div>
          {active && (
            <div className="bt-cell bt-plan">
              <span className="bt-label">{active.name}</span>
              <MoneyField value={planBudget ? planBudget.budget : null} placeholder={category.budget ? typed(category.budget) : '–'} disabled={s.busy > 0}
                label={`${restLabel} in ${active.name}`}
                onCommit={(value) => changePlan(active.id, [], [{ categoryId: category.id, budget: value === null || value === (category.budget ?? 0) ? null : value, period: category.period }])} />
              <small>{(planBudget?.period ?? category.period) === 'Y' ? 'per jaar' : 'per maand'}</small>
              {planBudget && restLess !== 0 && <small className={restLess > 0 ? 'is-left' : 'state-warn'}>{euro(Math.abs(restLess))} per maand {restLess > 0 ? 'minder' : 'meer'}</small>}
            </div>
          )}
          {parties.length > 0 && (
            <div className="bt-parties">
              {shownParties.map((p) => (
                <div key={p.key} className="loose-row">
                  <button className="loose-name" onClick={() => onPayments(p.key)}>{p.name}<span className="muted"> · {count(p.count)}×</span></button>
                  <span className="fx-num">{euro(p.perMonth)}</span>
                  {/* Wat de app niet herkent, deel je eerst in; daarna kan het in het budget van de goede categorie. */}
                  {unknown ? <button className="link" onClick={() => onPayments(p.key)}>Verplaats…</button>
                    : <button className="link" disabled={s.busy > 0} onClick={() => fix(p)}>+ Maak terugkerend</button>}
                </div>
              ))}
              {parties.length > 5 && (
                <button className="link budget-add" onClick={() => setAllParties(!allParties)}>
                  {allParties ? 'Toon alleen de grootste' : `Toon alle ${count(parties.length)} tegenpartijen`}
                </button>
              )}
            </div>
          )}
        </div>
        {total('Samen, gemiddeld per maand', outlook?.idle ?? 0, own.total / 12, planned ? planned.total / 12 : undefined, true)}
      </div>

      <p className="muted small">
        Een bedrag bewaart zodra je het vak verlaat of op Enter drukt. <strong>Per maand</strong> is wat het nu kost: een bedrag per kwartaal of jaar is omgerekend.
        {' '}Het budget telt elk bedrag mee in de maand waarin het valt; onderaan staat het gemiddelde over de komende twaalf maanden ({monthSpan(ahead[0], ahead[11], true)}).
        {!income && !plan && <> Nog geen besparingsplan? <button className="link" onClick={onNewPlan}>Maak een plan</button> en er komt een kolom bij waarin je kiest wat stopt of lager kan.</>}
        {active && <> In de kolom {active.name} vul je een lager bedrag in, of kies je stop. Een leeg vak volgt het budget.</>}
      </p>

      {gone.length > 0 && (
        <section>
          <h2 className="section-title">Gestopt</h2>
          <div className="card list">
            {gone.map(({ row: stoppedRow, again, stream }) => (
              <div key={stoppedRow.id} className="row row-wrap">
                <span className="row-main">
                  <span className="row-title wrap">{stoppedRow.name}</span>
                  <span className="row-sub">gestopt op {day(stoppedRow.stoppedAt)} · was {euro(stoppedRow.amount * 100)}</span>
                  {again && <span className="row-sub state-warn">toch weer afgeschreven op {day(again.date)}: {euro(-again.cents)}</span>}
                </span>
                {stream && <button className="button button-small" disabled={s.busy > 0} onClick={() => take(stream)}>Zet terug in het budget</button>}
                <button className="link is-quiet" disabled={s.busy > 0} onClick={() => void unwatch(stoppedRow.id)}>Niet meer volgen</button>
              </div>
            ))}
          </div>
        </section>
      )}
      {skipped.length > 0 && (
        <section>
          <h2 className="section-title">{income ? 'Komt niet vast terug' : 'Geen vaste last'}</h2>
          <p className="muted small">Dit herkende de app als iets wat vast terugkomt, maar jij haalde het weg. Het telt mee bij al het andere.</p>
          <div className="card list">
            {skipped.map((r) => (
              <div key={r.id} className="row">
                <span className="row-main">
                  <span className="row-title wrap">{r.name}{r.label && <span className="fixed-label"> · {r.label}</span>}</span>
                  <span className="row-sub">{everyText(r.every)} · {r.varying ? '± ' : ''}{euro(r.cents)}</span>
                </span>
                <button className="button button-small" disabled={s.busy > 0}
                  onClick={() => void setNotFixed({ merchantKey: r.key, categoryId: r.categoryId, label: skipLabel(r) }, false, `${streamName(r)} telt weer als iets wat vast terugkomt.`)}>
                  Terugzetten
                </button>
              </div>
            ))}
          </div>
        </section>
      )}
      {!unknown && !income && (
        <p className="muted small">
          Op het overzicht staat deze categorie bij{' '}
          <button className={`nature${isFixed(s, category) ? ' is-fixed' : ''}`} onClick={() => setNature(true)}
            aria-label={`${category.name} staat op het overzicht bij ${isFixed(s, category) ? 'vaste lasten' : 'wisselende uitgaven'}; tik om te wijzigen`}>
            {isFixed(s, category) ? 'Vaste lasten' : 'Wisselend'}
          </button>
        </p>
      )}

      {editing && <ItemEditor s={s} item={editing.item} categoryId={category.id} every={editing.every} preset={editing.preset} onClose={() => setEditing(null)} />}
      {taking && <TakeOver s={s} only={taking} onClose={() => setTaking(null)} />}
      {nature && <NatureSheet s={s} category={category} onClose={() => setNature(false)} />}
    </>
  )
}

/** De herkende reeks als bedrag in het budget: de eerste maand waarin hij voorkwam bepaalt in welke maanden hij valt. */
function draftFrom(r: Recurring) {
  const first = r.txns.reduce((earliest, t) => (t.ym < earliest ? t.ym : earliest), r.txns[0].ym)
  return { categoryId: r.categoryId, name: streamName(r).slice(0, 80), amount: Math.round(r.cents) / 100, every: r.every, start: first, merchantKey: r.key }
}

/**
 * De komende twaalf maanden van één categorie volgens het budget. Eén reeks, dus één kleur; een maand
 * die duurder is dan een gewone maand is voller gekleurd. Aanwijzen of aantikken toont het bedrag en
 * wat er dan valt: zo zie je in welke maanden een kwartaal- of jaarbedrag komt.
 */
function MonthStrip({ s, categoryId, ahead, values, typical }: { s: State; categoryId: number; ahead: string[]; values: number[]; typical: number }) {
  const [shown, setShown] = useState<string | null>(null)
  const scale = Math.max(...values, 1)
  const index = shown ? ahead.indexOf(shown) : -1
  const extra = (ym: string) => itemsDue(s, categoryId, ym).filter((item) => item.every !== 1)
  const odd = ahead.filter((_, i) => values[i] !== typical)
  return (
    <div className="card strip">
      <p className="strip-readout">
        {shown && index >= 0 ? (
          <><strong>{euro(values[index])}</strong> in {monthName(shown)}{extra(shown).length > 0 && ` · met ${extra(shown).map((item) => `${item.name} ${euro(centsOf(item))}`).join(', ')}`}</>
        ) : (
          <>Het budget per maand: de meeste maanden <strong>{euro(typical)}</strong>, anders in {odd.map((ym) => monthShort(ym)).join(', ')}. Wijs een maand aan om te zien wat er dan valt.</>
        )}
      </p>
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
    </div>
  )
}
