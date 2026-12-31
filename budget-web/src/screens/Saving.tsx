import { useState } from 'react'
import { active, setSaving, useStore, type Category, type Post, type State } from '../store'
import { addMonths, today } from '../format'
import { Empty, Icon, PageHeader } from '../ui'
import { ChoicesSection } from './Choices'
import { SavingsPlan, SavingsReport } from './SavingsPlan'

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
 * Alle posten waarvan je wilt uitzoeken of er op te besparen valt, per categorie. Bovenaan het plan,
 * met per post wat hij kost, wat de AI adviseert en wat elk budget verwacht (open een post om dat aan te passen).
 */
export function SavingsPage() {
  const s = useStore()
  const marked = s.posts.filter((p) => p.saveCheck)
  return (
    <div className="page page-wide page-saving">
      <div className="no-print">
      <PageHeader title="Bezuinigen" backTo="#/meer" />
      <p className="muted">
        Posten waarvan je wilt uitzoeken of er op te besparen valt. Zet een post erop met het vinkje op de pagina van de post, of
        met <b>Bezuinigen?</b> in Budgetten invullen. Schrijf per post waarvoor jullie hem gebruiken; de AI maakt er een plan van.
      </p>
      {marked.length > 0 && <SavingsPlan s={s} />}
      {marked.length === 0 && (
        <Empty icon="✂️" title="Nog geen posten op de lijst">Open een post, zoals een mobiel abonnement, en zet het vinkje “Kijken of ik hierop kan besparen” aan.</Empty>
      )}
      <ChoicesSection s={s} />
      </div>
      <SavingsReport s={s} />
    </div>
  )
}
