import { useMemo, useState } from 'react'
import { active, categoryMap, lineOf, saveLines, setSaving, useStore, type Budget, type Category, type Post, type State } from '../store'
import { spread } from '../fill'
import { addMonths, euro, parseSignedEuro, plural, today } from '../format'
import { CategoryBadge, Empty, Icon, PageHeader } from '../ui'
import { Amount } from './BudgetFill'
import { ChoicesSection } from './Choices'

/** Wat er de laatste twaalf hele maanden aan een post uitging (inkomsten positief bij een inkomstencategorie), in centen. */
export function lastYearOf(s: State, categories: Map<number, Category>, posts: Post[]): Map<number, number> {
  const until = addMonths(today().slice(0, 7), -1)
  const from = addMonths(until, -11)
  const ids = new Set(posts.map((p) => p.id))
  const income = new Map(posts.map((p) => [p.id, categories.get(p.categoryId)?.kind === 'INCOME']))
  const result = new Map<number, number>()
  for (const t of active(s)) {
    if (t.post == null || !ids.has(t.post) || t.ym < from || t.ym > until) continue
    result.set(t.post, (result.get(t.post) ?? 0) + (income.get(t.post) ? t.cents : -t.cents))
  }
  return result
}

/** Het vinkje op de pagina van een post: uitzoeken of hier op te besparen valt, met een notitie. */
export function SavingCard({ s, post }: { s: State; post: Post }) {
  const [note, setNote] = useState(post.saveNote)
  return (
    <section>
      <div className={`card saving-card${post.saveCheck ? ' is-on' : ''}`}>
        <label className="saving-toggle">
          <span className="menu-icon"><Icon name="scissors" /></span>
          <span className="row-main">
            <span className="row-title">Kijken of ik hierop kan besparen</span>
            <span className="row-sub">{post.saveCheck ? 'Staat op de lijst Bezuinigen.' : 'Zet de post op de lijst Bezuinigen, om later uit te zoeken.'}</span>
          </span>
          <input type="checkbox" className="switch" checked={post.saveCheck} disabled={s.busy > 0}
            onChange={(e) => setSaving(post, e.target.checked, note)} />
        </label>
        {post.saveCheck && (
          <div className="saving-note">
            <input value={note} maxLength={300} placeholder="Wat wil je uitzoeken? Bijvoorbeeld: sim-only bekijken"
              onChange={(e) => setNote(e.target.value)}
              onBlur={() => note.trim() !== post.saveNote && setSaving(post, true, note)}
              onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur() }} />
          </div>
        )}
      </div>
    </section>
  )
}

/** Een klein knopje in lijsten (Budgetten invullen): aan of uit op de lijst Bezuinigen. */
export function SavingChip({ post, busy }: { post: Post; busy: boolean }) {
  return (
    <button className={`bf-chip saving-chip${post.saveCheck ? ' is-on' : ''}`} disabled={busy} aria-pressed={post.saveCheck}
      title={post.saveCheck ? 'Staat op de lijst Bezuinigen' : 'Op de lijst Bezuinigen zetten'}
      onClick={() => setSaving(post, !post.saveCheck, post.saveNote)}>
      <Icon name="scissors" size={14} /> {post.saveCheck ? 'Bezuinigen' : 'Bezuinigen?'}
    </button>
  )
}

/**
 * Alle posten waarvan je wilt uitzoeken of er op te besparen valt, per categorie. Per post wat hij
 * het afgelopen jaar kostte en wat elk budget verwacht; die bedragen kun je hier meteen aanpassen.
 */
export function SavingsPage() {
  const s = useStore()
  const categories = categoryMap(s)
  const marked = s.posts.filter((p) => p.saveCheck)
  const real = useMemo(() => lastYearOf(s, categories, marked), [s.rev, marked.length])
  const budgets = [...s.budgets].sort((a, b) => Number(b.active) - Number(a.active))
  const groups = s.categories.map((c) => ({ category: c, posts: marked.filter((p) => p.categoryId === c.id) })).filter((g) => g.posts.length > 0)
  const yearOf = (b: Budget, p: Post) => (lineOf(s, b, p.id) ?? []).reduce((a, v) => a + v, 0)
  const total = (pick: (p: Post) => number) => marked.reduce((a, p) => a + pick(p), 0)
  const main = budgets.find((b) => b.active)

  const change = (b: Budget, p: Post, text: string) => {
    const euros = parseSignedEuro(text)
    if (euros === null) return
    saveLines([{ budgetId: b.id, postId: p.id, months: spread(lineOf(s, b, p.id), euros) }], `${p.name} in ${b.name}: ${euro(Math.round(euros * 100))} per jaar.`)
  }

  return (
    <div className="page page-wide page-saving">
      <PageHeader title="Bezuinigen" backTo="#/meer" />
      <p className="muted">
        Posten waarvan je wilt uitzoeken of er op te besparen valt. Zet een post erop met het vinkje op de pagina van de post, of
        met <b>Bezuinigen?</b> in Budgetten invullen. Bedragen per jaar; pas ze hier aan, bijvoorbeeld in je bezuinigingsbudget.
      </p>
      {groups.length === 0 ? (
        <Empty icon="✂️" title="Nog geen posten op de lijst">Open een post, zoals een mobiel abonnement, en zet het vinkje “Kijken of ik hierop kan besparen” aan.</Empty>
      ) : (
        <div className="card sv-card">
          <div className="sv-scroll">
            <table className="sv-table">
              <thead>
                <tr>
                  <th>Post</th>
                  <th className="num">12 mnd echt</th>
                  {budgets.map((b) => <th key={b.id} className="num">{b.active ? '★ ' : ''}{b.name}</th>)}
                  <th />
                </tr>
              </thead>
              {groups.map((g) => (
                <tbody key={g.category.id}>
                  <tr className="sv-group"><td colSpan={budgets.length + 3}><a href={`#/categorie/${g.category.id}?v=posten`}><CategoryBadge category={g.category} size={22} /> {g.category.name}</a></td></tr>
                  {g.posts.map((p) => (
                    <tr key={p.id}>
                      <td className="sv-post">
                        <a href={`#/post/${p.id}`}>{p.type === 'O' ? `${g.category.name}: overig` : p.name}</a>
                        <NoteInput post={p} />
                      </td>
                      <td className="num">{euro(real.get(p.id) ?? 0)}</td>
                      {budgets.map((b) => {
                        const v = yearOf(b, p)
                        const lower = main && !b.active && v < yearOf(main, p) - 50
                        return (
                          <td key={b.id} className="num">
                            <Amount className={`sv-amount${lower ? ' is-lower' : ''}`} value={v ? String(Math.round(v / 100)) : ''} placeholder="–"
                              label={`${p.name} in ${b.name}, per jaar`} onCommit={(text) => change(b, p, text)} />
                          </td>
                        )
                      })}
                      <td className="sv-off">
                        <button className="icon-button" aria-label={`${p.name} van de lijst halen`} title="Van de lijst" disabled={s.busy > 0}
                          onClick={() => setSaving(p, false, p.saveNote)}><Icon name="x" size={16} /></button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              ))}
              <tfoot>
                <tr>
                  <td>Samen · {plural(marked.length, 'post', 'posten')}</td>
                  <td className="num">{euro(total((p) => real.get(p.id) ?? 0))}</td>
                  {budgets.map((b) => <td key={b.id} className="num">{euro(total((p) => yearOf(b, p)))}</td>)}
                  <td />
                </tr>
                {main && budgets.length > 1 && (
                  <tr className="sv-diff">
                    <td>Scheelt met ★ {main.name}</td>
                    <td />
                    {budgets.map((b) => {
                      const d = total((p) => yearOf(main, p)) - total((p) => yearOf(b, p))
                      return <td key={b.id} className="num">{b.active ? '' : d > 0 ? `− ${euro(d)}` : d < 0 ? `+ ${euro(-d)}` : '–'}</td>
                    })}
                    <td />
                  </tr>
                )}
              </tfoot>
            </table>
          </div>
        </div>
      )}
      <ChoicesSection s={s} />
    </div>
  )
}

function NoteInput({ post }: { post: Post }) {
  const [note, setNote] = useState(post.saveNote)
  return (
    <input className="sv-note" value={note} maxLength={300} placeholder="Wat wil je uitzoeken?" aria-label={`Notitie bij ${post.name}`}
      onChange={(e) => setNote(e.target.value)}
      onBlur={() => note.trim() !== post.saveNote && setSaving(post, true, note)}
      onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur() }} />
  )
}
