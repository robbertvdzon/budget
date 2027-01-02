import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { categoryMap, clearToast, pickable, setCountGifts, undo, useStore, type Category, type State } from './store'
import { euro } from './format'

// ---------------------------------------------------------------- navigatie (hash-router)

export interface Route {
  path: string[]
  query: URLSearchParams
}
function parseRoute(): Route {
  const [path, query = ''] = window.location.hash.replace(/^#\/?/, '').split('?')
  return { path: path.split('/').filter(Boolean).map(decodeURIComponent), query: new URLSearchParams(query) }
}
let route = parseRoute()
const routeListeners = new Set<() => void>()

// Elke stap in de geschiedenis van de browser onthoudt hoe ver er gescrold was. Wie teruggaat,
// komt daardoor terug op dezelfde plek in de lijst; een nieuwe pagina begint bovenaan.
const places = new Map<string, number>()
const loadedAt = Date.now()
let steps = 0
/** Is dit de stap waarmee iemand de app binnenkwam? Dan gaat "terug" van de browser de app uit. */
let entry = true
let replacing = false
/** Het kenmerk van de stap waar de browser nu op staat; een nieuwe stap krijgt er hier een. */
function currentStep(): { id: string; fresh: boolean } {
  const known = window.history.state as { step?: string; entry?: boolean } | null
  if (known?.step) {
    entry = !!known.entry
    return { id: known.step, fresh: false }
  }
  const id = `${loadedAt}.${++steps}`
  // Een vervangen stap staat op dezelfde plek in de geschiedenis als de vorige.
  entry = steps === 1 || (replacing && entry)
  window.history.replaceState({ step: id, entry }, '')
  return { id, fresh: true }
}
// De browser zet de plek zelf terug voordat de pagina getekend is; dat doen we daarom hier.
if ('scrollRestoration' in window.history) window.history.scrollRestoration = 'manual'
let step = currentStep().id
let landing: number | null = null
/** Waar de pagina na de laatste stap moet staan; `null` = laten staan (alleen een filter veranderde). */
export const landingPlace = () => landing

window.addEventListener('hashchange', () => {
  // De oude pagina staat er nog: onthoud hoe ver die gescrold was.
  places.set(step, window.scrollY)
  const before = route.path.join('/')
  route = parseRoute()
  const samePage = before === route.path.join('/')
  const { id, fresh } = currentStep()
  replacing = false
  landing = (fresh ? undefined : places.get(id)) ?? (samePage ? null : 0)
  step = id
  routeListeners.forEach((listener) => listener())
})
export function useRoute(): Route {
  return useSyncExternalStore((listener) => {
    routeListeners.add(listener)
    return () => routeListeners.delete(listener)
  }, () => route)
}
export function go(hash: string, replace = false) {
  // Zonder verandering komt er geen hashchange, en blijft dit anders staan voor de volgende stap.
  replacing = replace && new URL(hash, window.location.href).hash !== window.location.hash
  if (replace) window.location.replace(hash)
  else window.location.hash = hash
}
export function back(fallback: string) {
  if (entry) go(fallback, true)
  else window.history.back()
}

// ---------------------------------------------------------------- het venster van één betaling

let openTxn: number | null = null
const txnListeners = new Set<() => void>()
export function showTxn(n: number | null) {
  openTxn = n
  txnListeners.forEach((listener) => listener())
}
export function useOpenTxn(): number | null {
  return useSyncExternalStore((listener) => {
    txnListeners.add(listener)
    return () => txnListeners.delete(listener)
  }, () => openTxn)
}

// ---------------------------------------------------------------- iconen

const paths: Record<string, string> = {
  home: 'M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z',
  inbox: 'M3 13h5l1.5 3h5L16 13h5M5 5h14l2 8v6a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-6z',
  list: 'M8 6h13M8 12h13M8 18h13M3.5 6h.01M3.5 12h.01M3.5 18h.01',
  more: 'M5 12h.01M12 12h.01M19 12h.01',
  check: 'M4 12.5 9.5 18 20 6.5',
  x: 'M6 6l12 12M18 6 6 18',
  left: 'M15 5l-7 7 7 7',
  right: 'M9 5l7 7-7 7',
  down: 'M5 9l7 7 7-7',
  search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM20 20l-4-4',
  bell: 'M6 16V11a6 6 0 1 1 12 0v5l2 2H4zM10 21h4',
  plus: 'M12 5v14M5 12h14',
  undo: 'M9 14 4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3',
  play: 'M7 4.5v15l12-7.5z',
  repeat: 'M17 2l4 4-4 4M3 11V9a3 3 0 0 1 3-3h15M7 22l-4-4 4-4M21 13v2a3 3 0 0 1-3 3H3',
  sync: 'M20 11a8 8 0 0 0-14.5-4.5L4 8M4 4v4h4M4 13a8 8 0 0 0 14.5 4.5L20 16M20 20v-4h-4',
  warn: 'M12 4 2.5 20h19zM12 10v5M12 17.5h.01',
  shuffle: 'M3 7h4l10 10h4M17 7h4M3 17h4l3-3M14 10l3-3M19 5l2 2-2 2M19 15l2 2-2 2',
  target: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z',
  tag: 'M3 12V4h8l10 10-8 8zM7.5 7.5h.01',
  rule: 'M4 6h10M4 12h16M4 18h7M18 4v4M15 16v4',
  mail: 'M3 6h18v12H3zM3 7l9 7 9-7',
  card: 'M3 6h18v12H3zM3 10h18',
  wallet: 'M4 7h15a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h12v3M20 12h-4v4h4',
  chart: 'M4 4v16h16M7 15l4-5 3 3 5-7',
  calendar: 'M4 6h16v14H4zM4 10h16M8 3v4M16 3v4',
  trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13',
  edit: 'M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4',
  sparkle: 'M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8zM19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z',
  scissors: 'M6 4a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM6 14a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM8.6 8.6 20 19M8.6 15.4 20 5',
  print: 'M7 9V3h10v6M7 17H4v-7h16v7h-3M7 14h10v7H7z',
}
export function Icon({ name, size = 20 }: { name: keyof typeof paths | string; size?: number }) {
  return (
    <svg className="icon" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={paths[name]} />
    </svg>
  )
}

// ---------------------------------------------------------------- kleine bouwstenen

export function CategoryBadge({ category, size = 36 }: { category: Category | undefined; size?: number }) {
  return (
    <span className={`badge${category ? '' : ' badge-none'}`} style={{ width: size, height: size, fontSize: size * 0.5, background: category ? `${category.color}26` : undefined }} aria-hidden="true">
      {category?.icon || '?'}
    </span>
  )
}

/**
 * Schakelaar of giften meetellen als inkomen. Dezelfde keuze geldt overal; hij staat er alleen als er
 * giften zijn (in [categoryId], als die is meegegeven), met een link naar die boekingen.
 */
export function GiftSwitch({ s, categoryId }: { s: State; categoryId?: number }) {
  const gifts = s.txns.filter((t) => t.gift > 0 && (categoryId === undefined || t.cat === categoryId))
  if (gifts.length === 0) return null
  const total = gifts.reduce((sum, t) => sum + t.gift, 0)
  return (
    <div className="gift-switch">
      <label>
        <input type="checkbox" className="switch" checked={s.countGifts} onChange={(event) => setCountGifts(event.target.checked)} />
        <span>Giften meetellen</span>
      </label>
      <a className="link small" href={`#/betalingen?c=gift`}>{gifts.length === 1 ? '1 gift' : `${gifts.length} giften`}, {euro(total)}</a>
    </div>
  )
}

export function Empty({ icon, title, children }: { icon: string; title: string; children?: ReactNode }) {
  return (
    <div className="empty">
      <div className="empty-icon" aria-hidden="true">{icon}</div>
      <h2>{title}</h2>
      {children && <p>{children}</p>}
    </div>
  )
}

export function PageHeader({ title, backTo, wrap, children }: {
  title: string
  backTo?: string
  /** Een lange titel loopt door op een tweede regel in plaats van af te breken. */
  wrap?: boolean
  children?: ReactNode
}) {
  return (
    <header className="page-header">
      {backTo && (
        <button className={`icon-button${backTo === '#/meer' ? ' phone-only' : ''}`} onClick={() => back(backTo)} aria-label="Terug">
          <Icon name="left" />
        </button>
      )}
      <h1 className={wrap ? 'is-wrapping' : undefined}>{title}</h1>
      <div className="page-actions">{children}</div>
    </header>
  )
}

/** Een stand ten opzichte van het budget, in centen. [expected] is hoe ver je nu mag zijn; na de maand het hele budget. */
export interface Pace { spent: number; budget: number; expected: number; fixed?: boolean; running: boolean }

/** Hoeveel het te veel is. Bij vaste lasten is een paar euro verschil afronding. */
const tooMuch = ({ spent, expected, fixed }: Pace) => (spent - expected > (fixed ? expected * 0.01 + 100 : 50) ? spent - expected : 0)

/** De balk: groen tot waar je mag zijn, een zwarte streep waar je bent, en rood wat te veel is. */
export function Meter(p: Pace) {
  const scale = Math.max(p.budget, p.spent, 1)
  const at = (cents: number) => `${(Math.max(0, Math.min(scale, cents)) / scale) * 100}%`
  const green = Math.min(p.expected, p.budget)
  const over = tooMuch(p) > 0
  return (
    <div className="meter" role="img" aria-label={`${euro(p.spent)} van ${euro(p.budget)}${p.running ? `, tot vandaag ${euro(p.expected)}` : ''}`}>
      {over && <div className="meter-over" style={{ width: at(p.spent) }} />}
      <div className={`meter-good${over ? ' is-cut' : ''}`} style={{ width: at(green) }} />
      <div className="meter-marker" style={{ left: at(p.spent) }} />
    </div>
  )
}

export function MeterLegend({ running }: { running: boolean }) {
  return (
    <p className="chart-legends muted">
      <span className="chart-legend"><span className="legend-box is-good" /> {running ? 'zo ver mag je zijn' : 'budget'}</span>
      <span className="chart-legend"><span className="legend-mark" /> {running ? 'hier staan jullie' : 'hier kwamen jullie uit'}</span>
      <span className="chart-legend"><span className="legend-box is-over" /> te veel</span>
    </p>
  )
}

/** De stand in woorden; dezelfde woorden als in de maandmail (`plan/MonthlyMail.kt`). */
export function budgetState(p: Pace): { level: 'ok' | 'over'; icon?: 'warn' | 'check'; text: string } {
  const over = tooMuch(p)
  if (over > 0) return { level: 'over', icon: 'warn', text: `${euro(over)} te veel` }
  if (p.fixed && p.running) {
    const left = p.budget - p.spent
    return left < 100 + p.budget * 0.01 ? { level: 'ok', icon: 'check', text: 'afgeschreven' } : { level: 'ok', text: `nog ${euro(left)} te gaan` }
  }
  const room = p.expected - p.spent
  if (Math.abs(room) < 100) return { level: 'ok', text: p.running ? 'op schema' : 'op budget' }
  return { level: 'ok', text: `${euro(Math.max(0, room))} ${p.running ? 'ruimte' : 'over'}` }
}
export const paceDetail = (p: Pace) => `${euro(p.spent)} van ${euro(p.budget)}` + (!p.running ? '' : p.fixed ? ` · normaal nu ${euro(p.expected)} afgeschreven` : ` · tot vandaag ${euro(p.expected)}`)

// ---------------------------------------------------------------- venster (onderaan op de telefoon, midden op een groot scherm)

export function Sheet({ title, onClose, children, wide, className }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean; className?: string }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation()
        onClose()
      }
    }
    document.addEventListener('keydown', onKey, true)
    document.body.classList.add('sheet-open')
    ref.current?.focus()
    return () => {
      document.removeEventListener('keydown', onKey, true)
      if (!document.querySelector('.sheet-backdrop:not([data-closing])')) document.body.classList.remove('sheet-open')
      previous?.focus?.()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  return (
    <div className="sheet-backdrop" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <div className={`sheet${wide ? ' sheet-wide' : ''}${className ? ` ${className}` : ''}`} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} ref={ref}>
        <div className="sheet-head">
          <h2>{title}</h2>
          <button className="icon-button" onClick={onClose} aria-label="Sluiten">
            <Icon name="x" />
          </button>
        </div>
        <div className="sheet-body">{children}</div>
      </div>
    </div>
  )
}

const kindTitle: Record<string, string> = { EXPENSE: 'Uitgaven', INCOME: 'Inkomsten', EXCLUDED: 'Telt niet mee in het budget' }

/** Kies een categorie: typen filtert, Enter kiest de bovenste. */
export function CategoryPicker({ title, subtitle, current, suggested, incoming, resetKey, footer, onPick, onClose }: {
  title: string
  subtitle?: ReactNode
  current?: number | null
  suggested?: number[]
  /** Het gaat om geld dat binnenkomt: dan staan de inkomsten bovenaan. */
  incoming?: boolean
  /** Blijft het venster open voor een volgende keuze, dan begint het bij een nieuwe waarde weer schoon. */
  resetKey?: string
  /** Blijft onderaan staan (bijvoorbeeld "Sla over"). */
  footer?: ReactNode
  onPick: (category: Category) => void
  onClose: () => void
}) {
  const s = useStore()
  const [filter, setFilter] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const coarse = useMemo(() => window.matchMedia('(pointer: coarse)').matches, [])
  useEffect(() => {
    setFilter('')
    input.current?.closest('.sheet-body')?.scrollTo(0, 0)
    // Op een telefoon geen toetsenbord openklappen: de lijst past meestal al op het scherm.
    if (!coarse) input.current?.focus()
  }, [coarse, resetKey])
  const needle = filter.trim().toLowerCase()
  // Elke categorie is te kiezen.
  const visible = s.categories.filter((c) => pickable(c) && (!needle || c.name.toLowerCase().includes(needle) || c.description.toLowerCase().includes(needle)))
  const top = (suggested ?? []).map((id) => categoryMap(s).get(id)).filter((c): c is Category => !!c && visible.includes(c))
  const first = top[0] ?? visible[0]
  return (
    <Sheet title={title} onClose={onClose} className="sheet-picker">
      {subtitle && <p className="sheet-sub">{subtitle}</p>}
      <div className="search">
        <Icon name="search" size={18} />
        <input ref={input} value={filter} onChange={(event) => setFilter(event.target.value)} placeholder="Zoek een categorie"
          aria-label="Zoek een categorie" enterKeyHint="done"
          onKeyDown={(event) => {
            // Zonder zoektekst kiest Enter alleen een echt voorstel, nooit zomaar de eerste categorie.
            if (event.key === 'Enter' && first && (needle || top.length > 0)) onPick(first)
          }} />
      </div>
      {top.length > 0 && (
        <>
          <h3 className="picker-title">Voorstel</h3>
          <div className="picker-grid picker-suggest">
            {top.map((c) => <PickerItem key={c.id} category={c} active={c.id === current} onPick={onPick} />)}
          </div>
        </>
      )}
      {/* Op een breed scherm staan korte groepen naast elkaar, zodat alles zonder scrollen past. */}
      <div className="picker-groups">
        {(incoming ? ['INCOME', 'EXCLUDED', 'EXPENSE'] as const : ['EXPENSE', 'INCOME', 'EXCLUDED'] as const).map((kind) => {
          const list = visible.filter((c) => c.kind === kind)
          if (list.length === 0) return null
          return (
            <div key={kind} className={`picker-group${list.length <= 4 ? ' is-small' : ''}`}>
              <h3 className="picker-title">{kindTitle[kind]}</h3>
              <div className="picker-grid">
                {list.map((c) => <PickerItem key={c.id} category={c} active={c.id === current} onPick={onPick} />)}
              </div>
            </div>
          )
        })}
      </div>
      {visible.length === 0 && <p className="muted center">Geen categorie met “{filter}”. Een nieuwe maak je bij Meer › Categorieën.</p>}
      {footer && <div className="sheet-footer">{footer}</div>}
    </Sheet>
  )
}

function PickerItem({ category, active, onPick }: { category: Category; active: boolean; onPick: (category: Category) => void }) {
  return (
    <button className={`picker-item${active ? ' is-active' : ''}`} onClick={() => onPick(category)}>
      <CategoryBadge category={category} size={32} />
      <span>
        {category.name}
        {category.description && <small>{category.description}</small>}
      </span>
      {active && <Icon name="check" size={16} />}
    </button>
  )
}

// ---------------------------------------------------------------- melding onderin, met "ongedaan maken"

export function ToastHost() {
  const s = useStore()
  const toast = s.toast
  useEffect(() => {
    if (!toast) return
    const timer = window.setTimeout(() => clearToast(toast.id), toast.undo ? 9000 : 4500)
    return () => window.clearTimeout(timer)
  }, [toast])
  if (!toast) return null
  return (
    <div className={`toast${toast.error ? ' toast-error' : ''}`} role="status">
      <span>{toast.text}</span>
      {toast.undo && (
        <button onClick={() => undo(toast.undo!)}>
          <Icon name="undo" size={16} /> Ongedaan maken
        </button>
      )}
    </div>
  )
}

export function categoryName(s: State, id: number | null): string {
  return (id !== null && categoryMap(s).get(id)?.name) || 'Geen categorie'
}
