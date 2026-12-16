import { useEffect, useMemo, useState } from 'react'
import { assign, categoryMap, holdings, months, planMove, UNKNOWN, type Category, type Holding, type Source, type State } from '../store'
import { amount, count, day, euro, monthName, plural } from '../format'
import { CategoryPicker, Empty, go, Icon, PageHeader, showTxn } from '../ui'
import { CategoryEditor } from './CategoryEditor'

const how: Record<Source, string> = { R: 'jouw regel', S: 'door de app herkend', M: 'zelf gekozen', I: 'eigen rekening', N: 'niet herkend' }

/**
 * Wat er in één categorie zit, per tegenpartij. Staat er iets verkeerd, dan verhuist de hele
 * tegenpartij met één keuze naar een andere categorie, ook als ze hier al was bevestigd.
 */
export function CategoryContents({ s, id }: { s: State; id: number }) {
  const category = categoryMap(s).get(id)
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState<string | null>(null)
  const [moving, setMoving] = useState<Holding | null>(null)
  const [editing, setEditing] = useState(false)
  const [limit, setLimit] = useState(60)
  const all = useMemo(() => holdings(s, id), [s.rev, id])
  // Na het verwijderen van de categorie is hier niets meer te zien.
  useEffect(() => {
    if (!category) go('#/meer/categorieen', true)
  }, [category])
  if (!category) return null

  const needle = query.trim().toLowerCase()
  const list = needle ? all.filter((h) => h.name.toLowerCase().includes(needle)) : all
  const payments = all.reduce((sum, h) => sum + h.txns.length, 0)
  const since = months(s).at(-1)
  // De restpost vult de app zelf; wat daar staat is nog niet ingedeeld.
  const unsorted = category.sys === UNKNOWN

  const move = (holding: Holding, target: Category) => {
    const p = planMove(s, holding.key, category.id, target.id)
    const label = `${target.icon} ${target.name}`
    assign(p.items, p.rules, p.lasting
      ? `${holding.name} → ${label}. Geldt ook voor nieuwe betalingen.`
      : `${plural(holding.txns.length, 'betaling', 'betalingen')} van ${holding.name} → ${label}. Alleen deze; nieuwe betalingen deelt de app weer zelf in.`, [], p.moves)
  }

  return (
    <div className="page">
      <PageHeader title={category.name} backTo="#/meer/categorieen" wrap>
        <button className="button" aria-label="Naam en toelichting wijzigen" onClick={() => setEditing(true)}>
          <Icon name="edit" size={16} /><span className="wide-only"> Wijzig</span>
        </button>
      </PageHeader>
      {category.description && <p className="muted">{category.description}</p>}

      {all.length === 0 ? (
        <Empty icon={category.icon || '📂'} title="Nog niets in deze categorie">Zodra hier betalingen in komen, zie je ze op deze pagina.</Empty>
      ) : (
        <>
          <p className="muted small">
            {plural(all.length, 'tegenpartij', 'tegenpartijen')} · {plural(payments, 'betaling', 'betalingen')}{since && ` sinds ${monthName(since)}`}.{' '}
            {unsorted
              ? 'Dit herkent de app niet. Kies per tegenpartij een categorie, of loop ze langs bij Indelen.'
              : 'Hoort een tegenpartij ergens anders? Kies Anders…: wat hier van die tegenpartij staat verhuist mee, ook nieuwe betalingen.'}
          </p>
          {all.length > 8 && (
            <div className="search">
              <Icon name="search" size={18} />
              <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Zoek een tegenpartij" aria-label="Zoek een tegenpartij" />
            </div>
          )}
          {list.length === 0 && <p className="muted center">Niets gevonden met “{query}”.</p>}
          {list.length > 0 && (
            <div className="card bulk-card contents">
              {list.slice(0, limit).map((h) => {
                const isOpen = open === h.key
                return (
                  <div key={h.key} className="contents-item">
                    <div className="bulk-row">
                      <button className="bulk-name" onClick={() => setOpen(isOpen ? null : h.key)} aria-expanded={isOpen}>
                        <span>{h.name}</span>
                        <span className="muted small">{count(h.txns.length)}× · laatste {day(h.last)} · {h.sources.map((source) => how[source]).join(', ')}</span>
                      </button>
                      <span className="bulk-amount">{h.total > 0 ? `+ ${euro(h.total)}` : euro(-h.total)}</span>
                      <button className="button button-small" onClick={() => setMoving(h)}>{unsorted ? 'Kies…' : 'Anders…'}</button>
                    </div>
                    {isOpen && (
                      <div className="review-more">
                        {h.txns.slice(0, 6).map((t) => (
                          <button key={t.n} className="mini-row" onClick={() => showTxn(t.n)}>
                            <span className="mini-date">{day(t.date)}</span>
                            <span className="mini-text">{t.detail || t.name}</span>
                            <span className={t.cents > 0 ? 'is-in' : ''}>{amount(t.cents)}</span>
                          </button>
                        ))}
                        {h.txns.length > 6 && (
                          <div className="review-links">
                            <button className="link" onClick={() => go(`#/betalingen?t=${encodeURIComponent(h.key)}&c=${category.id}`)}>Alle {count(h.txns.length)} bekijken</button>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          )}
          {list.length > limit && (
            <button className="button button-block" onClick={() => setLimit(limit + 100)}>Toon meer ({count(list.length - limit)})</button>
          )}
        </>
      )}

      {moving && (
        <CategoryPicker title={moving.name}
          subtitle={<>{plural(moving.txns.length, 'betaling', 'betalingen')} · {euro(Math.abs(moving.total))}{unsorted ? '' : ` · nu in ${category.name}`}</>}
          current={unsorted ? null : category.id}
          incoming={moving.txns.every((t) => t.cents > 0)}
          onPick={(target) => {
            if (target.id !== category.id) move(moving, target)
            setMoving(null)
          }}
          onClose={() => setMoving(null)} />
      )}
      {editing && <CategoryEditor s={s} category={category} onClose={() => setEditing(false)} />}
    </div>
  )
}
