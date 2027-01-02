import { useEffect, useMemo, useState } from 'react'
import { active, assign, haystack, merchantName, planMove, squash, type AssignItem, type Category, type RuleDraft, type RuleMove, type State } from '../store'
import { amount, count, day, euro, monthName, plural } from '../format'
import { CategoryPicker, Icon, Sheet, showTxn } from '../ui'

/** Zoveel betalingen staan er eerst; de rest komt met "Toon meer". */
const PAGE = 100

/**
 * Het tabblad Betalingen van één categorie: alles wat erin zit, de nieuwste bovenaan, met een keuze
 * voor de maand en de tegenpartij. Vink betalingen aan en zet ze in één keer in een andere categorie:
 * alleen die betalingen, of voortaan alles van die tegenpartij. Een tik op een betaling opent haar.
 */
export function CategoryPayments({ s, category, month, merchant, onFilter }: {
  s: State; category: Category
  /** De gekozen maand ("2026-03"), of leeg voor alles. */
  month: string
  /** De gekozen tegenpartij, of leeg voor alle. */
  merchant: string
  onFilter: (change: { m?: string; t?: string }) => void
}) {
  const [query, setQuery] = useState('')
  const [chosen, setChosen] = useState<Set<number>>(new Set())
  const [limit, setLimit] = useState(PAGE)
  const [picking, setPicking] = useState(false)
  const [target, setTarget] = useState<Category | null>(null)
  const unsorted = false

  const all = useMemo(() => active(s).filter((t) => t.cat === category.id), [s.rev, category.id])
  const monthsHere = useMemo(() => [...new Set(all.map((t) => t.ym))].sort().reverse(), [all])
  const partiesHere = useMemo(() => {
    const names = new Map<string, { name: string; count: number }>()
    for (const t of all) {
      const known = names.get(t.key)
      if (known) known.count++
      else names.set(t.key, { name: merchantName(s, t.key) || t.name, count: 1 })
    }
    return [...names].map(([key, value]) => ({ key, ...value })).sort((a, b) => a.name.localeCompare(b.name, 'nl'))
  }, [all])
  const list = useMemo(() => {
    const needle = squash(query)
    const number = Number(query.replace(',', '.'))
    const cents = query.trim() && Number.isFinite(number) ? Math.round(Math.abs(number) * 100) : null
    return all.filter((t) => (!month || t.ym === month) && (!merchant || t.key === merchant)
      && (!needle || haystack(t).includes(needle) || (cents !== null && Math.abs(t.cents) === cents)))
  }, [all, month, merchant, query])
  useEffect(() => setLimit(PAGE), [month, merchant, query])
  // Wat is verplaatst of buiten de keuze valt, is niet meer aangevinkt.
  const shown = new Set(list.map((t) => t.n))
  const picked = list.filter((t) => chosen.has(t.n))
  useEffect(() => {
    if ([...chosen].some((n) => !shown.has(n))) setChosen(new Set(picked.map((t) => t.n)))
  })

  const out = list.reduce((sum, t) => sum + (t.cents < 0 ? -t.cents : 0), 0)
  const into = list.reduce((sum, t) => sum + (t.cents > 0 ? t.cents : 0), 0)
  const toggle = (n: number) => {
    const next = new Set(chosen)
    if (!next.delete(n)) next.add(n)
    setChosen(next)
  }
  const everything = list.length > 0 && picked.length === list.length
  const pickedTotal = picked.reduce((sum, t) => sum + t.cents, 0)
  const keys = [...new Set(picked.map((t) => t.key))]
  const names = keys.map((key) => merchantName(s, key) || picked.find((t) => t.key === key)!.name)
  const who = names.length === 1 ? names[0] : names.length <= 3 ? `${names.slice(0, -1).join(', ')} en ${names.at(-1)}` : `deze ${count(names.length)} tegenpartijen`
  /** Alles van de gekozen tegenpartijen in deze categorie: dat gaat mee bij "altijd". */
  const whole = all.filter((t) => keys.includes(t.key)).length
  const done = () => {
    setTarget(null)
    setChosen(new Set())
  }
  const moveThese = async () => {
    if (!target) return
    const label = `${target.icon} ${target.name}`
    if (await assign([{ txns: picked.map((t) => t.n), categoryId: target.id }], [],
      `${plural(picked.length, 'betaling', 'betalingen')} → ${label}. Alleen deze; nieuwe betalingen deelt de app in zoals eerst.`)) done()
  }
  const moveAlways = async () => {
    if (!target) return
    const items: AssignItem[] = []
    const rules: RuleDraft[] = []
    const moves: RuleMove[] = []
    let lasting = true
    for (const key of keys) {
      const p = planMove(s, key, category.id, target.id)
      items.push(...p.items)
      rules.push(...p.rules)
      moves.push(...p.moves)
      lasting = lasting && p.lasting
    }
    const label = `${target.icon} ${target.name}`
    if (await assign(items, rules, lasting
      ? `${names.length === 1 ? names[0] : `${count(names.length)} tegenpartijen`} → ${label}. Geldt ook voor nieuwe betalingen.`
      : `${plural(whole, 'betaling', 'betalingen')} → ${label}. Niet alles kreeg een regel; kijk nieuwe betalingen nog even na.`, [], moves)) done()
  }

  return (
    <>
      <div className="search">
        <Icon name="search" size={18} />
        <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Zoek op naam, omschrijving of bedrag" aria-label="Zoek in deze categorie" />
        {query && <button className="icon-button" aria-label="Wis zoekopdracht" onClick={() => setQuery('')}><Icon name="x" size={16} /></button>}
      </div>
      <div className="filters">
        <select value={month} onChange={(event) => onFilter({ m: event.target.value })} aria-label="Maand">
          <option value="">Alle maanden</option>
          {monthsHere.map((ym) => <option key={ym} value={ym}>{monthName(ym)}</option>)}
          {month && !monthsHere.includes(month) && <option value={month}>{monthName(month)}</option>}
        </select>
        <select value={merchant} onChange={(event) => onFilter({ t: event.target.value })} aria-label="Tegenpartij">
          <option value="">Alle tegenpartijen</option>
          {partiesHere.map((p) => <option key={p.key} value={p.key}>{p.name} ({p.count})</option>)}
          {merchant && !partiesHere.some((p) => p.key === merchant) && <option value={merchant}>{merchantName(s, merchant) || merchant}</option>}
        </select>
        {(month || merchant || query) && (
          <button className="link" onClick={() => {
            setQuery('')
            onFilter({ m: '', t: '' })
          }}>
            Toon alles
          </button>
        )}
      </div>

      {list.length === 0 ? (
        <div className="card"><p className="muted center">{all.length === 0 ? 'In deze categorie staan nog geen betalingen.' : 'Geen betalingen met deze keuze.'}</p></div>
      ) : (
        <>
          <div className="pay-head">
            <label className="pay-all">
              <input type="checkbox" checked={everything} onChange={() => setChosen(everything ? new Set() : new Set(list.map((t) => t.n)))} />
              <span>{everything ? 'Niets kiezen' : `Kies alle ${count(list.length)}`}</span>
            </label>
            <span className="muted small">
              {plural(list.length, 'betaling', 'betalingen')}{out > 0 && ` · ${euro(out)} uit`}{into > 0 && ` · ${euro(into)} in`}
            </span>
          </div>
          <div className="card list pay-list">
            {list.slice(0, limit).map((t) => (
              <div key={t.n} className={`pay-row${chosen.has(t.n) ? ' is-chosen' : ''}`}>
                <label className="pay-check">
                  <input type="checkbox" checked={chosen.has(t.n)} onChange={() => toggle(t.n)} aria-label={`Kies ${t.name}, ${day(t.date)}, ${amount(t.cents)}`} />
                </label>
                <button className="pay-main" onClick={() => showTxn(t.n)}>
                  <span className="pay-date">{day(t.date)}</span>
                  <span className="pay-text">
                    <span className="row-title">{t.name}</span>
                    {t.pending && <span className="row-sub pending">in behandeling</span>}
                    {t.detail && <span className="row-sub">{t.detail}</span>}
                  </span>
                  <span className={`txn-value${t.cents > 0 ? ' is-in' : ''}`}>{amount(t.cents)}</span>
                </button>
              </div>
            ))}
          </div>
          {list.length > limit && <button className="button button-block" onClick={() => setLimit(limit + 200)}>Toon meer ({count(list.length - limit)})</button>}
          <p className="muted small">
            Vink betalingen aan om ze naar een andere categorie te zetten. Tik op een betaling voor de details{unsorted ? '.' : ' of om alleen die te verplaatsen.'}
          </p>
        </>
      )}

      {picked.length > 0 && (
        <div className="footer-bar select-bar">
          <span className="select-count"><strong>{count(picked.length)} gekozen</strong> · {amount(pickedTotal)}</span>
          <button className="button" onClick={() => setChosen(new Set())}>Wis</button>
          <button className="button button-primary" onClick={() => setPicking(true)}>Verplaats naar…</button>
        </div>
      )}
      {picking && (
        <CategoryPicker title={`${plural(picked.length, 'betaling', 'betalingen')} verplaatsen`}
          subtitle={<>{amount(pickedTotal)} · van {who}{unsorted ? '' : ` · nu in ${category.name}`}</>}
          current={unsorted ? null : category.id} incoming={picked.every((t) => t.cents > 0)}
          onPick={(picked) => {
            setPicking(false)
            if (picked.id !== category.id) setTarget(picked)
          }}
          onClose={() => setPicking(false)} />
      )}
      {target && (
        <Sheet title={`Naar ${target.icon} ${target.name}`} onClose={() => setTarget(null)}>
          <p className="sheet-sub">Wat wil je verplaatsen?</p>
          <div className="choices">
            <button className="choice" disabled={s.busy > 0} onClick={moveThese}>
              <strong>Alleen {picked.length === 1 ? 'deze betaling' : `deze ${count(picked.length)} betalingen`}</strong>
              <span>Nieuwe betalingen van {who} deelt de app in zoals eerst.</span>
            </button>
            <button className="choice" disabled={s.busy > 0} onClick={moveAlways}>
              <strong>Altijd voor {who}</strong>
              <span>
                {whole > picked.length ? `Alle ${count(whole)} betalingen van ${who} in ${category.name} gaan mee, en` : 'Deze gaan mee, en'} nieuwe betalingen komen voortaan in {target.name}.
              </span>
            </button>
          </div>
          <div className="button-row">
            <button className="button" onClick={() => setTarget(null)}>Annuleren</button>
          </div>
        </Sheet>
      )}
    </>
  )
}
