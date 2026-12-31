import { useState } from 'react'
import {
  activeBudget, assign, byMerchant, deriveRules, lastMonths, planMove, ruleMatches, postsOf, savePost, setNotFixed, type Category, type Holding, type Move, type NewLine, type Post, type PostDraft, type PostType, type RuleDraft, type State,
} from '../store'
import { pastYears, setLook, shownBudgets, spentOnPost, useLook, yearOf, type Past } from '../outlook'
import { euro, monthName, parseEuro, plural, today } from '../format'
import { go, Icon, Sheet } from '../ui'
import { everyText, suggestions, type Recurring } from '../recurring'
import { money, shape } from '../fill'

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
  const rhythm = p.times > 0 ? `${p.times}× per jaar` : p.every === 0 ? 'wisselend' : everyText(p.every)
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
  // Per maand: werkelijk is het gemiddelde per volle maand, een budget een twaalfde van zijn jaar.
  const monthly = look.per === 'M'
  const spentOf = (p: Post) => { const v = spentOnPost(s, p.id, income, past); return monthly ? v.average : v.total }
  const budgetOf = (b: (typeof budgets)[number], p: Post) => yearOf(s, b, { post: p.id }) / (monthly ? 12 : 1)
  const total = (list: Post[]) => ({
    spent: list.reduce((sum, p) => sum + spentOf(p), 0),
    budgets: budgets.map((b) => list.reduce((sum, p) => sum + budgetOf(b, p), 0)),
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
        <div className="segmented" role="group" aria-label="Per maand of per jaar">
          <button className={monthly ? 'is-active' : ''} aria-pressed={monthly} onClick={() => setLook({ per: 'M' })}>per maand</button>
          <button className={monthly ? '' : 'is-active'} aria-pressed={!monthly} onClick={() => setLook({ per: 'Y' })}>per jaar</button>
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
              <span className="ct-num c-spent">Werkelijk<small>{monthly ? (past.key === 'last' ? 'gem. per maand' : `per maand in ${past.key}`) : past.key === 'last' ? 'in 12 maanden' : `in ${past.key}`}</small></span>
              {budgets.map((b, i) => <span key={b.id} className={`ct-num c-budget${extra(i)}`}>{b.active && '★ '}{b.name}<small>{monthly ? 'per maand' : 'per jaar'}</small></span>)}
            </div>
            {g.list.map((p) => (
              <a key={p.id} className={`ct-row ct-link${isDone(p) ? ' is-done' : ''}`} href={`#/post/${p.id}`}>
                <span className="ct-name">
                  <span className="ct-title">
                    <span className="ct-title-name">
                      {p.type === 'O' ? 'Overig' : p.name}
                      {p.saveCheck && <span className="ct-save" title={p.saveNote ? `Op de lijst Bezuinigen: ${p.saveNote}` : 'Op de lijst Bezuinigen'}><Icon name="scissors" size={14} /><span className="sr-only">op de lijst Bezuinigen</span></span>}
                    </span>
                    <small className="muted">{postWhen(p)}</small>
                  </span>
                </span>
                <span className="ct-num c-spent">{cell(spentOf(p))}</span>
                {budgets.map((b, i) => {
                  const inBudget = b.lines.some((l) => l.postId === p.id)
                  return (
                    <span key={b.id} className={`ct-num c-budget${extra(i)}`}>
                      {inBudget ? cell(budgetOf(b, p)) : <span className="ct-none ct-out">niet in dit budget</span>}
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

/** Hoe vaak een nieuwe post valt: elke 1, 3, 6 of 12 maanden, zoveel keer per jaar ("x") of wisselend (0). */
type Often = '1' | '3' | '6' | '12' | 'x' | '0'
const SHORT_MONTHS = ['jan', 'feb', 'mrt', 'apr', 'mei', 'jun', 'jul', 'aug', 'sep', 'okt', 'nov', 'dec']

/** Wat een tegenpartij de laatste twaalf maanden deed: hoe vaak, en wat per keer. */
export function holdingStats(h: Holding, income: boolean) {
  const since = lastMonths(today().slice(0, 7))[0]
  const amounts = h.txns.filter((t) => t.ym >= since).map((t) => (income ? t.cents : -t.cents)).filter((c) => c > 0)
  const total = amounts.reduce((a, b) => a + b, 0)
  return { count: amounts.length, min: Math.min(...amounts), max: Math.max(...amounts), average: amounts.length ? total / amounts.length : 0 }
}

/**
 * Een nieuwe post: leeg, uit een voorstel van de app ([from]) of vanaf een tegenpartij ([holding]). Met een
 * bedrag komt hij meteen in de gekozen budgetten; uit een voorstel of tegenpartij krijgt hij ook meteen
 * zijn betalingen, en die van de volgende keer.
 */
export function NewPostSheet({ s, category, from, holding, onClose }: { s: State; category: Category; from?: Recurring; holding?: Holding; onClose: () => void }) {
  const income = category.kind === 'INCOME'
  const year = activeBudget(s)?.year ?? new Date().getFullYear() + 1
  const lastMonth = from ? Number(from.last.slice(5, 7)) : 1
  const stats = holding ? holdingStats(holding, income) : null
  const [name, setName] = useState(from ? (from.label ? `${from.name} · ${from.label}` : from.name).slice(0, 80) : holding ? holding.name.slice(0, 80) : '')
  const [type, setType] = useState<PostType>('R')
  const [often, setOften] = useState<Often>(() => (from ? String(everyOf(from.every) || 1) as Often : stats && stats.count >= 2 && stats.count < 12 ? 'x' : '1'))
  const [times, setTimes] = useState(() => Math.max(1, Math.min(52, stats?.count || 10)))
  const [start, setStart] = useState(from && from.every !== 1 ? `${year}-${String(((lastMonth - 1) % (from.every || 12)) + 1).padStart(2, '0')}` : '')
  const [amount, setAmount] = useState(() => {
    const cents = from ? Math.round(from.cents) : stats && stats.count > 0 ? Math.round(stats.average) : 0
    return cents > 0 ? (cents / 100).toFixed(2).replace('.', ',') : ''
  })
  const [pick, setPick] = useState(false)
  const [picked, setPicked] = useState<Set<number>>(() => new Set(Array.from({ length: 12 }, (_, i) => i)))
  const [into, setInto] = useState<Set<number>>(() => new Set(s.budgets.filter((b) => b.active).map((b) => b.id)))
  const cents = Math.round((parseEuro(amount) ?? 0) * 100)
  const once = type === 'E'
  const counted = !once && often === 'x'
  const every = once ? 1 : often === 'x' ? 0 : Number(often)
  /** De eerste maand in het budgetjaar: alleen als de post pas in dat jaar begint. */
  const first = start && start.slice(0, 4) === String(year) ? Number(start.slice(5, 7)) - 1 : start && start.slice(0, 4) > String(year) ? 12 : 0
  const months = (): number[] => {
    if (once) return spread(cents, 12, start || `${year}-01`)
    if (!counted) return spread(cents, every, start)
    const even = shape(cents, { type: 'R', every: 0, month: Math.min(first, 12), times })
    if (!pick) return even.map((v) => v / 100)
    const total = even.reduce((a, b) => a + b, 0)
    const chosen = Array.from({ length: 12 }, (_, i) => i).filter((i) => i >= first && picked.has(i))
    return Array.from({ length: 12 }, (_, i) => (chosen.includes(i) ? Math.round(total / chosen.length) : 0) / 100)
  }
  const line = months()
  const yearTotal = Math.round(line.reduce((a, b) => a + b, 0) * 100)
  const link = () => {
    if (from) return linkOf(s, from, category.id)
    if (holding) return extrasOf(planMove(s, holding.key, category.id, category.id), category.id)
    return {}
  }
  const save = async () => {
    const draft: PostDraft = {
      categoryId: category.id, name, description: '', type, level: '', payment: '', every, times: counted ? times : 0,
      start: once ? start || `${year}-01` : start, end: once ? start || `${year}-01` : '', householdAmount: null,
    }
    const lines: NewLine[] = cents > 0 ? [...into].map((budgetId) => ({ budgetId, months: line })) : []
    const id = await savePost(draft, { lines, ...link() }, `${name} toegevoegd.`)
    if (id === null) return
    onClose()
    go(`#/post/${id}`)
  }
  const source = from ?? holding
  const paid = from ? from.txns.length : holding ? holding.txns.length : 0
  return (
    <Sheet title={source ? `Post van ${source.name}` : `Nieuwe post in ${category.name}`} onClose={onClose}>
      {source && <p className="sheet-sub">De {plural(paid, 'betaling', 'betalingen')} van {source.name} gaan naar deze post, ook de volgende keer.</p>}
      <label className="field">
        Naam
        <input value={name} maxLength={80} autoFocus={!source} onChange={(event) => setName(event.target.value)} placeholder="Bijvoorbeeld Zorgverzekering" />
      </label>
      <div className="segmented" role="group" aria-label="Soort post">
        <button className={type === 'R' ? 'is-active' : ''} aria-pressed={type === 'R'} onClick={() => setType('R')}>Komt terug</button>
        <button className={type === 'E' ? 'is-active' : ''} aria-pressed={type === 'E'} onClick={() => setType('E')}>Eenmalig</button>
      </div>
      <div className="field-row">
        {!once && (
          <label className="field">
            Hoe vaak
            <select value={often} onChange={(event) => setOften(event.target.value as Often)}>
              <option value="1">elke maand</option>
              <option value="3">elk kwartaal</option>
              <option value="6">elk halfjaar</option>
              <option value="12">elk jaar</option>
              <option value="x">… keer per jaar</option>
              <option value="0">wisselend</option>
            </select>
          </label>
        )}
        {(once || counted || (every !== 1 && every !== 0)) && (
          <label className="field">
            {once ? 'In de maand' : counted ? 'Vanaf (mag leeg)' : 'Eerste keer in'}
            <input type="month" value={start} onChange={(event) => setStart(event.target.value)} />
          </label>
        )}
      </div>
      {counted && (
        <div className="np-times">
          <div className="np-step" role="group" aria-label="Keer per jaar">
            <button onClick={() => setTimes(Math.max(1, times - 1))} aria-label="Minder keer">−</button>
            <input value={times} inputMode="numeric" aria-label="Keer per jaar" onChange={(event) => setTimes(Math.max(1, Math.min(52, Number(event.target.value.replace(/\D/g, '')) || 1)))} />
            <button onClick={() => setTimes(Math.min(52, times + 1))} aria-label="Meer keer">+</button>
          </div>
          <strong>keer per jaar</strong>
        </div>
      )}
      {stats && stats.count > 0 && !once && (
        <p className="np-hint">
          Afgelopen 12 maanden: {stats.count}×{stats.count > 1 && `, ${money(stats.min)} tot ${money(stats.max)}`}, gemiddeld {money(Math.round(stats.average))} per keer.
        </p>
      )}
      <label className="field">
        Bedrag {once ? '' : every === 0 && !counted ? 'per maand' : 'per keer'}
        <input value={amount} inputMode="decimal" onChange={(event) => setAmount(event.target.value)} placeholder="€ 0,00" />
      </label>
      {counted && cents > 0 && (
        <div className="field">
          <span>Verdeling over het jaar</span>
          <div className="segmented np-split" role="group" aria-label="Verdeling">
            <button className={!pick ? 'is-active' : ''} aria-pressed={!pick} onClick={() => setPick(false)}>Gelijk over de maanden</button>
            <button className={pick ? 'is-active' : ''} aria-pressed={pick} onClick={() => setPick(true)}>Ik kies de maanden</button>
          </div>
          <div className="np-months">
            {SHORT_MONTHS.map((m, i) => {
              const on = line[i] > 0
              const toggle = () => {
                const next = new Set(picked)
                if (next.has(i)) next.delete(i)
                else next.add(i)
                setPicked(next)
              }
              return (
                <button key={m} className={on ? 'is-on' : ''} disabled={!pick || i < first} aria-pressed={on} onClick={toggle}>
                  {m}<b>{on ? euro(Math.round(line[i] * 100)).replace('€\u00a0', '') : '–'}</b>
                </button>
              )
            })}
          </div>
          <small className="muted">{pick ? 'Tik op een maand om hem aan of uit te zetten.' : 'Je weet niet wanneer: elke maand een gelijk deel.'}</small>
        </div>
      )}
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
              <span className="np-year">{into.has(b.id) ? `${euro(yearTotal)} per jaar` : 'niet in dit budget'}</span>
            </label>
          ))}
        </fieldset>
      )}
      {counted && cents > 0 && (
        <p className="np-sum">
          <span>{start && first > 0 ? `${Math.round((times * (12 - first)) / 12 * 10) / 10}` : times}× {money(cents)}</span>
          <strong>{euro(yearTotal)} per jaar</strong>
          <span className="muted">{euro(Math.round(yearTotal / 12))} per maand</span>
        </p>
      )}
      <div className="button-row">
        <button className="button" onClick={onClose}>Annuleren</button>
        <button className="button button-primary" disabled={!name.trim() || (once && !start) || s.busy > 0} onClick={save}>Maak de post</button>
      </div>
    </Sheet>
  )
}

/** Een tegenpartij bij een post die er al is: zijn betalingen in deze categorie gaan daarheen, ook de volgende keer. */
export function AttachSheet({ s, category, holding, onClose }: { s: State; category: Category; holding: Holding; onClose: () => void }) {
  const posts = postsOf(s, category.id).filter((p) => p.type !== 'O')
  const attach = async (post: Post) => {
    const p = planMove(s, holding.key, category.id, category.id, { to: post.id })
    if (await assign(p.items, p.rules, `${holding.name} → ${post.name}.`, [], p.moves)) onClose()
  }
  return (
    <Sheet title={`${holding.name} bij een post`} onClose={onClose}>
      <p className="sheet-sub">Kies de post. De {plural(holding.txns.length, 'betaling', 'betalingen')} van {holding.name} in {category.name} gaan daarheen, ook de volgende keer.</p>
      <div className="card pick-list">
        {posts.map((p) => (
          <button key={p.id} className="mini-row" disabled={s.busy > 0} onClick={() => void attach(p)}>
            <span className="mini-text">{p.name}<small className="muted"> · {postWhen(p)}</small></span>
            <Icon name="right" size={18} />
          </button>
        ))}
      </div>
    </Sheet>
  )
}
