import { useSyncExternalStore } from 'react'
import { api, ApiError, upload } from './api'
import { addMonths, daysInMonth, plainEuro, today } from './format'

// ---------------------------------------------------------------- gegevens

/**
 * M = eigen keuze, R = regel, I = eigen rekeningen, S = door de app herkend, N = onbekend.
 * Alleen N vraagt om een keuze; S telt als ingedeeld en is desgewenst te controleren.
 */
export type Source = 'M' | 'R' | 'I' | 'S' | 'N'
export type Kind = 'EXPENSE' | 'INCOME' | 'EXCLUDED'

export interface Txn {
  n: number
  acc: string
  date: string
  ym: string
  cents: number
  key: string
  name: string
  detail: string
  cp: string
  desc: string
  /** De post waar de betaling bij hoort; `null` = nog niet ingedeeld. */
  post: number | null
  /** De categorie, afgeleid van de post. */
  cat: number | null
  src: Source
  rule: number | null
  /** Het deel van een bijschrijving dat een gift is, in centen; `cents` is het bedrag zonder dat deel. */
  gift: number
  /** De bank heeft deze betaling nog niet definitief geboekt. */
  pending?: boolean
}
export interface Category {
  id: number
  name: string
  icon: string
  color: string
  kind: Kind
  sort: number
  sys: string
  /** Waar de categorie voor bedoeld is, in eigen woorden. */
  description: string
}
/** R = terugkerend, E = eenmalig, O = Overig (elke categorie heeft er precies één). */
export type PostType = 'R' | 'E' | 'O'
export type Level = '' | 'VERPLICHT' | 'BASIS' | 'COMFORT' | 'LUXE' | 'ZEER_LUXE'
export const LEVELS: { id: Exclude<Level, ''>; label: string }[] = [
  { id: 'VERPLICHT', label: 'verplicht' }, { id: 'BASIS', label: 'basis' }, { id: 'COMFORT', label: 'comfort' },
  { id: 'LUXE', label: 'luxe' }, { id: 'ZEER_LUXE', label: 'zeer luxe' },
]
/**
 * Een post: één soort kosten of inkomsten binnen een categorie. Alle posten samen zijn de hele
 * categorie; wat nergens anders bij hoort, staat op Overig.
 */
export interface Post {
  id: number
  categoryId: number
  name: string
  description: string
  type: PostType
  level: Level
  /** AUTO = automatische afschrijving, MANUAL = zelf betalen. */
  payment: '' | 'AUTO' | 'MANUAL'
  /** Om de hoeveel maanden (1, 3, 6, 12); 0 = elke maand een ander bedrag. Alleen bij terugkerend. */
  every: number
  /** Zoveel keer per jaar op wisselende momenten (de kapper, 10 keer); 0 = vaste maanden volgens [every]. Alleen bij terugkerend. */
  times: number
  /** Eerste en laatste maand als "2026-07"; leeg = open. */
  start: string
  end: string
  sort: number
  /** Wat een modaal gezin hieraan per maand kwijt is, in euro's, en wanneer dat is bepaald. */
  householdAmount: number | null
  householdAt: string | null
  /** Op de lijst Bezuinigen: uitzoeken of hier op te besparen valt, met een notitie wat je wilt uitzoeken. */
  saveCheck: boolean
  saveNote: string
}
export type PostDraft = Omit<Post, 'id' | 'sort' | 'householdAt' | 'saveCheck' | 'saveNote'> & { id?: number }
/** Wat een budget voor een post reserveert: twaalf bedragen in euro's, januari tot en met december. */
/**
 * Een keuze uit het logboek: een doorgevoerde bezuiniging (SAVED) of iets dat bewust zo blijft (KEPT).
 * Bedragen per maand in euro's. Blijft staan als de post verdwijnt; de namen zijn bewaard.
 */
export interface Choice {
  id: number
  kind: 'SAVED' | 'KEPT'
  date: string
  categoryName: string
  postId: number | null
  postName: string
  title: string
  beforeMonth: number | null
  afterMonth: number | null
  note: string
}
export interface ChoiceDraft { id?: number; kind: 'SAVED' | 'KEPT'; date: string; categoryId?: number | null; postId?: number | null; title: string; beforeMonth: number | null; afterMonth: number | null; note: string }
export interface BudgetLine {
  postId: number
  months: number[]
}
/** Een budget: per post wat je per maand verwacht. Het actieve budget is het budget voor de meldingen. */
export interface Budget {
  id: number
  name: string
  year: number
  active: boolean
  basedOn: number | null
  lines: BudgetLine[]
}
export interface Rule {
  id: number
  /** De post waar de regel betalingen naartoe zet; [categoryId] is de categorie van die post. */
  postId: number
  categoryId: number
  merchantKey: string
  contains: string
  direction: '' | 'AF' | 'BIJ'
  amountMin: number | null
  amountMax: number | null
  createdBy: string
  merchantOnly: boolean
  /** De rekening waarvoor de regel geldt; leeg = alle rekeningen. */
  account: string
}
/** Een creditcardafschrift dat is ingelezen. */
export interface CardStatement {
  /** De laatste vier cijfers van de kaart. */
  card: string
  date: string
  lines: number
}
/** Wat er met één ingestuurd afschrift is gebeurd. */
export interface CardImport {
  file: string
  ok: boolean
  message: string
  date: string | null
  added: number
  known: number
}
export type RuleDraft = Pick<Rule, 'categoryId' | 'merchantKey' | 'contains' | 'direction' | 'amountMin' | 'amountMax'> & { id?: number; account?: string; postId?: number }
export interface Account {
  id: string
  iban: string
  name: string
  label: string
  included: boolean
  balance: number | null
  balanceAt: string | null
}
export interface Notice {
  id: number
  createdAt: string
  kind: string
  title: string
  body: string
  link: string
}
export interface Settings {
  warnAt: number
  notifyOver: boolean
  notifyReview: boolean
}
export interface Toast {
  id: number
  text: string
  undo?: string
  error?: boolean
}

export interface State {
  status: 'loading' | 'ready' | 'error'
  error: string
  user: string
  demo: boolean
  version: number
  /** Loopt op bij elke wijziging van de gegevens; afgeleide lijsten rekenen dan opnieuw. */
  rev: number
  /** Tellen giften mee als inkomen in de overzichten? Een keuze op dit apparaat. */
  countGifts: boolean
  txns: Txn[]
  accounts: Account[]
  categories: Category[]
  rules: Rule[]
  posts: Post[]
  budgets: Budget[]
  mixed: Set<string>
  /** Wat de app als terugkerend herkende, maar het volgens de gebruiker niet is: geen voorstel meer. */
  notFixed: NotFixed[]
  cardStatements: CardStatement[]
  choices: Choice[]
  settings: Settings
  lastSync: string | null
  bankLastSync: string | null
  notifications: Notice[]
  readUpTo: number
  pushKey: string
  busy: number
  toast: Toast | null
  /** Kaarten die net zijn afgehandeld; ze verdwijnen direct, nog voor de server antwoordt. */
  hidden: Set<string>
}

/** Een herkende reeks die geen vaste last is; een leeg label geldt voor alles van die tegenpartij in die categorie. */
export interface NotFixed {
  merchantKey: string
  categoryId: number
  label: string
}

type Row = [number, string, string, number, string, string, string, string, string, number | null, Source, number | null, number?, number?]
interface Meta {
  accounts: Account[]
  categories: Category[]
  rules: Rule[]
  posts?: Post[]
  budgets?: Budget[]
  mixed: string[]
  notFixed?: NotFixed[]
  cardStatements?: CardStatement[]
  choices?: Choice[]
  settings: Settings
  lastSync: string | null
  bankLastSync: string | null
}
interface Mutation {
  version: number
  rows: Row[]
  meta: Meta
  undo: string | null
}
interface LedgerResponse extends Meta {
  user: string
  version: number
  demo: boolean
  transactions: Row[]
  notifications: Notice[]
  readUpTo: number
  pushKey: string
}

function parse(row: Row): Txn {
  return {
    n: row[0], acc: row[1], date: row[2], ym: row[2].slice(0, 7), cents: row[3], key: row[4], name: row[5], detail: row[6],
    cp: row[7], desc: row[8], post: row[9], cat: null, src: row[10], rule: row[11], gift: row[12] ?? 0, pending: row[13] === 1,
  }
}

/** Zet bij elke betaling de categorie van zijn post; een post kan van categorie wisselen zonder dat de betaling verandert. */
function withCats(txns: Txn[], posts: Post[]): Txn[] {
  const category = new Map(posts.map((p) => [p.id, p.categoryId]))
  return txns.map((t) => {
    const cat = t.post === null ? null : category.get(t.post) ?? null
    return cat === t.cat ? t : { ...t, cat }
  })
}

let state: State = {
  status: 'loading', error: '', user: '', demo: false, version: 0, rev: 0, countGifts: readCountGifts(), txns: [], accounts: [], categories: [], rules: [], posts: [], budgets: [],
  mixed: new Set(), settings: { warnAt: 80, notifyOver: true, notifyReview: true }, lastSync: null, bankLastSync: null,
  notifications: [], readUpTo: 0, pushKey: '', busy: 0, toast: null, hidden: new Set(), notFixed: [], cardStatements: [], choices: [],
}
function readCountGifts(): boolean {
  try { return window.localStorage.getItem('budget.withGifts') === 'true' } catch { return false }
}
/** Zet giften wel of niet mee in de overzichten (inkomsten per categorie en het totaal). */
export function setCountGifts(on: boolean) {
  try { window.localStorage.setItem('budget.withGifts', String(on)) } catch { /* alleen voor nu */ }
  set({ countGifts: on, rev: state.rev + 1 })
}
const listeners = new Set<() => void>()
function set(patch: Partial<State>) {
  state = { ...state, ...patch }
  listeners.forEach((listener) => listener())
}
function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
export const getState = () => state
export function useStore(): State {
  return useSyncExternalStore(subscribe, getState)
}

function metaPatch(meta: Meta): Partial<State> {
  return {
    accounts: [...meta.accounts].sort((a, b) => (a.label || a.name || a.iban).localeCompare(b.label || b.name || b.iban, 'nl')), categories: [...meta.categories].sort((a, b) => a.sort - b.sort), rules: meta.rules,
    posts: [...(meta.posts ?? [])].sort((a, b) => a.sort - b.sort || a.id - b.id), budgets: meta.budgets ?? [],
    mixed: new Set(meta.mixed), notFixed: meta.notFixed ?? [], cardStatements: meta.cardStatements ?? [], choices: meta.choices ?? [], settings: meta.settings, lastSync: meta.lastSync, bankLastSync: meta.bankLastSync,
  }
}

// ---------------------------------------------------------------- laden en bijhouden

export async function load(): Promise<void> {
  try {
    const data = await api<LedgerResponse>('/ledger')
    const txns = withCats(data.transactions.map(parse).sort((a, b) => (a.date === b.date ? b.n - a.n : a.date < b.date ? 1 : -1)), data.posts ?? [])
    set({
      ...metaPatch(data), status: 'ready', error: '', user: data.user, demo: data.demo, version: data.version, rev: state.rev + 1, txns,
      notifications: data.notifications, readUpTo: data.readUpTo, pushKey: data.pushKey,
    })
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) return
    if (state.status !== 'ready') set({ status: 'error', error: error instanceof Error ? error.message : 'Laden mislukt' })
  }
}

/** Heeft de ander (of de bank) iets veranderd? Dan alles opnieuw ophalen. */
export async function refreshIfChanged(): Promise<void> {
  if (state.status !== 'ready' || state.busy > 0) return
  try {
    const { version } = await api<{ version: number }>('/version')
    if (version !== state.version && state.busy === 0) await load()
  } catch {
    /* stil: bij de volgende keer opnieuw */
  }
}

let toastId = 0
export function showToast(text: string, options: { undo?: string | null; error?: boolean } = {}) {
  set({ toast: { id: ++toastId, text, undo: options.undo ?? undefined, error: options.error } })
}
export function clearToast(id?: number) {
  if (state.toast && (id === undefined || state.toast.id === id)) set({ toast: null })
}

function apply(mutation: Mutation) {
  const position = new Map<number, number>()
  state.txns.forEach((t, index) => position.set(t.n, index))
  const txns = state.txns.slice()
  for (const row of mutation.rows) {
    const t = parse(row)
    const index = position.get(t.n)
    if (index === undefined) txns.push(t)
    else txns[index] = t
  }
  set({ ...metaPatch(mutation.meta), txns: withCats(txns, mutation.meta.posts ?? []), version: mutation.version, rev: state.rev + 1 })
}

/** Voert een wijziging uit; fouten komen als melding onderin beeld. Geeft `null` als het mislukte. */
async function change(path: string, body: unknown, message?: string, method?: string): Promise<Mutation | null> {
  set({ busy: state.busy + 1 })
  try {
    const mutation = await api<Mutation>(path, body, method)
    apply(mutation)
    if (message) showToast(message, { undo: mutation.undo })
    return mutation
  } catch (error) {
    showToast(error instanceof Error ? error.message : 'Dat lukte niet.', { error: true })
    return null
  } finally {
    set({ busy: state.busy - 1 })
  }
}

// ---------------------------------------------------------------- wijzigingen

/** Indelen bij een post; met alleen [categoryId] bij Overig van die categorie (of de post die de regel daar al had). */
export interface AssignItem {
  merchantKey?: string
  txns?: number[]
  categoryId: number | null
  postId?: number
}

/** Een bestaande regel die naar een andere categorie (of post) gaat. */
export interface RuleMove {
  id: number
  categoryId: number
  postId?: number
}

/**
 * Indelen. [hide] zijn de kaarten die hiermee klaar zijn; die verdwijnen meteen uit de lijst.
 * [moves] zijn bestaande regels die in dezelfde stap naar een andere categorie verhuizen.
 */
export async function assign(items: AssignItem[], rules: RuleDraft[], message: string, hide: string[] = [], moves: RuleMove[] = []): Promise<boolean> {
  if (hide.length) set({ hidden: new Set([...state.hidden, ...hide]) })
  const result = await change('/assign', moves.length ? { items, rules, moves } : { items, rules }, message)
  if (hide.length) {
    const hidden = new Set(state.hidden)
    hide.forEach((id) => hidden.delete(id))
    set({ hidden })
  }
  return result !== null
}
export async function undo(token: string) {
  clearToast()
  if (await change('/undo', { token })) showToast('Ongedaan gemaakt.')
}
export const setMixed = (merchantKey: string, mixed: boolean) =>
  change('/mixed', { merchantKey, mixed }, mixed ? 'Voortaan per betaling bekijken.' : 'Niet meer wisselend.')
/** Haalt een herkende reeks weg bij de vaste lasten ([skip]) of zet hem terug. */
export const setNotFixed = (reeks: NotFixed, skip: boolean, message: string) => change('/not-fixed', { ...reeks, skip }, message)
export const saveRule = (rule: RuleDraft, message = 'Regel opgeslagen.') => change('/rules', rule, message)
export const deleteRule = (id: number) => change(`/rules/${id}`, undefined, 'Regel verwijderd.', 'DELETE')
export const saveCategory = (input: Partial<Category> & { name: string }) => change('/categories', input)
export const deleteCategory = (id: number, moveTo: number | null) =>
  change(`/categories/${id}${moveTo ? `?moveTo=${moveTo}` : ''}`, undefined, 'Categorie verwijderd.', 'DELETE')
export const reorderCategories = (ids: number[]) => change('/categories/order', { ids })
/** Een budgetregel om te bewaren: twaalf bedragen in euro's, of `null` om de post uit dat budget te halen. */
export interface LineChange {
  budgetId: number
  postId: number
  months: number[] | null
}
export type NewLine = { budgetId: number; months: number[] }
/**
 * Bewaart een post. Een nieuwe post krijgt in dezelfde stap zijn budgetregels, regels en losse betalingen,
 * zodat één keer ongedaan maken alles terugdraait. Geeft het nummer van de post, of `null` als het mislukte.
 */
export async function savePost(post: PostDraft, extra: { lines?: NewLine[]; rules?: RuleDraft[]; moveRules?: number[]; txns?: number[] } = {}, message = 'Opgeslagen.'): Promise<number | null> {
  const before = new Set(state.posts.map((p) => p.id))
  const done = await change('/posts', { ...post, ...extra }, message)
  if (!done) return null
  return post.id ?? state.posts.find((p) => !before.has(p.id))?.id ?? null
}
/** Haalt een post weg; regels en eigen keuzes gaan naar [into], of naar Overig van de categorie. */
export const deletePost = (post: Post, into?: Post) =>
  change(`/posts/${post.id}${into ? `?into=${into.id}` : ''}`, undefined, into ? `${post.name} samengevoegd met ${into.name}.` : `${post.name} weggehaald.`, 'DELETE')
export const saveLines = (lines: LineChange[], message = 'Budget opgeslagen.') => change('/budget-lines', { lines }, message)
/** Zet een post op de lijst Bezuinigen of haalt hem eraf. */
export const setSaving = (post: Post, check: boolean, note: string, message?: string) =>
  change(`/posts/${post.id}/saving`, { check, note }, message ?? (check === post.saveCheck ? 'Notitie bewaard.' : check ? `${post.name} staat op de lijst Bezuinigen.` : `${post.name} is van de lijst Bezuinigen.`))
/** Legt een keuze vast in het logboek of wijzigt hem. */
export const saveChoice = (c: ChoiceDraft) => change('/choices', c, c.id ? 'Keuze bijgewerkt.' : c.kind === 'SAVED' ? 'Bezuiniging bewaard in het logboek.' : 'Keuze bewaard in het logboek.')
export const deleteChoice = (c: Choice) => change(`/choices/${c.id}`, undefined, 'Keuze uit het logboek gehaald.', 'DELETE')
/** Zet welk deel van een bijschrijving een gift is (in euro's; 0 = geen gift). */
export const setGift = (t: Txn, euros: number) =>
  change(`/transactions/${t.n}/gift`, { amount: euros }, euros > 0 ? `€ ${euros.toLocaleString('nl-NL')} staat als gift.` : 'Geen gift meer.')
/** Maakt een budget (leeg, of een kopie van [copyOf]) of geeft een bestaand budget een andere naam of een ander jaar. Geeft het budget terug. */
export async function saveBudget(input: { id?: number; name: string; year: number; copyOf?: number }, message?: string): Promise<Budget | null> {
  const done = await change('/budgets', input, message)
  const name = input.name.trim().replace(/\s+/g, ' ').toLowerCase()
  return done ? state.budgets.find((b) => (input.id ? b.id === input.id : b.name.toLowerCase() === name)) ?? null : null
}
export const activateBudget = (budget: Budget) => change(`/budgets/${budget.id}/activate`, {}, `${budget.name} is nu het actieve budget.`)
export const deleteBudget = (budget: Budget) => change(`/budgets/${budget.id}`, undefined, `${budget.name} verwijderd.`, 'DELETE')
/** Zo begint het nummer van een rekening die een ingelezen creditcard is. */
export const isCard = (accountId: string) => accountId.startsWith('cc-')
const MAX_UPLOAD = 12 * 1024 * 1024
/**
 * Leest creditcardafschriften in, één voor één, en haalt daarna alles opnieuw op. [onProgress]
 * krijgt na elk bestand de uitkomsten tot dan toe.
 */
export async function importCards(files: File[], onProgress: (done: CardImport[]) => void = () => {}): Promise<CardImport[]> {
  const results: CardImport[] = []
  set({ busy: state.busy + 1 })
  try {
    for (const file of files) {
      const failed = (message: string): CardImport => ({ file: file.name, ok: false, message, date: null, added: 0, known: 0 })
      if (file.size > MAX_UPLOAD) results.push(failed('Dit bestand is te groot (meer dan 12 MB).'))
      else {
        try {
          results.push(await upload<CardImport>('/cards/import', file))
        } catch (error) {
          results.push(failed(error instanceof Error ? error.message : 'Dat lukte niet.'))
        }
      }
      onProgress([...results])
    }
  } finally {
    set({ busy: state.busy - 1 })
  }
  if (results.some((r) => r.ok)) await load()
  return results
}
export const updateAccount = (id: string, label: string, included: boolean) => change(`/accounts/${id}`, { label, included })
export const saveSettings = (values: Partial<Settings>) => change('/settings', values)

export async function syncNow(): Promise<void> {
  set({ busy: state.busy + 1 })
  try {
    const { added } = await api<{ added: number }>('/sync', {})
    await load()
    showToast(added === 0 ? 'Geen nieuwe betalingen.' : `${added} nieuwe ${added === 1 ? 'betaling' : 'betalingen'} opgehaald.`)
  } catch (error) {
    showToast(error instanceof Error ? error.message : 'Ophalen mislukt.', { error: true })
  } finally {
    set({ busy: state.busy - 1 })
  }
}

export async function markNotificationsRead(): Promise<void> {
  const upTo = state.notifications.reduce((max, n) => Math.max(max, n.id), 0)
  if (upTo <= state.readUpTo) return
  set({ readUpTo: upTo })
  try {
    await api('/notifications/read', { upTo })
  } catch {
    /* niet erg: de volgende keer opnieuw */
  }
}

// ---------------------------------------------------------------- afgeleide gegevens

/** Rekent iets uit over de gegevens en onthoudt het tot de gegevens veranderen. */
export function derived<T>(compute: (s: State) => T): (s: State) => T {
  let rev = -1
  let value!: T
  return (s) => {
    if (s.rev !== rev) {
      value = compute(s)
      rev = s.rev
    }
    return value
  }
}

export const categoryMap = derived((s) => new Map(s.categories.map((c) => [c.id, c])))
export const ruleMap = derived((s) => new Map(s.rules.map((r) => [r.id, r])))
/** Betalingen op de rekeningen die meetellen; daar gaan alle overzichten en het nakijken over. */
export const active = derived((s) => {
  const included = new Set(s.accounts.filter((a) => a.included).map((a) => a.id))
  return s.txns.filter((t) => included.has(t.acc))
})
export const byMerchant = derived((s) => {
  const map = new Map<string, Txn[]>()
  for (const t of s.txns) {
    const list = map.get(t.key)
    if (list) list.push(t)
    else map.set(t.key, [t])
  }
  return map
})
export const months = derived((s) => [...new Set(active(s).map((t) => t.ym))].sort().reverse())
/** De app herkent deze betaling niet; zo lang telt hij bij geen categorie. */
/** Nog in te delen; een bijschrijving die helemaal een gift is, hoeft nergens heen. */
export const isOpen = (t: Txn) => t.src === 'N' && !(t.gift > 0 && t.cents === 0)
/** Categorieën waar je zelf voor kunt kiezen: allemaal. */
export const pickable = (_c: Category) => true

export interface Bucket {
  /** Netto uitgegeven in centen (positief = geld uit); terugbetalingen tellen als min. */
  net: number
  count: number
  /** Hoeveel hiervan de app niet herkent. */
  open: number
}
export interface Period {
  byCat: Map<number, Bucket>
  byPost: Map<number, Bucket>
  /** Betalingen zonder categorie, gesplitst in af en bij. */
  unknownOut: Bucket
  unknownIn: Bucket
  /** Giften in deze periode, in centen; die tellen niet mee in de buckets. */
  gifts: number
}

function periodOf(s: State, match: (t: Txn) => boolean): Period {
  const byCat = new Map<number, Bucket>()
  const byPost = new Map<number, Bucket>()
  const unknownOut: Bucket = { net: 0, count: 0, open: 0 }
  const unknownIn: Bucket = { net: 0, count: 0, open: 0 }
  let gifts = 0
  for (const t of active(s)) {
    if (!match(t)) continue
    gifts += t.gift
    // Met giften erbij telt het hele bedrag; anders alleen het deel dat geen gift is.
    const cents = s.countGifts ? t.cents + t.gift : t.cents
    if (cents === 0 && t.gift > 0) continue
    let bucket: Bucket
    if (t.cat === null) bucket = cents < 0 ? unknownOut : unknownIn
    else {
      bucket = byCat.get(t.cat) ?? { net: 0, count: 0, open: 0 }
      byCat.set(t.cat, bucket)
    }
    bucket.net -= cents
    bucket.count++
    if (isOpen(t)) bucket.open++
    if (t.post !== null) {
      const own = byPost.get(t.post) ?? { net: 0, count: 0, open: 0 }
      own.net -= cents
      own.count++
      byPost.set(t.post, own)
    }
  }
  return { byCat, byPost, unknownOut, unknownIn, gifts }
}

const periodCache = new Map<string, Period>()
let periodRev = -1
/** Totalen van een maand ("2026-12") of een heel jaar ("2026", desgewenst tot en met een maand). */
export function period(s: State, key: string, upTo?: string): Period {
  if (periodRev !== s.rev) {
    periodCache.clear()
    periodRev = s.rev
  }
  const cacheKey = `${key}|${upTo ?? ''}`
  let value = periodCache.get(cacheKey)
  if (!value) {
    value = key.length === 7 ? periodOf(s, (t) => t.ym === key) : periodOf(s, (t) => t.date.startsWith(key) && (!upTo || t.ym <= upTo))
    periodCache.set(cacheKey, value)
  }
  return value
}

/** De twaalf maanden tot en met [until], de oudste eerst. */
export const lastMonths = (until: string): string[] => Array.from({ length: 12 }, (_, i) => addMonths(until, i - 11))

/** De eerste maand met gegevens, als die pas na het begin van de maand start: dat is geen volle maand. */
const halfMonth = derived((s) => {
  const first = active(s).reduce((oldest, t) => (t.date < oldest ? t.date : oldest), '9999')
  return first !== '9999' && Number(first.slice(8, 10)) > 3 ? first.slice(0, 7) : ''
})

/**
 * De volle maanden binnen de twaalf maanden tot en met [until]: daar gaat een gemiddelde over. De
 * lopende maand telt niet mee, en de eerste maand met gegevens alleen als die vanaf het begin loopt.
 */
export function fullMonths(s: State, until: string): string[] {
  const current = today().slice(0, 7)
  const oldest = months(s).at(-1)
  const half = halfMonth(s)
  return oldest ? lastMonths(until).filter((ym) => ym >= oldest && ym < current && ym !== half) : []
}

/**
 * Gemiddelde maanduitgave per categorie over de volle maanden van de laatste twaalf. Basis voor een
 * budgetvoorstel, en hetzelfde gemiddelde als de stippellijn op de pagina van een categorie.
 */
export const averages = derived((s) => {
  const full = fullMonths(s, today().slice(0, 7))
  const result = new Map<number, number>()
  if (full.length === 0) return { months: 0, from: '', to: '', byCat: result }
  for (const ym of full) for (const [id, bucket] of period(s, ym).byCat) result.set(id, (result.get(id) ?? 0) + bucket.net)
  for (const [id, total] of result) result.set(id, total / full.length)
  return { months: full.length, from: full[0], to: full.at(-1)!, byCat: result }
})

/** Eén categorie over twaalf maanden. Bedragen in centen, positief = geld uit. */
export interface Span {
  /** De twaalf maanden, de oudste eerst. */
  months: { ym: string; net: number }[]
  total: number
  /** Gemiddeld per volle maand; 0 zolang er geen volle maand is. */
  average: number
  /** De volle maanden waar het gemiddelde over gaat. */
  counted: string[]
}

/** Wat er in één categorie per maand is uitgegeven in de twaalf maanden tot en met [until], met het totaal en het gemiddelde. */
export function span(s: State, categoryId: number, until: string): Span {
  const list = lastMonths(until).map((ym) => ({ ym, net: period(s, ym).byCat.get(categoryId)?.net ?? 0 }))
  const counted = fullMonths(s, until)
  const full = list.filter((m) => counted.includes(m.ym)).reduce((sum, m) => sum + m.net, 0)
  return { months: list, total: list.reduce((sum, m) => sum + m.net, 0), average: counted.length > 0 ? full / counted.length : 0, counted }
}

// ---------------------------------------------------------------- posten en budgetten

export const postMap = derived((s) => new Map(s.posts.map((p) => [p.id, p])))
/** Per categorie de posten: terugkerend en eenmalig in hun eigen volgorde, Overig als laatste. */
export const postsByCategory = derived((s) => {
  const map = new Map<number, Post[]>()
  for (const p of s.posts) {
    const list = map.get(p.categoryId)
    if (list) list.push(p)
    else map.set(p.categoryId, [p])
  }
  for (const list of map.values()) list.sort((a, b) => (a.type === 'O' ? 1 : 0) - (b.type === 'O' ? 1 : 0) || a.sort - b.sort || a.id - b.id)
  return map
})
export const postsOf = (s: State, categoryId: number) => postsByCategory(s).get(categoryId) ?? []
/** De post Overig van een categorie. */
export const otherPost = (s: State, categoryId: number) => postsOf(s, categoryId).find((p) => p.type === 'O')
export const activeBudget = (s: State): Budget | undefined => s.budgets.find((b) => b.active) ?? s.budgets[0]
export const budgetMap = derived((s) => new Map(s.budgets.map((b) => [b.id, b])))

/** Welke maand van het budget bij [ym] hoort: een budget gaat over januari tot en met december. */
export const monthIndex = (ym: string) => Number(ym.slice(5, 7)) - 1
/** Per budget per post de twaalf bedragen in centen. */
const lineMaps = derived((s) => new Map(s.budgets.map((b) => [b.id, new Map(b.lines.map((l) => [l.postId, l.months.map((m) => Math.round(m * 100))]))])))
/** De twaalf bedragen (centen) van een post in een budget, of `undefined` als hij er niet in staat. */
export const lineOf = (s: State, budget: Budget | undefined, postId: number): number[] | undefined =>
  budget ? lineMaps(s).get(budget.id)?.get(postId) : undefined
export const postBudget = (s: State, budget: Budget | undefined, postId: number, ym: string) => lineOf(s, budget, postId)?.[monthIndex(ym)] ?? 0
/** Wat een budget in [ym] voor een hele categorie reserveert, in centen: de som van zijn posten. */
export function categoryBudget(s: State, budget: Budget | undefined, categoryId: number, ym: string): number {
  let total = 0
  for (const p of postsOf(s, categoryId)) total += postBudget(s, budget, p.id, ym)
  return total
}
/** Som van een budget over een reeks maanden, voor een post of een hele categorie. */
export const budgetOver = (s: State, budget: Budget | undefined, months: string[], what: { post?: number; category?: number }) =>
  months.reduce((sum, ym) => sum + (what.post !== undefined ? postBudget(s, budget, what.post, ym) : categoryBudget(s, budget, what.category!, ym)), 0)

/** Het budget van een uitgavencategorie in één maand volgens het actieve budget, in centen. */
export function monthBudget(s: State, c: Category, ym: string): number {
  return c.kind === 'EXPENSE' ? categoryBudget(s, activeBudget(s), c.id, ym) : 0
}
/** Wat er in een maand begroot is in het actieve budget, voor uitgaven en voor inkomsten. */
export function planned(s: State, c: Category, ym: string): number {
  return c.kind === 'EXCLUDED' ? 0 : categoryBudget(s, activeBudget(s), c.id, ym)
}
/**
 * Bestaat deze categorie uit vaste lasten? Ja als de terugkerende en eenmalige posten in het actieve
 * budget samen minstens zo groot zijn als Overig. De backend rekent hetzelfde (per maand) voor de meldingen.
 */
export function isFixed(s: State, c: Category): boolean {
  if (c.kind !== 'EXPENSE') return false
  const budget = activeBudget(s)
  let fixed = 0
  let other = 0
  for (const p of postsOf(s, c.id)) {
    const total = (lineOf(s, budget, p.id) ?? []).reduce((sum, m) => sum + m, 0)
    if (p.type === 'O') other += total
    else fixed += total
  }
  return fixed > 0 && fixed >= other
}
/** Vanaf deze dag telt iets groots dat niet elke maand komt mee, en een vaste last die nog nooit is betaald. */
const LARGE_DAY = 15
const LARGE = 50000
/** Alle betalingen per post; om te zien op welke dag van de maand iets meestal wordt afgeschreven. */
const txnsByPost = derived((s) => {
  const map = new Map<number, Txn[]>()
  for (const t of active(s)) if (t.post !== null) map.set(t.post, [...(map.get(t.post) ?? []), t])
  return map
})
/** Welk deel van een post er de vorige keer op [day] al af was; `undefined` als hij nog nooit is betaald. */
function paidBy(s: State, postId: number, ym: string, day: number): number | undefined {
  const perMonth = new Map<string, { all: number; until: number }>()
  for (const t of txnsByPost(s).get(postId) ?? []) {
    if (t.ym >= ym) continue
    const sum = perMonth.get(t.ym) ?? { all: 0, until: 0 }
    sum.all -= t.cents
    if (Number(t.date.slice(8, 10)) <= day) sum.until -= t.cents
    perMonth.set(t.ym, sum)
  }
  const last = [...perMonth].filter(([, sum]) => sum.all > 0).sort(([a], [b]) => b.localeCompare(a))[0]?.[1]
  return last && Math.max(0, Math.min(1, last.until / last.all))
}
/**
 * Hoeveel er in [ym] tot en met vandaag uitgegeven mag zijn, in centen; buiten de lopende maand het hele budget.
 * Wisselende uitgaven naar de dagen van de maand, vaste lasten naar wat er de vorige keer op deze dag al af was, en
 * iets groots dat niet elke maand komt vanaf de vijftiende. De maandmail rekent hetzelfde (`plan/Pace.kt`).
 */
export function expectedBy(s: State, c: Category, ym: string, now = today()): number {
  const budget = activeBudget(s)
  const total = monthBudget(s, c, ym)
  const day = Number(now.slice(8, 10))
  const days = daysInMonth(ym)
  if (ym !== now.slice(0, 7) || day === days) return total
  const fixed = isFixed(s, c)
  const spent = period(s, ym)
  let due = 0
  for (const p of postsOf(s, c.id)) {
    const line = lineOf(s, budget, p.id)
    const amount = line?.[monthIndex(ym)] ?? 0
    if (!line || amount === 0) continue
    const earlier = fixed ? paidBy(s, p.id, ym, day) : undefined
    const average = line.reduce((sum, m) => sum + m, 0) / 12
    if (earlier !== undefined) due += amount * earlier
    else if (fixed || (amount >= LARGE && amount > average * 1.5)) due += day >= LARGE_DAY ? amount : Math.min(amount, Math.max(0, spent.byPost.get(p.id)?.net ?? 0))
    else due += (amount * day) / days
  }
  // Een vaste last die eerder is afgeschreven dan anders, is niet te veel.
  return Math.round(Math.min(total, fixed ? Math.max(due, spent.byCat.get(c.id)?.net ?? 0) : due))
}
/**
 * Posten die in [ym] meer vragen dan in een gewone maand (een kwartaalnota, een jaarpremie), volgens
 * het actieve budget; met het bedrag van die maand in centen.
 */
export function extrasDue(s: State, categoryId: number, ym: string): { name: string; cents: number }[] {
  const budget = activeBudget(s)
  const i = monthIndex(ym)
  return postsOf(s, categoryId).flatMap((p) => {
    const line = lineOf(s, budget, p.id)
    if (!line || p.type === 'O') return []
    const seen = new Map<number, number>()
    for (const value of line) seen.set(value, (seen.get(value) ?? 0) + 1)
    const common = [...seen].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0][0]
    return line[i] > common ? [{ name: p.name, cents: line[i] }] : []
  })
}
/** Is een post voorbij: een einde in het verleden, of eenmalig en de maand is om. */
export function isPast(p: Post, current = today().slice(0, 7)): boolean {
  if (p.type === 'O') return false
  if (p.end && p.end < current) return true
  return p.type === 'E' && !!p.start && p.start < current && !p.end
}

// ---------------------------------------------------------------- zoeken en regels

/** De bank breekt omschrijvingen af op vaste breedte; daarom tellen spaties en hoofdletters nergens mee. */
export const squash = (text: string) => text.toLowerCase().replace(/\s+/g, '')
const haystacks = new WeakMap<Txn, string>()
export function haystack(t: Txn): string {
  let value = haystacks.get(t)
  if (value === undefined) {
    value = squash(`${t.name} ${t.cp} ${t.desc}`)
    haystacks.set(t, value)
  }
  return value
}

/** Zelfde voorwaarden als de backend (`Classifier.matches`), voor het voorbeeld bij een regel. */
export function ruleMatches(rule: RuleDraft, t: Txn, mixed: Set<string>): boolean {
  if (rule.merchantKey && rule.merchantKey !== t.key) return false
  if (rule.account && rule.account !== t.acc) return false
  const needle = squash(rule.contains)
  const merchantOnly = !!rule.merchantKey && !needle && !rule.direction && rule.amountMin == null && rule.amountMax == null && !rule.account
  if (merchantOnly && mixed.has(t.key)) return false
  if (rule.direction === 'AF' && t.cents >= 0) return false
  if (rule.direction === 'BIJ' && t.cents <= 0) return false
  const size = Math.abs(t.cents) / 100
  if (rule.amountMin != null && size < rule.amountMin) return false
  if (rule.amountMax != null && size > rule.amountMax) return false
  return !needle || haystack(t).includes(needle)
}

export function merchantName(s: State, key: string): string {
  return byMerchant(s).get(key)?.[0]?.name ?? key
}

/** De naam van een rekening zoals de gebruiker hem kent. */
export function accountName(s: State, id: string): string {
  const account = s.accounts.find((a) => a.id === id)
  return account ? account.label || account.name || account.iban : 'een onbekende rekening'
}

/** Een regel in gewone taal: "Belastingdienst, met de tekst 'AB-123-C'" of "Alle bijschrijvingen op Zakelijk". */
export function describeRule(s: State, rule: RuleDraft): string {
  const parts: string[] = []
  const account = rule.account ? accountName(s, rule.account) : ''
  if (account && !rule.merchantKey && !rule.contains) {
    // Een regel voor een hele rekening.
    parts.push(rule.direction === 'BIJ' ? `Alle bijschrijvingen op ${account}` : rule.direction === 'AF' ? `Alle afschrijvingen van ${account}` : `Alles op ${account}`)
  } else {
    if (rule.merchantKey) parts.push(merchantName(s, rule.merchantKey))
    if (rule.contains) parts.push(`${rule.merchantKey ? 'met de tekst' : 'Tekst'} ‘${rule.contains}’`)
    if (rule.direction === 'AF') parts.push('alleen afschrijvingen')
    if (rule.direction === 'BIJ') parts.push('alleen bijschrijvingen')
    if (account) parts.push(`op ${account}`)
  }
  if (rule.amountMin != null && rule.amountMax != null) parts.push(`€ ${plainEuro(rule.amountMin)} tot € ${plainEuro(rule.amountMax)}`)
  else if (rule.amountMin != null) parts.push(`vanaf € ${plainEuro(rule.amountMin)}`)
  else if (rule.amountMax != null) parts.push(`tot € ${plainEuro(rule.amountMax)}`)
  return parts.join(', ')
}

/** Waarom een betaling in deze categorie staat. */
export function explain(s: State, t: Txn): string {
  switch (t.src) {
    case 'M': return 'Zelf zo ingedeeld'
    case 'R': {
      const rule = t.rule ? ruleMap(s).get(t.rule) : undefined
      return rule ? `Regel: ${describeRule(s, rule)}` : 'Via een regel'
    }
    // De afrekening van de creditcard, als de aankopen van dat afschrift zijn ingelezen.
    case 'I': return t.cents < 0 && s.cardStatements.length > 0 && t.key === 'ICS CREDITCARD'
      ? 'Afrekening van de creditcard; de aankopen zelf zijn ingelezen' : 'Overboeking tussen eigen rekeningen'
    case 'S': return 'Door de app herkend'
    default: return 'De app herkent deze betaling niet'
  }
}

const dateLike = /^[\d\-./:]+$/
/** Vulwoorden die toevallig in een omschrijving staan en niets zeggen over het soort betaling. */
const filler = new Set(['meer', 'info', 'voor', 'naar', 'over', 'deze', 'door', 'betreft', 'nummer', 'kenmerk', 'betaling', 'periode', 'datum', 'bedrag', 'totaal'])
/** Woorden uit de omschrijving waarmee een regel betalingen kan herkennen. */
export function tokens(t: Txn): string[] {
  return t.detail.split(/\s+/).map((word) => word.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ''))
    .filter((word) => word.length >= 4 && !dateLike.test(word) && /\p{L}/u.test(word) && !filler.has(word.toLowerCase()))
}

/**
 * Bedenkt regels die precies [subset] vangen en niets anders van dezelfde tegenpartij: eerst op
 * richting (alleen bij- of afschrijvingen), anders op hooguit drie woorden die alleen in deze
 * betalingen voorkomen. Lukt dat niet, dan `null`: de betalingen krijgen dan elk een eigen keuze.
 * [held] zijn betalingen die een regel op alleen de richting toch niet kan verplaatsen, omdat een
 * eigen keuze of een regel met tekst ze vasthoudt; die staan zo'n regel niet in de weg.
 */
export function deriveRules(all: Txn[], subset: Txn[], categoryId: number, held: (t: Txn) => boolean = () => false): RuleDraft[] | null {
  if (subset.length === 0) return null
  const chosen = new Set(subset)
  const others = all.filter((t) => !chosen.has(t))
  const key = subset[0].key
  const base = { categoryId, merchantKey: key, contains: '', direction: '' as const, amountMin: null, amountMax: null }
  if (others.length === 0) return [base]
  const movable = others.filter((t) => !held(t))
  if (subset.every((t) => t.cents > 0) && movable.every((t) => t.cents <= 0)) return [{ ...base, direction: 'BIJ' }]
  if (subset.every((t) => t.cents < 0) && movable.every((t) => t.cents >= 0)) return [{ ...base, direction: 'AF' }]

  const candidates = new Map<string, { word: string; hits: Set<Txn> }>()
  for (const t of subset) {
    for (const word of tokens(t)) {
      const needle = squash(word)
      if (candidates.has(needle) || others.some((o) => haystack(o).includes(needle))) continue
      candidates.set(needle, { word, hits: new Set(subset.filter((x) => haystack(x).includes(needle))) })
    }
  }
  const left = new Set(subset)
  const picked: string[] = []
  while (left.size > 0 && picked.length < 3) {
    let best: { word: string; hits: Set<Txn> } | null = null
    let bestGain = 0
    for (const candidate of candidates.values()) {
      let gain = 0
      for (const t of candidate.hits) if (left.has(t)) gain++
      if (gain > bestGain || (gain === bestGain && gain > 0 && best && candidate.word.length > best.word.length)) {
        best = candidate
        bestGain = gain
      }
    }
    if (!best || bestGain === 0) break
    picked.push(best.word)
    best.hits.forEach((t) => left.delete(t))
  }
  return left.size === 0 ? picked.map((word) => ({ ...base, contains: word })) : null
}

// ---------------------------------------------------------------- indelen en controleren

export interface Option {
  id: string
  /** De categorie die de app zelf koos; `null` als hij het niet weet (alleen bij een tegenpartij met geld in én uit). */
  categoryId: number | null
  /** Gevuld als de kaart is gesplitst in bij- en afschrijvingen. */
  dir: '' | 'AF' | 'BIJ'
  txns: Txn[]
}
/** Eén kaart in de lijst: een tegenpartij, of één losse betaling bij een wisselende tegenpartij. */
export interface Group {
  id: string
  key: string
  name: string
  single: boolean
  txns: Txn[]
  total: number
  last: string
  detail: string
  /** Wat de app er zelf van maakte, de meest voorkomende categorie eerst. Leeg = geen idee. */
  options: Option[]
  /** Meer dan één soort betaling: elke keuze deelt alleen zijn eigen betalingen in. */
  split: boolean
}

function groupOf(id: string, txns: Txn[], single: boolean, everything: Txn[], categories: Map<number, Category>): Group {
  // Komt er van een tegenpartij meer binnen dan er naartoe gaat, terwijl je er ook betaalt (een klant
  // bij wie je ook boodschappen doet), dan zijn bij en af verschillende dingen. Is het andersom, dan
  // zijn de bijschrijvingen terugbetalingen en horen ze gewoon bij dezelfde categorie.
  let moneyIn = 0
  let moneyOut = 0
  for (const t of everything) {
    if (t.src === 'I') continue
    if (t.cents > 0) moneyIn += t.cents
    else moneyOut -= t.cents
  }
  const dual = !single && moneyIn > 0 && moneyOut > 0 && moneyIn > moneyOut
  const buckets = new Map<string, Option>()
  for (const t of txns) {
    // Een onbekende betaling heeft nog geen categorie; dat is geen idee over de categorie.
    let categoryId = isOpen(t) ? null : t.cat
    const dir = dual ? (t.cents > 0 ? 'BIJ' : 'AF') : ''
    if (dual && categoryId !== null) {
      // Een categorie voor uitgaven zegt niets over wat er binnenkomt, en omgekeerd.
      const kind = categories.get(categoryId)?.kind
      if ((dir === 'BIJ' && kind === 'EXPENSE') || (dir === 'AF' && kind === 'INCOME')) categoryId = null
    }
    if (categoryId === null && !dual) continue
    const key = `${dir}:${categoryId ?? ''}`
    const option = buckets.get(key)
    if (option) option.txns.push(t)
    else buckets.set(key, { id: key, categoryId, dir, txns: [t] })
  }
  const options = [...buckets.values()].sort((a, b) => b.txns.length - a.txns.length)
  const details = [...new Set(txns.map((t) => t.detail).filter(Boolean))]
  return {
    id, key: txns[0].key, name: txns[0].name, single, txns, total: txns.reduce((sum, t) => sum + t.cents, 0), last: txns[0].date,
    detail: single ? txns[0].detail : details.slice(0, 2).join(' · '), options, split: options.length > 1,
  }
}

function groupsOf(s: State, list: Txn[], prefix: string): Group[] {
  const categories = categoryMap(s)
  const merchants = byMerchant(s)
  const perMerchant = new Map<string, Txn[]>()
  const groups: Group[] = []
  for (const t of list) {
    if (s.mixed.has(t.key)) groups.push(groupOf(`${prefix}t${t.n}`, [t], true, [t], categories))
    else {
      const sameMerchant = perMerchant.get(t.key)
      if (sameMerchant) sameMerchant.push(t)
      else perMerchant.set(t.key, [t])
    }
  }
  for (const [key, txns] of perMerchant) groups.push(groupOf(`${prefix}m${key}`, txns, false, merchants.get(key) ?? txns, categories))
  // Eerst wat het meeste oplevert: tegenpartijen met veel betalingen; bij gelijke stand het grootste bedrag.
  groups.sort((a, b) => b.txns.length - a.txns.length || Math.abs(b.total) - Math.abs(a.total))
  return groups
}

/**
 * [groups] is wat de app niet herkent: dat is het enige dat je moet indelen. [checks] is wat de app
 * zelf heeft ingedeeld; dat telt al mee en is alleen om te controleren.
 */
export const review = derived((s) => {
  const all = active(s)
  const open = all.filter(isOpen)
  const auto = all.filter((t) => t.src === 'S')
  return { groups: groupsOf(s, open, ''), checks: groupsOf(s, auto, 'c'), total: all.length, open: open.length, auto: auto.length }
})

/** De categorie waar de meeste andere, al ingedeelde betalingen van deze tegenpartij staan; een goede gok voor de rest. */
export function siblingCategory(s: State, key: string): number | null {
  const counts = new Map<number, number>()
  for (const t of byMerchant(s).get(key) ?? []) {
    if (isOpen(t) || t.cat === null || t.src === 'I') continue
    counts.set(t.cat, (counts.get(t.cat) ?? 0) + 1)
  }
  let best: number | null = null
  for (const [id, n] of counts) if (best === null || n > counts.get(best)!) best = id
  return best
}

export interface Plan {
  items: AssignItem[]
  rules: RuleDraft[]
  /** merchant = regel op de naam, rules = preciezere regels, manual = alleen deze betalingen. */
  how: 'merchant' | 'rules' | 'manual'
}

/**
 * Hoe een deel van de betalingen van één tegenpartij in [categoryId] komt zonder de rest te raken.
 * Meestal volstaat de regel "tegenpartij is ...". Zou die ook betalingen verplaatsen die de app
 * anders heeft ingedeeld of nog niet kent, dan zoekt de app een regel die precies deze betalingen
 * vangt; lukt dat niet, dan krijgen alleen deze betalingen een eigen keuze.
 */
export function plan(s: State, key: string, txns: Txn[], categoryId: number): Plan {
  const all = byMerchant(s).get(key) ?? txns
  const chosen = new Set(txns)
  const touched = all.some((t) => !chosen.has(t) && (t.src === 'S' || t.src === 'N') && t.cat !== categoryId)
  if (!touched) return { items: [{ merchantKey: key, categoryId }], rules: [], how: 'merchant' }
  const rules = deriveRules(all, txns, categoryId)
  if (rules) return { items: [], rules, how: 'rules' }
  return { items: [{ txns: txns.map((t) => t.n), categoryId }], rules: [], how: 'manual' }
}

// ---------------------------------------------------------------- wat er in een categorie zit

/** Alle betalingen van één tegenpartij in één categorie. */
export interface Holding {
  key: string
  name: string
  /** De nieuwste eerst. */
  txns: Txn[]
  total: number
  last: string
  /** Hoe ze hier kwamen, de meest voorkomende manier eerst. */
  sources: Source[]
}

/**
 * Wat er in een categorie zit, per tegenpartij; de duurste bovenaan, of bij [income] wie het meeste
 * betaalde. Met [range] alleen de betalingen in die maanden (de eerste en de laatste tellen mee).
 */
export function holdings(s: State, categoryId: number, range?: { from: string; to: string }, income = false): Holding[] {
  const perMerchant = new Map<string, Txn[]>()
  const cost = (h: Holding) => (income ? h.total : -h.total)
  for (const t of active(s)) {
    if (t.cat !== categoryId || (range && (t.ym < range.from || t.ym > range.to))) continue
    const list = perMerchant.get(t.key)
    if (list) list.push(t)
    else perMerchant.set(t.key, [t])
  }
  return [...perMerchant].map(([key, txns]) => {
    txns.sort((a, b) => b.date.localeCompare(a.date))
    const counts = new Map<Source, number>()
    for (const t of txns) counts.set(t.src, (counts.get(t.src) ?? 0) + 1)
    return {
      key, name: txns[0].name, txns, total: txns.reduce((sum, t) => sum + t.cents, 0), last: txns[0].date,
      sources: [...counts].sort((a, b) => b[1] - a[1]).map(([source]) => source),
    }
  }).sort((a, b) => cost(b) - cost(a) || a.name.localeCompare(b.name, 'nl'))
}

export interface Move {
  items: AssignItem[]
  rules: RuleDraft[]
  moves: RuleMove[]
  /** Volgen nieuwe betalingen vanzelf? Niet als alleen losse keuzes zijn verzet. */
  lasting: boolean
}

/**
 * Hoe alles van één tegenpartij uit [from] naar [to] gaat zonder iets anders te raken. Wat er via
 * een eigen regel van die tegenpartij stond, verhuist met de regel mee; een losse keuze blijft een
 * losse keuze. De rest krijgt de regel "tegenpartij is ...", tenzij die ook betalingen zou
 * verplaatsen die ergens anders staan: dan volgt een preciezere regel, of een keuze per betaling.
 */
export function planMove(s: State, key: string, from: number, to: number, posts: { from?: number; to?: number } = {}): Move {
  const all = byMerchant(s).get(key) ?? []
  const here = all.filter((t) => t.cat === from && (posts.from === undefined || t.post === posts.from))
  const postId = posts.to
  const known = ruleMap(s)
  const ruleOf = (t: Txn) => (t.src === 'R' && t.rule !== null ? known.get(t.rule) : undefined)
  const manual: number[] = []
  const moved = new Set<number>()
  const copies = new Map<number, RuleDraft>()
  const loose: Txn[] = []
  for (const t of here) {
    const rule = ruleOf(t)
    if (t.src === 'M') manual.push(t.n)
    else if (rule?.merchantKey === key) moved.add(rule.id)
    // Een regel op alleen tekst geldt ook voor andere tegenpartijen: die blijft staan en krijgt hier een uitzondering.
    else if (rule?.contains) {
      copies.set(rule.id, { categoryId: to, postId, merchantKey: key, contains: rule.contains, direction: rule.direction, amountMin: rule.amountMin, amountMax: rule.amountMax, account: rule.account })
    } else loose.push(t)
  }
  const items: AssignItem[] = []
  const rules = [...copies.values()]
  let lasting = moved.size > 0 || rules.length > 0
  if (loose.length > 0) {
    const chosen = new Set(here)
    // De regel op de naam vangt alles wat nog geen eigen regel heeft, ook wat nu ergens anders staat.
    const free = (t: Txn) => t.src === 'S' || t.src === 'N' || t.src === 'I' || (t.src === 'R' && !ruleOf(t)?.merchantKey && !ruleOf(t)?.contains)
    const mixed = s.mixed.has(key)
    const elsewhere = all.some((t) => !chosen.has(t) && (postId === undefined ? t.cat !== to : t.post !== postId) && free(t))
    // Wat zelf gekozen is of onder een regel met tekst valt, wint altijd van een regel op alleen de richting.
    const precise = !mixed && elsewhere ? deriveRules(all, loose, to, (t) => t.src === 'M' || !!ruleOf(t)?.contains) : null
    if (!mixed && !elsewhere) items.push({ merchantKey: key, categoryId: to, postId })
    else if (precise) rules.push(...precise.map((r) => ({ ...r, postId })))
    else manual.push(...loose.map((t) => t.n))
    lasting = !mixed && (!elsewhere || precise !== null)
  }
  if (manual.length > 0) items.push({ txns: manual, categoryId: to, postId })
  return { items, rules, moves: [...moved].map((id) => ({ id, categoryId: to, postId })), lasting }
}
