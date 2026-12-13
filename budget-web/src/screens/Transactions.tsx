import { useEffect, useMemo, useRef, useState } from 'react'
import { active, haystack, merchantName, months, reviewed, squash, useStore, type Txn } from '../store'
import { euro, monthName, plural } from '../format'
import { Empty, go, Icon, type Route } from '../ui'
import { TxnRow } from './TxnRow'

/** Alle betalingen, met zoeken en filters. De filters staan in het adres, zodat "terug" werkt. */
export function Transactions({ route }: { route: Route }) {
  const s = useStore()
  const q = route.query.get('q') ?? ''
  const merchant = route.query.get('t') ?? ''
  const category = route.query.get('c') ?? ''
  const month = route.query.get('m') ?? ''
  const [limit, setLimit] = useState(60)
  const sentinel = useRef<HTMLDivElement>(null)

  const setFilter = (name: string, value: string) => {
    const query = new URLSearchParams(route.query)
    if (value) query.set(name, value)
    else query.delete(name)
    const text = query.toString()
    go(`#/betalingen${text ? `?${text}` : ''}`, true)
  }

  const list = useMemo(() => {
    const needle = squash(q)
    const number = Number(q.replace(',', '.'))
    const cents = q.trim() && Number.isFinite(number) ? Math.round(Math.abs(number) * 100) : null
    return active(s).filter((t: Txn) => {
      if (merchant && t.key !== merchant) return false
      if (month && t.ym !== month) return false
      if (category === 'open' && reviewed(t)) return false
      if (category === 'geen' && t.cat !== null) return false
      if (category && category !== 'open' && category !== 'geen' && t.cat !== Number(category)) return false
      if (needle && !haystack(t).includes(needle) && !(cents !== null && Math.abs(t.cents) === cents)) return false
      return true
    })
  }, [s.rev, q, merchant, category, month])

  useEffect(() => setLimit(60), [q, merchant, category, month])
  useEffect(() => {
    const element = sentinel.current
    if (!element) return
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) setLimit((value) => value + 80)
    }, { rootMargin: '800px' })
    observer.observe(element)
    return () => observer.disconnect()
  }, [list.length > limit])

  const out = list.reduce((sum, t) => sum + (t.cents < 0 ? -t.cents : 0), 0)
  const into = list.reduce((sum, t) => sum + (t.cents > 0 ? t.cents : 0), 0)
  const filtered = !!(q || merchant || category || month)

  return (
    <div className="page">
      <header className="page-header">
        <h1>Betalingen</h1>
      </header>
      <div className="search">
        <Icon name="search" size={18} />
        <input value={q} onChange={(event) => setFilter('q', event.target.value)} placeholder="Zoek op naam, omschrijving of bedrag" aria-label="Zoek betalingen" />
        {q && <button className="icon-button" aria-label="Wis zoekopdracht" onClick={() => setFilter('q', '')}><Icon name="x" size={16} /></button>}
      </div>
      <div className="filters">
        <select value={month} onChange={(event) => setFilter('m', event.target.value)} aria-label="Maand">
          <option value="">Alle maanden</option>
          {months(s).map((ym) => <option key={ym} value={ym}>{monthName(ym)}</option>)}
        </select>
        <select value={category} onChange={(event) => setFilter('c', event.target.value)} aria-label="Categorie">
          <option value="">Alle categorieën</option>
          <option value="open">Nog na te kijken</option>
          <option value="geen">Zonder categorie</option>
          {s.categories.map((c) => <option key={c.id} value={c.id}>{c.icon} {c.name}</option>)}
        </select>
        {merchant && (
          <button className="chip" onClick={() => setFilter('t', '')}>
            {merchantName(s, merchant)} <Icon name="x" size={14} />
          </button>
        )}
      </div>
      <p className="muted small">
        {plural(list.length, 'betaling', 'betalingen')}
        {out > 0 && ` · ${euro(out)} uit`}
        {into > 0 && ` · ${euro(into)} in`}
        {filtered && <> · <button className="link" onClick={() => go('#/betalingen', true)}>filters wissen</button></>}
      </p>
      {list.length === 0 ? <Empty icon="🔍" title="Geen betalingen gevonden">Pas de zoekopdracht of de filters aan.</Empty> : (
        <div className="card list">{list.slice(0, limit).map((t) => <TxnRow key={t.n} s={s} t={t} />)}</div>
      )}
      {list.length > limit && <div ref={sentinel} className="muted center small">Meer laden…</div>}
    </div>
  )
}
