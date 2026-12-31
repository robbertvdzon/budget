import { useMemo, useState } from 'react'
import { categoryMap, deleteChoice, lineOf, saveChoice, saveLines, type Choice, type Post, type State } from '../store'
import { spread } from '../fill'
import { euro, parseEuro, parseSignedEuro, today } from '../format'
import { Icon, Sheet } from '../ui'
import { lastYearOf } from './Saving'

const dateLong = (iso: string) => new Date(iso).toLocaleDateString('nl-NL', { day: 'numeric', month: 'long', year: 'numeric' })
const money = (v: number | null) => (v === null ? '' : String(v).replace('.', ','))
/** Wat een bezuiniging per jaar scheelt, in centen (0 als een bedrag ontbreekt). */
export const savedPerYear = (c: Choice) => (c.kind === 'SAVED' && c.beforeMonth !== null && c.afterMonth !== null ? Math.round((c.beforeMonth - c.afterMonth) * 1200) : 0)

/**
 * Een keuze vastleggen of wijzigen: een doorgevoerde bezuiniging (met bedrag voor en na) of iets dat
 * bewust zo blijft. Na een nieuwe bezuiniging bij een post: per budget het jaarbedrag met de hand
 * aanpassen, of overslaan.
 */
export function ChoiceSheet({ s, post, choice, onClose }: { s: State; post?: Post; choice?: Choice; onClose: () => void }) {
  const categories = categoryMap(s)
  const linked = post ?? s.posts.find((p) => p.id === choice?.postId)
  const usual = useMemo(() => (linked ? Math.round((lastYearOf(s, categories, [linked]).get(linked.id) ?? 0) / 12) : 0), [linked?.id, s.rev])
  const [kind, setKind] = useState<'SAVED' | 'KEPT'>(choice?.kind ?? 'SAVED')
  const [date, setDate] = useState(choice?.date ?? today())
  const [title, setTitle] = useState(choice?.title ?? (linked && linked.type !== 'O' ? `${linked.name}: ` : ''))
  const [before, setBefore] = useState(choice ? money(choice.beforeMonth) : usual > 0 ? String(Math.round(usual / 100)) : '')
  const [after, setAfter] = useState(choice ? money(choice.afterMonth) : '')
  const [note, setNote] = useState(choice?.note ?? '')
  const [categoryId, setCategoryId] = useState<number | ''>(linked?.categoryId ?? s.categories.find((c) => c.name === choice?.categoryName)?.id ?? '')
  const [step, setStep] = useState<'form' | 'budgets'>('form')
  const beforeEuro = before.trim() ? parseEuro(before) : null
  const afterEuro = after.trim() ? parseEuro(after) : null
  const perYear = beforeEuro !== null && afterEuro !== null ? Math.round((beforeEuro - afterEuro) * 1200) : 0

  const save = async () => {
    const done = await saveChoice({
      id: choice?.id, kind, date, title, note, postId: linked?.id ?? null, categoryId: categoryId === '' ? null : categoryId,
      beforeMonth: kind === 'SAVED' ? beforeEuro : null, afterMonth: kind === 'SAVED' ? afterEuro : null,
    })
    if (!done) return
    if (!choice && kind === 'SAVED' && linked && s.budgets.length > 0) setStep('budgets')
    else onClose()
  }

  if (step === 'budgets' && linked) return <BudgetStep s={s} post={linked} afterMonth={afterEuro} onClose={onClose} />

  return (
    <Sheet title={choice ? 'Keuze wijzigen' : 'Keuze vastleggen'} onClose={onClose}>
      <div className="segmented choice-kind" role="group" aria-label="Soort keuze">
        <button className={kind === 'SAVED' ? 'is-active' : ''} aria-pressed={kind === 'SAVED'} onClick={() => setKind('SAVED')}>Bezuinigd</button>
        <button className={kind === 'KEPT' ? 'is-active' : ''} aria-pressed={kind === 'KEPT'} onClick={() => setKind('KEPT')}>Bewust gehouden</button>
      </div>
      <label className="field">
        <span>Wat</span>
        <input className="input" value={title} maxLength={200} autoFocus
          placeholder={kind === 'SAVED' ? 'Bijvoorbeeld: ander abonnement genomen, of opgezegd' : 'Bijvoorbeeld: sportschool houden we'}
          onChange={(e) => setTitle(e.target.value)} />
      </label>
      {!linked && (
        <label className="field">
          <span>Categorie</span>
          <select className="input" value={categoryId} onChange={(e) => setCategoryId(e.target.value ? Number(e.target.value) : '')}>
            <option value="">Geen</option>
            {s.categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </label>
      )}
      <label className="field">
        <span>Datum</span>
        <input className="input" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
      </label>
      {kind === 'SAVED' && (
        <div className="choice-amounts">
          <label className="field">
            <span>Was per maand</span>
            <input className="input" inputMode="decimal" value={before} placeholder="0" onChange={(e) => setBefore(e.target.value)} />
          </label>
          <label className="field">
            <span>Wordt per maand</span>
            <input className="input" inputMode="decimal" value={after} placeholder="0 bij opzeggen" onChange={(e) => setAfter(e.target.value)} />
          </label>
        </div>
      )}
      {kind === 'SAVED' && perYear !== 0 && <p className="muted small">{perYear > 0 ? `Scheelt ${euro(perYear)} per jaar.` : `Kost ${euro(-perYear)} per jaar meer.`}</p>}
      {kind === 'SAVED' && usual > 0 && !choice && <p className="muted small">De laatste 12 maanden gemiddeld {euro(usual)} per maand.</p>}
      <label className="field">
        <span>{kind === 'SAVED' ? 'Notitie' : 'Waarom'}</span>
        <input className="input" value={note} maxLength={500} placeholder={kind === 'SAVED' ? 'Bijvoorbeeld: contract tot mei 2028' : 'Bijvoorbeeld: belangrijk voor de gezondheid'}
          onChange={(e) => setNote(e.target.value)} />
      </label>
      <div className="button-row">
        {choice && (
          <button className="button button-danger" disabled={s.busy > 0} onClick={async () => { if (await deleteChoice(choice)) onClose() }}>Uit het logboek</button>
        )}
        <button className="button" onClick={onClose}>Annuleren</button>
        <button className="button button-primary" disabled={s.busy > 0 || !title.trim() || (kind === 'SAVED' && (before.trim() !== '' && beforeEuro === null || after.trim() !== '' && afterEuro === null))} onClick={save}>Bewaren</button>
      </div>
    </Sheet>
  )
}

/** Na een bezuiniging: per budget het jaarbedrag van de post met de hand aanpassen. Niets gaat vanzelf. */
function BudgetStep({ s, post, afterMonth, onClose }: { s: State; post: Post; afterMonth: number | null; onClose: () => void }) {
  const budgets = [...s.budgets].sort((a, b) => Number(b.active) - Number(a.active))
  const yearOf = (budgetId: number) => (lineOf(s, s.budgets.find((b) => b.id === budgetId), post.id) ?? []).reduce((a, v) => a + v, 0)
  const [values, setValues] = useState<Record<number, string>>(() => Object.fromEntries(budgets.map((b) => [b.id, String(Math.round(yearOf(b.id) / 100))])))
  const suggestion = afterMonth !== null ? Math.round(afterMonth * 12) : null
  const changed = budgets.filter((b) => {
    const euros = parseSignedEuro(values[b.id] ?? '')
    return euros !== null && Math.round(euros) !== Math.round(yearOf(b.id) / 100)
  })
  const save = async () => {
    if (changed.length === 0) return onClose()
    const done = await saveLines(changed.map((b) => ({ budgetId: b.id, postId: post.id, months: spread(lineOf(s, b, post.id), parseSignedEuro(values[b.id])!) })),
      `${post.name}: ${changed.length === 1 ? '1 budget' : `${changed.length} budgetten`} aangepast.`)
    if (done) onClose()
  }
  return (
    <Sheet title="Budgetten aanpassen?" onClose={onClose}>
      <p className="muted small">De bezuiniging is bewaard. Wil je ook de budgetten aanpassen? Bedragen per jaar voor {post.name}; laat staan wat je niet wilt veranderen.</p>
      {budgets.map((b) => (
        <label key={b.id} className="field choice-budget">
          <span>{b.active ? '★ ' : ''}{b.name} <small className="muted">nu {euro(yearOf(b.id))}</small></span>
          <span className="choice-budget-input">
            <input className="input" inputMode="decimal" value={values[b.id] ?? ''} onChange={(e) => setValues({ ...values, [b.id]: e.target.value })} />
            {suggestion !== null && (
              <button className="link small" onClick={() => setValues({ ...values, [b.id]: String(suggestion) })}>{euro(suggestion * 100)}</button>
            )}
          </span>
        </label>
      ))}
      <div className="button-row">
        <button className="button" onClick={onClose}>Overslaan</button>
        <button className="button button-primary" disabled={s.busy > 0} onClick={save}>{changed.length ? `${changed.length === 1 ? '1 budget' : `${changed.length} budgetten`} aanpassen` : 'Klaar'}</button>
      </div>
    </Sheet>
  )
}

/** De keuzes als lijst: nieuwste boven. Een regel opent de keuze om te wijzigen. */
export function ChoiceList({ s, choices }: { s: State; choices: Choice[] }) {
  const [editing, setEditing] = useState<Choice | null>(null)
  return (
    <>
      <div className="choice-list">
        {choices.map((c) => {
          const year = savedPerYear(c)
          return (
            <button key={c.id} className="choice-row" onClick={() => setEditing(c)}>
              <span className={`choice-icon${c.kind === 'KEPT' ? ' is-kept' : ''}`}><Icon name={c.kind === 'SAVED' ? 'scissors' : 'check'} size={16} /></span>
              <span className="row-main">
                <span className="row-title">{c.title}</span>
                <span className="row-sub">
                  {dateLong(c.date)}{c.categoryName && ` · ${c.categoryName}`}
                  {c.kind === 'SAVED' && c.beforeMonth !== null && c.afterMonth !== null && ` · ${euro(c.beforeMonth * 100)} → ${euro(c.afterMonth * 100)} per maand`}
                  {c.kind === 'KEPT' && ' · bewust gehouden'}
                  {c.note && ` · ${c.note}`}
                </span>
              </span>
              {year !== 0 && <span className={`choice-year${year > 0 ? ' is-saved' : ''}`}>{year > 0 ? `− ${euro(year)}` : `+ ${euro(-year)}`}<small>per jaar</small></span>}
            </button>
          )
        })}
      </div>
      {editing && <ChoiceSheet s={s} choice={editing} onClose={() => setEditing(null)} />}
    </>
  )
}

/** Op de pagina Bezuinigen: wat al gedaan is, met het totaal per jaar, en een knop voor een nieuwe keuze. */
export function ChoicesSection({ s }: { s: State }) {
  const [adding, setAdding] = useState(false)
  const total = s.choices.reduce((sum, c) => sum + savedPerYear(c), 0)
  const first = s.choices.length ? s.choices[s.choices.length - 1].date.slice(0, 4) : ''
  return (
    <section className="choices-section">
      <div className="section-head">
        <h2>Al gedaan</h2>
        <button className="button" onClick={() => setAdding(true)}><Icon name="plus" size={16} /> Keuze vastleggen</button>
      </div>
      {s.choices.length === 0 ? (
        <p className="muted small">Hier bewaar je bezuinigingen die je hebt doorgevoerd, zoals een ander abonnement of iets opgezegd, en dingen die je bewust houdt. Het logboek blijft staan, ook als je de post later weggooit, en de AI-analyse houdt er rekening mee.</p>
      ) : (
        <div className="card">
          {total > 0 && <p className="choice-total">Sinds {first} bespaard: <b>{euro(total)} per jaar</b></p>}
          <ChoiceList s={s} choices={s.choices} />
        </div>
      )}
      {adding && <ChoiceSheet s={s} onClose={() => setAdding(false)} />}
    </section>
  )
}

/** Op de pagina van een post: de keuzes die bij deze post horen, en een knop om er een vast te leggen. */
export function PostChoices({ s, post }: { s: State; post: Post }) {
  const [adding, setAdding] = useState(false)
  const own = s.choices.filter((c) => c.postId === post.id)
  return (
    <section className="choices-section">
      {own.length > 0 && <div className="card"><ChoiceList s={s} choices={own} /></div>}
      <div className="button-row button-row-start">
        <button className="button" onClick={() => setAdding(true)}><Icon name="scissors" size={16} /> Bezuiniging of keuze vastleggen</button>
      </div>
      {adding && <ChoiceSheet s={s} post={post} onClose={() => setAdding(false)} />}
    </section>
  )
}
