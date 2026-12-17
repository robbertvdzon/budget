import { useState } from 'react'
import { applyPlan, deletePlan, planCounts, savePlan, type Item, type SavingPlan, type State } from '../store'
import { setLook } from '../outlook'
import { euro, plural } from '../format'
import { Sheet } from '../ui'

const listing = (parts: string[]) => (parts.length > 1 ? `${parts.slice(0, -1).join(', ')} en ${parts.at(-1)}` : parts[0] ?? '')

/** In woorden wat een plan verandert, of een lege tekst als het nog niets verandert. */
export function planSummary(s: State, plan: SavingPlan): string {
  const n = planCounts(s, plan)
  const parts: string[] = []
  if (n.stopped > 0) parts.push(`${plural(n.stopped, 'terugkerend bedrag', 'terugkerende bedragen')} stoppen`)
  if (n.lowered > 0) parts.push(`${plural(n.lowered, 'bedrag', 'bedragen')} verlagen`)
  if (n.categories > 0) parts.push(`bij ${plural(n.categories, 'categorie', 'categorieën')} het bedrag voor al het andere aanpassen`)
  return listing(parts)
}

/** Een nieuw plan, of een kopie van een bestaand plan om een tweede variant uit te proberen. */
export function NewPlan({ s, copyOf, onClose }: { s: State; copyOf?: SavingPlan; onClose: () => void }) {
  const [name, setName] = useState(() => {
    const taken = new Set(s.plans.map((p) => p.name.toLowerCase()))
    const base = copyOf ? `${copyOf.name.slice(0, 28)} (kopie)` : 'Besparingsplan'
    if (!taken.has(base.toLowerCase())) return base
    for (let n = 2; ; n++) if (!taken.has(`${base} ${n}`.toLowerCase())) return `${base} ${n}`
  })
  const create = async () => {
    const plan = await savePlan({ name, copyOf: copyOf?.id })
    if (!plan) return
    setLook({ plan: plan.id })
    onClose()
  }
  return (
    <Sheet title={copyOf ? `Kopie van ${copyOf.name}` : 'Nieuw besparingsplan'} onClose={onClose}>
      <p className="sheet-sub">
        {copyOf ? 'De kopie begint met dezelfde keuzes. Zo kun je een tweede variant uitproberen naast de eerste.'
          : 'Een plan is een proef met je budget: per categorie kies je wat je stopt en wat lager kan, en in de tabel zie je of je dan uitkomt. Je budget zelf verandert pas als je het plan doorvoert.'}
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

/** Naam wijzigen, een kopie maken of het plan verwijderen. */
export function ManageSheet({ s, plan, onClose }: { s: State; plan: SavingPlan; onClose: () => void }) {
  const [name, setName] = useState(plan.name)
  const [copying, setCopying] = useState(false)
  if (copying) return <NewPlan s={s} copyOf={plan} onClose={onClose} />
  const rename = async () => {
    if (await savePlan({ id: plan.id, name }, 'Naam gewijzigd.')) onClose()
  }
  const remove = async () => {
    if (await deletePlan(plan)) onClose()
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
export function ApplySheet({ s, plan, summary, saved, onClose }: { s: State; plan: SavingPlan; summary: string; saved: number; onClose: () => void }) {
  const stops = plan.items.filter((i) => i.amount <= 0).map((i) => s.items.find((item) => item.id === i.itemId)).filter((item): item is Item => !!item)
  const watchedAfter = stops.filter((item) => item.merchantKey && item.every > 0)
  const apply = async () => {
    if (await applyPlan(plan)) onClose()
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
