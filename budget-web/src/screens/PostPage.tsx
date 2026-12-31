import { useEffect, useMemo, useRef, useState } from 'react'
import {
  active, assign, categoryMap, deletePost, deleteRule, describeRule, holdings, lastMonths, LEVELS, lineOf, planMove, postMap, postsOf, saveLines, savePost, saveRule, useStore,
  type Category, type Holding, type Level, type LineChange, type Post, type PostDraft, type Source, type State,
} from '../store'
import { pastYears } from '../outlook'
import { amount, count, day, euro, monthName, monthShort, parseEuro, parseSignedEuro, plural, today } from '../format'
import { CategoryBadge, Empty, go, Icon, PageHeader, Sheet, showTxn } from '../ui'
import { AttachSheet, holdingStats, NewPostSheet, postWhen, spread } from './Posts'
import { SavingCard } from './Saving'
import { PostChoices } from './Choices'

const sourceText: Record<Source, string> = { R: 'regel', M: 'handmatig', S: 'app', I: 'eigen rekening', N: 'niet herkend' }
const MONTHS = Array.from({ length: 12 }, (_, i) => i)
const text = (cents: number) => (cents === 0 ? '' : (cents / 100).toFixed(2).replace('.', ','))
const centsOf = (value: string) => Math.round((parseSignedEuro(value) ?? 0) * 100)

/**
 * De pagina van één post: wat het is, waaraan de app zijn betalingen herkent, wat elk budget er per
 * maand voor reserveert naast wat er werkelijk betaald is, en de betalingen zelf. Onderaan
 * samenvoegen met een andere post of beëindigen.
 */
export function PostPage({ id }: { id: number }) {
  const s = useStore()
  const post = postMap(s).get(id)
  const category = post ? categoryMap(s).get(post.categoryId) : undefined
  const seen = useRef(false)
  useEffect(() => {
    if (post) seen.current = true
    else if (seen.current) go('#/categorieen', true)
  }, [post])
  if (!post || !category) {
    return (
      <div className="page">
        <PageHeader title="Post" backTo="#/categorieen" />
        <Empty icon="🤷" title="Deze post bestaat niet meer" />
      </div>
    )
  }
  return <PostView s={s} post={post} category={category} />
}

function PostView({ s, post, category }: { s: State; post: Post; category: Category }) {
  const [editing, setEditing] = useState(false)
  const [merging, setMerging] = useState(false)
  const [linking, setLinking] = useState(false)
  const [limit, setLimit] = useState(30)
  const other = post.type === 'O'
  const income = category.kind === 'INCOME'
  const title = other ? `${category.name}: overig` : post.name
  const txns = useMemo(() => active(s).filter((t) => t.post === post.id), [s.rev, post.id])
  const rules = s.rules.filter((r) => r.postId === post.id)
  const current = today().slice(0, 7)
  const end = async () => {
    await savePost({ ...draftOf(post), end: current }, {}, `${post.name} stopt na ${monthName(current)}. Komt er daarna toch nog een betaling, dan krijg je een melding.`)
  }
  const removeRule = (ruleId: number) => void deleteRule(ruleId)

  return (
    <div className="page page-wide">
      <PageHeader title={title} backTo={`#/categorie/${category.id}?v=posten`} wrap>
        <button className="button" onClick={() => setEditing(true)}><Icon name="edit" size={16} /><span className="wide-only"> Wijzig</span></button>
      </PageHeader>
      <p className="muted category-about">
        <a className="post-crumb" href={`#/categorie/${category.id}?v=posten`}><CategoryBadge category={category} size={22} /> {category.name}</a>
        {' · '}{postWhen(post)}
        {post.level && ` · ${LEVELS.find((l) => l.id === post.level)?.label}`}
        {post.payment && ` · ${post.payment === 'AUTO' ? 'automatische afschrijving' : 'zelf betalen'}`}
        {post.householdAmount !== null && ` · een gemiddeld gezin: ${euro(Math.round(post.householdAmount * 100))} per maand`}
      </p>
      {post.description && <p className="muted">{post.description}</p>}
      {!income && <SavingCard key={post.id} s={s} post={post} />}
      {!income && <PostChoices s={s} post={post} />}

      <section>
        <h2 className="section-title">Herkend aan</h2>
        <div className="card rule-list">
          {other && <p className="muted small">Op Overig komt alles van {category.name} waar geen eigen post voor is{rules.length > 0 ? ', en wat deze regels vinden' : ''}.</p>}
          {rules.map((r) => (
            <div key={r.id} className="rule-row">
              <span>{describeRule(s, r)}{r.createdBy === 'app' && <small className="muted"> · door de app gemaakt</small>}</span>
              <button className="icon-button" aria-label="Regel verwijderen" disabled={s.busy > 0} onClick={() => removeRule(r.id)}><Icon name="x" size={16} /></button>
            </div>
          ))}
          {!other && rules.length === 0 && <p className="muted small">Nog geen regel: alleen betalingen die je zelf bij deze post zet, horen erbij.</p>}
          <button className="link" onClick={() => setLinking(true)}>+ Regel toevoegen</button>
        </div>
      </section>

      {other && <OtherContents s={s} post={post} category={category} income={income} />}

      <BudgetTable s={s} post={post} income={income} />

      <section>
        <h2 className="section-title">Betalingen {txns.length > 0 && <small className="muted">· {count(txns.length)}</small>}</h2>
        {txns.length === 0 ? (
          <div className="card"><p className="muted center">Er zijn nog geen betalingen bij deze post.</p></div>
        ) : (
          <div className="card">
            {txns.slice(0, limit).map((t) => (
              <button key={t.n} className="mini-row" onClick={() => showTxn(t.n)}>
                <span className="mini-date">{day(t.date)}</span>
                <span className="mini-text">{t.name}{t.detail && <small className="muted"> · {t.detail}</small>}</span>
                <span className="mini-src muted small">{sourceText[t.src]}</span>
                <span className={t.cents > 0 ? 'is-in' : ''}>{amount(t.cents)}</span>
              </button>
            ))}
            {txns.length > limit && <button className="button button-block" onClick={() => setLimit(limit + 100)}>Toon meer ({count(txns.length - limit)})</button>}
          </div>
        )}
      </section>

      {!other && (
        <div className="button-row button-row-start">
          <button className="button" onClick={() => setMerging(true)}>Samenvoegen…</button>
          {(!post.end || post.end > current) && post.type === 'R' && <button className="button" disabled={s.busy > 0} onClick={end}>Beëindigen</button>}
        </div>
      )}

      {editing && <PostEditor s={s} post={post} onClose={() => setEditing(false)} />}
      {merging && <MergeSheet s={s} post={post} payments={txns.length} onClose={() => setMerging(false)} />}
      {linking && <LinkSheet s={s} post={post} category={category} onClose={() => setLinking(false)} />}
    </div>
  )
}

/**
 * Wat er op Overig staat, per tegenpartij: hoeveel er de laatste twaalf maanden heen ging, hoe vaak,
 * en wat per keer. Zo zie je wat eenmalig was en wat terugkomt, en maak je van dat laatste meteen
 * een eigen post, of zet je het bij een post die er al is.
 */
function OtherContents({ s, post, category, income }: { s: State; post: Post; category: Category; income: boolean }) {
  const [open, setOpen] = useState<string | null>(null)
  const [making, setMaking] = useState<Holding | null>(null)
  const [attaching, setAttaching] = useState<Holding | null>(null)
  const since = lastMonths(today().slice(0, 7))[0]
  const list = useMemo(() => holdings(s, category.id, undefined, income)
    .map((h) => {
      const txns = h.txns.filter((t) => t.post === post.id)
      return { ...h, txns, total: txns.reduce((sum, t) => sum + t.cents, 0), last: txns[0]?.date ?? h.last }
    })
    .filter((h) => h.txns.some((t) => t.ym >= since))
    .map((h) => {
      const recent = h.txns.filter((t) => t.ym >= since)
      const year = recent.reduce((sum, t) => sum + (income ? t.cents : -t.cents), 0)
      return { h, year, months: new Set(recent.map((t) => t.ym)).size, stats: holdingStats(h, income) }
    })
    .sort((a, b) => b.year - a.year || a.h.name.localeCompare(b.h.name, 'nl')), [s.rev, post.id, category.id, income, since])
  const posts = postsOf(s, category.id).filter((p) => p.type !== 'O')
  const rhythm = (n: number, months: number) => (n <= 1 ? 'eenmalig' : months >= 11 ? 'elke maand' : `${n}× in 12 maanden`)
  const each = ({ count: n, min, max }: { count: number; min: number; max: number }) =>
    n === 0 ? '' : min === max || n === 1 ? `${euro(min)} per keer` : `${euro(min)} tot ${euro(max)} per keer`
  const total = list.reduce((sum, x) => sum + x.year, 0)

  return (
    <section>
      <h2 className="section-title">Wat er in Overig zit <small className="muted">· laatste 12 maanden, {euro(total)}</small></h2>
      {list.length === 0 ? (
        <div className="card"><p className="muted center">De laatste twaalf maanden stond hier niets.</p></div>
      ) : (
        <div className="card bulk-card contents">
          {list.map(({ h, year, months, stats }) => {
            const isOpen = open === h.key
            return (
              <div key={h.key} className={`contents-item${isOpen ? ' is-open' : ''}`}>
                <button className="bulk-row" onClick={() => setOpen(isOpen ? null : h.key)} aria-expanded={isOpen}>
                  <span className="bulk-name">
                    <span>{h.name}</span>
                    <span className="muted small">{rhythm(stats.count, months)} · {each(stats)}{stats.count > 1 ? ` · laatste ${day(h.last)}` : ` · ${day(h.last)}`}</span>
                  </span>
                  <span className="bulk-amount">{euro(year)}</span>
                  <span className="bulk-chevron"><Icon name="down" size={18} /></span>
                </button>
                {isOpen && (
                  <div className="review-more">
                    {h.txns.slice(0, 6).map((t) => (
                      <button key={t.n} className="mini-row" onClick={() => showTxn(t.n)}>
                        <span className="mini-date">{day(t.date)}</span>
                        <span className="mini-text">{t.detail || t.name}</span>
                        <span className={t.cents > 0 ? 'is-in' : ''}>{amount(t.cents)}</span>
                      </button>
                    ))}
                    {h.txns.length > 6 && <p className="why">De laatste 6 van {count(h.txns.length)} betalingen.</p>}
                    {category.kind !== 'EXCLUDED' && (
                      <div className="review-links">
                        <button className="button button-small" onClick={() => setMaking(h)}><Icon name="plus" size={16} /> Maak post</button>
                        {posts.length > 0 && <button className="button button-small" onClick={() => setAttaching(h)}>Bij post…</button>}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}
      {making && <NewPostSheet s={s} category={category} holding={making} onClose={() => setMaking(null)} />}
      {attaching && <AttachSheet s={s} category={category} holding={attaching} onClose={() => setAttaching(null)} />}
    </section>
  )
}

const draftOf = (p: Post): PostDraft => ({
  id: p.id, categoryId: p.categoryId, name: p.name, description: p.description, type: p.type, level: p.level, payment: p.payment,
  every: p.every, times: p.times, start: p.start, end: p.end, householdAmount: p.householdAmount,
})

/**
 * Per maand naast elkaar wat er werkelijk op deze post is betaald en wat elk budget reserveert. De
 * bedragen zijn meteen te wijzigen; met "Snel invullen" vul je een hele kolom in één keer.
 */
function BudgetTable({ s, post, income }: { s: State; post: Post; income: boolean }) {
  const budgets = s.budgets
  const years = pastYears(s)
  const [year, setYear] = useState(() => {
    const wanted = String((budgets.find((b) => b.active)?.year ?? Number(today().slice(0, 4))) - 1)
    return years.includes(wanted) ? wanted : years[0] ?? today().slice(0, 4)
  })
  const original = useMemo(() => new Map(budgets.map((b) => [b.id, lineOf(s, b, post.id)?.map(text) ?? null])), [s.rev, post.id])
  const [draft, setDraft] = useState(original)
  useEffect(() => setDraft(original), [original])
  const [fill, setFill] = useState<{ budget: number; how: string; amount: string; month: number }>({ budget: budgets.find((b) => b.active)?.id ?? 0, how: 'each', amount: '', month: 0 })
  const real = MONTHS.map((i) => {
    const ym = `${year}-${String(i + 1).padStart(2, '0')}`
    return active(s).filter((t) => t.post === post.id && t.ym === ym).reduce((sum, t) => sum + (income ? t.cents : -t.cents), 0)
  })
  const changed = budgets.filter((b) => JSON.stringify(draft.get(b.id)) !== JSON.stringify(original.get(b.id)))
  const set = (budgetId: number, values: string[] | null) => setDraft(new Map(draft).set(budgetId, values))
  const save = () => {
    const lines: LineChange[] = changed.map((b) => {
      const values = draft.get(b.id)
      return { budgetId: b.id, postId: post.id, months: values ? values.map((v) => centsOf(v) / 100) : null }
    })
    void saveLines(lines, plural(lines.length, 'budget opgeslagen.', 'budgetten opgeslagen.'))
  }
  const apply = () => {
    const cents = centsOf(fill.amount)
    const month = `${year}-${String(fill.month + 1).padStart(2, '0')}`
    let values: string[] | null
    if (fill.how === 'each') values = spread(cents, 1, '').map((v) => text(Math.round(v * 100)))
    else if (fill.how === 'from') values = MONTHS.map((i) => text(i >= fill.month ? cents : 0))
    else if (fill.how === 'once') values = MONTHS.map((i) => text(i === fill.month ? cents : 0))
    else if (fill.how === 'every3' || fill.how === 'every6' || fill.how === 'every12') values = spread(cents, Number(fill.how.slice(5)), month).map((v) => text(Math.round(v * 100)))
    else if (fill.how === 'real') values = real.map((v) => text(real.reduce((a, b) => a + b, 0) < 0 ? v : Math.max(0, v)))
    else if (fill.how === 'out') values = null
    else {
      const source = budgets.find((b) => `copy${b.id}` === fill.how)
      values = source ? draft.get(source.id) ?? null : null
    }
    set(fill.budget, values)
  }
  const needsAmount = ['each', 'from', 'once', 'every3', 'every6', 'every12'].includes(fill.how)
  const needsMonth = ['from', 'once', 'every3', 'every6', 'every12'].includes(fill.how)
  const sum = (values: string[] | null) => (values ?? []).reduce((total, v) => total + centsOf(v), 0)
  const style = { '--cols': 1 + budgets.length } as React.CSSProperties

  return (
    <section>
      <h2 className="section-title">In de budgetten</h2>
      <div className="card pt-wrap"><div className="ct pt" style={style}>
        <div className="ct-row ct-head">
          <span className="ct-name">Maand</span>
          <span className="ct-num c-spent">
            Werkelijk
            <small>
              <select className="ct-year" value={year} aria-label="Werkelijk in jaar" onChange={(event) => setYear(event.target.value)}>
                {years.map((y) => <option key={y} value={y}>{y}</option>)}
              </select>
            </small>
          </span>
          {budgets.map((b) => <span key={b.id} className="ct-num c-budget">{b.active && '★ '}{b.name}<small>{b.year}</small></span>)}
        </div>
        {MONTHS.map((i) => (
          <div key={i} className="ct-row">
            <span className="ct-name">{monthShort(`2000-${String(i + 1).padStart(2, '0')}`)}</span>
            <span className="ct-num c-spent">{real[i] === 0 ? <span className="ct-none">–</span> : euro(real[i])}</span>
            {budgets.map((b) => {
              const values = draft.get(b.id)
              if (!values) return <span key={b.id} className="ct-num c-budget">{i === 0 ? <span className="ct-none ct-out">niet in dit budget</span> : ''}</span>
              return (
                <span key={b.id} className="ct-num c-budget">
                  <input className="pt-input" value={values[i]} inputMode="decimal" aria-label={`${b.name}, ${monthName(`${b.year}-${String(i + 1).padStart(2, '0')}`)}`}
                    placeholder="0" onChange={(event) => set(b.id, values.map((v, j) => (j === i ? event.target.value : v)))} />
                </span>
              )
            })}
          </div>
        ))}
        <div className="ct-row ct-total">
          <span className="ct-name">Jaar</span>
          <span className="ct-num c-spent">{euro(real.reduce((a, b) => a + b, 0))}</span>
          {budgets.map((b) => {
            const values = draft.get(b.id)
            return (
              <span key={b.id} className="ct-num c-budget">
                {values ? euro(sum(values)) : <button className="link" onClick={() => set(b.id, MONTHS.map(() => ''))}>+ toevoegen</button>}
              </span>
            )
          })}
        </div>
      </div></div>

      <div className="card fill-card">
        <strong>Snel invullen</strong>
        <div className="fill-row">
          <select value={fill.budget} aria-label="Budget" onChange={(event) => setFill({ ...fill, budget: Number(event.target.value) })}>
            {budgets.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </select>
          <select value={fill.how} aria-label="Hoe" onChange={(event) => setFill({ ...fill, how: event.target.value })}>
            <option value="each">elke maand</option>
            <option value="from">elke maand vanaf</option>
            <option value="every3">elk kwartaal vanaf</option>
            <option value="every6">elk halfjaar vanaf</option>
            <option value="every12">één keer per jaar in</option>
            <option value="once">alleen in</option>
            <option value="real">werkelijk {year} overnemen</option>
            {budgets.filter((b) => b.id !== fill.budget).map((b) => <option key={b.id} value={`copy${b.id}`}>kopieer uit {b.name}</option>)}
            <option value="out">uit dit budget halen</option>
          </select>
          {needsMonth && (
            <select value={fill.month} aria-label="Maand" onChange={(event) => setFill({ ...fill, month: Number(event.target.value) })}>
              {MONTHS.map((i) => <option key={i} value={i}>{monthName(`2000-${String(i + 1).padStart(2, '0')}`, false)}</option>)}
            </select>
          )}
          {needsAmount && <input className="fill-amount" value={fill.amount} inputMode="decimal" placeholder="€ 0,00" aria-label="Bedrag" onChange={(event) => setFill({ ...fill, amount: event.target.value })} />}
          <button className="button button-small" disabled={needsAmount && centsOf(fill.amount) === 0} onClick={apply}>Invullen</button>
        </div>
      </div>

      {changed.length > 0 && (
        <div className="save-bar">
          <span>{plural(changed.length, 'budget gewijzigd', 'budgetten gewijzigd')}</span>
          <button className="button" onClick={() => setDraft(original)}>Terugzetten</button>
          <button className="button button-primary" disabled={s.busy > 0} onClick={save}>Opslaan</button>
        </div>
      )}
    </section>
  )
}

/** Naam, soort, ritme, periode, niveau, betaalwijze, categorie en wat een gemiddeld gezin kwijt is. */
function PostEditor({ s, post, onClose }: { s: State; post: Post; onClose: () => void }) {
  const [d, setD] = useState(draftOf(post))
  const [household, setHousehold] = useState(post.householdAmount === null ? '' : text(Math.round(post.householdAmount * 100)))
  const other = post.type === 'O'
  const save = async () => {
    const amountValue = household.trim() ? parseEuro(household) : null
    const draft = { ...d, householdAmount: amountValue, end: d.type === 'E' ? d.start : d.end }
    if ((await savePost(draft, {}, 'Post opgeslagen.')) !== null) onClose()
  }
  return (
    <Sheet title={other ? 'Overig' : post.name} onClose={onClose}>
      {!other && (
        <label className="field">
          Naam
          <input value={d.name} maxLength={80} onChange={(event) => setD({ ...d, name: event.target.value })} />
        </label>
      )}
      <label className="field">
        Omschrijving
        <textarea value={d.description} maxLength={300} rows={2} onChange={(event) => setD({ ...d, description: event.target.value })} />
      </label>
      {!other && (
        <>
          <div className="segmented" role="group" aria-label="Soort post">
            <button className={d.type === 'R' ? 'is-active' : ''} aria-pressed={d.type === 'R'} onClick={() => setD({ ...d, type: 'R' })}>Komt terug</button>
            <button className={d.type === 'E' ? 'is-active' : ''} aria-pressed={d.type === 'E'} onClick={() => setD({ ...d, type: 'E', every: 1, times: 0 })}>Eenmalig</button>
          </div>
          <div className="field-row">
            {d.type === 'R' && (
              <label className="field">
                Hoe vaak
                <select value={d.times > 0 ? 'x' : d.every} onChange={(event) => {
                  const v = event.target.value
                  setD(v === 'x' ? { ...d, every: 0, times: d.times || 10 } : { ...d, every: Number(v), times: 0 })
                }}>
                  <option value={1}>elke maand</option>
                  <option value={3}>elk kwartaal</option>
                  <option value={6}>elk halfjaar</option>
                  <option value={12}>elk jaar</option>
                  <option value="x">… keer per jaar</option>
                  <option value={0}>wisselend</option>
                </select>
              </label>
            )}
            {d.type === 'R' && d.times > 0 && (
              <label className="field">
                Keer per jaar
                <input type="number" min={1} max={52} value={d.times} onChange={(event) => setD({ ...d, times: Math.max(1, Math.min(52, Number(event.target.value) || 1)) })} />
              </label>
            )}
            <label className="field">
              {d.type === 'E' ? 'In de maand' : 'Vanaf'}
              <input type="month" value={d.start} onChange={(event) => setD({ ...d, start: event.target.value })} />
            </label>
            {d.type === 'R' && (
              <label className="field">
                Tot en met
                <input type="month" value={d.end} onChange={(event) => setD({ ...d, end: event.target.value })} />
              </label>
            )}
          </div>
          <label className="field">
            Categorie
            <select value={d.categoryId} onChange={(event) => setD({ ...d, categoryId: Number(event.target.value) })}>
              {s.categories.map((c) => <option key={c.id} value={c.id}>{c.icon} {c.name}</option>)}
            </select>
          </label>
          <label className="field">
            Betaalwijze
            <select value={d.payment} onChange={(event) => setD({ ...d, payment: event.target.value as Post['payment'] })}>
              <option value="">–</option>
              <option value="AUTO">automatische afschrijving</option>
              <option value="MANUAL">zelf betalen</option>
            </select>
          </label>
        </>
      )}
      <div className="field-row">
        <label className="field">
          Niveau
          <select value={d.level} onChange={(event) => setD({ ...d, level: event.target.value as Level })}>
            <option value="">–</option>
            {LEVELS.map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}
          </select>
        </label>
        <label className="field">
          Gemiddeld gezin, per maand
          <input value={household} inputMode="decimal" placeholder="€ 0,00" onChange={(event) => setHousehold(event.target.value)} />
        </label>
      </div>
      <div className="button-row">
        <button className="button" onClick={onClose}>Annuleren</button>
        <button className="button button-primary" disabled={(!other && !d.name.trim()) || s.busy > 0} onClick={save}>Opslaan</button>
      </div>
    </Sheet>
  )
}

/** Samenvoegen met een andere post: regels, eigen keuzes en betalingen gaan mee, de post zelf verdwijnt. */
function MergeSheet({ s, post, payments, onClose }: { s: State; post: Post; payments: number; onClose: () => void }) {
  const others = postsOf(s, post.categoryId).filter((p) => p.id !== post.id)
  const [into, setInto] = useState(others.find((p) => p.type === 'O')?.id ?? others[0]?.id ?? 0)
  const target = others.find((p) => p.id === into)
  const merge = async () => {
    if (!target) return
    if (await deletePost(post, target)) {
      onClose()
      go(`#/post/${target.id}`, true)
    }
  }
  return (
    <Sheet title={`${post.name} samenvoegen`} onClose={onClose}>
      <p className="sheet-sub">
        De regels en {plural(payments, 'betaling', 'betalingen')} van {post.name} gaan naar de post die je kiest. {post.name} verdwijnt, ook uit de budgetten.
        Direct daarna kun je het nog ongedaan maken.
      </p>
      <label className="field">
        Samenvoegen met
        <select value={into} onChange={(event) => setInto(Number(event.target.value))}>
          {others.map((p) => <option key={p.id} value={p.id}>{p.type === 'O' ? 'Overig' : p.name}</option>)}
        </select>
      </label>
      <div className="button-row">
        <button className="button" onClick={onClose}>Annuleren</button>
        <button className="button button-primary" disabled={!target || s.busy > 0} onClick={merge}>Samenvoegen</button>
      </div>
    </Sheet>
  )
}

/**
 * Een regel voor deze post: kies een tegenpartij uit de categorie (wat nu op Overig of een andere post
 * staat), eventueel met een woord uit de omschrijving als die tegenpartij meer soorten betalingen heeft.
 */
function LinkSheet({ s, post, category, onClose }: { s: State; post: Post; category: Category; onClose: () => void }) {
  const [query, setQuery] = useState('')
  const [chosen, setChosen] = useState<string | null>(null)
  const [contains, setContains] = useState('')
  const income = category.kind === 'INCOME'
  const list = holdings(s, category.id, undefined, income).filter((h) => h.txns.some((t) => t.post !== post.id))
  const needle = query.trim().toLowerCase()
  const shown = (needle ? list.filter((h) => h.name.toLowerCase().includes(needle)) : list).slice(0, 40)
  const holding = list.find((h) => h.key === chosen)
  const link = async () => {
    if (!holding) return
    if (contains.trim()) {
      if (await saveRule({ categoryId: category.id, postId: post.id, merchantKey: holding.key, contains: contains.trim(), direction: '', amountMin: null, amountMax: null },
        `Betalingen van ${holding.name} met “${contains.trim()}” gaan naar ${post.name}.`)) onClose()
      return
    }
    const p = planMove(s, holding.key, category.id, category.id, { to: post.id })
    if (await assign(p.items, p.rules, `${holding.name} → ${post.type === 'O' ? 'Overig' : post.name}.`, [], p.moves)) onClose()
  }
  return (
    <Sheet title={`Regel voor ${post.type === 'O' ? 'Overig' : post.name}`} onClose={onClose}>
      {!holding ? (
        <>
          <p className="sheet-sub">Kies de tegenpartij. Zijn betalingen in {category.name} gaan naar deze post, ook de volgende keer.</p>
          <div className="search">
            <Icon name="search" size={18} />
            <input value={query} autoFocus onChange={(event) => setQuery(event.target.value)} placeholder="Zoek een tegenpartij" aria-label="Zoek een tegenpartij" />
          </div>
          <div className="card pick-list">
            {shown.map((h) => (
              <button key={h.key} className="mini-row" onClick={() => setChosen(h.key)}>
                <span className="mini-text">{h.name}<small className="muted"> · {count(h.txns.length)}×</small></span>
                <span>{euro(Math.abs(h.total))}</span>
              </button>
            ))}
            {shown.length === 0 && <p className="muted center">Niets gevonden.</p>}
          </div>
        </>
      ) : (
        <>
          <p className="sheet-sub">{holding.name}: {plural(holding.txns.length, 'betaling', 'betalingen')} in {category.name}.</p>
          <label className="field">
            Alleen als de omschrijving dit bevat (mag leeg)
            <input value={contains} maxLength={120} onChange={(event) => setContains(event.target.value)} placeholder="bijvoorbeeld een polisnummer of kenteken" />
          </label>
          <div className="button-row">
            <button className="button" onClick={() => setChosen(null)}>Andere tegenpartij</button>
            <button className="button button-primary" disabled={s.busy > 0} onClick={link}>Toevoegen</button>
          </div>
        </>
      )}
    </Sheet>
  )
}

