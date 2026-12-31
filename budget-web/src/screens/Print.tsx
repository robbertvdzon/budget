import { useMemo, useState } from 'react'
import { active, lineOf, postsOf, useStore, type Budget, type Category, type Post, type State } from '../store'
import { count, euro, euroExact } from '../format'
import { Icon, PageHeader } from '../ui'

type Parts = { payees: boolean; budgets: boolean; saving: boolean; perMonth: boolean }
const STORE = 'budget.print'

/** De keuzes van de vorige keer, zodat je niet steeds opnieuw hoeft aan te vinken. */
function remembered(): { cats: number[] | null; parts: Parts } {
  try {
    const value = JSON.parse(localStorage.getItem(STORE) ?? '{}')
    return { cats: Array.isArray(value.cats) ? value.cats : null, parts: { payees: true, budgets: true, saving: true, perMonth: false, ...value.parts } }
  } catch {
    return { cats: null, parts: { payees: true, budgets: true, saving: true, perMonth: false } }
  }
}

/**
 * Overzichten om te printen (of als pdf te bewaren via het printvenster). Je kiest de categorieën en per
 * categorie wat erin komt: de tegenpartijen en kosten van een jaar, de posten in alle budgetten, en welke
 * posten op de lijst Bezuinigen staan. Wat onder de keuzes staat, is precies wat er op papier komt.
 */
export function PrintPage() {
  const s = useStore()
  const start = useMemo(remembered, [])
  const shown = s.categories.filter((c) => c.kind !== 'EXCLUDED')
  const years = useMemo(() => [...new Set(active(s).map((t) => Number(t.ym.slice(0, 4))))].sort((a, b) => b - a), [s.rev])
  // Het afgelopen jaar; in december is dat het jaar dat bijna om is.
  const now = new Date()
  const wanted = now.getMonth() === 11 ? now.getFullYear() : now.getFullYear() - 1
  const [year, setYear] = useState(years.find((y) => y <= wanted) ?? years[0] ?? wanted)
  const [cats, setCats] = useState<Set<number>>(new Set(start.cats ?? shown.filter((c) => c.kind === 'EXPENSE').map((c) => c.id)))
  const [parts, setParts] = useState<Parts>(start.parts)
  const save = (c: Set<number>, p: Parts) => {
    try {
      localStorage.setItem(STORE, JSON.stringify({ cats: [...c], parts: p }))
    } catch {
      // niets aan te doen
    }
  }
  const toggle = (id: number) => {
    const next = new Set(cats)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    setCats(next)
    save(next, parts)
  }
  const all = (on: boolean) => {
    const next = new Set(on ? shown.map((c) => c.id) : [])
    setCats(next)
    save(next, parts)
  }
  const setPer = (perMonth: boolean) => {
    const next = { ...parts, perMonth }
    setParts(next)
    save(cats, next)
  }
  const part = (key: keyof Parts) => {
    const next = { ...parts, [key]: !parts[key] }
    setParts(next)
    save(cats, next)
  }
  const chosen = shown.filter((c) => cats.has(c.id))

  return (
    <div className="page page-wide page-print">
      <div className="no-print">
        <PageHeader title="Printen" backTo="#/meer">
          <button className="button button-primary" disabled={chosen.length === 0} onClick={() => window.print()}>
            <Icon name="print" size={16} /> Afdrukken
          </button>
        </PageHeader>
        <div className="card pr-choose">
          <div className="pr-block">
            <div className="pr-head">
              <h3>Categorieën</h3>
              <span><button className="link" onClick={() => all(true)}>Alles</button> · <button className="link" onClick={() => all(false)}>Niets</button></span>
            </div>
            <div className="pr-cats">
              {shown.map((c) => (
                <label key={c.id} className="pr-check"><input type="checkbox" checked={cats.has(c.id)} onChange={() => toggle(c.id)} /> {c.icon} {c.name}</label>
              ))}
            </div>
          </div>
          <div className="pr-block">
            <h3>Per categorie</h3>
            <label className="pr-check"><input type="checkbox" checked={parts.payees} onChange={() => part('payees')} /> Tegenpartijen en kosten in
              <select value={year} onChange={(e) => setYear(Number(e.target.value))}>
                {years.map((y) => <option key={y} value={y}>{y}</option>)}
              </select>
            </label>
            <label className="pr-check"><input type="checkbox" checked={parts.budgets} onChange={() => part('budgets')} /> De posten in alle budgetten</label>
            <div className="segmented pr-per" role="group" aria-label="Bedragen per jaar of per maand">
              <button className={parts.perMonth ? '' : 'is-active'} aria-pressed={!parts.perMonth} onClick={() => setPer(false)}>per jaar</button>
              <button className={parts.perMonth ? 'is-active' : ''} aria-pressed={parts.perMonth} onClick={() => setPer(true)}>per maand</button>
            </div>
            <label className="pr-check"><input type="checkbox" checked={parts.saving} onChange={() => part('saving')} /> Per post of hij op de lijst Bezuinigen staat</label>
            <p className="muted small">Elke categorie begint op een nieuwe pagina. Via het printvenster kun je ook een pdf bewaren.</p>
            <p className="small"><a className="link" href="#/meer/bezuinigen">Bezuinigingsplan printen</a> <span className="muted">· op de pagina Bezuinigen, met de AI-analyse en de lijst per post</span></p>
          </div>
        </div>
      </div>

      <div className="pr-doc">
        <h1 className="pr-title">Huishoudboekje {year}</h1>
        <p className="pr-sub">Gemaakt op {new Date().toLocaleDateString('nl-NL', { day: 'numeric', month: 'long', year: 'numeric' })} · {chosen.length} {chosen.length === 1 ? 'categorie' : 'categorieën'}</p>
        {chosen.map((c) => <PrintCategory key={c.id} s={s} category={c} year={year} parts={parts} />)}
      </div>
    </div>
  )
}

function PrintCategory({ s, category, year, parts }: { s: State; category: Category; year: number; parts: Parts }) {
  const sign = category.kind === 'INCOME' ? 1 : -1
  const posts = postsOf(s, category.id)
  const budgets = [...s.budgets].sort((a, b) => Number(b.active) - Number(a.active))
  const { payees, byPost, total } = useMemo(() => {
    const y = String(year)
    const map = new Map<string, { name: string; n: number; cents: number }>()
    const perPost = new Map<number, number>()
    let sum = 0
    for (const t of active(s)) {
      if (t.cat !== category.id || !t.ym.startsWith(y)) continue
      const key = t.key || t.name
      const row = map.get(key) ?? { name: t.name || t.cp || 'Onbekend', n: 0, cents: 0 }
      row.n += 1
      row.cents += sign * t.cents
      map.set(key, row)
      if (t.post != null) perPost.set(t.post, (perPost.get(t.post) ?? 0) + sign * t.cents)
      sum += sign * t.cents
    }
    return { payees: [...map.values()].sort((a, b) => b.cents - a.cents), byPost: perPost, total: sum }
  }, [s.rev, category.id, year])
  const yearOf = (b: Budget, p: Post) => (lineOf(s, b, p.id) ?? []).reduce((a, v) => a + v, 0)
  const name = (p: Post) => (p.type === 'O' ? 'Overig' : p.name)
  const listed = posts.filter((p) => (byPost.get(p.id) ?? 0) !== 0 || budgets.some((b) => yearOf(b, p) !== 0) || p.saveCheck)
  const marked = posts.filter((p) => p.saveCheck)
  // Per maand: budgetten door 12; het echte bedrag door het aantal hele maanden van dat jaar (dit jaar: tot nu).
  const now = new Date()
  const months = year < now.getFullYear() ? 12 : Math.max(1, now.getMonth() + (now.getMonth() === 11 ? 1 : 0))
  const real = (c: number) => (parts.perMonth ? Math.round(c / months) : c)
  const plan = (c: number) => (parts.perMonth ? Math.round(c / 12) : c)
  const per = parts.perMonth ? ' per maand' : ''

  return (
    <section className="pr-cat">
      <h2>{category.icon} {category.name}</h2>
      <p className="pr-sub">
        {category.kind === 'INCOME' ? 'Ontvangen' : 'Uitgegeven'} in {year}: <b>{euro(real(total))}{per}</b>
        {budgets.map((b) => <span key={b.id}> · {b.active ? '★ ' : ''}{b.name}: {euro(plan(posts.reduce((a, p) => a + yearOf(b, p), 0)))}</span>)}
      </p>
      {category.description && <p className="pr-about">{category.description}</p>}

      {parts.budgets && listed.length > 0 && (
        <>
          <h3>Posten {parts.perMonth ? 'per maand' : 'per jaar'}</h3>
          <table className="pr-table">
            <thead>
              <tr><th>Post</th><th className="num">Echt {year}{parts.perMonth && months < 12 ? ` (${months} mnd)` : ''}</th>{budgets.map((b) => <th key={b.id} className="num">{b.active ? '★ ' : ''}{b.name}</th>)}{parts.saving && <th>Bezuinigen</th>}</tr>
            </thead>
            <tbody>
              {listed.map((p) => (
                <tr key={p.id}>
                  <td>{name(p)}</td>
                  <td className="num">{euro(real(byPost.get(p.id) ?? 0))}</td>
                  {budgets.map((b) => <td key={b.id} className="num">{yearOf(b, p) ? euro(plan(yearOf(b, p))) : '–'}</td>)}
                  {parts.saving && <td className="pr-save">{p.saveCheck ? `✂ ja${p.saveNote ? `: ${p.saveNote}` : ''}` : ''}</td>}
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr><td>Samen</td><td className="num">{euro(real(listed.reduce((a, p) => a + (byPost.get(p.id) ?? 0), 0)))}</td>
                {budgets.map((b) => <td key={b.id} className="num">{euro(plan(listed.reduce((a, p) => a + yearOf(b, p), 0)))}</td>)}{parts.saving && <td />}</tr>
            </tfoot>
          </table>
        </>
      )}

      {parts.saving && !parts.budgets && (
        <>
          <h3>Op de lijst Bezuinigen</h3>
          {marked.length === 0 ? <p className="pr-about">Geen posten.</p> : (
            <ul className="pr-list">{marked.map((p) => <li key={p.id}>✂ {name(p)}{p.saveNote ? `: ${p.saveNote}` : ''}</li>)}</ul>
          )}
        </>
      )}

      {parts.payees && (
        <>
          <h3>Tegenpartijen in {year}</h3>
          {payees.length === 0 ? <p className="pr-about">Geen betalingen in {year}.</p> : (
            <table className="pr-table">
              <thead><tr><th>Tegenpartij</th><th className="num">Betalingen</th><th className="num">{parts.perMonth ? 'Per maand' : 'Samen'}</th><th className="num">Per betaling</th></tr></thead>
              <tbody>
                {payees.map((r, i) => (
                  <tr key={i}><td>{r.name}</td><td className="num">{count(r.n)}</td><td className="num">{euro(real(r.cents))}</td><td className="num">{euroExact(Math.round(r.cents / r.n))}</td></tr>
                ))}
              </tbody>
              <tfoot><tr><td>Samen</td><td className="num">{count(payees.reduce((a, r) => a + r.n, 0))}</td><td className="num">{euro(real(total))}</td><td /></tr></tfoot>
            </table>
          )}
        </>
      )}
    </section>
  )
}
