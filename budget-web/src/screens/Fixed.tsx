import { useState } from 'react'
import { setNotFixed, useStore } from '../store'
import { dismissStream, inBudget, putInBudget, TakeOver } from './Items'
import { everyText, perMonth, recurring, skipLabel, skippedRecurring, stoppedOf, type Recurring } from '../recurring'
import { day, euro, euroExact, plural, today } from '../format'
import { CategoryBadge, Empty, Icon } from '../ui'

const fullName = (r: Recurring) => (r.label ? `${r.name} · ${r.label}` : r.name)
const amountText = (r: Recurring) => (r.varying ? `± ${euro(r.cents)}` : euroExact(r.cents))
const reeks = (r: Recurring) => ({ merchantKey: r.key, categoryId: r.categoryId, label: skipLabel(r) })

const restore = (r: Recurring) => void setNotFixed(reeks(r), false, `${fullName(r)} telt weer als vast bedrag.`)

/** Alle terugkerende kosten, per categorie. De app leidt ze af uit de betalingen; instellen hoeft niet. */
export function Fixed() {
  const s = useStore()
  const [view, setView] = useState<'all' | 'rare'>('all')
  const [takeOver, setTakeOver] = useState<{ only?: string } | null>(null)
  const all = recurring(s)
  const skipped = skippedRecurring(s)
  const shown = view === 'rare' ? all.filter((r) => r.every > 1) : all
  const total = all.reduce((sum, r) => sum + perMonth(r), 0)
  const rare = all.filter((r) => r.every > 1)
  const missing = all.filter((r) => !inBudget(s, r) && !stoppedOf(s, r)).length
  // Wat niet elke maand komt, verrast het meest: laat zien wat er de komende weken aankomt.
  const now = today()
  const soonLimit = new Date(Date.now() + 45 * 86_400_000).toISOString().slice(0, 10)
  const soon = rare.filter((r) => r.next >= now && r.next <= soonLimit).sort((a, b) => a.next.localeCompare(b.next))
  const sections = s.categories.map((category) => ({ category, list: shown.filter((r) => r.categoryId === category.id) })).filter((x) => x.list.length > 0)

  return (
    <div className="page">
      <header className="page-header">
        <h1>Vaste lasten</h1>
      </header>

      {all.length === 0 ? (
        <Empty icon="🔁" title={skipped.length > 0 ? 'Geen vaste lasten' : 'Nog geen vaste lasten gevonden'}>
          De app herkent betalingen die elke maand, elk kwartaal, elk halfjaar of elk jaar terugkomen. Daar zijn een paar maanden aan betalingen voor nodig.
        </Empty>
      ) : (
        <>
          <section className="card hero">
            <div className="hero-label">Terugkerende kosten per maand</div>
            <div className="hero-number">{euro(total)}</div>
            <div className="hero-foot">
              <span>{euro(total * 12)} per jaar</span>
              <span>{plural(all.length, 'vaste last', 'vaste lasten')}</span>
            </div>
            <p className="muted small">
              De app herkent zelf wat elke maand, elk kwartaal, elk halfjaar of elk jaar terugkomt. Kosten per kwartaal of jaar zijn omgerekend naar een bedrag per maand.
              Bij elke vaste last staat of hij in het budget staat. Is iets geen vaste last, haal het dan weg met het kruisje.
            </p>
          </section>

          {missing > 0 && (
            <button className="button button-block" onClick={() => setTakeOver({})}>
              Zet {missing === all.length ? 'ze' : `de ${missing} nieuwe`} in het budget
            </button>
          )}

          {soon.length > 0 && (
            <section>
              <h2 className="section-title">Komt eraan</h2>
              <div className="card list">{soon.map((r) => <RecurringRow key={r.id} r={r} category />)}</div>
            </section>
          )}

          {rare.length > 0 && (
            <div className="segmented segmented-wide" role="tablist">
              <button role="tab" aria-selected={view === 'all'} className={view === 'all' ? 'is-active' : ''} onClick={() => setView('all')}>Alles</button>
              <button role="tab" aria-selected={view === 'rare'} className={view === 'rare' ? 'is-active' : ''} onClick={() => setView('rare')}>Niet elke maand</button>
            </div>
          )}

          {sections.map(({ category, list }) => (
            <section key={category.id}>
              <a className="fixed-head" href={`#/categorie/${category.id}`}>
                <CategoryBadge category={category} size={28} />
                <span className="fixed-head-name">{category.name}</span>
                <span className="fixed-head-sum">{euro(list.reduce((sum, r) => sum + perMonth(r), 0))} per maand</span>
              </a>
              <div className="card list">{list.map((r) => <RecurringRow key={r.id} r={r} dismiss onBudget={(only) => setTakeOver({ only })} />)}</div>
            </section>
          ))}
          <p className="muted small center">
            Jaarlijkse kosten herkent de app pas na de tweede keer. Staat er iets niet bij, dan komt het vanzelf zodra het ritme duidelijk is.
          </p>
        </>
      )}

      {skipped.length > 0 && (
        <section>
          <h2 className="section-title">Geen vaste last</h2>
          <p className="muted small">Dit herkende de app als vaste last, maar jij haalde het weg. Het telt hierboven niet mee.</p>
          <div className="card list">
            {skipped.map((r) => (
              <div key={r.id} className="row">
                <span className="row-main">
                  <span className="row-title wrap">{r.name}{r.label && <span className="fixed-label"> · {r.label}</span>}</span>
                  <span className="row-sub">{everyText(r.every)} · {amountText(r)}</span>
                </span>
                <button className="button button-small" onClick={() => restore(r)}>Terugzetten</button>
              </div>
            ))}
          </div>
        </section>
      )}
      {takeOver && <TakeOver s={s} only={takeOver.only} onClose={() => setTakeOver(null)} />}
    </div>
  )
}

/**
 * Eén vaste last; een tik toont de betalingen waar hij uit is afgeleid. Met [dismiss] staat er een kruisje
 * achter: "geen vaste last". Met [onBudget] staat erbij of hij in het budget staat, en anders een knop om
 * hem erin te zetten; [onBudget] opent het venster als de app daar eerst iets bij moet vragen.
 */
export function RecurringRow({ r, category = false, dismiss = false, onBudget }: {
  r: Recurring; category?: boolean; dismiss?: boolean; onBudget?: (streamId: string) => void
}) {
  const s = useStore()
  const badge = category ? s.categories.find((c) => c.id === r.categoryId) : undefined
  const budgeted = onBudget ? inBudget(s, r) : false
  const parts = [everyText(r.every)]
  if (r.varying) parts.push('wisselend bedrag')
  if (r.every > 1) parts.push(`weer rond ${day(r.next)}`)
  // Waarmee bij een bezuinigingsplan gestopt is, hoort niet meer in het budget; de reeks staat er tot de betalingen ophouden.
  const stopped = onBudget ? stoppedOf(s, r) : undefined
  if (budgeted) parts.push('in het budget')
  if (stopped) parts.push(`gestopt op ${day(stopped.stoppedAt)}`)
  const row = (
    <a className={dismiss ? 'row-button row-grow' : 'row row-button'} href={`#/betalingen?t=${encodeURIComponent(r.key)}&c=${r.categoryId}`}>
      {badge && <CategoryBadge category={badge} />}
      <span className="row-main">
        <span className="row-title wrap">{r.name}{r.label && <span className="fixed-label"> · {r.label}</span>}</span>
        <span className="row-sub">{parts.join(' · ')}</span>
      </span>
      <span className="fixed-amount">
        <span className="txn-value">{amountText(r)}</span>
        {r.every > 1 && <span className="row-sub">{euro(perMonth(r))} per maand</span>}
      </span>
    </a>
  )
  if (!dismiss) return row
  return (
    <div className="row fixed-row">
      {row}
      {onBudget && !budgeted && !stopped && (
        <button className="button button-small" disabled={s.busy > 0} aria-label={`Zet ${fullName(r)} in het budget`} onClick={() => putInBudget(s, r, onBudget)}>
          <span className="wide-only">Zet in het budget</span><span className="phone-only">+ Budget</span>
        </button>
      )}
      <button className="icon-button" aria-label={`${fullName(r)} is geen vaste last`} title="Geen vaste last" onClick={() => dismissStream(s, r)}>
        <Icon name="x" size={16} />
      </button>
    </div>
  )
}
