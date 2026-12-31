import { Fragment, useEffect, useMemo, useState } from 'react'
import { api } from '../api'
import { categoryMap, lineOf, saveLines, setSaving, showToast, type Budget, type Post, type State } from '../store'
import { spread } from '../fill'
import { euro, parseSignedEuro } from '../format'
import { Amount } from './BudgetFill'
import { setLook, useLook } from '../outlook'
import { Icon } from '../ui'
import { savedPerYear } from './Choices'
import { lastYearOf } from './Saving'
import { budgetForRow, points, SHORT, type Comparison } from './Analysis'

export interface PlanItem {
  postIds: number[]
  label: string
  nowPerMonth: number
  reasonablePerMonth: number
  extremePerMonth: number
  reasonableText: string
  extremeText: string
  effort: 'laag' | 'midden' | 'hoog'
  keep: boolean
}
interface PlanExtra { postId: number; label: string; text: string; savingPerMonth: number }
interface PlanContent { summary: string; items: PlanItem[]; extra: PlanExtra[] }
interface PlanAnalysis { id: number; status: 'RUNNING' | 'DONE' | 'FAILED'; requestedAt: string; finishedAt: string | null; error: string | null; content: PlanContent | null }
interface PlanNumbers { budget: string | null; incomePerMonth: number; expensesPerMonth: number; deficitPerMonth: number }
export interface PlanOverview { configured: boolean; sample: boolean; analyses: PlanAnalysis[]; plan: PlanNumbers | null }

/** Eén regel van het plan: één post of een bundel posten, met de bedragen per maand in centen. */
export interface PlanRow {
  key: string
  label: string
  posts: Post[]
  now: number
  reasonable: number | null
  extreme: number | null
  item: PlanItem | null
}

const cents = (euros: number) => Math.round(euros * 100)
const dateText = (iso: string) => new Date(iso).toLocaleString('nl-NL', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })

/** Haalt het plan op, en blijft kijken zolang er een loopt. */
export function usePlan(): [PlanOverview | null, (o: PlanOverview) => void, string] {
  const [data, setData] = useState<PlanOverview | null>(null)
  const [error, setError] = useState('')
  const running = data?.analyses[0]?.status === 'RUNNING'
  useEffect(() => {
    let stop = false
    const load = () => api<PlanOverview>('/analysis/-1').then((o) => { if (!stop) { setData(o); setError('') } }, (e: Error) => !stop && setError(e.message))
    load()
    const timer = running ? window.setInterval(load, 5000) : undefined
    return () => { stop = true; if (timer) window.clearInterval(timer) }
  }, [running])
  return [data, setData, error]
}

/** De regels van het plan: wat de AI voorstelde voor de posten op de lijst, en posten die er later bij kwamen. */
export function planRows(s: State, plan: PlanOverview | null): PlanRow[] {
  const marked = s.posts.filter((p) => p.saveCheck)
  const byId = new Map(marked.map((p) => [p.id, p]))
  const real = lastYearOf(s, categoryMap(s), marked)
  const latest = plan?.analyses.find((a) => a.status === 'DONE')?.content
  const rows: PlanRow[] = []
  const covered = new Set<number>()
  const make = (key: string, label: string, posts: Post[], item: PlanItem | null): PlanRow => {
    const now = Math.round(posts.reduce((a, p) => a + (real.get(p.id) ?? 0), 0) / 12)
    const keep = item?.keep ?? false
    return {
      key, label, posts, now, item,
      reasonable: item ? (keep ? now : cents(item.reasonablePerMonth)) : null,
      extreme: item ? (keep ? now : cents(item.extremePerMonth)) : null,
    }
  }
  for (const item of latest?.items ?? []) {
    const posts = item.postIds.map((id) => byId.get(id)).filter((p): p is Post => !!p && !covered.has(p.id))
    if (posts.length === 0) continue
    posts.forEach((p) => covered.add(p.id))
    rows.push(make(item.postIds.join('-'), item.label, posts, item))
  }
  for (const p of marked) if (!covered.has(p.id)) rows.push(make(String(p.id), p.type === 'O' ? 'Overig' : p.name, [p], null))
  return rows
}

/** De vier getallen bovenaan: tekort, wat redelijk en uiterst opleveren, en wat al gedaan is. Centen per maand. */
export function planTotals(s: State, plan: PlanOverview | null, rows: PlanRow[]) {
  const now = rows.reduce((a, r) => a + r.now, 0)
  const withPlan = rows.filter((r) => r.reasonable !== null)
  const base = withPlan.reduce((a, r) => a + r.now, 0)
  return {
    deficit: plan?.plan ? cents(plan.plan.deficitPerMonth) : null,
    now,
    reasonable: base - withPlan.reduce((a, r) => a + (r.reasonable ?? 0), 0),
    extreme: base - withPlan.reduce((a, r) => a + (r.extreme ?? 0), 0),
    done: Math.round(s.choices.reduce((a, c) => a + savedPerYear(c), 0) / 12),
  }
}

/**
 * Het bezuinigingsplan op de pagina Bezuinigen: bovenaan het tekort volgens het actieve budget en wat
 * het plan oplevert, dan het advies van de AI, en per post (of bundel) wat het nu kost, wat redelijk is
 * en wat in het uiterste geval kan. Per post leg je uit waarvoor je hem gebruikt.
 */
export function SavingsPlan({ s }: { s: State }) {
  const look = useLook()
  const [plan, setPlan, error] = usePlan()
  const [starting, setStarting] = useState(false)
  const rows = useMemo(() => planRows(s, plan), [s.rev, plan])
  const totals = planTotals(s, plan, rows)
  const latest = plan?.analyses[0]
  const done = plan?.analyses.find((a) => a.status === 'DONE')
  const running = latest?.status === 'RUNNING'
  const factor = look.per === 'Y' ? 12 : 1
  const per = look.per === 'Y' ? 'per jaar' : 'per maand'
  const money = (c: number | null) => (c === null ? '–' : euro(c * factor))
  const budgets = [...s.budgets].sort((a, b) => Number(a.active) - Number(b.active))
  const cols = [...s.budgets].sort((a, b) => Number(b.active) - Number(a.active))
  const [open, setOpen] = useState<Set<string>>(new Set())
  const toggle = (key: string) => setOpen((o) => { const n = new Set(o); if (n.has(key)) n.delete(key); else n.add(key); return n })
  const real = useMemo(() => lastYearOf(s, categoryMap(s), s.posts.filter((p) => p.saveCheck)), [s.rev])
  const nowOf = (p: Post) => Math.round((real.get(p.id) ?? 0) / 12)
  // Wat een budget voor deze posten reserveert, per maand in centen.
  const budgetOf = (b: Budget, posts: Post[]) => Math.round(posts.reduce((a, p) => a + (lineOf(s, b, p.id) ?? []).reduce((x, v) => x + v, 0), 0) / 12)
  const [target, setTarget] = useState<number | ''>(budgets.find((b) => !b.active)?.id ?? budgets[0]?.id ?? '')

  const start = async () => {
    setStarting(true)
    try {
      await api('/analysis/-1/run', {})
      setPlan(await api<PlanOverview>('/analysis/-1'))
    } catch (e) {
      showToast((e as Error).message, { error: true })
    } finally {
      setStarting(false)
    }
  }
  const apply = (level: 'reasonable' | 'extreme') => {
    const budget = s.budgets.find((b) => b.id === target)
    if (!budget) return
    const lines = rows.flatMap((r) => applyRow(s, budget, r, level))
    if (lines.length === 0) return showToast('Er is nog geen plan om in te zetten.', { error: true })
    void saveLines(lines, `${level === 'reasonable' ? 'Redelijk' : 'Uiterst'} plan staat in ${budget.name} (${lines.length} posten).`)
  }

  return (
    <section className="plan">
      <div className="plan-tools">
        <div className="segmented" role="group" aria-label="Per maand of per jaar">
          <button className={look.per === 'M' ? 'is-active' : ''} aria-pressed={look.per === 'M'} onClick={() => setLook({ per: 'M' })}>per maand</button>
          <button className={look.per === 'Y' ? 'is-active' : ''} aria-pressed={look.per === 'Y'} onClick={() => setLook({ per: 'Y' })}>per jaar</button>
        </div>
        <button className="button" onClick={() => window.print()}><Icon name="print" size={16} /> Rapport printen</button>
      </div>

      <div className="plan-tiles">
        <div className="plan-tile">
          <span>Tekort {per}</span>
          <b>{totals.deficit === null ? '–' : totals.deficit > 0 ? euro(totals.deficit * factor) : `${euro(-totals.deficit * factor)} over`}</b>
          <small>{plan?.plan?.budget ? `uitgaven in ★ ${plan.plan.budget} min netto inkomen` : 'geen actief budget'}</small>
        </div>
        <div className="plan-tile">
          <span>Redelijk plan</span>
          <b className="is-good">{done ? `− ${euro(totals.reasonable * factor)}` : '–'}</b>
          <small>{done && totals.deficit && totals.deficit > 0 ? `${Math.round((totals.reasonable / totals.deficit) * 100)}% van het tekort` : 'na Plan maken'}</small>
        </div>
        <div className="plan-tile">
          <span>Uiterste plan</span>
          <b className="is-good">{done ? `− ${euro(totals.extreme * factor)}` : '–'}</b>
          <small>{done && totals.deficit && totals.deficit > 0 ? `${Math.round((totals.extreme / totals.deficit) * 100)}% van het tekort` : 'na Plan maken'}</small>
        </div>
        <div className="plan-tile">
          <span>Al gedaan</span>
          <b>{totals.done > 0 ? `− ${euro(totals.done * factor)}` : '–'}</b>
          <small>uit het logboek</small>
        </div>
      </div>

      <div className="card plan-ai">
        <div className="plan-ai-head">
          <span className="menu-icon"><Icon name="sparkle" /></span>
          <div className="row-main">
            <b>{done ? `AI-plan van ${dateText(done.requestedAt)}` : 'Nog geen AI-plan'}</b>
            {running && <small className="muted">Bezig met een nieuw plan… dit duurt een paar minuten. Je krijgt een melding.</small>}
            {latest?.status === 'FAILED' && <small className="muted">Het laatste plan is mislukt: {latest.error}</small>}
            {error && <small className="muted">{error}</small>}
          </div>
          <button className="button button-primary" disabled={running || starting || rows.length === 0 || plan?.configured === false} onClick={start}>
            {running ? 'Bezig…' : done ? 'Nieuw plan maken' : 'Plan maken'}
          </button>
        </div>
        {done?.content?.summary
          ? <p className="plan-summary">{done.content.summary}</p>
          : <p className="muted small">De AI kijkt naar alle posten op de lijst, met wat jullie ervoor gebruiken, naar jullie andere uitgaven, het tekort en het logboek. Per post krijg je wat redelijk is en wat in het uiterste geval kan.</p>}
      </div>

      {rows.length > 0 && (
        <div className="card plan-card">
          <div className="plan-scroll">
          <table className="plan-table">
            <thead>
              <tr>
                <th>Post</th>
                <th className="num">Nu<small>{per}</small></th>
                <th className="num">Redelijk</th>
                <th className="num plan-wide">Uiterst</th>
                {cols.map((b) => <th key={b.id} className={`num plan-budget${b.active ? '' : ' plan-wide'}`} title={b.name}>{b.active ? '★ ' : ''}{b.name}</th>)}
              </tr>
            </thead>
            {rows.map((r) => {
              const isOpen = open.has(r.key)
              const bundle = r.posts.length > 1
              return (
                <tbody key={r.key} className={`${r.item?.keep ? 'is-keep' : ''}${isOpen ? ' is-open' : ''}`}>
                  <tr className="plan-row">
                    <td>
                      <button className="plan-toggle" aria-expanded={isOpen} onClick={() => toggle(r.key)}>
                        <Icon name={isOpen ? 'down' : 'right'} size={14} />
                        <b>{r.label}</b>
                        {r.item && <span className={`an-tag plan-effort is-${r.item.effort}`}>{r.item.effort}</span>}
                        {r.item?.keep && <span className="an-tag">houden</span>}
                      </button>
                    </td>
                    <td className="num">{money(r.now)}</td>
                    <td className="num">{money(r.reasonable)}</td>
                    <td className="num plan-wide">{money(r.extreme)}</td>
                    {cols.map((b) => <td key={b.id} className={`num plan-budget${b.active ? '' : ' plan-wide'}`}>{money(budgetOf(b, r.posts))}</td>)}
                  </tr>
                  {bundle && r.posts.map((p) => (
                    <tr key={p.id} className="plan-subrow">
                      <td><span className="plan-sub">{p.name}</span></td>
                      <td className="num">{money(nowOf(p))}</td>
                      <td className="num" />
                      <td className="num plan-wide" />
                      {cols.map((b) => <td key={b.id} className={`num plan-budget${b.active ? '' : ' plan-wide'}`}>{money(budgetOf(b, [p]))}</td>)}
                    </tr>
                  ))}
                  {isOpen && (
                    <tr className="plan-detail">
                      <td colSpan={4 + cols.length}>
                        {r.item && !r.item.keep && (
                          <ul className="plan-advice">
                            <li><b>Redelijk ({money(r.reasonable)}):</b> {r.item.reasonableText}</li>
                            <li><b>Uiterst ({money(r.extreme)}):</b> {r.item.extremeText}</li>
                          </ul>
                        )}
                        {r.posts.map((p) => <PostEdit key={p.id} s={s} post={p} budgets={cols} factor={factor} per={per} />)}
                      </td>
                    </tr>
                  )}
                </tbody>
              )
            })}
            <tfoot>
              <tr>
                <td>Samen</td>
                <td className="num">{money(totals.now)}</td>
                <td className="num is-good">{done ? money(totals.now - totals.reasonable) : '–'}</td>
                <td className="num is-good plan-wide">{done ? money(totals.now - totals.extreme) : '–'}</td>
                {cols.map((b) => <td key={b.id} className={`num plan-budget${b.active ? '' : ' plan-wide'}`}>{money(budgetOf(b, rows.flatMap((r) => r.posts)))}</td>)}
              </tr>
            </tfoot>
          </table>
          </div>
          {done && budgets.length > 0 && (
            <div className="plan-apply">
              <label>Zet in
                <select value={target} onChange={(e) => setTarget(Number(e.target.value))}>
                  {budgets.map((b) => <option key={b.id} value={b.id}>{b.active ? '★ ' : ''}{b.name}</option>)}
                </select>
              </label>
              <button className="button" disabled={s.busy > 0} onClick={() => apply('reasonable')}>Redelijke bedragen</button>
              <button className="button" disabled={s.busy > 0} onClick={() => apply('extreme')}>Uiterste bedragen</button>
              <span className="muted small">Alleen de posten op de lijst; ongedaan maken kan.</span>
            </div>
          )}
        </div>
      )}

      {(done?.content?.extra.length ?? 0) > 0 && (
        <div className="card plan-extra">
          <h3>Ook de moeite waard</h3>
          {done!.content!.extra.map((x) => {
            const post = s.posts.find((p) => p.id === x.postId)
            return (
              <div key={x.postId} className="plan-extra-row">
                <div className="row-main">
                  <b>{x.label}</b> <span className="is-good">− {euro(cents(x.savingPerMonth) * factor)} {per}</span>
                  <p className="muted small">{x.text}</p>
                </div>
                {post && !post.saveCheck && <button className="button button-small" disabled={s.busy > 0} onClick={() => setSaving(post, true, '')}><Icon name="scissors" size={14} /> Op de lijst</button>}
              </div>
            )
          })}
        </div>
      )}
    </section>
  )
}

/** De nieuwe budgetregels als een plan wordt ingezet: het bedrag van een bundel verdeeld naar wat elke post nu kost. */
function applyRow(s: State, budget: Budget, row: PlanRow, level: 'reasonable' | 'extreme') {
  const value = level === 'reasonable' ? row.reasonable : row.extreme
  if (value === null || row.item?.keep) return []
  const real = lastYearOf(s, categoryMap(s), row.posts)
  const total = row.posts.reduce((a, p) => a + Math.max(0, real.get(p.id) ?? 0), 0)
  return row.posts.map((p) => {
    const part = total > 0 ? Math.max(0, real.get(p.id) ?? 0) / total : 1 / row.posts.length
    const year = Math.round(value * 12 * part) / 100
    return { budgetId: budget.id, postId: p.id, months: spread(lineOf(s, budget, p.id), year) }
  })
}

/** Opengeklapt per post: waarvoor jullie hem gebruiken (voor de AI) en de bedragen in elk budget. */
function PostEdit({ s, post, budgets, factor, per }: { s: State; post: Post; budgets: Budget[]; factor: number; per: string }) {
  const [note, setNote] = useState(post.saveNote)
  useEffect(() => setNote(post.saveNote), [post.saveNote])
  const yearOf = (b: Budget) => (lineOf(s, b, post.id) ?? []).reduce((a, v) => a + v, 0)
  const change = (b: Budget, text: string) => {
    const euros = parseSignedEuro(text)
    if (euros === null) return
    const year = factor === 1 ? euros * 12 : euros
    void saveLines([{ budgetId: b.id, postId: post.id, months: spread(lineOf(s, b, post.id), year) }],
      `${post.name} in ${b.name}: ${euro(Math.round(euros * 100))} ${per}.`)
  }
  return (
    <div className="plan-edit">
      <div className="plan-edit-head">
        <a href={`#/post/${post.id}`}><b>{post.name}</b></a>
        <button className="link" disabled={s.busy > 0} onClick={() => setSaving(post, false, post.saveNote)}>Van de lijst</button>
      </div>
      <input className="sv-note" value={note} maxLength={300} placeholder="Waarvoor gebruiken jullie het?" aria-label={`Waarvoor ${post.name}`}
        onChange={(e) => setNote(e.target.value)}
        onBlur={() => note.trim() !== post.saveNote && setSaving(post, true, note, 'Uitleg bewaard.')}
        onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur() }} />
      <div className="plan-edit-budgets">
        {budgets.map((b) => {
          const v = yearOf(b) / (factor === 1 ? 12 : 1)
          return (
            <label key={b.id}>
              <span>{b.active ? '★ ' : ''}{b.name} <small>{per}</small></span>
              <Amount className="sv-amount" value={v ? String(Math.round(v / 100)) : ''} placeholder="–"
                label={`${post.name} in ${b.name}, ${per}`} onCommit={(text) => change(b, text)} />
            </label>
          )
        })}
      </div>
    </div>
  )
}

/** Korte kop voor een budget: beginletters (of de eerste twee letters van één woord) plus de laatste twee cijfers van een jaartal. */
function shortName(name: string, taken: Set<string>): string {
  const words = name.split(/\s+/).filter((w) => !/\d/.test(w))
  const year = name.match(/\d{2}(\d{2})/)?.[1] ?? ''
  const letters = words.length === 1 ? words[0].slice(0, 2) : words.map((w) => w[0].toUpperCase()).join('')
  let base = (letters.charAt(0).toUpperCase() + letters.slice(1)) + year
  for (let n = 3; taken.has(base) && words[0] && n <= words[0].length; n++) base = words[0].slice(0, n) + year
  taken.add(base)
  return base
}

const GROUP_SHORT: Record<string, string> = { minimum: 'Min', modaal: 'Mod', dubbelModaal: '2×M', zoalsJullie: 'Jul', hoger: 'Hog' }

/** De vergelijking met andere huishoudens op papier: smal, alle budgetten naast elkaar, alleen getallen. */
function PrintCompare({ s, comparison }: { s: State; comparison: Comparison }) {
  const groups = comparison.groups ?? []
  const us = groups.findIndex((g) => g.key === 'zoalsJullie')
  const budgets = [...s.budgets].sort((a, b) => Number(b.active) - Number(a.active))
  const taken = new Set<string>()
  const short = budgets.map((b) => shortName(b.name, taken))
  const n = (euros: number | null) => (euros === null ? '–' : Math.round(euros).toLocaleString('nl-NL'))
  const kinds = new Map(s.categories.map((c) => [c.id, c.kind]))
  const scope = s.posts.filter((p) => !['INCOME', 'EXCLUDED'].includes(kinds.get(p.categoryId) ?? 'EXCLUDED'))
  const scopeOf = (b: Budget) => scope.reduce((a, p) => a + (lineOf(s, b, p.id) ?? []).reduce((x, v) => x + v, 0), 0) / 1200
  const rowsOf = (b: Budget) => comparison.rows.reduce((a, r) => a + (budgetForRow(s, b, r, null) ?? 0), 0)
  const sumGroup = (j: number) => comparison.rows.reduce((a, r) => a + (r.values?.[j] ?? 0), 0)
  return (
    <>
      <h2 className="pr-compare-title">Vergeleken met andere huishoudens</h2>
      <p className="pr-about pr-key">
        Bedragen in euro per maand. De eerste vijf kolommen zijn schattingen van wat een huishouden zoals jullie
        ({comparison.group}) uitgeeft bij een ander netto inkomen:{' '}
        {groups.map((g, j) => <span key={g.key}><b>{GROUP_SHORT[g.key] ?? g.label}</b> = {SHORT[g.key] ?? g.label} (€ {Math.round(g.netIncomePerYear / 1000)}k per jaar){j < groups.length - 1 ? ', ' : '. '}</span>)}
        Daarna de budgetten: {budgets.map((b, j) => <span key={b.id}><b>{short[j]}</b> = {b.active ? '★ ' : ''}{b.name}{j < budgets.length - 1 ? ', ' : '. '}</span>)}
        Onderstreept = ruim boven {SHORT.zoalsJullie.toLowerCase()}.
      </p>
      <table className="pr-table pr-cmp">
        <thead>
          <tr>
            <th>Per maand</th>
            {groups.map((g, j) => <th key={g.key} className={`num${j === us ? ' is-us' : ''}`}>{GROUP_SHORT[g.key] ?? g.label}</th>)}
            {budgets.map((b, j) => <th key={b.id} className="num pr-cmp-b">{short[j]}</th>)}
          </tr>
        </thead>
        <tbody>
          {comparison.rows.map((r, i) => {
            const typical = r.values?.[us] ?? r.typical
            return (
              <tr key={i}>
                <td>{r.label}</td>
                {groups.map((g, j) => <td key={g.key} className={`num${j === us ? ' is-us' : ''}`}>{n(r.values?.[j] ?? null)}</td>)}
                {budgets.map((b) => {
                  const v = budgetForRow(s, b, r, null)
                  return <td key={b.id} className={`num pr-cmp-b${v !== null && v > typical * 1.1 ? ' is-high' : ''}`}>{n(v)}</td>
                })}
              </tr>
            )
          })}
          <tr className="pr-cmp-rest">
            <td>Overige uitgaven</td>
            {groups.map((g, j) => <td key={g.key} className={`num${j === us ? ' is-us' : ''}`}>–</td>)}
            {budgets.map((b) => <td key={b.id} className="num pr-cmp-b">{n(scopeOf(b) - rowsOf(b))}</td>)}
          </tr>
          <tr className="pr-cmp-total">
            <td>Samen</td>
            {groups.map((g, j) => <td key={g.key} className={`num${j === us ? ' is-us' : ''}`}>{n(sumGroup(j))}</td>)}
            {budgets.map((b) => <td key={b.id} className="num pr-cmp-b">{n(scopeOf(b))}</td>)}
          </tr>
        </tbody>
      </table>
      {comparison.text && <ul className="pr-list pr-advice">{points(comparison.text).map((t, k) => <li key={k}>{t}</li>)}</ul>}
      {comparison.lowIncomeText && (
        <div className="pr-low">
          <b>Hoe komt een huishouden met minder inkomen rond?</b>
          <ul className="pr-list pr-advice">{points(comparison.lowIncomeText).map((t, k) => <li key={k}>{t}</li>)}</ul>
        </div>
      )}
    </>
  )
}

/** Een lap tekst als losse zinnen, om als punten te tonen. */
function sentences(text: string): string[] {
  return text.split(/(?<=[.!?])\s+(?=[A-Z0-9€"(])/).map((t) => t.trim()).filter(Boolean)
}

/** Het rapport op papier: alleen te zien in het printvenster. */
export function SavingsReport({ s }: { s: State }) {
  const [plan] = usePlan()
  // De vergelijking met andere huishoudens uit de laatste totaalanalyse, als eerste pagina.
  const [comparison, setComparison] = useState<{ comparison: Comparison; when: string } | null>(null)
  useEffect(() => {
    api<{ analyses: { status: string; requestedAt: string; content: { comparison?: Comparison | null } | null }[] }>('/analysis/0').then((o) => {
      const found = o.analyses.find((a) => a.status === 'DONE' && (a.content?.comparison?.rows.length ?? 0) > 0)
      setComparison(found ? { comparison: found.content!.comparison!, when: found.requestedAt } : null)
    }, () => setComparison(null))
  }, [])
  const rows = useMemo(() => planRows(s, plan), [s.rev, plan])
  const totals = planTotals(s, plan, rows)
  const done = plan?.analyses.find((a) => a.status === 'DONE')
  const m = (c: number | null) => (c === null ? '–' : euro(c))
  const cols = [...s.budgets].sort((a, b) => Number(b.active) - Number(a.active))
  const real = useMemo(() => lastYearOf(s, categoryMap(s), s.posts.filter((p) => p.saveCheck)), [s.rev])
  const budgetOf = (b: Budget, posts: Post[]) => Math.round(posts.reduce((a, p) => a + (lineOf(s, b, p.id) ?? []).reduce((x, v) => x + v, 0), 0) / 12)
  // De regels per categorie (van de eerste post), in de volgorde van de categorieën.
  const catName = new Map(s.categories.map((c) => [c.id, c.name]))
  const order = new Map(s.categories.map((c, i) => [c.id, i]))
  const groups = [...rows.reduce((map, r) => {
    const id = r.posts[0]?.categoryId ?? 0
    map.set(id, [...(map.get(id) ?? []), r])
    return map
  }, new Map<number, PlanRow[]>())].sort((a, b) => (order.get(a[0]) ?? 0) - (order.get(b[0]) ?? 0))
    .map(([id, list]) => ({ name: catName.get(id) ?? 'Overig', rows: list }))
  // Budget 2027 (het actieve budget) is de basis: links, en alle besparingen zijn ten opzichte daarvan.
  const base = cols.find((b) => b.active) ?? cols[0]
  const others = cols.filter((b) => b !== base)
  const diff = (d: number) => (d > 0 ? `− ${euro(d)}` : d < 0 ? `+ ${euro(-d)}` : '–')
  const sumRows = (label: string, list: PlanRow[], className: string) => {
    const posts = list.flatMap((r) => r.posts)
    const now = list.reduce((a, r) => a + r.now, 0)
    const b0 = base ? budgetOf(base, posts) : 0
    return (
      <tbody className={className}>
        <tr>
          <td>{label}</td>
          {base && <td className="num">{euro(b0)}</td>}
          <td className="num">{euro(now)}</td>
          {others.map((b) => <td key={b.id} className="num">{euro(budgetOf(b, posts))}</td>)}
          <td />
        </tr>
        {base && (
          <tr className="pr-saving">
            <td>Besparing t.o.v. {base.name}</td>
            <td className="num" />
            <td className="num">{diff(b0 - now)}</td>
            {others.map((b) => <td key={b.id} className="num">{diff(b0 - budgetOf(b, posts))}</td>)}
            <td />
          </tr>
        )}
      </tbody>
    )
  }
  return (
    <div className="pr-doc print-only">
      <h1 className="pr-title">Bezuinigingsplan</h1>
      {comparison && (
        <div className="pr-compare">
          <p className="pr-sub">Uit de totaalanalyse van {dateText(comparison.when)}</p>
          <PrintCompare s={s} comparison={comparison.comparison} />
        </div>
      )}
      <p className="pr-sub">Gemaakt op {new Date().toLocaleDateString('nl-NL', { day: 'numeric', month: 'long', year: 'numeric' })}{done ? ` · AI-plan van ${dateText(done.requestedAt)}` : ''} · bedragen per maand</p>
      <table className="pr-table pr-plan-tiles">
        <tbody>
          <tr>
            <td>Tekort per maand{plan?.plan?.budget ? ` (★ ${plan.plan.budget})` : ''}: <b>{m(totals.deficit)}</b></td>
            <td>Redelijk plan: <b>− {euro(totals.reasonable)}</b></td>
            <td>Uiterste plan: <b>− {euro(totals.extreme)}</b></td>
            <td>Al gedaan: <b>− {euro(totals.done)}</b></td>
          </tr>
        </tbody>
      </table>
      {done?.content?.summary && (
        <>
          <h3>Advies</h3>
          <ul className="pr-list pr-advice">{sentences(done.content.summary).map((t, k) => <li key={k}>{t}</li>)}</ul>
        </>
      )}
      <h3>Per post <small>(budgetten per maand)</small></h3>
      <table className="pr-table pr-plan">
        <colgroup><col className="pr-c-post" /><col className="pr-c-num" />{cols.map((b) => <col key={b.id} className="pr-c-num" />)}<col /></colgroup>
        <thead><tr><th>Post</th>{base && <th className="num">★ {base.name}</th>}<th className="num">Nu</th>{others.map((b) => <th key={b.id} className="num">{b.name}</th>)}<th>Hoe</th></tr></thead>
        {groups.map((g) => (
          <Fragment key={g.name}>
            <tbody className="pr-cat-head"><tr><td colSpan={3 + cols.length}>{g.name}</td></tr></tbody>
            {g.rows.map((r) => (
          <tbody key={r.key}>
            <tr>
              <td><b>{r.label}</b></td>
              {base && <td className="num">{m(budgetOf(base, r.posts))}</td>}
              <td className="num">{m(r.now)}</td>
              {others.map((b) => <td key={b.id} className="num">{m(budgetOf(b, r.posts))}</td>)}
              <td rowSpan={r.posts.length > 1 ? r.posts.length + 1 : 1} className="pr-how">
                {r.item ? (r.item.keep ? 'Houden.' : (
                  <>
                    <div><b>Redelijk {m(r.reasonable)}:</b> {r.item.reasonableText}</div>
                    <div><b>Uiterst {m(r.extreme)}:</b> {r.item.extremeText}</div>
                  </>
                )) : 'Nog geen advies.'}
              </td>
            </tr>
            {r.posts.length > 1 && r.posts.map((p) => (
              <tr key={p.id} className="pr-sub-row">
                <td>{p.name}</td>
                {base && <td className="num">{m(budgetOf(base, [p]))}</td>}
                <td className="num">{m(Math.round((real.get(p.id) ?? 0) / 12))}</td>
                {others.map((b) => <td key={b.id} className="num">{m(budgetOf(b, [p]))}</td>)}
              </tr>
            ))}
          </tbody>
        ))}
            {sumRows(`Samen ${g.name}`, g.rows, 'pr-subtotal')}
          </Fragment>
        ))}
        {groups.length > 1 && sumRows('Totaal', rows, 'pr-total')}
      </table>
      {(done?.content?.extra.length ?? 0) > 0 && (
        <>
          <h3>Ook de moeite waard</h3>
          <ul className="pr-list">{done!.content!.extra.map((x) => <li key={x.postId}><b>{x.label}</b> (− {euro(cents(x.savingPerMonth))} per maand): {x.text}</li>)}</ul>
        </>
      )}
      {s.choices.length > 0 && (
        <>
          <h3>Logboek</h3>
          <ul className="pr-list">
            {s.choices.map((c) => (
              <li key={c.id}>{c.date} · {c.kind === 'SAVED' ? 'bezuinigd' : 'bewust gehouden'}: {c.title}
                {c.kind === 'SAVED' && c.beforeMonth !== null && c.afterMonth !== null ? ` (${euro(c.beforeMonth * 100)} → ${euro(c.afterMonth * 100)} per maand)` : ''}{c.note ? ` · ${c.note}` : ''}</li>
            ))}
          </ul>
        </>
      )}
    </div>
  )
}
