import { useEffect, useMemo, useRef, useState } from 'react'
import { active, haystack, isOpen, merchantName, months, pickable, squash, useStore, type Txn } from '../store'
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
  const account = route.query.get('r') ?? ''
  // "geen" is de oude naam van dit filter; oude koppelingen blijven zo werken.
  const unknownOnly = category === 'open' || category === 'geen'
  const giftsOnly = category === 'gift'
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
    // Met een gekozen rekening zie je ook een rekening die niet meetelt in de overzichten.
    return (account ? s.txns.filter((t) => t.acc === account) : active(s)).filter((t: Txn) => {
      if (merchant && t.key !== merchant) return false
      if (month && t.ym !== month) return false
      if (unknownOnly && !isOpen(t)) return false
      if (giftsOnly && t.gift <= 0) return false
      if (category && !unknownOnly && !giftsOnly && t.cat !== Number(category)) return false
      if (needle && !haystack(t).includes(needle) && !(cents !== null && Math.abs(t.cents) === cents)) return false
      return true
    })
  }, [s.rev, q, merchant, category, month, account])

  useEffect(() => setLimit(60), [q, merchant, category, month, account])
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
  const filtered = !!(q || merchant || category || month || account)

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
        <select value={unknownOnly ? 'open' : category} onChange={(event) => setFilter('c', event.target.value)} aria-label="Categorie">
          <option value="">Alle categorieën</option>
          <option value="open">❓ Nog niet ingedeeld</option>
          <option value="gift">🎁 Giften</option>
          {s.categories.filter(pickable).map((c) => <option key={c.id} value={c.id}>{c.icon} {c.name}</option>)}
        </select>
        {s.accounts.length > 1 && (
          <select value={account} onChange={(event) => setFilter('r', event.target.value)} aria-label="Rekening">
            <option value="">Alle rekeningen</option>
            {s.accounts.map((a) => <option key={a.id} value={a.id}>{a.label || a.name || a.iban}{a.included ? '' : ' (telt niet mee)'}</option>)}
          </select>
        )}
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
