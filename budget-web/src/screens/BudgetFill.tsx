import { Fragment, useEffect, useMemo, useState } from 'react'
import {
  activeBudget, categoryMap, isPast, lineOf, period, postsOf, saveLines, savePost, useStore, type Budget, type Category, type LineChange, type Post, type PostDraft, type State,
} from '../store'
import { pastOf, setLook, useLook } from '../outlook'
import { isMonthly, isTimes, money, pattern, shape, timesPerYear, uniform, type Pattern, type Rhythm } from '../fill'
import { euro, monthShort, parseSignedEuro, plural, today } from '../format'
import { Empty, PageHeader } from '../ui'
import { SavingChip } from './Saving'

const MONTHS = Array.from({ length: 12 }, (_, i) => i)
const SHORT = MONTHS.map((i) => monthShort(`2000-${String(i + 1).padStart(2, '0')}`))
const RHYTHMS: { value: string; label: string }[] = [
  { value: 'R1', label: 'elke maand' }, { value: 'R3', label: 'elk kwartaal' }, { value: 'R6', label: 'elk halfjaar' },
  { value: 'R12', label: 'elk jaar' }, { value: 'T', label: '… keer per jaar' }, { value: 'R0', label: 'wisselend per maand' },
  { value: 'E', label: 'eenmalig' },
]
/** Een bedrag in centen als invoertekst: "117,60", "183". */
const text = (cents: number) => (cents % 100 === 0 ? String(cents / 100) : (cents / 100).toFixed(2).replace('.', ','))
const centsOf = (value: string) => Math.round((parseSignedEuro(value) ?? 0) * 100)
const sum = (list: number[]) => list.reduce((total, v) => total + v, 0)
const same = (a: number[] | null, b: number[] | null) => JSON.stringify(a) === JSON.stringify(b)

/** Wat je op dit scherm per post kunt wijzigen: het ritme en per budget de twaalf bedragen (centen, `null` = niet in dat budget). */
interface Draft {
  rhythm: Rhythm
  lines: (number[] | null)[]
}
/** Wat er over een post bekend is uit de betalingen van de laatste twaalf maanden. */
interface History {
  /** Per maand van de laatste twaalf (de oudste eerst) wat er betaald is, en welke maanden dat zijn. */
  amounts: number[]
  months: string[]
  pattern: Pattern
  /** Per maand van het jaar (0 = januari) wat er betaald is. */
  byMonth: number[]
  total: number
  /** Het laatste bedrag dat betaald is. */
  last: number
  /** Gemiddeld per volle maand. */
  average: number
  /** Gemiddeld per betaling, voor een post die niet elke maand valt. */
  perTime: number
  lastThree: number
  highest: number
}

/** In welke maand een post valt: zijn startmaand, anders de eerste maand in het actieve budget of met een betaling. */
function rhythmOf(p: Post, line: number[] | undefined, history: History, year: number): Rhythm {
  const type = p.type
  // Zoveel keer per jaar: elke maand een gelijk deel, vanaf de startmaand als de post pas in het budgetjaar begint.
  if (type === 'R' && p.times > 0) return { type, every: 0, times: p.times, month: p.start.slice(0, 4) === String(year) ? Number(p.start.slice(5, 7)) - 1 : 0 }
  const every = type === 'R' ? p.every : 1
  let month = p.start ? Number(p.start.slice(5, 7)) - 1 : -1
  if (month < 0 && line) month = line.findIndex((v) => v > 0)
  if (month < 0) month = history.byMonth.findIndex((v) => v > 0)
  if (type === 'R' && every > 1 && month >= every) month %= every
  return { type, every, month: Math.max(0, month) }
}
const rhythmValue = (r: Rhythm) => (r.type === 'E' ? 'E' : isTimes(r) ? 'T' : `R${r.every}`)
const rhythmLabel = (r: Rhythm) => (isTimes(r) ? `${r.times}× per jaar` : RHYTHMS.find((x) => x.value === rhythmValue(r))!.label)
/** Wordt een bedrag gemiddeld per maand vergeleken (elke maand, wisselend), of per keer? */
const perMonth = (r: Rhythm) => isMonthly(r) || (r.every === 0 && !isTimes(r))

/**
 * Budgetten invullen voor een hele categorie in één keer: per post een regel, met ernaast wat er het
 * afgelopen jaar echt betaald is en een kolom per budget. Ook het ritme van een post is hier te zetten.
 */
export function BudgetFill({ id }: { id: number }) {
  const s = useStore()
  const category = categoryMap(s).get(id)
  if (!category) return <div className="page"><PageHeader title="Budgetten invullen" backTo="#/categorieen" /><Empty icon="target" title="Deze categorie bestaat niet meer" /></div>
  if (s.budgets.length === 0) {
    return (
      <div className="page">
        <PageHeader title="Budgetten invullen" backTo={`#/categorie/${id}?v=posten`} />
        <Empty icon="target" title="Er is nog geen budget">Maak eerst een budget aan bij Categorieën, onder Budgetten.</Empty>
      </div>
    )
  }
  return <Fill s={s} category={category} />
}

function Fill({ s, category }: { s: State; category: Category }) {
  const look = useLook()
  const perYear = look.per === 'Y'
  const income = category.kind === 'INCOME'
  const current = activeBudget(s)!
  const budgets = [current, ...s.budgets.filter((b) => b.id !== current.id)]
  const past = useMemo(() => pastOf(s, 'last'), [s.rev])
  const posts = useMemo(() => postsOf(s, category.id).filter((p) => !isPast(p) || budgets.some((b) => sum(lineOf(s, b, p.id) ?? []) > 0)), [s.rev, category.id])

  const histories = useMemo(() => new Map(posts.map((p): [number, History] => {
    const amounts = past.months.map((ym) => Math.max(0, (income ? -1 : 1) * (period(s, ym).byPost.get(p.id)?.net ?? 0)))
    const byMonth = MONTHS.map(() => 0)
    past.months.forEach((ym, i) => { byMonth[Number(ym.slice(5, 7)) - 1] += amounts[i] })
    const full = past.months.flatMap((ym, i) => (past.full.includes(ym) ? [amounts[i]] : []))
    const paid = amounts.filter((v) => v > 0)
    return [p.id, {
      amounts, months: past.months, byMonth, pattern: pattern(amounts, past.months), total: sum(amounts), last: paid.at(-1) ?? 0,
      average: full.length ? sum(full) / full.length : 0, perTime: paid.length ? sum(paid) / paid.length : 0, lastThree: full.length ? sum(full.slice(-3)) / Math.min(3, full.length) : 0, highest: Math.max(0, ...full),
    }]
  })), [s.rev, posts, past])

  const original = useMemo(() => new Map(posts.map((p): [number, Draft] => {
    const lines = budgets.map((b) => lineOf(s, b, p.id) ?? null)
    return [p.id, { rhythm: rhythmOf(p, lines[0] ?? lines.find(Boolean) ?? undefined, histories.get(p.id)!, current.year), lines }]
  })), [s.rev, posts, histories])
  const [drafts, setDrafts] = useState(original)
  useEffect(() => setDrafts(original), [original])
  const [open, setOpen] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)

  const update = (postId: number, change: (d: Draft) => Draft) => setDrafts((all) => new Map(all).set(postId, change(all.get(postId)!)))
  /** Eén bedrag per keer in een budget; leeg haalt de post niet uit het budget, maar zet hem op nul. */
  const setAmount = (postId: number, column: number, cents: number) =>
    update(postId, (d) => ({ ...d, lines: d.lines.map((line, c) => (c === column ? shape(cents, d.rhythm) : line)) }))
  const setAll = (postId: number, cents: number) => update(postId, (d) => ({ ...d, lines: d.lines.map(() => shape(cents, d.rhythm)) }))
  const setMonth = (postId: number, column: number, month: number, cents: number) =>
    update(postId, (d) => ({ ...d, lines: d.lines.map((line, c) => (c === column ? (line ?? MONTHS.map(() => 0)).map((v, i) => (i === month ? cents : v)) : line)) }))
  /** Een ander ritme: het jaarbedrag blijft gelijk en valt voortaan in de maanden van het nieuwe ritme. */
  const setRhythm = (postId: number, rhythm: Rhythm) => update(postId, (d) => ({
    rhythm,
    lines: d.lines.map((line) => {
      if (!line) return null
      // Alleen een ander aantal keer: het bedrag per keer blijft, het jaarbedrag groeit of krimpt mee.
      const perTime = isTimes(d.rhythm) && isTimes(rhythm) ? uniform(line, d.rhythm) : null
      return shape(perTime ?? Math.round(sum(line) / timesPerYear(rhythm)), rhythm)
    }),
  }))
  const copyColumn = (column: number) => setDrafts((all) => new Map([...all].map(([postId, d]) => [postId, { ...d, lines: d.lines.map((line, c) => (c === column ? d.lines[0] : line)) }])))

  const rhythmChanged = posts.filter((p) => JSON.stringify(drafts.get(p.id)?.rhythm) !== JSON.stringify(original.get(p.id)?.rhythm))
  const lineChanges: LineChange[] = posts.flatMap((p) => budgets.flatMap((b, c) => {
    const now = drafts.get(p.id)?.lines[c] ?? null
    return same(now, original.get(p.id)?.lines[c] ?? null) ? [] : [{ budgetId: b.id, postId: p.id, months: now ? now.map((v) => v / 100) : null }]
  }))
  const changes = rhythmChanged.length + lineChanges.length

  const save = async () => {
    setBusy(true)
    try {
      for (const p of rhythmChanged) {
        const r = drafts.get(p.id)!.rhythm
        const firstPaid = histories.get(p.id)!.amounts.findIndex((v) => v > 0)
        // Eenmalig zonder datum valt in het jaar van het actieve budget; een ritme loopt vanaf de eerste betaling.
        const year = (p.start || (r.type === 'E' ? String(current.year) : firstPaid >= 0 ? past.months[firstPaid] : today())).slice(0, 4)
        const start = isTimes(r) ? (r.month > 0 ? `${current.year}-${String(r.month + 1).padStart(2, '0')}` : p.start)
          : r.type === 'E' || r.every > 1 || p.start ? `${year}-${String(r.month + 1).padStart(2, '0')}` : ''
        const draft: PostDraft = {
          id: p.id, categoryId: p.categoryId, name: p.name, description: p.description, type: r.type, level: p.level, payment: p.payment,
          every: r.type === 'E' ? 1 : r.every, times: isTimes(r) ? r.times! : 0, start, end: r.type === 'E' ? start : p.type === 'E' ? '' : p.end, householdAmount: p.householdAmount,
        }
        if ((await savePost(draft, {}, `${p.name}: ${rhythmLabel(r)}.`)) === null) return
      }
      if (lineChanges.length > 0) await saveLines(lineChanges, plural(lineChanges.length, 'bedrag opgeslagen.', 'bedragen opgeslagen.'))
    } finally {
      setBusy(false)
    }
  }

  const groups = [
    { title: income ? 'Komt terug' : 'Terugkerend', list: posts.filter((p) => p.type === 'R') },
    { title: 'Eenmalig', list: posts.filter((p) => p.type === 'E') },
    { title: 'Overig', list: posts.filter((p) => p.type === 'O') },
  ].filter((g) => g.list.length > 0)
  const totals = budgets.map((_, c) => sum(posts.map((p) => sum(drafts.get(p.id)?.lines[c] ?? []))))
  const realTotal = sum(posts.map((p) => histories.get(p.id)!.total))
  const style = { '--budgets': budgets.length } as React.CSSProperties

  return (
    <div className="page page-fill has-footer">
      <PageHeader title="Budgetten invullen" backTo={`#/categorie/${category.id}?v=posten`} wrap />
      <p className="muted category-about"><span className="nature is-fixed">{category.name}</span>Vul per post in wat je verwacht. Ernaast staat wat er de laatste 12 maanden echt is {income ? 'ontvangen' : 'betaald'}.</p>

      <div className="toolbar">
        <div className="segmented" role="group" aria-label="Bedragen">
          <button className={!perYear ? 'is-active' : ''} aria-pressed={!perYear} onClick={() => setLook({ per: 'M' })}>Per maand</button>
          <button className={perYear ? 'is-active' : ''} aria-pressed={perYear} onClick={() => setLook({ per: 'Y' })}>Per jaar</button>
        </div>
        <div className="bf-legend">
          <span><i className="bf-sw" /> {income ? 'ontvangen' : 'betaald'}</span>
          <span><i className="bf-sw is-new" /> nieuw bedrag</span>
          <span><i className="bf-sw is-line" /> {current.name}</span>
          <span><i className="bf-sw is-lower" /> lager dan {current.name}</span>
        </div>
      </div>

      <div className="bf" style={style}>
        <div className="card bf-table">
          <div className="bf-row bf-head">
            <div className="bf-post">Post</div>
            <div className="bf-spark">{income ? 'Ontvangen' : 'Betaald'}, laatste 12 maanden</div>
            <div className="bf-num bf-real">Werkelijk<small>{perYear ? 'in 12 maanden' : 'gemiddeld'}</small></div>
            {budgets.map((b, c) => (
              <div key={b.id} className="bf-num bf-col">
                <strong>{b.active && '★ '}{b.name}</strong>
                {c === 0 ? <small>actief</small> : <button className="link" onClick={() => copyColumn(c)}>← kopieer</button>}
              </div>
            ))}
          </div>
          {groups.map((g) => (
            <Fragment key={g.title}>
              <div className="bf-group">{g.title}</div>
              {g.list.map((p) => (
                <PostRow key={p.id} post={p} budgets={budgets} draft={drafts.get(p.id)!} original={original.get(p.id)!} history={histories.get(p.id)!}
                  perYear={perYear} income={income} open={open === p.id} onOpen={() => setOpen(open === p.id ? null : p.id)}
                  onAmount={(c, cents) => setAmount(p.id, c, cents)} onAll={(cents) => setAll(p.id, cents)} onMonth={(c, m, cents) => setMonth(p.id, c, m, cents)}
                  onRhythm={(r) => setRhythm(p.id, r)} />
              ))}
            </Fragment>
          ))}
          <div className="bf-row bf-foot">
            <div className="bf-post">{category.name} samen</div>
            <div className="bf-spark" />
            <div className="bf-num bf-real">{euro(perYear ? realTotal : realTotal / 12)}</div>
            {budgets.map((b, c) => <div key={b.id} className="bf-num bf-col">{euro(perYear ? totals[c] : totals[c] / 12)}<small>{perYear ? 'per jaar' : 'per maand'}</small></div>)}
          </div>
        </div>
      </div>

      {changes > 0 && (
        <div className="save-bar">
          <span>{plural(changes, 'wijziging', 'wijzigingen')}</span>
          <button className="button button-small" disabled={busy} onClick={() => setDrafts(original)}>Annuleren</button>
          <button className="button button-small button-primary" disabled={busy || s.busy > 0} onClick={() => void save()}>Opslaan</button>
        </div>
      )}
    </div>
  )
}

/** Een invoerveld dat pas bij verlaten (of Enter) doorgeeft wat er staat, zodat je rustig kunt typen. */
export function Amount({ value, placeholder, label, className, onCommit }: { value: string; placeholder: string; label: string; className?: string; onCommit: (text: string) => void }) {
  const [edit, setEdit] = useState<string | null>(null)
  const commit = () => {
    if (edit !== null && edit !== value) onCommit(edit)
    setEdit(null)
  }
  return (
    <input className={className} value={edit ?? value} placeholder={placeholder} inputMode="decimal" aria-label={label}
      onFocus={(event) => event.target.select()} onChange={(event) => setEdit(event.target.value)} onBlur={commit}
      onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur() }} />
  )
}

function PostRow({ post, budgets, draft, original, history, perYear, income, open, onOpen, onAmount, onAll, onMonth, onRhythm }: {
  post: Post; budgets: Budget[]; draft: Draft; original: Draft; history: History; perYear: boolean; income: boolean; open: boolean
  onOpen: () => void; onAmount: (column: number, cents: number) => void; onAll: (cents: number) => void
  onMonth: (column: number, month: number, cents: number) => void; onRhythm: (r: Rhythm) => void
}) {
  const r = draft.rhythm
  const times = timesPerYear(r)
  const other = post.type === 'O'
  /** Wat in een veld staat: per jaar het hele jaar, anders per maand of per keer. */
  const shown = (perTime: number) => (perYear ? perTime * times : perTime)
  const unit = perYear ? 'per jaar' : isMonthly(r) ? 'per maand' : 'per keer'
  const p = history.pattern
  const max = Math.max(1, ...history.amounts, uniform(draft.lines[0] ?? [], r) ?? 0)
  const activeValue = draft.lines[0] ? uniform(draft.lines[0], r) : null
  const suggestions: [string, number][] = other
    ? [['Gemiddeld', history.average], ['Laatste 3 mnd', history.lastThree], ['Hoogste maand', history.highest]]
    : [['Laatste', history.last], ['Gemiddeld', perMonth(r) ? history.average : history.perTime]]
  const month = (value: number) => onRhythm({ ...r, month: value })

  return (
    <div className={`bf-row${other ? ' is-other' : ''}`}>
      <div className="bf-post">
        <div className="bf-title">
          <a className="bf-name" href={`#/post/${post.id}`}>{other ? 'Overig' : post.name}</a>
          <span className={`bf-tag${p.tone ? ` is-${p.tone}` : ''}`}>{p.text}</span>
          {!income && <SavingChip post={post} busy={false} />}
        </div>
        <div className="bf-meta">
          {other ? <span className="bf-tag">al het andere in deze categorie</span> : (
            <>
              <select value={rhythmValue(r)} aria-label={`Hoe vaak, ${post.name}`} onChange={(event) => {
                const v = event.target.value
                onRhythm(v === 'E' ? { type: 'E', every: 1, month: r.month }
                  : v === 'T' ? { type: 'R', every: 0, times: Math.max(1, history.amounts.filter((a) => a > 0).length) || 10, month: 0 }
                    : { type: 'R', every: Number(v.slice(1)), month: r.month % Math.max(1, Number(v.slice(1))) })
              }}>
                {RHYTHMS.map((x) => <option key={x.value} value={x.value}>{x.label}</option>)}
              </select>
              {isTimes(r) && (
                <span className="bf-times">
                  <input value={r.times} inputMode="numeric" aria-label={`Keer per jaar, ${post.name}`}
                    onChange={(event) => onRhythm({ ...r, times: Math.max(1, Math.min(52, Number(event.target.value.replace(/\D/g, '')) || 1)) })} />
                  × per jaar
                </span>
              )}
              {!isMonthly(r) && r.every !== 0 && (
                <select value={r.month} aria-label={`Maand, ${post.name}`} onChange={(event) => month(Number(event.target.value))}>
                  {MONTHS.filter((i) => r.type === 'E' || i < r.every).map((i) => <option key={i} value={i}>{r.type === 'E' ? 'in' : 'vanaf'} {SHORT[i]}</option>)}
                </select>
              )}
            </>
          )}
          {suggestions.filter(([, v]) => v > 0).map(([label, v]) => (
            <button key={label} className="bf-chip" onClick={() => onAll(Math.round(v))}>{label} {money(shown(Math.round(v)))}</button>
          ))}
          <button className="bf-chip is-link" aria-expanded={open} onClick={onOpen}>{open ? 'Maanden verbergen' : 'Per maand…'}</button>
        </div>
      </div>

      <div className="bf-spark">
        <div className="bf-bars" aria-label={`${income ? 'Ontvangen' : 'Betaald'} per maand: ${history.amounts.map((v) => euro(v)).join(', ')}`}>
          {history.amounts.map((v, i) => (
            <i key={i} className={!v ? 'is-zero' : (p.from !== null && i >= p.from) || p.odd === i ? 'is-new' : ''} style={{ height: `${Math.max(2, (v / max) * 40)}px` }} title={`${SHORT[i]}: ${euro(v)}`} />
          ))}
          {activeValue !== null && activeValue > 0 && perMonth(r) && <span className="bf-line" style={{ bottom: `${(activeValue / max) * 40}px` }} />}
        </div>
        <div className="bf-axis"><span>{history.months[0] && monthShort(history.months[0])}</span><span>{history.months.at(-1) && monthShort(history.months.at(-1)!)}</span></div>
      </div>

      <div className="bf-num bf-real">
        <strong>{money(perYear ? history.total : perMonth(r) ? history.average : history.perTime)}</strong>
        <small>{perYear ? 'in 12 maanden' : perMonth(r) ? 'per maand' : isTimes(r) ? `per keer · ${history.amounts.filter((a) => a > 0).length}×` : 'per keer'}</small>
      </div>

      {budgets.map((b, c) => {
        const line = draft.lines[c]
        const value = line ? uniform(line, r) : null
        const differs = !same(line, original.lines[c])
        const lower = c > 0 && line && draft.lines[0] && sum(line) < sum(draft.lines[0])
        const equal = c > 0 && same(line, draft.lines[0])
        const classes = ['bf-input', equal ? 'is-same' : '', lower ? 'is-lower' : '', differs ? 'is-changed' : ''].join(' ')
        return (
          <div key={b.id} className="bf-col bf-cell">
            <span className="bf-label">{b.name}</span>
            <Amount className={classes} value={line && value !== null ? text(shown(value)) : ''} label={`${post.name}, ${b.name}, ${unit}`}
              placeholder={!line ? '–' : 'verschilt'}
              onCommit={(t) => onAmount(c, Math.round(centsOf(t) / (perYear ? times : 1)))} />
            <small>{!line ? 'niet in budget' : value === null ? `verschilt · ${euro(perYear ? sum(line) : sum(line) / 12)} ${perYear ? 'per jaar' : 'per maand'}` : unit}</small>
          </div>
        )
      })}

      {open && (
        <div className="bf-months">
          <span />
          {SHORT.map((m) => <span key={m} className="bf-m">{m}</span>)}
          <span className="bf-ml">{income ? 'Ontvangen' : 'Betaald'}</span>
          {history.byMonth.map((v, i) => <span key={i} className="bf-mv">{v ? euro(v).replace('€\u00a0', '') : '–'}</span>)}
          {budgets.map((b, c) => (
            <Fragment key={b.id}>
              <span className="bf-ml">{b.name}</span>
              {MONTHS.map((i) => (
                <Amount key={i} className="bf-minput" value={draft.lines[c]?.[i] ? text(draft.lines[c]![i]) : ''} placeholder="–" label={`${b.name}, ${SHORT[i]}`}
                  onCommit={(t) => onMonth(c, i, centsOf(t))} />
              ))}
            </Fragment>
          ))}
        </div>
      )}
    </div>
  )
}
