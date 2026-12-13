import { useEffect, useMemo, useRef, useState } from 'react'
import {
  assign, byMerchant, categoryMap, deriveRules, describeRule, review, setMixed, undo, useStore,
  type AssignItem, type Category, type Group, type Option, type State,
} from '../store'
import { amount, count, day, euro, plural } from '../format'
import { CategoryBadge, CategoryPicker, Empty, go, Icon, Sheet, showTxn } from '../ui'

const label = (c: Category) => `${c.icon} ${c.name}`

/** Deelt een hele kaart in: een losse betaling krijgt een eigen keuze, een tegenpartij een regel. */
function fileGroup(group: Group, category: Category) {
  if (group.single) {
    return assign([{ txns: [group.txns[0].n], categoryId: category.id }], [], `${group.name} → ${label(category)}.`, [group.id])
  }
  const many = group.txns.length > 1 ? ` (${count(group.txns.length)} betalingen)` : ''
  return assign([{ merchantKey: group.key, categoryId: category.id }], [], `${group.name} → ${label(category)}${many}. Geldt ook voor nieuwe betalingen.`, [group.id])
}

/**
 * Deelt één soort betaling van een tegenpartij in (bijvoorbeeld de wegenbelasting bij de
 * Belastingdienst). De app zoekt zelf een regel die precies deze betalingen vangt.
 */
function fileOption(s: State, group: Group, option: Option, category: Category) {
  // Het laatste voorstel van een kaart sluit de tegenpartij af: dan volstaat de gewone regel op naam
  // (eerder gemaakte, preciezere regels gaan daar toch voor).
  if (option.txns.length === group.txns.length) return fileGroup(group, category)
  const rules = deriveRules(byMerchant(s).get(group.key) ?? group.txns, option.txns, category.id)
  const what = `${plural(option.txns.length, 'betaling', 'betalingen')} van ${group.name} → ${label(category)}`
  if (rules) {
    const words = rules.map((r) => r.contains).filter(Boolean).map((word) => `‘${word}’`)
    const how = words.length > 0 ? `Herkend aan ${words.join(' of ')}` : `Regel: ${describeRule(s, rules[0])}`
    return assign([], rules, `${what}. ${how}.`)
  }
  return assign([{ txns: option.txns.map((t) => t.n), categoryId: category.id }], [], `${what}. Alleen deze; nieuwe betalingen komen weer langs.`)
}

export function Review() {
  const s = useStore()
  const data = review(s)
  const [view, setView] = useState<'list' | 'bulk'>('list')
  const [query, setQuery] = useState('')
  const [flow, setFlow] = useState(false)
  const groups = useMemo(() => {
    const needle = query.trim().toLowerCase()
    return data.groups.filter((g) => !s.hidden.has(g.id) && (!needle || g.name.toLowerCase().includes(needle) || g.detail.toLowerCase().includes(needle)))
  }, [data, s.hidden, query])
  const percent = data.total === 0 ? 100 : Math.floor((data.done / data.total) * 100)

  return (
    <div className="page">
      <header className="page-header">
        <h1>Nakijken</h1>
      </header>

      <section className="card progress-card">
        <div className="progress-top">
          <strong>{percent}% nagekeken</strong>
          <span className="muted">{data.open === 0 ? 'Alles is ingedeeld' : `nog ${plural(data.open, 'betaling', 'betalingen')}`}</span>
        </div>
        <div className="progress"><div style={{ width: `${percent}%` }} /></div>
        {data.open > 0 && s.rules.length < 5 && (
          <p className="muted small">
            Eén tik deelt alle betalingen van een tegenpartij in, ook de toekomstige. Zo hoef je alles maar één keer te doen.
          </p>
        )}
      </section>

      {data.open === 0 ? (
        <Empty icon="🎉" title="Alles is nagekeken">Nieuwe betalingen die de app niet zeker weet, verschijnen hier vanzelf.</Empty>
      ) : (
        <>
          <button className="button button-primary button-block button-big" onClick={() => setFlow(true)}>
            <Icon name="play" size={18} /> Snel indelen
          </button>
          <p className="muted small center">Je krijgt ze één voor één te zien; één tik per tegenpartij. Of blader hieronder zelf door de lijst.</p>
          <div className="toolbar">
            <div className="segmented" role="tablist">
              <button role="tab" aria-selected={view === 'list'} className={view === 'list' ? 'is-active' : ''} onClick={() => setView('list')}>Eén voor één</button>
              <button role="tab" aria-selected={view === 'bulk'} className={view === 'bulk' ? 'is-active' : ''} onClick={() => setView('bulk')}>Per categorie</button>
            </div>
            <div className="search search-compact">
              <Icon name="search" size={18} />
              <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Zoek" aria-label="Zoek in na te kijken betalingen" />
            </div>
          </div>
          {groups.length === 0 && <p className="muted center">Niets gevonden met “{query}”.</p>}
          {view === 'list' ? <ReviewList s={s} groups={groups} /> : <ReviewBulk s={s} groups={groups} />}
          {flow && <Flow s={s} groups={groups} onClose={() => setFlow(false)} />}
        </>
      )}
    </div>
  )
}

// ---------------------------------------------------------------- snel indelen: de kaarten komen één voor één langs

/** Wat er in één stap wordt ingedeeld: een hele kaart, of één soort betaling van een tegenpartij. */
const stepsOf = (groups: Group[]): Picking[] => groups.flatMap((group) => (group.split ? group.options.map((option) => ({ group, option })) : [{ group }]))
const stepId = (step: Picking) => `${step.group.id}|${step.option?.id ?? ''}`

function Flow({ s, groups, onClose }: { s: State; groups: Group[]; onClose: () => void }) {
  const [skipped, setSkipped] = useState<Set<string>>(new Set())
  const [done, setDone] = useState(0)
  // Eigen geschiedenis, zodat "Terug" ook na een paar tellen en meerdere stappen achter elkaar werkt.
  const [history, setHistory] = useState<{ token: string; text: string }[]>([])
  const toast = s.toast
  useEffect(() => {
    if (toast?.undo) setHistory((list) => (list.some((entry) => entry.token === toast.undo) ? list : [...list.slice(-19), { token: toast.undo!, text: toast.text }]))
  }, [toast?.id])
  useEffect(() => {
    // De melding onderin zou hier de knoppen bedekken; de laatste keuze staat al in de voet van het venster.
    document.body.classList.add('flow-open')
    return () => document.body.classList.remove('flow-open')
  }, [])
  const last = history[history.length - 1]
  const back = () => {
    if (!last) return
    setHistory((list) => list.slice(0, -1))
    undo(last.token)
  }
  const steps = useMemo(() => stepsOf(groups), [groups])
  const queue = steps.filter((step) => !skipped.has(stepId(step)))
  const step = queue[0]
  const categories = categoryMap(s)

  if (!step) {
    return (
      <Sheet title="Snel indelen" onClose={onClose}>
        <Empty icon={skipped.size > 0 ? '👍' : '🎉'} title={skipped.size > 0 ? 'Je bent erdoorheen' : 'Alles is ingedeeld'}>
          {done > 0 && `${plural(done, 'keuze', 'keuzes')} gemaakt. `}
          {skipped.size > 0 && `${plural(skipped.size, 'kaart', 'kaarten')} overgeslagen; die staan nog in de lijst.`}
        </Empty>
        <button className="button button-primary button-block" onClick={onClose}>Klaar</button>
      </Sheet>
    )
  }

  const { group, option } = step
  const txns = option?.txns ?? group.txns
  const total = txns.reduce((sum, t) => sum + t.cents, 0)
  const suggested = (option ? [option] : group.options).map((o) => o.categoryId).filter((id): id is number => id !== null)
  const details = [...new Set(txns.map((t) => t.detail).filter(Boolean))].slice(0, 3)
  const part = option ? `${count(txns.length)} van de ${count(group.txns.length)} betalingen${option.dir === 'BIJ' ? ' (bijschrijvingen)' : option.dir === 'AF' ? ' (afschrijvingen)' : ''}` : ''

  return (
    <CategoryPicker title="Snel indelen" resetKey={stepId(step)} suggested={suggested} incoming={txns.every((t) => t.cents > 0)}
      subtitle={(
        <span className="flow-card">
          <span className="flow-top">
            <strong>{group.name}</strong>
            <span className={`review-amount${total > 0 ? ' is-in' : ''}`}>{group.single ? amount(total) : `${euro(Math.abs(total))}${total > 0 ? ' bij' : ''}`}</span>
          </span>
          <span>{group.single ? day(group.last) : option ? part : `${plural(txns.length, 'betaling', 'betalingen')} · laatste ${day(group.last)}`}</span>
          {details.map((detail) => <span key={detail} className="flow-detail">{detail}</span>)}
          {suggested.length === 0 && <span className="flow-hint">Waar hoort dit bij?</span>}
        </span>
      )}
      footer={(
        <>
          {last && <span className="flow-last"><Icon name="check" size={14} /> {last.text}</span>}
          <span className="muted small">nog {count(queue.length)}</span>
          <button className="button" disabled={!last} onClick={back}><Icon name="undo" size={16} /> Terug</button>
          <button className="button" onClick={() => setSkipped((set) => new Set(set).add(stepId(step)))}>Sla over</button>
        </>
      )}
      onPick={(category) => {
        setDone((value) => value + 1)
        if (option) fileOption(s, group, option, category)
        else fileGroup(group, categories.get(category.id) ?? category)
      }}
      onClose={onClose} />
  )
}

// ---------------------------------------------------------------- één voor één

interface Picking {
  group: Group
  option?: Option
}

function Picker({ s, picking, onClose }: { s: State; picking: Picking; onClose: () => void }) {
  const { group, option } = picking
  const txns = option?.txns ?? group.txns
  const total = txns.reduce((sum, t) => sum + t.cents, 0)
  return (
    <CategoryPicker title={group.name}
      subtitle={group.single ? <>{amount(group.total)} · {day(group.last)}{group.detail && ` · ${group.detail}`}</>
        : <>{plural(txns.length, 'betaling', 'betalingen')}{option?.dir === 'BIJ' ? ' bij' : option?.dir === 'AF' ? ' af' : ''} · {euro(Math.abs(total))}.{!option && ' Je keuze geldt ook voor nieuwe betalingen.'}</>}
      suggested={(option ? [option] : group.options).map((o) => o.categoryId).filter((id): id is number => id !== null)}
      incoming={txns.every((t) => t.cents > 0)}
      onPick={(category) => {
        if (option) fileOption(s, group, option, category)
        else fileGroup(group, category)
        onClose()
      }}
      onClose={onClose} />
  )
}

function ReviewList({ s, groups }: { s: State; groups: Group[] }) {
  const [limit, setLimit] = useState(40)
  const [picking, setPicking] = useState<Picking | null>(null)
  const [focus, setFocus] = useState(-1)
  const listRef = useRef<HTMLDivElement>(null)
  const sentinel = useRef<HTMLDivElement>(null)
  const shown = groups.slice(0, limit)

  useEffect(() => {
    const element = sentinel.current
    if (!element) return
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) setLimit((value) => value + 40)
    }, { rootMargin: '600px' })
    observer.observe(element)
    return () => observer.disconnect()
  }, [groups.length > limit])

  // Toetsenbord: de kaart met de focus blijft na een keuze op dezelfde plek, dus Enter-Enter-Enter werkt door de lijst heen.
  useEffect(() => {
    if (focus < 0) return
    const card = listRef.current?.querySelector<HTMLElement>(`[data-index="${Math.min(focus, shown.length - 1)}"]`)
    if (card && document.activeElement !== card && !document.querySelector('.sheet-backdrop')) card.focus({ preventScroll: false })
  }, [focus, shown.length, shown[Math.min(Math.max(focus, 0), shown.length - 1)]?.id])

  const onKey = (event: React.KeyboardEvent, index: number, group: Group) => {
    if (event.target !== event.currentTarget || event.metaKey || event.ctrlKey || event.altKey) return
    const key = event.key.toLowerCase()
    if (key === 'arrowdown' || key === 'j') setFocus(Math.min(index + 1, shown.length - 1))
    else if (key === 'arrowup' || key === 'k') setFocus(Math.max(index - 1, 0))
    else if (key === 'enter') {
      const only = group.options.length === 1 && group.options[0].categoryId !== null ? categoryMap(s).get(group.options[0].categoryId) : undefined
      if (only) fileGroup(group, only)
      else setPicking({ group })
    } else if (key === 'c') setPicking({ group })
    else if (key === 'z' && s.toast?.undo) undo(s.toast.undo)
    else return
    event.preventDefault()
  }

  return (
    <>
      <p className="keys muted small">Toetsen: ↓ ↑ kiezen · Enter bevestigt het voorstel · C andere categorie · Z ongedaan maken</p>
      <div className="stack" ref={listRef}>
        {shown.map((group, index) => (
          <ReviewCard key={group.id} s={s} group={group} index={index} onPick={(option) => setPicking({ group, option })} onKey={onKey} onFocus={() => setFocus(index)} />
        ))}
      </div>
      {groups.length > limit && <div ref={sentinel} className="muted center small">Meer laden…</div>}
      {picking && <Picker s={s} picking={picking} onClose={() => setPicking(null)} />}
    </>
  )
}

function ReviewCard({ s, group, index, onPick, onKey, onFocus }: {
  s: State
  group: Group
  index: number
  onPick: (option?: Option) => void
  onKey: (event: React.KeyboardEvent, index: number, group: Group) => void
  onFocus: () => void
}) {
  const [open, setOpen] = useState(false)
  const categories = categoryMap(s)
  const options = group.options.map((o) => ({ option: o, category: o.categoryId !== null ? categories.get(o.categoryId) : undefined }))
  const split = group.split
  const incoming = group.txns.filter((t) => t.cents > 0).length
  return (
    <article className="card review-card" tabIndex={0} data-index={index} onKeyDown={(event) => onKey(event, index, group)} onFocus={onFocus}>
      <button className="review-head" onClick={() => setOpen(!open)} aria-expanded={open}>
        <span className="row-main">
          <span className="row-title">{group.name}</span>
          <span className="row-sub">
            {group.single ? day(group.last) : `${plural(group.txns.length, 'betaling', 'betalingen')}${incoming > 0 && incoming < group.txns.length ? ` (${incoming} bij)` : ''} · laatste ${day(group.last)}`}
          </span>
          {group.detail && <span className="row-sub review-detail">{group.detail}</span>}
        </span>
        <span className={`review-amount${group.total > 0 ? ' is-in' : ''}`}>{group.single ? amount(group.total) : euro(group.total > 0 ? group.total : -group.total)}{!group.single && group.total > 0 && ' bij'}</span>
      </button>

      {split && <p className="muted small review-note">Verschillende soorten betalingen. Elk voorstel deelt alleen zijn eigen groep in.</p>}
      <div className="review-actions">
        {options.map(({ option, category }) => {
          const tail = `${option.txns.length}×${option.dir === 'BIJ' ? ' bij' : option.dir === 'AF' ? ' af' : ''}`
          if (!category) {
            return <button key={option.id} className="button" onClick={() => onPick(option)}>Kies… <span className="suggest-count">{tail}</span></button>
          }
          return (
            <button key={option.id} className="suggest" onClick={() => (split ? fileOption(s, group, option, category) : fileGroup(group, category))}>
              <span className="suggest-icon" aria-hidden="true">{category.icon}</span>
              <span className="suggest-name">{category.name}</span>
              {split ? <span className="suggest-count">{tail}</span> : <Icon name="check" size={18} />}
            </button>
          )
        })}
        <button className={`button${options.length === 0 ? ' button-primary' : ''}`} onClick={() => onPick()}>
          {options.length === 0 ? 'Kies categorie' : split ? 'Alles in één…' : 'Anders…'}
        </button>
      </div>

      {open && (
        <div className="review-more">
          {group.txns.slice(0, 6).map((t) => (
            <button key={t.n} className="mini-row" onClick={() => showTxn(t.n)}>
              <span className="mini-date">{day(t.date)}</span>
              {split && <span aria-hidden="true">{(t.cat !== null && categories.get(t.cat)?.icon) || '·'}</span>}
              <span className="mini-text">{t.detail || t.name}</span>
              <span className={t.cents > 0 ? 'is-in' : ''}>{amount(t.cents)}</span>
            </button>
          ))}
          <div className="review-links">
            {group.txns.length > 6 && (
              <button className="link" onClick={() => go(`#/betalingen?t=${encodeURIComponent(group.key)}`)}>Alle {count(group.txns.length)} bekijken</button>
            )}
            {group.single
              ? <button className="link" onClick={() => setMixed(group.key, false)}>{group.name} is altijd hetzelfde</button>
              : <button className="link" onClick={() => setMixed(group.key, true)}>Elke betaling apart indelen</button>}
          </div>
        </div>
      )}
    </article>
  )
}

// ---------------------------------------------------------------- per categorie: alle voorstellen van één soort in één keer

function ReviewBulk({ s, groups }: { s: State; groups: Group[] }) {
  const [picking, setPicking] = useState<Picking | null>(null)
  const [open, setOpen] = useState<number | null>(null)
  const categories = categoryMap(s)
  const { sections, rest } = useMemo(() => {
    const map = new Map<number, Group[]>()
    const rest: Group[] = []
    for (const group of groups) {
      const id = group.options.length === 1 ? group.options[0].categoryId : null
      if (id === null) {
        rest.push(group)
        continue
      }
      const list = map.get(id)
      if (list) list.push(group)
      else map.set(id, [group])
    }
    const sections = [...map].map(([id, list]) => ({ category: categories.get(id)!, list })).filter((x) => x.category)
      .sort((a, b) => b.list.length - a.list.length)
    return { sections, rest }
  }, [groups, categories])

  const confirmAll = (category: Category, list: Group[]) => {
    const items: AssignItem[] = list.map((g) => (g.single ? { txns: [g.txns[0].n], categoryId: category.id } : { merchantKey: g.key, categoryId: category.id }))
    assign(items, [], `${plural(list.length, 'tegenpartij', 'tegenpartijen')} → ${label(category)}.`, list.map((g) => g.id))
    setOpen(null)
  }

  return (
    <>
      <p className="muted small">Kijk de lijst van een categorie door, haal eruit wat niet klopt, en bevestig de rest in één keer.</p>
      <div className="stack">
        {sections.map(({ category, list }) => {
          const isOpen = open === category.id
          const payments = list.reduce((sum, g) => sum + g.txns.length, 0)
          return (
            <article key={category.id} className="card bulk-card">
              <button className="row row-button" onClick={() => setOpen(isOpen ? null : category.id)} aria-expanded={isOpen}>
                <CategoryBadge category={category} />
                <span className="row-main">
                  <span className="row-title">{category.name}</span>
                  <span className="row-sub">{plural(list.length, 'tegenpartij', 'tegenpartijen')} · {plural(payments, 'betaling', 'betalingen')}</span>
                </span>
                <Icon name={isOpen ? 'down' : 'right'} size={18} />
              </button>
              {isOpen && (
                <>
                  <div className="bulk-list">
                    {list.map((group) => (
                      <div key={group.id} className="bulk-row">
                        <button className="bulk-name" onClick={() => showTxn(group.txns[0].n)}>
                          <span>{group.name}</span>
                          <span className="muted small">{group.single ? `${day(group.last)} · ${group.detail}` : `${count(group.txns.length)}× · ${group.detail}`}</span>
                        </button>
                        <span className="bulk-amount">{group.total > 0 ? `+ ${euro(group.total)}` : euro(-group.total)}</span>
                        <button className="button button-small" onClick={() => setPicking({ group })}>Anders…</button>
                      </div>
                    ))}
                  </div>
                  <button className="button button-primary button-block" onClick={() => confirmAll(category, list)}>
                    <Icon name="check" size={18} /> Alle {count(list.length)} zijn {category.name}
                  </button>
                </>
              )}
            </article>
          )
        })}
      </div>
      {rest.length > 0 && (
        <>
          <h2 className="section-title">Zonder (eenduidig) voorstel</h2>
          <p className="muted small">{plural(rest.length, 'kaart', 'kaarten')}. Deze deel je één voor één in.</p>
          <ReviewList s={s} groups={rest} />
        </>
      )}
      {picking && <Picker s={s} picking={picking} onClose={() => setPicking(null)} />}
    </>
  )
}
