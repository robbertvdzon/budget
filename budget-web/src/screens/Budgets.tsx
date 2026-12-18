import { useState } from 'react'
import { activateBudget, deleteBudget, saveBudget, type Budget, type State } from '../store'
import { setLook, useLook, shownBudgets } from '../outlook'
import { Icon, Sheet } from '../ui'

/** Een vrije naam voor een nieuw budget of een kopie. */
function freeName(s: State, base: string): string {
  const taken = new Set(s.budgets.map((b) => b.name.toLowerCase()))
  if (!taken.has(base.toLowerCase())) return base
  for (let n = 2; ; n++) if (!taken.has(`${base} ${n}`.toLowerCase())) return `${base} ${n}`
}

/**
 * Alle budgetten: welke als kolom in de tabel staan, welk het actieve is (daar rekenen de meldingen
 * mee), en een nieuw budget, een kopie, een andere naam of weg ermee.
 */
export function BudgetsSheet({ s, onClose }: { s: State; onClose: () => void }) {
  const look = useLook()
  const shown = new Set(shownBudgets(s, look).map((b) => b.id))
  const [editing, setEditing] = useState<{ budget?: Budget; copyOf?: Budget } | null>(null)
  if (editing) return <BudgetEditor s={s} budget={editing.budget} copyOf={editing.copyOf} onClose={() => setEditing(null)} />
  const toggle = (budget: Budget) => {
    const others = s.budgets.filter((b) => !b.active && shown.has(b.id) && b.id !== budget.id).map((b) => b.id)
    setLook({ budgets: shown.has(budget.id) ? (others.length > 0 ? others : [-1]) : [...others, budget.id] })
  }
  return (
    <Sheet title="Budgetten" onClose={onClose}>
      <p className="sheet-sub">
        Een budget zegt per post wat je per maand verwacht. Het actieve budget (★) is je echte budget: daarmee rekenen de meldingen.
        De andere zijn proeven, zoals een besparing of een jaar met minder inkomen. Vink aan welke als kolom in de tabel staan.
      </p>
      <div className="card budget-list">
        {s.budgets.map((b) => (
          <div key={b.id} className="budget-row">
            <label className="check">
              <input type="checkbox" checked={shown.has(b.id)} disabled={b.active} onChange={() => toggle(b)} />
              <span>
                <strong>{b.active && '★ '}{b.name}</strong>
                <small className="muted"> · {b.year}{b.active ? ' · actief' : ''}</small>
              </span>
            </label>
            <div className="budget-actions">
              {!b.active && <button className="link" disabled={s.busy > 0} onClick={() => void activateBudget(b)}>Maak actief</button>}
              <button className="icon-button" aria-label={`${b.name} wijzigen`} onClick={() => setEditing({ budget: b })}><Icon name="edit" size={16} /></button>
            </div>
          </div>
        ))}
      </div>
      <div className="button-row">
        <button className="button" disabled={s.budgets.length >= 12} onClick={() => setEditing({})}><Icon name="plus" size={16} /> Nieuw budget</button>
      </div>
    </Sheet>
  )
}

/** Een nieuw budget (leeg of als kopie), of een bestaand budget hernoemen, kopiëren of verwijderen. */
function BudgetEditor({ s, budget, copyOf, onClose }: { s: State; budget?: Budget; copyOf?: Budget; onClose: () => void }) {
  const source = budget ?? copyOf
  const [name, setName] = useState(budget ? budget.name : freeName(s, copyOf ? `${copyOf.name.slice(0, 50)} (kopie)` : 'Nieuw budget'))
  const [year, setYear] = useState(String(source?.year ?? new Date().getFullYear() + 1))
  const [from, setFrom] = useState<number>(copyOf?.id ?? s.budgets.find((b) => b.active)?.id ?? 0)
  const [copying, setCopying] = useState(false)
  const look = useLook()
  if (copying && budget) return <BudgetEditor s={s} copyOf={budget} onClose={onClose} />
  const validYear = /^20\d\d$/.test(year)
  const save = async () => {
    const done = await saveBudget({ id: budget?.id, name, year: Number(year), copyOf: budget ? undefined : from || undefined },
      budget ? 'Budget opgeslagen.' : 'Budget gemaakt.')
    if (!done) return
    if (!budget && !done.active) setLook({ budgets: [...shownBudgets(s, look).filter((b) => !b.active).map((b) => b.id), done.id] })
    onClose()
  }
  const remove = async () => {
    if (budget && (await deleteBudget(budget))) onClose()
  }
  return (
    <Sheet title={budget ? budget.name : copyOf ? `Kopie van ${copyOf.name}` : 'Nieuw budget'} onClose={onClose}>
      <label className="field">
        Naam
        <input value={name} maxLength={60} autoFocus onChange={(event) => setName(event.target.value)} />
      </label>
      <label className="field">
        Jaar
        <input value={year} inputMode="numeric" maxLength={4} onChange={(event) => setYear(event.target.value.replace(/\D/g, ''))} />
      </label>
      {!budget && (
        <label className="field">
          Begin met
          <select value={from} onChange={(event) => setFrom(Number(event.target.value))}>
            <option value={0}>een leeg budget</option>
            {s.budgets.map((b) => <option key={b.id} value={b.id}>een kopie van {b.name}</option>)}
          </select>
        </label>
      )}
      <div className="button-row">
        {budget && !budget.active && <button className="button button-danger" disabled={s.busy > 0} onClick={remove}>Verwijderen</button>}
        {budget && <button className="button" disabled={s.busy > 0 || s.budgets.length >= 12} onClick={() => setCopying(true)}>Kopie maken</button>}
        <button className="button button-primary" disabled={!name.trim() || !validYear || s.busy > 0} onClick={save}>{budget ? 'Opslaan' : 'Maken'}</button>
      </div>
      {budget?.active && <p className="muted small">Het actieve budget kun je niet verwijderen. Maak eerst een ander budget actief.</p>}
    </Sheet>
  )
}
