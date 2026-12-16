import { useMemo, useState } from 'react'
import { active, averages, months, type Category, type State, type Txn } from '../store'
import { euro, monthName, plural, today } from '../format'
import { Sheet } from '../ui'
import { TxnRow } from './TxnRow'

/** Bij meer betalingen in één maand staan eerst alleen de grootste; de rest klapt open. */
const SHORT = 8

/**
 * Wat er de afgelopen maanden in een categorie is betaald: per maand het totaal en de betalingen,
 * de grootste eerst. Bedoeld om bij het kiezen van een budget te zien waar het geld heen ging.
 */
export function CategoryHistory({ s, category, onClose }: { s: State; category: Category; onClose: () => void }) {
  const [size, setSize] = useState(6)
  const [expanded, setExpanded] = useState<Set<string>>(new Set())
  const current = today().slice(0, 7)
  const income = category.kind === 'INCOME'
  const byMonth = useMemo(() => {
    const map = new Map<string, Txn[]>()
    for (const t of active(s)) {
      if (t.cat !== category.id) continue
      const list = map.get(t.ym)
      if (list) list.push(t)
      else map.set(t.ym, [t])
    }
    for (const list of map.values()) list.sort((a, b) => Math.abs(b.cents) - Math.abs(a.cents))
    return map
  }, [s.rev, category.id])
  // Alle maanden waarover de app gegevens heeft, ook als er in deze categorie niets was: zo zie je ook wat een kwartaal overslaat.
  const all = months(s).filter((ym) => ym <= current)
  const shown = all.slice(0, size + 1)
  const average = averages(s)
  const usual = average.byCat.get(category.id) ?? 0

  return (
    <Sheet title={`${category.icon} ${category.name}`.trim()} onClose={onClose} wide>
      {category.description && <p className="sheet-sub">{category.description}</p>}
      {average.months > 0 && (
        <p className="muted small">
          Gemiddeld {euro(income ? -usual : usual)} per maand over de laatste {plural(average.months, 'volle maand', 'volle maanden')}. Per maand staan de grootste betalingen bovenaan.
        </p>
      )}
      {shown.map((ym) => {
        const list = byMonth.get(ym) ?? []
        const net = list.reduce((sum, t) => sum - t.cents, 0)
        const open = expanded.has(ym) || list.length <= SHORT + 2
        const visible = open ? list : list.slice(0, SHORT)
        return (
          <section key={ym} className="history-month">
            <h3 className="history-head">
              <span>{monthName(ym).replace(/^./, (letter) => letter.toUpperCase())}{ym === current && ' (tot nu toe)'}</span>
              <span className="history-total">{euro(income ? -net : net)}</span>
            </h3>
            {list.length === 0 ? <p className="muted small">Geen betalingen.</p> : (
              <div className="list preview-list">
                {visible.map((t) => <TxnRow key={t.n} s={s} t={t} showCategory={false} />)}
              </div>
            )}
            {!open && (
              <button className="link small" onClick={() => setExpanded(new Set(expanded).add(ym))}>
                Toon alle {list.length} betalingen (nog {euro(Math.abs(list.slice(SHORT).reduce((sum, t) => sum - t.cents, 0)))})
              </button>
            )}
          </section>
        )
      })}
      {shown.length === 0 && <p className="muted center">Nog geen betalingen in deze categorie.</p>}
      {all.length > shown.length && (
        <button className="button button-block" onClick={() => setSize(size + 6)}>Toon eerdere maanden</button>
      )}
    </Sheet>
  )
}
