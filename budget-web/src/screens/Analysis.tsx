import { useEffect, useMemo, useState } from 'react'
import { api } from '../api'
import { active, categoryMap, lineOf, postMap, postsOf, saveLines, showToast, useStore, type Budget, type Category, type State } from '../store'
import { addMonths, euro, monthName, monthShort } from '../format'
import { spread } from '../fill'
import { lastYearOf } from './Saving'

// ---------------------------------------------------------------- wat de server teruggeeft

interface Point { tone: 'up' | 'down' | 'same' | 'good'; title: string; text: string; postId: number | null; amountPerYear: number | null; respect: boolean }
interface Row { label: string; postId: number | null; postIds?: number[]; ours: number; typical: number; values?: number[]; source?: string; estimate?: boolean }
interface Group { key: string; label: string; netIncomePerYear: number }
export interface Comparison { group: string; source: string; rows: Row[]; text: string; groups?: Group[]; lowIncomeText?: string }
interface Idea { id: string; title: string; text: string; savingMin: number; savingMax: number; postId: number | null; newYearAmount: number | null }
interface Advice { postId: number; title: string; text: string; newYearAmount: number; savingPerYear: number }
interface Question { id: string; text: string }
interface Content { summary: string; points: Point[]; budgetText: string; monthText?: string; comparison: Comparison | null; postAdvice?: Advice[]; ideas: Idea[]; questions: Question[] }
type Decision = { state?: 'rejected' | 'applied'; budgets?: number[]; answer?: string }
interface Analysis {
  id: number
  categoryId: number
  period: string
  status: 'RUNNING' | 'DONE' | 'FAILED'
  requestedAt: string
  finishedAt: string | null
  error: string | null
  content: Content | null
  decisions: Record<string, Decision>
}
export interface Household { composition: string; age: string; income: string; housing: string; work: string; incomeYear?: string }
interface Batch { categories: number; done: number; failed: number; totalId: number | null; finished: boolean }
interface Overview { configured: boolean; sample: boolean; note: string; monthly: boolean; household: Household; analyses: Analysis[]; batch?: Batch | null }

const HOUSEHOLD: { key: keyof Household; label: string; options: string[] }[] = [
  { key: 'composition', label: 'Samenstelling', options: ['Alleenstaand', 'Alleenstaand met kinderen', 'Paar, geen thuiswonende kinderen', 'Paar met kinderen', 'Anders'] },
  { key: 'age', label: 'Leeftijd', options: ['Onder 30 jaar', '30 – 45 jaar', '45 – 50 jaar', '50 – 55 jaar', '55 – 65 jaar', '65 jaar en ouder'] },
  { key: 'housing', label: 'Wonen', options: ['Huurhuis', 'Koophuis', 'Anders'] },
  { key: 'work', label: 'Werk', options: ['Loondienst', 'Zzp', 'Zzp en loondienst', 'Gepensioneerd', 'Anders'] },
]

const dateText = (iso: string) => new Date(iso).toLocaleString('nl-NL', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })
const minutes = (a: Analysis) => (a.finishedAt ? Math.max(1, Math.round((Date.parse(a.finishedAt) - Date.parse(a.requestedAt)) / 60000)) : 0)
const cents = (euros: number) => Math.round(euros * 100)
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)
/** De naam in lijsten: de maand, met de datum erbij als er meer analyses over die maand zijn. */
const label = (a: Analysis, all: Analysis[]) =>
  capital(monthName(a.period)) + (all.filter((x) => x.period === a.period).length > 1 ? ` · ${dateText(a.requestedAt)}` : '')

/** In de analyse van een categorie: hoeveel posten op de lijst Bezuinigen staan, met een link naar het plan. */
function SavingsLink({ s, category }: { s: State; category: Category }) {
  const marked = s.posts.filter((p) => p.categoryId === category.id && p.saveCheck)
  if (marked.length === 0) return null
  return (
    <div className="card an-low">
      <b>{marked.length === 1 ? '1 post' : `${marked.length} posten`} op de lijst Bezuinigen</b>
      <p>Het advies per post, met wat redelijk is en wat in het uiterste geval kan, staat in het bezuinigingsplan. <a className="link" href="#/meer/bezuinigen">Naar het plan</a></p>
    </div>
  )
}

/** Een advies voor een post die het huishouden wil onderzoeken, als idee met dezelfde knoppen. */
function adviceIdeas(c: Content): Idea[] {
  return (c.postAdvice ?? []).map((a) => ({
    id: `post-${a.postId}`, title: a.title, text: a.text, savingMin: Math.max(0, a.savingPerYear),
    savingMax: Math.max(0, a.savingPerYear), postId: a.postId, newYearAmount: a.newYearAmount,
  }))
}

/** Kort wat een analyse opleverde, voor de lijst met eerdere analyses. */
function gist(a: Analysis): string {
  if (a.status === 'RUNNING') return 'bezig…'
  if (a.status === 'FAILED') return 'mislukt'
  const c = a.content
  if (!c) return ''
  const open = [...adviceIdeas(c), ...c.ideas].filter((i) => !a.decisions[`idea:${i.id}`]?.state).length
  const parts = [open ? `${open} ${open === 1 ? 'idee' : 'ideeën'}` : '', c.questions.length ? `${c.questions.length} ${c.questions.length === 1 ? 'vraag' : 'vragen'}` : '']
  return parts.filter(Boolean).join(' · ') || 'afgehandeld'
}

/**
 * Het tabblad Analyse van een categorie: een AI (via de agent-factory) kijkt naar het jaar ervoor
 * en het jaar daarvoor, de budgetten, de toelichting en het profiel van het huishouden, en vergelijkt
 * met huishoudens zoals jullie. Ideeën kun je met één tik in een budget zetten of afwijzen.
 */
/** De pagina met de analyse van het geheel (onder Meer). */
export function AnalysisPage() {
  const s = useStore()
  return (
    <div className="page page-wide page-analyse">
      <header className="page-header"><h1>Analyse van het geheel</h1></header>
      <AnalysisTab s={s} category={null} />
    </div>
  )
}

export function AnalysisTab({ s, category }: { s: State; category: Category | null }) {
  // Zonder categorie: de analyse van het geheel (nummer 0 in de backend).
  const id = category?.id ?? 0
  const subject = category ? category.name.toLowerCase() : 'alle categorieën samen'
  const [data, setData] = useState<Overview | null>(null)
  const [error, setError] = useState('')
  const [chosen, setChosen] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)

  const load = () => api<Overview>(`/analysis/${id}`).then((o) => { setData(o); setError('') }, (e: Error) => setError(e.message))
  useEffect(() => { setData(null); setChosen(null); load() }, [id])
  // Een analyse die klaar is (ook een maandelijkse, of een die de ander startte) verandert de versie van de gegevens.
  useEffect(() => { if (data) load() }, [s.version])
  const batchRunning = !category && !!data?.batch && !data.batch.finished
  const running = (data?.analyses.some((a) => a.status === 'RUNNING') ?? false) || batchRunning
  // Loopt er een analyse, dan kijken we elke paar seconden of hij klaar is.
  useEffect(() => {
    if (!running) return
    const timer = window.setInterval(load, 4000)
    return () => window.clearInterval(timer)
  }, [running, id])

  if (error && !data) return <div className="card an-card"><p className="muted">{error}</p></div>
  if (!data) return <div className="card an-card"><p className="muted">Analyses ophalen…</p></div>

  const finished = data.analyses.filter((a) => a.status !== 'RUNNING')
  const shown = finished.find((a) => a.id === chosen) ?? finished.find((a) => a.status === 'DONE') ?? finished[0]
  const latest = data.analyses[0]

  const run = async () => {
    setBusy(true)
    try {
      await api<Analysis>(`/analysis/${id}/run`, {})
      setChosen(null)
      await load()
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Starten lukte niet.', { error: true })
    } finally {
      setBusy(false)
    }
  }
  const runAll = async () => {
    setBusy(true)
    try {
      await api(`/analysis/all/run`, {})
      setChosen(null)
      await load()
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Starten lukte niet.', { error: true })
    } finally {
      setBusy(false)
    }
  }
  const replace = (a: Analysis) => setData({ ...data, analyses: data.analyses.map((x) => (x.id === a.id ? a : x)) })
  const decide = async (a: Analysis, key: string, value: Decision | null) => {
    try {
      replace(await api<Analysis>(`/analysis/item/${a.id}/decision`, { key, value }))
      return true
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Bewaren lukte niet.', { error: true })
      return false
    }
  }

  return (
    <div className="an-grid">
      <div className="an-main">
        {batchRunning && data.batch && (
          <div className="card an-card an-running">
            <span className="an-pulse" aria-hidden />
            <div>
              <b>{data.batch.totalId ? 'Alle categorieën zijn klaar; nu de analyse van het geheel' : `Categorieën analyseren: ${data.batch.done} van ${data.batch.categories} klaar`}</b>
              <p className="muted">
                {data.batch.failed > 0 ? `${data.batch.failed} mislukt. ` : ''}Ze lopen tegelijk; daarna volgt vanzelf de analyse van het geheel. Je krijgt een melding als die klaar is.
              </p>
              <div className="an-progress" aria-hidden><i style={{ width: `${data.batch.categories ? (data.batch.done / data.batch.categories) * 100 : 100}%` }} /></div>
            </div>
          </div>
        )}
        {running && !batchRunning && (
          <div className="card an-card an-running">
            <span className="an-pulse" aria-hidden />
            <div><b>De analyse loopt</b><p className="muted">Dit duurt meestal een paar minuten: de AI zoekt ook vergelijkingscijfers op. Je kunt de app gewoon blijven gebruiken.</p></div>
          </div>
        )}
        {shown ? (
          shown.status === 'FAILED' ? (
            <div className="card an-card">
              <h2 className="an-title">Analyse van {monthName(shown.period)} mislukt</h2>
              <p className="muted">{shown.error}</p>
            </div>
          ) : shown.content && (
            <Report s={s} category={category} analysis={shown} content={shown.content} household={data.household} sample={data.sample}
              others={finished} onPick={setChosen} onDecide={(key, value) => decide(shown, key, value)} />
          )
        ) : !running && (
          <div className="card an-card an-empty">
            <div className="an-spark" aria-hidden><Sparkle /></div>
            <h2 className="an-title">Nog geen analyse</h2>
            <p className="muted">
              {category
                ? <>Een AI kijkt naar wat je de afgelopen twee jaar in {subject} uitgaf, legt dat naast je budgetten en naast huishoudens met vijf verschillende inkomens, en komt met wat opvalt en ideeën. Vul rechts eerst je toelichting en jullie huishouden in.</>
                : <>Een AI kijkt naar al jullie inkomsten en uitgaven, wat er vroeger werd uitgegeven, de budgetten en hoe het de laatste tijd gaat, en vergelijkt het geheel met huishoudens met vijf verschillende inkomens. Met Alles analyseren worden eerst alle categorieën geanalyseerd, en daarna het geheel.</>}
            </p>
            {data.configured
              ? <div className="an-acts">
                  {!category && <button className="button button-primary" disabled={busy} onClick={runAll}>Alles analyseren</button>}
                  <button className={`button${category ? ' button-primary' : ''}`} disabled={busy} onClick={run}>{category ? 'Nu analyseren' : 'Alleen het geheel'}</button>
                </div>
              : <p className="muted small">De koppeling met de agent-factory is nog niet ingesteld.</p>}
          </div>
        )}
      </div>

      <div className="an-side-col">
        {!category && data.configured && (
          <div className="card an-side">
            <h3>Alles analyseren</h3>
            <p className="muted small">Analyseert alle uitgavencategorieën tegelijk en daarna het geheel, met de nieuwste cijfers. Duurt ongeveer tien minuten.</p>
            <button className="button button-primary button-small" disabled={busy || running} onClick={runAll}>{batchRunning ? 'Loopt…' : 'Alles analyseren'}</button>
          </div>
        )}
        <NoteCard key={`note-${id}`} categoryId={id} note={data.note} onSaved={setData} />
        {!Object.values(data.household).some(Boolean) && (
          <div className="card an-side an-warn">
            <b>Vul eerst jullie huishouden in</b>
            <p className="small">Zonder samenstelling en leeftijd kan de AI alleen vergelijken met het gemiddelde van álle Nederlanders.{category && <> <a className="link" href="#/meer/analyse">Invullen</a></>}</p>
          </div>
        )}
        {category
          ? <HouseholdLine s={s} household={data.household} />
          : <HouseholdCard s={s} household={data.household} onSaved={(household) => setData({ ...data, household })} />}
        <div className="card an-side">
          <h3>Elke maand</h3>
          <label className="an-row">
            <span>Maandelijkse analyse</span>
            <input type="checkbox" className="switch" checked={data.monthly} disabled={!data.configured}
              onChange={(e) => api<Overview>(`/analysis/${id}/monthly`, { on: e.target.checked }).then(setData, (err: Error) => showToast(err.message, { error: true }))} />
          </label>
          <p className="muted small">Op de 1e van de maand, over de maand ervoor. Je krijgt een melding als hij klaar is.</p>
          {data.configured && (
            <button className="button button-small" disabled={busy || running} onClick={run}>{running ? 'Analyse loopt…' : 'Nu analyseren'}</button>
          )}
          {latest && latest.status !== 'RUNNING' && (
            <div className="an-status">
              <span className={`dot${latest.status === 'FAILED' ? ' is-bad' : ''}`} />
              Laatste: {dateText(latest.requestedAt)}{latest.status === 'DONE' ? `, klaar in ${minutes(latest)} ${minutes(latest) === 1 ? 'minuut' : 'minuten'}` : ', mislukt'}
            </div>
          )}
        </div>
        {finished.length > 1 && (
          <div className="card an-side">
            <h3>Eerdere analyses</h3>
            <div className="an-hist">
              {finished.map((a) => (
                <button key={a.id} className={a.id === shown?.id ? 'is-current' : ''} onClick={() => setChosen(a.id)}>
                  <span>{label(a, finished)}</span><span>{gist(a)}</span>
                </button>
              ))}
            </div>
          </div>
        )}
        <div className="card an-side">
          <h3>Wat de AI ziet</h3>
          <p className="muted small">
            {category
              ? 'Per post de bedragen per maand van de afgelopen twee jaar, je budgetten, je toelichting, jullie huishouden (in bandbreedtes) en netto inkomen, je antwoorden en welke ideeën je afwees.'
              : 'Per categorie de bedragen per jaar en per maand, de budgetten, de toelichtingen en de laatste analyse; het netto inkomen en de giften apart; jullie huishouden, je antwoorden en welke ideeën je afwees.'} Geen rekeningnummers. De analyse draait via de agent-factory.
          </p>
        </div>
      </div>
    </div>
  )
}

function Sparkle() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinejoin="round">
      <path d="M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8z" /><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z" />
    </svg>
  )
}

// ---------------------------------------------------------------- de analyse zelf

function Report({ s, category, analysis, content, household, sample, others, onPick, onDecide }: {
  s: State; category: Category | null; analysis: Analysis; content: Content; household: Household; sample: boolean
  others: Analysis[]; onPick: (id: number) => void; onDecide: (key: string, value: Decision | null) => Promise<boolean>
}) {
  const posts = postMap(s)
  const from = addMonths(analysis.period, -23)
  const profile = [household.composition, household.age, household.incomeYear && `netto € ${Number(household.incomeYear).toLocaleString('nl-NL')} per jaar`, household.housing].filter((x): x is string => !!x)
  return (
    <div className="card an-card">
      <div className="an-head">
        <div className="an-spark" aria-hidden><Sparkle /></div>
        <div className="an-head-text">
          <h2 className="an-title">{category ? 'Analyse' : 'Analyse van het geheel'} t/m {monthName(analysis.period)}</h2>
          <small>Gemaakt op {dateText(analysis.requestedAt)} · keek naar alle jaren (per maand vanaf {monthShort(from)} {from.slice(0, 4)}), je budgetten en je toelichting</small>
        </div>
        {others.length > 1 && (
          <select className="ct-year" aria-label="Andere analyse" value={analysis.id} onChange={(e) => onPick(Number(e.target.value))}>
            {others.map((a) => <option key={a.id} value={a.id}>{label(a, others)}{a.status === 'FAILED' ? ' (mislukt)' : ''}</option>)}
          </select>
        )}
      </div>
      {sample && <p className="an-sample">Proefanalyse zonder AI: alleen lokaal, om het scherm te bekijken.</p>}
      <p className="an-lead">{content.summary}</p>

      {content.points.length > 0 && (
        <>
          <div className="an-sec">Wat opvalt</div>
          <div className="an-points">
            {content.points.map((p, i) => (
              <div key={i} className="an-point">
                <span className={`an-ico ${p.tone}`} aria-hidden>{p.tone === 'up' ? '↑' : p.tone === 'down' ? '↓' : p.tone === 'good' ? '✓' : '='}</span>
                <div><b>{p.title}</b><p>{p.text}</p></div>
                {p.respect ? <span className="an-tag respect">jouw keuze</span>
                  : p.amountPerYear != null && Math.abs(p.amountPerYear) >= 1 && (
                    <span className="v">{p.amountPerYear > 0 ? '+ ' : '− '}{euro(Math.abs(cents(p.amountPerYear)))}/jr</span>
                  )}
              </div>
            ))}
          </div>
        </>
      )}

      {content.monthText && (
        <>
          <div className="an-sec">Wat gebeurde er in {monthName(analysis.period).toLowerCase()}</div>
          <p className="an-note-text">{content.monthText}</p>
        </>
      )}

      {category && <BudgetCompare s={s} category={category} period={analysis.period} />}
      {content.budgetText && <p className="muted an-note-text">{content.budgetText}</p>}

      {content.comparison && content.comparison.rows.length > 0 && (
        <Benchmark s={s} category={category} comparison={content.comparison} profile={profile} posts={posts} />
      )}

      {category && <SavingsLink s={s} category={category} />}

      {content.ideas.length > 0 && (
        <>
          <div className="an-sec">Ideeën</div>
          {content.ideas.map((idea) => (
            <IdeaCard key={idea.id} s={s} idea={idea} decision={analysis.decisions[`idea:${idea.id}`]} onDecide={(value) => onDecide(`idea:${idea.id}`, value)} />
          ))}
        </>
      )}

      {content.questions.length > 0 && (
        <>
          <div className="an-sec">{content.questions.length === 1 ? 'Vraag aan jou' : 'Vragen aan jou'}</div>
          {content.questions.map((q) => (
            <QuestionCard key={`${analysis.id}-${q.id}`} question={q} decision={analysis.decisions[`question:${q.id}`]}
              onAnswer={(answer) => onDecide(`question:${q.id}`, answer ? { answer } : null)} />
          ))}
        </>
      )}
    </div>
  )
}

/** Per post: wat er de 12 maanden tot de analysemaand echt uitging, naast elk budget. Rekent de app zelf, niet de AI. */
function BudgetCompare({ s, category, period }: { s: State; category: Category; period: string }) {
  const rows = useMemo(() => {
    const first = addMonths(period, -11)
    const sign = category.kind === 'INCOME' ? 1 : -1
    const real = new Map<number, number>()
    for (const t of active(s)) {
      if (t.cat !== category.id || t.post == null || t.ym < first || t.ym > period) continue
      real.set(t.post, (real.get(t.post) ?? 0) + sign * t.cents)
    }
    return postsOf(s, category.id).map((p) => ({
      post: p,
      real: real.get(p.id) ?? 0,
      budgets: s.budgets.map((b) => (lineOf(s, b, p.id) ?? []).reduce((a, v) => a + v, 0)),
    })).filter((r) => Math.abs(r.real) >= 100 || r.budgets.some((v) => Math.abs(v) >= 100))
  }, [s, category, period])
  if (rows.length === 0) return null
  const budgets = [...s.budgets].sort((a, b) => Number(b.active) - Number(a.active))
  const order = budgets.map((b) => s.budgets.indexOf(b))
  const sum = (pick: (r: (typeof rows)[number]) => number) => rows.reduce((a, r) => a + pick(r), 0)
  return (
    <>
      <div className="an-sec">Je budgetten</div>
      <div className="an-table-wrap">
        <table className="an-table">
          <thead>
            <tr><th>Per jaar</th><th>12 mnd echt</th>{budgets.map((b) => <th key={b.id}>{b.active ? '★ ' : ''}{b.name}</th>)}</tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.post.id}><td>{r.post.name}</td><td>{euro(r.real)}</td>{order.map((i) => <td key={i}>{r.budgets[i] ? euro(r.budgets[i]) : '–'}</td>)}</tr>
            ))}
          </tbody>
          <tfoot>
            <tr><td>Samen</td><td>{euro(sum((r) => r.real))}</td>{order.map((i) => <td key={i}>{euro(sum((r) => r.budgets[i]))}</td>)}</tr>
          </tfoot>
        </table>
      </div>
    </>
  )
}

function Benchmark({ s, category, comparison, profile, posts, title = 'Vergeleken met andere huishoudens' }: { s: State; category: Category | null; comparison: Comparison; profile: string[]; posts: Map<number, { name: string }>; title?: string }) {
  if (comparison.groups?.length === 5 && comparison.rows.every((r) => r.values?.length === 5)) {
    return <GroupCompare s={s} category={category} comparison={comparison} title={title} posts={posts} />
  }
  const max = Math.max(...comparison.rows.flatMap((r) => [r.ours, r.typical]), 1)
  const ours = comparison.rows.reduce((a, r) => a + r.ours, 0)
  const typical = comparison.rows.reduce((a, r) => a + r.typical, 0)
  const pct = (v: number) => `${Math.min(100, (v / max) * 100).toFixed(1)}%`
  return (
    <>
      <div className="an-sec">Vergeleken met huishoudens zoals jullie</div>
      <p className="muted an-note-text">
        {comparison.group || profile.join(', ')}. Bron: {comparison.source}.
      </p>
      <div className="bm">
        <div className="bm-row bm-h"><span>Per maand</span><span>Jullie</span><span>Vergelijkbaar</span><span /></div>
        {comparison.rows.map((r, i) => (
          <div key={i} className="bm-row">
            <span className="bm-label" title={r.postId != null ? posts.get(r.postId)?.name : undefined}>
              {r.label}
              {(r.source || r.estimate) && <small>{r.estimate && <span className="an-tag">schatting</span>} {r.source}</small>}
            </span>
            <span>{euro(cents(r.ours))}</span>
            <span>{r.estimate ? '≈ ' : ''}{euro(cents(r.typical))}</span>
            <span className="bm-bar" aria-hidden><i className={r.ours <= r.typical * 1.1 ? 'ok' : ''} style={{ width: pct(r.ours) }} /><b style={{ left: pct(r.typical) }} /></span>
          </div>
        ))}
        {comparison.rows.length > 1 && (
          <div className="bm-row bm-t"><span>Samen</span><span>{euro(cents(ours))}</span><span>{euro(cents(typical))}</span><span /></div>
        )}
      </div>
      {comparison.text && <p className="muted an-note-text">{comparison.text}</p>}
    </>
  )
}

/** De vergelijking met vijf groepen (minimum, modaal, dubbel modaal, zoals jullie, hoger), per maand. */
/** Korte kolomkoppen voor de vijf groepen; de volledige omschrijving staat in de uitleg erboven. */
export const SHORT: Record<string, string> = { minimum: 'Minimum', modaal: 'Modaal', dubbelModaal: '2× modaal', zoalsJullie: 'Zoals jullie', hoger: 'Hoger' }
const thousands = (euros: number) => `€ ${Math.round(euros / 1000)}k`

const COMPARE_KEY = 'budget.compareWith'
const norm = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()

/**
 * Wat een budget per maand reserveert voor een regel van de vergelijking, in euro's: bij een post
 * (postId) die post, anders de categorie met dezelfde naam als de regel. `null` als er niets past.
 */
export function budgetForRow(s: State, budget: Budget, row: Row, category: Category | null): number | null {
  const year = (postId: number) => (lineOf(s, budget, postId) ?? []).reduce((a, v) => a + v, 0)
  // Bij de analyse van het geheel zijn de regels categorieën: postIds zeggen daar niets (de AI vulde er soms categorienummers in).
  const ids = category ? (row.postIds ?? []).filter((id) => s.posts.some((p) => p.id === id && p.categoryId === category.id)) : []
  if (ids.length > 0) return ids.reduce((a, id) => a + year(id), 0) / 1200
  if (row.postId != null && s.posts.some((p) => p.id === row.postId)) return year(row.postId) / 1200
  const label = norm(row.label)
  const match = s.categories.find((c) => norm(c.name) === label) ?? s.categories.find((c) => label.length > 3 && (norm(c.name).startsWith(label) || label.startsWith(norm(c.name))))
    ?? (category && norm(category.name) === label ? category : undefined)
  if (!match) return null
  return s.posts.filter((p) => p.categoryId === match.id).reduce((a, p) => a + year(p.id), 0) / 1200
}

export function GroupCompare({ s, category, comparison, title, posts }: { s: State; category: Category | null; comparison: Comparison; title: string; posts?: Map<number, { name: string }> }) {
  const [compareWith, setCompareWithState] = useState<string>(() => { try { return localStorage.getItem(COMPARE_KEY) ?? 'real' } catch { return 'real' } })
  const setCompareWith = (value: string) => { setCompareWithState(value); try { localStorage.setItem(COMPARE_KEY, value) } catch { /* alleen voor nu */ } }
  const budgets = [...s.budgets].sort((a, b) => Number(b.active) - Number(a.active))
  const budget = budgets.find((b) => String(b.id) === compareWith)
  const oursOf = (r: Row): number | null => (budget ? budgetForRow(s, budget, r, category) : r.ours)
  const total = (pick: (r: Row) => number) => comparison.rows.reduce((a, r) => a + pick(r), 0)
  // Wat de vergelijking niet dekt: het echte totaal van de categorie (of van alle uitgaven) min de regels.
  const scope = useMemo(() => {
    const kinds = new Map(s.categories.map((c) => [c.id, c.kind]))
    return s.posts.filter((p) => (category ? p.categoryId === category.id : !['INCOME', 'EXCLUDED'].includes(kinds.get(p.categoryId) ?? 'EXCLUDED')))
  }, [s.rev, category?.id])
  const scopeReal = useMemo(() => [...lastYearOf(s, categoryMap(s), scope).values()].reduce((a, v) => a + v, 0) / 1200, [s.rev, scope])
  const scopeBudget = budget ? scope.reduce((a, p) => a + (lineOf(s, budget, p.id) ?? []).reduce((x, v) => x + v, 0), 0) / 1200 : 0
  const covered = total((r) => oursOf(r) ?? 0)
  const rest = (budget ? scopeBudget : scopeReal) - covered
  const groups = comparison.groups ?? []
  const us = groups.findIndex((g) => g.key === 'zoalsJullie')
  const oursLabel = budget ? `${budget.active ? '★ ' : ''}${budget.name}` : 'Jullie'
  const sources = [...new Set(comparison.rows.map((r) => r.source).filter(Boolean))]
  const estimate = comparison.rows.some((r) => r.estimate)
  const cols = groups.length + 1
  return (
    <>
      <div className="an-sec">{title}</div>
      <p className="muted an-note-text">
        Wat huishoudens zoals jullie ({comparison.group}) per maand uitgeven, bij vijf verschillende netto inkomens. De laatste kolom is wat jullie
        de afgelopen 12 maanden gemiddeld per maand uitgaven, of wat een budget per maand reserveert; oranje betekent ruim boven de groep
        met jullie inkomen.
      </p>
      {budgets.length > 0 && (
        <div className="segmented gc-pick" role="group" aria-label="Wat de laatste kolom laat zien">
          <button className={budget ? '' : 'is-active'} aria-pressed={!budget} onClick={() => setCompareWith('real')}>Werkelijk 12 mnd</button>
          {budgets.map((b) => (
            <button key={b.id} className={budget?.id === b.id ? 'is-active' : ''} aria-pressed={budget?.id === b.id} onClick={() => setCompareWith(String(b.id))}>
              {b.active ? '★ ' : ''}{b.name}
            </button>
          ))}
        </div>
      )}
      <dl className="gc-legend">
        {groups.map((g) => (
          <div key={g.key} className={g.key === 'zoalsJullie' ? 'is-us' : ''}>
            <dt>{SHORT[g.key] ?? g.label}</dt>
            <dd>{g.label}, {euro(cents(g.netIncomePerYear))} netto per jaar</dd>
          </div>
        ))}
      </dl>
      <table className="gc">
        <thead>
          <tr>
            <th className="gc-name">Per maand</th>
            {groups.map((g, i) => (
              <th key={g.key} className={i === us ? 'is-us' : ''} title={g.label}>{SHORT[g.key] ?? g.label}<small>{thousands(g.netIncomePerYear)}</small></th>
            ))}
            <th className="gc-ours" title={oursLabel}>{budget ? 'Budget' : 'Jullie'}<small>{budget ? budget.name : 'werkelijk'}</small></th>
          </tr>
        </thead>
        <tbody>
          {comparison.rows.map((r, i) => {
            const name = r.postId != null ? posts?.get(r.postId)?.name : undefined
            return [
              <tr key={`l${i}`} className="gc-label-row"><td colSpan={cols} title={name}>{r.label}</td></tr>,
              <tr key={i}>
                <td className="gc-name" title={[name, r.source].filter(Boolean).join(' · ') || undefined}>{r.label}</td>
                {(r.values ?? []).map((v, j) => <td key={j} className={j === us ? 'is-us' : ''}>{r.estimate ? '≈ ' : ''}{euro(cents(v))}</td>)}
                {(() => {
                  const v = oursOf(r)
                  return <td className={`gc-ours${v !== null && v > (r.values?.[us] ?? r.typical) * 1.1 ? ' is-high' : ''}`}>{v === null ? '–' : euro(cents(v))}</td>
                })()}
              </tr>,
            ]
          })}
          {Math.abs(rest) >= 5 && [
            <tr key="rl" className="gc-label-row"><td colSpan={cols}>{category ? 'Overige posten' : 'Overige uitgaven'} (geen vergelijking)</td></tr>,
            <tr key="r" className="gc-rest">
              <td className="gc-name">{category ? 'Overige posten' : 'Overige uitgaven'} <small>geen vergelijking</small></td>
              {groups.map((g, j) => <td key={g.key} className={j === us ? 'is-us' : ''}>–</td>)}
              <td className="gc-ours">{euro(cents(rest))}</td>
            </tr>,
          ]}
        </tbody>
        {(comparison.rows.length > 1 || Math.abs(rest) >= 5) && (
          <tfoot>
            <tr className="gc-label-row"><td colSpan={cols}>Samen</td></tr>
            <tr>
              <td className="gc-name">Samen</td>
              {groups.map((g, j) => <td key={g.key} className={j === us ? 'is-us' : ''}>{euro(cents(total((r) => r.values?.[j] ?? 0)))}</td>)}
              <td className="gc-ours">{euro(cents(covered + (Math.abs(rest) >= 5 ? rest : 0)))}</td>
            </tr>
          </tfoot>
        )}
      </table>
      <p className="muted small gc-sources">
        {estimate && <>≈ = schatting. </>}Bron: {comparison.source}{sources.length > 0 && <>; per regel: {sources.join(', ')}</>}.
      </p>
      {comparison.text && <ul className="gc-points">{points(comparison.text).map((t, i) => <li key={i}>{t}</li>)}</ul>}
      {comparison.lowIncomeText && (
        <div className="card an-low">
          <b>Hoe komt een huishouden met minder inkomen rond?</b>
          <ul className="gc-points">{points(comparison.lowIncomeText).map((t, i) => <li key={i}>{t}</li>)}</ul>
        </div>
      )}
    </>
  )
}

/** Een lap tekst als losse zinnen, zodat het als punten leesbaar is. */
export function points(text: string): string[] {
  return text.split(/(?<=[.!?])\s+(?=[A-Z0-9€"(])/).map((t) => t.trim()).filter(Boolean)
}

function IdeaCard({ s, idea, decision, onDecide, showPost }: { s: State; idea: Idea; decision: Decision | undefined; showPost?: boolean; onDecide: (value: Decision | null) => Promise<boolean> }) {
  const post = idea.postId != null ? postMap(s).get(idea.postId) : undefined
  const targets: Budget[] = [...s.budgets.filter((b) => !b.active), ...s.budgets.filter((b) => b.active)]
  const saving = idea.savingMin === idea.savingMax || idea.savingMax <= 0
    ? `− ${euro(cents(idea.savingMin / 12))} per maand (− ${euro(cents(idea.savingMin))} per jaar)`
    : `− ${euro(cents(idea.savingMin / 12))} tot ${euro(cents(idea.savingMax / 12))} per maand`
  const applied = (decision?.budgets ?? []).map((id) => s.budgets.find((b) => b.id === id)).filter((b): b is Budget => !!b)

  const apply = async (budget: Budget) => {
    if (!post || idea.newYearAmount == null) return
    const ok = await saveLines([{ budgetId: budget.id, postId: post.id, months: spread(lineOf(s, budget, post.id), idea.newYearAmount) }],
      `${post.name} in ${budget.name}: ${euro(cents(idea.newYearAmount))} per jaar.`)
    if (ok) await onDecide({ state: 'applied', budgets: [...new Set([...(decision?.budgets ?? []), budget.id])] })
  }

  if (decision?.state === 'rejected') {
    return (
      <div className="an-idea is-done">
        <div className="an-idea-top"><b>{showPost && post ? `${post.name}: ` : ''}{idea.title}</b><span className="an-tag">niet voor ons</span>
          <button className="link" onClick={() => onDecide(null)}>Toch bekijken</button></div>
      </div>
    )
  }
  const canApply = !!post && idea.newYearAmount != null
  const left = targets.filter((b) => !applied.includes(b))
  return (
    <div className="an-idea">
      <div className="an-idea-top"><b>{showPost && post ? `${post.name}: ` : ''}{idea.title}</b>{idea.savingMin > 0 && <span className="an-save">{saving}</span>}</div>
      <p>{idea.text}</p>
      {canApply && <p className="an-idea-post">{post!.name}: {euro(cents(idea.newYearAmount! / 12))} per maand ({euro(cents(idea.newYearAmount!))} per jaar)</p>}
      {applied.length > 0 && <p className="an-idea-post"><span className="an-tag respect">✓ in {applied.map((b) => b.name).join(' en ')}</span></p>}
      <div className="an-acts">
        {canApply && left.map((b, i) => (
          <button key={b.id} className={`button${i === 0 && applied.length === 0 ? ' button-primary' : ''}`} onClick={() => apply(b)}>
            {applied.length > 0 || i > 0 ? 'Ook in' : 'Zet in'} {b.name}
          </button>
        ))}
        {applied.length === 0 && <button className="button" onClick={() => onDecide({ state: 'rejected' })}>Niet voor ons</button>}
      </div>
    </div>
  )
}

function QuestionCard({ question, decision, onAnswer }: { question: Question; decision: Decision | undefined; onAnswer: (answer: string) => Promise<boolean> }) {
  const [text, setText] = useState(decision?.answer ?? '')
  const saved = (decision?.answer ?? '') === text.trim()
  return (
    <div className="an-q">
      <b>{question.text}</b>
      <textarea value={text} placeholder="Je antwoord gaat mee in de volgende analyse" onChange={(e) => setText(e.target.value)} maxLength={1500} />
      <div className="an-acts">
        <button className="button button-small" disabled={saved} onClick={() => onAnswer(text.trim())}>{saved && text ? 'Bewaard' : 'Bewaren'}</button>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------- de kolom rechts

function NoteCard({ categoryId, note, onSaved }: { categoryId: number; note: string; onSaved: (o: Overview) => void }) {
  const [text, setText] = useState(note)
  const [saving, setSaving] = useState(false)
  const save = async () => {
    setSaving(true)
    try {
      onSaved(await api<Overview>(`/analysis/${categoryId}/note`, { note: text }))
      showToast('Toelichting bewaard.')
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Bewaren lukte niet.', { error: true })
    } finally {
      setSaving(false)
    }
  }
  return (
    <div className="card an-side">
      <h3>Jouw toelichting</h3>
      <p className="muted small">Wat de AI over deze categorie moet weten, bijvoorbeeld wat jullie bewust zo willen houden. Gaat mee in elke analyse.</p>
      <textarea className="an-textarea" value={text} maxLength={4000} onChange={(e) => setText(e.target.value)}
        placeholder="Bijvoorbeeld: we sporten veel, dat vinden we belangrijk." />
      <button className="button button-small" disabled={saving || text.trim() === note} onClick={save}>Bewaren</button>
    </div>
  )
}

/** Wat het actieve budget voor alle inkomstencategorieën samen verwacht, in centen per jaar. */
function budgetIncome(s: State): number {
  const budget = s.budgets.find((b) => b.active)
  if (!budget) return 0
  const income = new Set(s.categories.filter((c) => c.kind === 'INCOME').map((c) => c.id))
  const postCat = new Map(s.posts.map((p) => [p.id, p.categoryId]))
  return budget.lines.filter((l) => income.has(postCat.get(l.postId) ?? -1)).reduce((sum, l) => sum + l.months.reduce((a, m) => a + m, 0), 0) * 100
}

/** In de analyse van een categorie: één regel over het huishouden, met een link naar waar je het wijzigt. */
function HouseholdLine({ s, household }: { s: State; household: Household }) {
  const year = Number(household.incomeYear || 0) * 100 || budgetIncome(s)
  const parts = [household.composition, household.age, year > 0 ? `${euro(year)} netto per jaar` : ''].filter(Boolean)
  return (
    <div className="card an-side">
      <h3>Ons huishouden</h3>
      <p className="muted small">{parts.length ? parts.join(' · ') : 'Nog niet ingevuld.'} <a className="link" href="#/meer/analyse">Wijzigen</a></p>
    </div>
  )
}

function HouseholdCard({ s, household, onSaved }: { s: State; household: Household; onSaved: (h: Household) => void }) {
  const suggestion = budgetIncome(s)
  const [income, setIncome] = useState(household.incomeYear ?? '')
  const saveIncome = (text: string) => {
    const digits = text.replace(/[^0-9]/g, '')
    setIncome(digits)
    if (digits !== (household.incomeYear ?? '')) change('incomeYear', digits)
  }
  const change = (key: keyof Household, value: string) => {
    const next = { ...household, [key]: value }
    onSaved(next)
    api<Household>('/household', next).then(onSaved, (e: Error) => { onSaved(household); showToast(e.message, { error: true }) })
  }
  return (
    <div className="card an-side">
      <h3>Ons huishouden</h3>
      <p className="muted small">Geldt voor alle analyses. De AI vergelijkt met huishoudens zoals jullie, met vijf verschillende inkomens.</p>
      <label className="an-field">
        <span>Netto jaarinkomen (samen, zonder giften)</span>
        <input className="input" inputMode="numeric" placeholder={suggestion > 0 ? String(Math.round(suggestion / 100)) : 'bijvoorbeeld 80000'} value={income}
          onChange={(e) => setIncome(e.target.value)} onBlur={(e) => saveIncome(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') saveIncome((e.target as HTMLInputElement).value) }} />
      </label>
      {!household.incomeYear && suggestion > 0 && (
        <p className="muted small">Leeg = {euro(suggestion)} uit de inkomsten in het actieve budget. <button className="link" onClick={() => saveIncome(String(Math.round(suggestion / 100)))}>Overnemen</button></p>
      )}
      {HOUSEHOLD.map((field) => (
        <label key={field.key} className="an-field">
          <span>{field.label}</span>
          <select value={household[field.key] ?? ''} onChange={(e) => change(field.key, e.target.value)}>
            <option value="">Niet ingevuld</option>
            {[...field.options, ...(household[field.key] && !field.options.includes(household[field.key] ?? '') ? [household[field.key] ?? ''] : [])]
              .map((o) => <option key={o} value={o}>{o}</option>)}
          </select>
        </label>
      ))}
    </div>
  )
}

