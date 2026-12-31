import { useEffect, useMemo, useState } from 'react'
import { api } from '../api'
import { categoryMap, lineOf, saveLines, setSaving, showToast, type Budget, type Post, type State } from '../store'
import { spread } from '../fill'
import { euro } from '../format'
import { setLook, useLook } from '../outlook'
import { Icon } from '../ui'
import { savedPerYear } from './Choices'
import { lastYearOf } from './Saving'
import { GroupCompare, type Comparison } from './Analysis'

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
interface PlanNumbers { budget: string | null; incomePerMonth: number; expensesPerMonth: number; deficitPerMonth: number; deductibleShare: number }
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
  /** Wat een aftrekbaar deel na aftrek echt kost, per maand in centen (null als niets aftrekbaar is). */
  afterDeduction: number | null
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
  const share = (plan?.plan?.deductibleShare ?? 37) / 100
  const latest = plan?.analyses.find((a) => a.status === 'DONE')?.content
  const rows: PlanRow[] = []
  const covered = new Set<number>()
  const make = (key: string, label: string, posts: Post[], item: PlanItem | null): PlanRow => {
    const now = Math.round(posts.reduce((a, p) => a + (real.get(p.id) ?? 0), 0) / 12)
    const deductible = posts.filter((p) => p.deductible).reduce((a, p) => a + (real.get(p.id) ?? 0), 0) / 12
    const keep = item?.keep ?? false
    return {
      key, label, posts, now, item,
      reasonable: item ? (keep ? now : cents(item.reasonablePerMonth)) : null,
      extreme: item ? (keep ? now : cents(item.extremePerMonth)) : null,
      afterDeduction: deductible > 0 ? Math.round(now - deductible * share) : null,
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
 * en wat in het uiterste geval kan. Per post leg je uit waarvoor je hem gebruikt en of hij aftrekbaar is.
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
  const [target, setTarget] = useState<number | ''>(budgets.find((b) => !b.active)?.id ?? budgets[0]?.id ?? '')
  const [share, setShare] = useState('')
  useEffect(() => { if (plan?.plan) setShare(String(plan.plan.deductibleShare)) }, [plan?.plan?.deductibleShare])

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
  const saveShare = async () => {
    const value = Number(share.replace('%', '').trim())
    if (!Number.isFinite(value) || value === plan?.plan?.deductibleShare) return
    try {
      setPlan(await api<PlanOverview>('/savings/deductible', { percent: Math.round(value) }))
    } catch (e) {
      showToast((e as Error).message, { error: true })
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
        <label className="plan-share">
          Van aftrekbare kosten komt
          <input className="input" inputMode="numeric" value={share} onChange={(e) => setShare(e.target.value)} onBlur={saveShare}
            onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur() }} aria-label="Percentage dat terugkomt van aftrekbare kosten" />
          % terug
        </label>
      </div>

      {rows.length > 0 && (
        <div className="card plan-card">
          <table className="plan-table">
            <thead>
              <tr>
                <th>Post · waarvoor gebruiken jullie het</th>
                <th className="num">Nu<small>{per}</small></th>
                <th className="num">Redelijk</th>
                <th className="num">Uiterst</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.key} className={r.item?.keep ? 'is-keep' : ''}>
                  <td>
                    <div className="plan-name">
                      <b>{r.label}</b>
                      {r.item && <span className={`an-tag plan-effort is-${r.item.effort}`}>moeite: {r.item.effort}</span>}
                      {r.item?.keep && <span className="an-tag">houden</span>}
                    </div>
                    {r.posts.map((p) => <PostPurpose key={p.id} post={p} showName={r.posts.length > 1} busy={s.busy > 0} />)}
                    {r.item && !r.item.keep && (
                      <ul className="plan-advice">
                        <li><b>Redelijk:</b> {r.item.reasonableText}</li>
                        <li><b>Uiterst:</b> {r.item.extremeText}</li>
                      </ul>
                    )}
                  </td>
                  <td className="num">{money(r.now)}{r.afterDeduction !== null && <small>na aftrek ≈ {money(r.afterDeduction)}</small>}</td>
                  <td className="num">{money(r.reasonable)}</td>
                  <td className="num">{money(r.extreme)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td>Samen</td>
                <td className="num">{money(totals.now)}</td>
                <td className="num is-good">{done ? money(totals.now - totals.reasonable) : '–'}</td>
                <td className="num is-good">{done ? money(totals.now - totals.extreme) : '–'}</td>
              </tr>
            </tfoot>
          </table>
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

/** Per post: waarvoor jullie hem gebruiken (voor de AI) en of hij aftrekbaar is. */
function PostPurpose({ post, showName, busy }: { post: Post; showName: boolean; busy: boolean }) {
  const [note, setNote] = useState(post.saveNote)
  useEffect(() => setNote(post.saveNote), [post.saveNote])
  return (
    <div className="plan-purpose">
      {showName && <span className="plan-sub">{post.name}</span>}
      <input className="sv-note" value={note} maxLength={300} placeholder="Waarvoor gebruiken jullie het?" aria-label={`Waarvoor ${post.name}`}
        onChange={(e) => setNote(e.target.value)}
        onBlur={() => note.trim() !== post.saveNote && setSaving(post, true, note, 'Uitleg bewaard.')}
        onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur() }} />
      <label className="plan-deduct">
        <input type="checkbox" checked={!!post.deductible} disabled={busy}
          onChange={(e) => setSaving(post, true, note, e.target.checked ? `${post.name} is aftrekbaar.` : `${post.name} is niet meer aftrekbaar.`, e.target.checked)} />
        aftrekbaar (Karen)
      </label>
    </div>
  )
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
  return (
    <div className="pr-doc print-only">
      <h1 className="pr-title">Bezuinigingsplan</h1>
      {comparison && (
        <div className="pr-compare">
          <p className="pr-sub">Uit de totaalanalyse van {dateText(comparison.when)}</p>
          <GroupCompare s={s} category={null} comparison={comparison.comparison} title="Vergeleken met andere huishoudens" />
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
      {done?.content?.summary && <><h3>Advies</h3><p className="pr-about">{done.content.summary}</p></>}
      <h3>Per post</h3>
      <table className="pr-table">
        <thead><tr><th>Post</th><th>Waarvoor</th><th className="num">Nu</th><th className="num">Redelijk</th><th className="num">Uiterst</th><th>Hoe</th></tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key}>
              <td><b>{r.label}</b>{r.posts.some((p) => p.deductible) && <><br /><small>aftrekbaar{r.afterDeduction !== null ? `, na aftrek ≈ ${euro(r.afterDeduction)}` : ''}</small></>}</td>
              <td>{r.posts.map((p) => p.saveNote).filter(Boolean).join('; ')}</td>
              <td className="num">{m(r.now)}</td>
              <td className="num">{m(r.reasonable)}</td>
              <td className="num">{m(r.extreme)}</td>
              <td>{r.item ? (r.item.keep ? 'Houden.' : <>Redelijk: {r.item.reasonableText}<br />Uiterst: {r.item.extremeText}</>) : 'Nog geen advies.'}</td>
            </tr>
          ))}
        </tbody>
        <tfoot><tr><td colSpan={2}>Samen</td><td className="num">{euro(totals.now)}</td><td className="num">{euro(totals.now - totals.reasonable)}</td><td className="num">{euro(totals.now - totals.extreme)}</td><td /></tr></tfoot>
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
