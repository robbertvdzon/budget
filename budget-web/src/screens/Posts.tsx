import { useState } from 'react'
import {
  activeBudget, assign, byMerchant, deriveRules, planMove, ruleMatches, postsOf, savePost, setNotFixed, type Category, type Move, type NewLine, type Post, type PostDraft, type PostType, type RuleDraft, type State,
} from '../store'
import { pastYears, shownBudgets, spentOnPost, useLook, yearOf, type Past } from '../outlook'
import { euro, monthName, parseEuro, plural, today } from '../format'
import { go, Icon, Sheet } from '../ui'
import { everyText, suggestions, type Recurring } from '../recurring'

type Filter = 'alles' | 'maand' | 'anders' | 'eenmalig'
const filters: { id: Filter; label: string }[] = [
  { id: 'alles', label: 'Alles' }, { id: 'maand', label: 'Elke maand' }, { id: 'anders', label: 'Niet elke maand' }, { id: 'eenmalig', label: 'Eenmalig' },
]
const fits = (p: Post, filter: Filter) =>
  filter === 'alles' || p.type === 'O' || (filter === 'maand' ? p.type === 'R' && p.every === 1 : filter === 'anders' ? p.type === 'R' && p.every !== 1 : p.type === 'E')

/** In een paar woorden wanneer een post valt. */
export function postWhen(p: Post): string {
  if (p.type === 'O') return 'al het andere in deze categorie'
  if (p.type === 'E') return p.start ? `eenmalig, ${monthName(p.start)}` : 'eenmalig'
  const rhythm = p.every === 0 ? 'wisselend' : everyText(p.every)
  if (p.end) return `${rhythm}, ${p.end < today().slice(0, 7) ? 'gestopt' : 'stopt'} na ${monthName(p.end)}`
  return p.start && p.start > today().slice(0, 7) ? `${rhythm}, vanaf ${monthName(p.start)}` : rhythm
}

/** Een afgelopen post: beëindigd, of eenmalig en voorbij. Die blijft zichtbaar, maar teruggezet. */
const isDone = (p: Post) => p.type !== 'O' && ((!!p.end && p.end < today().slice(0, 7)) || (p.type === 'E' && !!p.start && p.start < today().slice(0, 7)))

/**
 * Het tabblad Posten: waar de categorie uit bestaat. Terugkerend, eenmalig en Overig onder elkaar,
 * met per post wat er werkelijk aan is uitgegeven en wat elk budget voor het hele jaar reserveert.
 * Een post opent zijn eigen pagina. Onderaan een nieuwe post, en de voorstellen van de app.
 */
export function CategoryPosts({ s, category, past, onPast }: { s: State; category: Category; past: Past; onPast: (key: string) => void }) {
  const look = useLook()
  const [filter, setFilter] = useState<Filter>('alles')
  const [adding, setAdding] = useState<Recurring | 'new' | null>(null)
  const [showSuggestions, setShowSuggestions] = useState(false)
  const income = category.kind === 'INCOME'
  const budgets = shownBudgets(s, look)
  const posts = postsOf(s, category.id)
  const proposals = suggestions(s).filter((r) => r.categoryId === category.id)
  const groups: { title: string; list: Post[] }[] = [
    { title: income ? 'Komt terug' : 'Terugkerend', list: posts.filter((p) => p.type === 'R' && fits(p, filter)) },
    { title: 'Eenmalig', list: posts.filter((p) => p.type === 'E' && fits(p, filter)) },
    { title: 'Overig', list: posts.filter((p) => p.type === 'O') },
  ]
  const cols = ` cols-${Math.min(5, 1 + budgets.length)}`
  const extra = (i: number) => (i === 0 ? '' : i === 1 ? ' c-extra' : ' c-extra c-more')
  const total = (list: Post[]) => ({
    spent: list.reduce((sum, p) => sum + spentOnPost(s, p.id, income, past).total, 0),
    budgets: budgets.map((b) => list.reduce((sum, p) => sum + yearOf(s, b, { post: p.id }), 0)),
  })
  const all = total(posts)
  const cell = (cents: number) => (Math.abs(cents) < 50 ? <span className="ct-none">–</span> : euro(cents))
  /** Een post met dezelfde naam als het voorstel: dan hoort de reeks daar, en komt er geen tweede post. */
  const existing = (r: Recurring) => posts.find((p) => p.type !== 'O' && p.name.toLowerCase() === (r.label ? `${r.name} · ${r.label}` : r.name).toLowerCase())
  const attach = async (r: Recurring, post: Post) => {
    if (!r.label) {
      const p = planMove(s, r.key, category.id, category.id, { to: post.id })
      await assign(p.items, p.rules, `${r.name} → ${post.name}.`, [], p.moves)
      return
    }
    const link = linkOf(s, r, category.id)
    const items = link.txns.length > 0 ? [{ txns: link.txns, categoryId: category.id, postId: post.id }] : []
    await assign(items, link.rules.map((rule) => ({ ...rule, postId: post.id })), `${r.name} (${r.label}) → ${post.name}.`)
  }

  return (
    <>
      <div className="toolbar ct-tools">
        <div className="chips" role="group" aria-label="Welke posten">
          {filters.map((f) => (
            <button key={f.id} className={`chip${filter === f.id ? ' is-active' : ''}`} aria-pressed={filter === f.id} onClick={() => setFilter(f.id)}>{f.label}</button>
          ))}
        </div>
        <label className="ct-pick">
          <span>Werkelijk in</span>
          <select value={past.key} onChange={(event) => onPast(event.target.value)}>
            <option value="last">de laatste 12 maanden</option>
            {pastYears(s).map((year) => <option key={year} value={year}>{year}</option>)}
          </select>
        </label>
      </div>

      <div className={`card ct${cols}`}>
        {groups.map((g) => g.list.length > 0 && (
          <div key={g.title} className="ct-group">
            <div className="ct-row ct-head">
              <span className="ct-name">{g.title}</span>
              <span className="ct-num c-spent">Werkelijk<small>{past.key === 'last' ? 'in 12 maanden' : `in ${past.key}`}</small></span>
              {budgets.map((b, i) => <span key={b.id} className={`ct-num c-budget${extra(i)}`}>{b.active && '★ '}{b.name}<small>per jaar</small></span>)}
            </div>
            {g.list.map((p) => (
              <a key={p.id} className={`ct-row ct-link${isDone(p) ? ' is-done' : ''}`} href={`#/post/${p.id}`}>
                <span className="ct-name">
                  <span className="ct-title">
                    {p.type === 'O' ? 'Overig' : p.name}
                    <small className="muted">{postWhen(p)}</small>
                  </span>
                </span>
                <span className="ct-num c-spent">{cell(spentOnPost(s, p.id, income, past).total)}</span>
                {budgets.map((b, i) => {
                  const inBudget = b.lines.some((l) => l.postId === p.id)
                  return (
                    <span key={b.id} className={`ct-num c-budget${extra(i)}`}>
                      {inBudget ? cell(yearOf(s, b, { post: p.id })) : <span className="ct-none ct-out">niet in dit budget</span>}
                    </span>
                  )
                })}
              </a>
            ))}
          </div>
        ))}
        <div className="ct-row ct-total">
          <span className="ct-name"><span className="ct-title">{category.name} samen</span></span>
          <span className="ct-num c-spent">{cell(all.spent)}</span>
          {budgets.map((b, i) => <span key={b.id} className={`ct-num c-budget${extra(i)}`}>{cell(all.budgets[i])}</span>)}
        </div>
      </div>

      <div className="button-row button-row-start">
        {s.budgets.length > 0 && <a className="button button-primary" href={`#/categorie/${category.id}/invullen`}><Icon name="edit" size={16} /> Budgetten invullen</a>}
        <button className="button" onClick={() => setAdding('new')}><Icon name="plus" size={16} /> Nieuwe post</button>
        {proposals.length > 0 && (
          <button className="button" onClick={() => setShowSuggestions(!showSuggestions)}>
            {plural(proposals.length, 'voorstel', 'voorstellen')} voor terugkerende posten
          </button>
        )}
      </div>

      {showSuggestions && proposals.length > 0 && (
        <section className="card suggestion-list">
          <p className="muted small">De app ziet deze betalingen met een vast ritme terugkomen. Ze staan nog op Overig. Maak er een post van, of zeg dat het geen vaste last is.</p>
          {proposals.map((r) => (
            <div key={r.id} className="suggestion-row">
              <span className="ct-title">
                {r.name}{r.label && <small className="muted">{r.label}</small>}
                <small className="muted">{r.varying ? 'ongeveer ' : ''}{euro(r.cents)} {everyText(r.every)} · {plural(r.count, 'keer', 'keer')} betaald</small>
              </span>
              {existing(r) ? (
                <button className="button button-small" disabled={s.busy > 0} onClick={() => void attach(r, existing(r)!)}>Koppel aan de post</button>
              ) : (
                <button className="button button-small" onClick={() => setAdding(r)}>Maak post</button>
              )}
              <button className="link" disabled={s.busy > 0}
                onClick={() => void setNotFixed({ merchantKey: r.key, categoryId: r.categoryId, label: r.label.slice(0, 120) }, true, `${r.name} wordt niet meer voorgesteld.`)}>
                Geen vaste last
              </button>
            </div>
          ))}
        </section>
      )}

      <p className="muted small">
        Een categorie bestaat uit posten: wat terugkomt, wat eenmalig is, en Overig voor al het andere. Welke betaling bij welke post hoort, bepalen de regels;
        die zie je op de pagina van de post. Een post die er in een budget niet in staat, telt daar als € 0.
      </p>

      {adding && <NewPostSheet s={s} category={category} from={adding === 'new' ? undefined : adding} onClose={() => setAdding(null)} />}
    </>
  )
}

/** Zet een verplaatsing (zie [planMove]) om naar wat een nieuwe post in dezelfde stap meekrijgt. */
function extrasOf(move: Move, categoryId: number): { rules: RuleDraft[]; moveRules: number[]; txns: number[] } {
  const rules: RuleDraft[] = [...move.rules]
  const txns: number[] = []
  for (const item of move.items) {
    if (item.merchantKey) rules.push({ categoryId, merchantKey: item.merchantKey, contains: '', direction: '', amountMin: null, amountMax: null })
    if (item.txns) txns.push(...item.txns)
  }
  return { rules, moveRules: move.moves.map((m) => m.id), txns }
}

/**
 * Hoe een herkende reeks aan zijn post komt: met een kenmerk (de tegenpartij heeft meer soorten
 * betalingen) alleen wat dat kenmerk heeft, anders de hele tegenpartij.
 */
export function linkOf(s: State, r: Recurring, categoryId: number): { rules: RuleDraft[]; moveRules: number[]; txns: number[] } {
  if (r.label) {
    // Het kenmerk is een rij woorden die alle betalingen gemeen hebben; als regel werkt het alleen als het er ook zo in staat.
    const rule: RuleDraft = { categoryId, merchantKey: r.key, contains: r.label.slice(0, 120), direction: '', amountMin: null, amountMax: null }
    if (r.txns.every((t) => ruleMatches(rule, t, s.mixed))) return { rules: [rule], moveRules: [], txns: [] }
    const precise = deriveRules(byMerchant(s).get(r.key) ?? [], r.txns, categoryId)
    if (precise) return { rules: precise, moveRules: [], txns: [] }
    return { rules: [], moveRules: [], txns: r.txns.map((t) => t.n) }
  }
  return extrasOf(planMove(s, r.key, categoryId, categoryId), categoryId)
}

const everyOf = (every: number) => (every === 1 || every === 3 || every === 6 || every === 12 ? every : 0)
/** De twaalf maanden van een budget voor een vast bedrag elke [every] maanden, te beginnen in [start] ("2026-03"). */
export function spread(cents: number, every: number, start: string): number[] {
  const first = start ? Number(start.slice(5, 7)) - 1 : 0
  return Array.from({ length: 12 }, (_, i) => (every === 0 ? cents : every > 0 && ((i - first) % every + every) % every === 0 ? cents : 0) / 100)
}

/**
 * Een nieuwe post, leeg of uit een voorstel van de app. Met een bedrag komt hij meteen in de gekozen
 * budgetten; uit een voorstel krijgt hij ook meteen zijn betalingen.
 */
export function NewPostSheet({ s, category, from, onClose }: { s: State; category: Category; from?: Recurring; onClose: () => void }) {
  const year = activeBudget(s)?.year ?? new Date().getFullYear() + 1
  const lastMonth = from ? Number(from.last.slice(5, 7)) : 1
  const [name, setName] = useState(from ? (from.label ? `${from.name} · ${from.label}` : from.name).slice(0, 80) : '')
  const [type, setType] = useState<PostType>('R')
  const [every, setEvery] = useState(from ? everyOf(from.every) || 1 : 1)
  const [start, setStart] = useState(from && from.every !== 1 ? `${year}-${String(((lastMonth - 1) % (from.every || 12)) + 1).padStart(2, '0')}` : '')
  const [amount, setAmount] = useState(from ? (Math.round(from.cents) / 100).toFixed(2).replace('.', ',') : '')
  const [into, setInto] = useState<Set<number>>(() => new Set(s.budgets.filter((b) => b.active).map((b) => b.id)))
  const cents = Math.round((parseEuro(amount) ?? 0) * 100)
  const once = type === 'E'
  const save = async () => {
    const draft: PostDraft = {
      categoryId: category.id, name, description: '', type, level: '', payment: '', every: once ? 1 : every,
      start: once ? start || `${year}-01` : start, end: once ? start || `${year}-01` : '', householdAmount: null,
    }
    const months = once ? spread(cents, 12, start || `${year}-01`) : spread(cents, every, start)
    const lines: NewLine[] = cents > 0 ? [...into].map((budgetId) => ({ budgetId, months })) : []
    const id = await savePost(draft, { lines, ...(from ? linkOf(s, from, category.id) : {}) }, `${name} toegevoegd.`)
    if (id === null) return
    onClose()
    go(`#/post/${id}`)
  }
  return (
    <Sheet title={from ? `Post van ${from.name}` : `Nieuwe post in ${category.name}`} onClose={onClose}>
      {from && <p className="sheet-sub">De {plural(from.txns.length, 'betaling', 'betalingen')} van {from.name} gaan naar deze post, ook de volgende keer.</p>}
      <label className="field">
        Naam
        <input value={name} maxLength={80} autoFocus={!from} onChange={(event) => setName(event.target.value)} placeholder="Bijvoorbeeld Zorgverzekering" />
      </label>
      <div className="segmented" role="group" aria-label="Soort post">
        <button className={type === 'R' ? 'is-active' : ''} aria-pressed={type === 'R'} onClick={() => setType('R')}>Komt terug</button>
        <button className={type === 'E' ? 'is-active' : ''} aria-pressed={type === 'E'} onClick={() => setType('E')}>Eenmalig</button>
      </div>
      <div className="field-row">
        {!once && (
          <label className="field">
            Hoe vaak
            <select value={every} onChange={(event) => setEvery(Number(event.target.value))}>
              <option value={1}>elke maand</option>
              <option value={3}>elk kwartaal</option>
              <option value={6}>elk halfjaar</option>
              <option value={12}>elk jaar</option>
              <option value={0}>wisselend</option>
            </select>
          </label>
        )}
        {(once || (every !== 1 && every !== 0)) && (
          <label className="field">
            {once ? 'In de maand' : 'Eerste keer in'}
            <input type="month" value={start} onChange={(event) => setStart(event.target.value)} />
          </label>
        )}
      </div>
      <label className="field">
        Bedrag {once ? '' : every === 0 ? 'per maand' : 'per keer'}
        <input value={amount} inputMode="decimal" onChange={(event) => setAmount(event.target.value)} placeholder="€ 0,00" />
      </label>
      {cents > 0 && s.budgets.length > 0 && (
        <fieldset className="field">
          <legend>In de budgetten</legend>
          {s.budgets.map((b) => (
            <label key={b.id} className="check-row">
              <input type="checkbox" checked={into.has(b.id)} onChange={() => {
                const next = new Set(into)
                if (next.has(b.id)) next.delete(b.id)
                else next.add(b.id)
                setInto(next)
              }} />
              {b.active && '★ '}{b.name}
            </label>
          ))}
        </fieldset>
      )}
      <div className="button-row">
        <button className="button" onClick={onClose}>Annuleren</button>
        <button className="button button-primary" disabled={!name.trim() || (once && !start) || s.busy > 0} onClick={save}>Maak de post</button>
      </div>
    </Sheet>
  )
}
