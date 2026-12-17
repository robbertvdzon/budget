import { useSyncExternalStore } from 'react'
import { api, ApiError, upload } from './api'
import { addMonths, today } from './format'

// ---------------------------------------------------------------- gegevens

/**
 * M = eigen keuze, R = regel, I = eigen rekeningen, S = door de app herkend, N = onbekend.
 * Alleen N vraagt om een keuze; S telt als ingedeeld en is desgewenst te controleren.
 */
export type Source = 'M' | 'R' | 'I' | 'S' | 'N'
/** De restpost "Nog te beoordelen": daar zet de app uitgaven neer die hij niet herkent. Niet om zelf voor te kiezen. */
export const UNKNOWN = 'ONBEKEND'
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
  cat: number | null
  src: Source
  rule: number | null
}
export interface Category {
  id: number
  name: string
  icon: string
  color: string
  kind: Kind
  sort: number
  budget: number | null
  period: 'M' | 'Y'
  sys: string
  /** Waar de categorie voor bedoeld is, in eigen woorden. */
  description: string
  /** F = vaste lasten, V = wisselend, leeg = de app leidt het af uit het budget (zie [isFixed]). */
  nature: '' | 'F' | 'V'
}
export interface Rule {
  id: number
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
/** Een vast bedrag in het budget: het valt in bepaalde maanden en komt daar bovenop het wisselende bedrag van de categorie. */
export interface Item {
  id: number
  categoryId: number
  name: string
  /** Bedrag per keer, in euro's. */
  amount: number
  /** Om de hoeveel maanden het bedrag terugkomt (1, 3, 6 of 12); 0 = eenmalig. */
  every: number
  /** De eerste of enige maand, als "2026-07". */
  start: string
  /** De tegenpartij waar het bedrag van is overgenomen; leeg als je het zelf hebt ingevuld. */
  merchantKey: string
}
export type ItemDraft = Omit<Item, 'id'> & { id?: number }
/**
 * Een bezuinigingsplan: een variant van het budget. Het zegt alleen wat er anders wordt: welke vaste
 * bedragen stoppen of lager worden, en welk wisselend bedrag een categorie krijgt. Het budget zelf
 * verandert pas als het plan wordt doorgevoerd.
 */
export interface SavingPlan {
  id: number
  name: string
  /** Per vast bedrag: 0 = stoppen, anders het lagere bedrag per keer, in euro's. */
  items: { itemId: number; amount: number }[]
  categories: { categoryId: number; budget: number; period: 'M' | 'Y' }[]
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
/** Een vaste last waarmee gestopt is bij het doorvoeren van een plan; de app meldt het als er toch weer wordt afgeschreven. */
export interface Stopped {
  id: number
  merchantKey: string
  categoryId: number
  name: string
  amount: number
  stoppedAt: string
}
export type RuleDraft = Pick<Rule, 'categoryId' | 'merchantKey' | 'contains' | 'direction' | 'amountMin' | 'amountMax'> & { id?: number; account?: string }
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
  txns: Txn[]
  accounts: Account[]
  categories: Category[]
  rules: Rule[]
  items: Item[]
  mixed: Set<string>
  /** Wat de app als vaste last herkende, maar het volgens de gebruiker niet is. */
  notFixed: NotFixed[]
  plans: SavingPlan[]
  stopped: Stopped[]
  cardStatements: CardStatement[]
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

type Row = [number, string, string, number, string, string, string, string, string, number | null, Source, number | null]
interface Meta {
  accounts: Account[]
  categories: Category[]
  rules: Rule[]
  items?: Item[]
  mixed: string[]
  notFixed?: NotFixed[]
  plans?: SavingPlan[]
  stopped?: Stopped[]
  cardStatements?: CardStatement[]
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
    cp: row[7], desc: row[8], cat: row[9], src: row[10], rule: row[11],
  }
}

let state: State = {
  status: 'loading', error: '', user: '', demo: false, version: 0, rev: 0, txns: [], accounts: [], categories: [], rules: [], items: [],
  mixed: new Set(), settings: { warnAt: 80, notifyOver: true, notifyReview: true }, lastSync: null, bankLastSync: null,
  notifications: [], readUpTo: 0, pushKey: '', busy: 0, toast: null, hidden: new Set(), notFixed: [], plans: [], stopped: [], cardStatements: [],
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
    accounts: meta.accounts, categories: [...meta.categories].sort((a, b) => a.sort - b.sort), rules: meta.rules, items: meta.items ?? [],
    mixed: new Set(meta.mixed), notFixed: meta.notFixed ?? [], plans: meta.plans ?? [], stopped: meta.stopped ?? [], cardStatements: meta.cardStatements ?? [], settings: meta.settings, lastSync: meta.lastSync, bankLastSync: meta.bankLastSync,
  }
}

// ---------------------------------------------------------------- laden en bijhouden

export async function load(): Promise<void> {
  try {
    const data = await api<LedgerResponse>('/ledger')
    const txns = data.transactions.map(parse).sort((a, b) => (a.date === b.date ? b.n - a.n : a.date < b.date ? 1 : -1))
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
  set({ ...metaPatch(mutation.meta), txns, version: mutation.version, rev: state.rev + 1 })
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

export interface AssignItem {
  merchantKey?: string
  txns?: number[]
  categoryId: number | null
}

/** Een bestaande regel die naar een andere categorie gaat. */
export interface RuleMove {
  id: number
  categoryId: number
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
export const saveBudgets = (budgets: { id: number; budget: number | null; period: 'M' | 'Y' }[], message?: string) =>
  change('/budgets', { budgets }, message)
export type BudgetChange = { id: number; budget: number | null; period: 'M' | 'Y' }
/** Bewaart vaste bedragen in het budget; [budgets] past in dezelfde stap een wisselend bedrag aan, zodat één keer ongedaan maken volstaat. */
export const saveItems = (items: ItemDraft[], budgets: BudgetChange[] = [], message = 'Opgeslagen.') =>
  change('/items', { items, budgets }, message)
export const deleteItem = (id: number) => change(`/items/${id}`, undefined, 'Uit het budget gehaald.', 'DELETE')
/** Maakt een plan (leeg, of een kopie van [copyOf]) of geeft een bestaand plan een andere naam. Geeft het plan terug, of `null` als het mislukte. */
export async function savePlan(input: { id?: number; name: string; copyOf?: number }, message?: string): Promise<SavingPlan | null> {
  const done = await change('/plans', input, message)
  const name = input.name.trim().replace(/\s+/g, ' ').toLowerCase()
  return done ? state.plans.find((p) => (input.id ? p.id === input.id : p.name.toLowerCase() === name)) ?? null : null
}
export const deletePlan = (plan: SavingPlan) => change(`/plans/${plan.id}`, undefined, `Plan ${plan.name} verwijderd.`, 'DELETE')
export type PlanItemChange = { itemId: number; amount: number | null }
export type PlanBudgetChange = { categoryId: number; budget: number | null; period: 'M' | 'Y' }
/** Wat een plan anders doet dan het budget; zonder bedrag geldt weer wat in het budget staat. */
export const changePlan = (id: number, items: PlanItemChange[], categories: PlanBudgetChange[] = [], message?: string) =>
  change(`/plans/${id}/changes`, { items, categories }, message)
export const applyPlan = (plan: SavingPlan) => change(`/plans/${plan.id}/apply`, {}, `Plan ${plan.name} doorgevoerd in het budget.`)
export const unwatch = (id: number) => change(`/stopped/${id}`, undefined, 'De app volgt dit niet meer.', 'DELETE')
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
/** De app herkent deze betaling niet; zo lang telt een uitgave mee in de restpost. */
export const isOpen = (t: Txn) => t.src === 'N'
/** Categorieën waar je zelf voor kunt kiezen (alles behalve de restpost). */
export const pickable = (c: Category) => c.sys !== UNKNOWN

export interface Bucket {
  /** Netto uitgegeven in centen (positief = geld uit); terugbetalingen tellen als min. */
  net: number
  count: number
  /** Hoeveel hiervan de app niet herkent. */
  open: number
}
export interface Period {
  byCat: Map<number, Bucket>
  /** Betalingen zonder categorie, gesplitst in af en bij. */
  unknownOut: Bucket
  unknownIn: Bucket
}

function periodOf(s: State, match: (t: Txn) => boolean): Period {
  const byCat = new Map<number, Bucket>()
  const unknownOut: Bucket = { net: 0, count: 0, open: 0 }
  const unknownIn: Bucket = { net: 0, count: 0, open: 0 }
  for (const t of active(s)) {
    if (!match(t)) continue
    let bucket: Bucket
    if (t.cat === null) bucket = t.cents < 0 ? unknownOut : unknownIn
    else {
      bucket = byCat.get(t.cat) ?? { net: 0, count: 0, open: 0 }
      byCat.set(t.cat, bucket)
    }
    bucket.net -= t.cents
    bucket.count++
    if (isOpen(t)) bucket.open++
  }
  return { byCat, unknownOut, unknownIn }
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

// ---------------------------------------------------------------- budget per maand

const monthNumber = (ym: string) => Number(ym.slice(0, 4)) * 12 + Number(ym.slice(5, 7)) - 1
/** Valt dit bedrag in maand [ym]? Eenmalig alleen in zijn eigen maand, anders om de zoveel maanden vanaf de start. */
export function itemDue(item: Pick<Item, 'every' | 'start'>, ym: string): boolean {
  const gap = monthNumber(ym) - monthNumber(item.start)
  return item.every === 0 ? gap === 0 : gap >= 0 && gap % item.every === 0
}
export const itemsByCategory = derived((s) => {
  const map = new Map<number, Item[]>()
  for (const item of s.items) {
    const list = map.get(item.categoryId)
    if (list) list.push(item)
    else map.set(item.categoryId, [item])
  }
  return map
})
/** De vaste bedragen van een categorie die in [ym] vallen. */
export const itemsDue = (s: State, categoryId: number, ym: string) => (itemsByCategory(s).get(categoryId) ?? []).filter((item) => itemDue(item, ym))
/** Wat er in [ym] vast in het budget van een categorie valt, in centen. */
export const dueCents = (s: State, categoryId: number, ym: string) => itemsDue(s, categoryId, ym).reduce((sum, item) => sum + Math.round(item.amount * 100), 0)

/** Het budget van een categorie in één maand, in centen: het wisselende bedrag plus wat er die maand vast valt. Bij een jaarbudget 0. */
export function monthBudget(s: State, c: Category, ym: string): number {
  if (c.kind !== 'EXPENSE' || c.period === 'Y') return 0
  return Math.round((c.budget ?? 0) * 100) + dueCents(s, c.id, ym)
}
/** Het jaarbudget van een categorie, in centen: het jaarbedrag plus alles wat er dat jaar vast valt. Bij een maandbudget 0. */
export function yearBudget(s: State, c: Category, year: string): number {
  if (c.kind !== 'EXPENSE' || c.period !== 'Y') return 0
  let total = Math.round((c.budget ?? 0) * 100)
  for (let m = 1; m <= 12; m++) total += dueCents(s, c.id, `${year}-${String(m).padStart(2, '0')}`)
  return total
}
/** Wat er in een categorie vast terugkomt, omgerekend naar een bedrag per maand, in centen. Eenmalige bedragen tellen niet mee. */
export function postsPerMonth(s: State, categoryId: number): number {
  return (itemsByCategory(s).get(categoryId) ?? []).reduce((sum, item) => sum + (item.every > 0 ? (item.amount * 100) / item.every : 0), 0)
}
/**
 * Bestaat deze categorie uit vaste lasten? Zelf gekozen bij de categorie, en anders afgeleid: vast als de
 * terugkerende vaste bedragen samen minstens zo groot zijn als het wisselende bedrag. De backend rekent hetzelfde voor de meldingen.
 */
export function isFixed(s: State, c: Category): boolean {
  if (c.kind !== 'EXPENSE') return false
  if (c.nature) return c.nature === 'F'
  const posts = postsPerMonth(s, c.id)
  const base = ((c.budget ?? 0) * 100) / (c.period === 'Y' ? 12 : 1)
  return posts > 0 && posts >= base
}

/**
 * Wat er in een maand begroot is, voor uitgaven en voor inkomsten: het maandbedrag, of bij een bedrag
 * per jaar een twaalfde deel, plus wat er die maand vast valt.
 */
export function planned(s: State, c: Category, ym: string): number {
  if (c.kind === 'EXCLUDED') return 0
  return Math.round(((c.budget ?? 0) * 100) / (c.period === 'Y' ? 12 : 1)) + dueCents(s, c.id, ym)
}

// ---------------------------------------------------------------- bezuinigingsplannen

let viewsOf = -1
const views = new Map<number, State>()
/**
 * Het budget zoals het met een plan zou zijn: gestopte vaste bedragen weg, verlaagde lager, en per
 * categorie het wisselende bedrag van het plan. Alles wat over het budget rekent ([planned],
 * [dueCents], [postsPerMonth]) werkt er gewoon op; de betalingen zijn die van [s].
 */
export function planView(s: State, plan: SavingPlan): State {
  if (viewsOf !== s.rev) {
    views.clear()
    viewsOf = s.rev
  }
  let view = views.get(plan.id)
  if (!view) {
    const amounts = new Map(plan.items.map((i) => [i.itemId, i.amount]))
    const budgets = new Map(plan.categories.map((c) => [c.categoryId, c]))
    const items = s.items.flatMap((item) => {
      const amount = amounts.get(item.id)
      return amount === undefined ? [item] : amount <= 0 ? [] : [{ ...item, amount }]
    })
    const categories = s.categories.map((c) => {
      const own = budgets.get(c.id)
      return own ? { ...c, budget: own.budget > 0 ? own.budget : null, period: own.period } : c
    })
    // Een eigen nummer, zodat afgeleide lijsten van het plan niet door die van het budget heen lopen.
    view = { ...s, items, categories, rev: s.rev + 1 / (plan.id + 1) }
    views.set(plan.id, view)
  }
  return view
}

/** Wat er in [months] samen aan uitgaven begroot is, in centen. */
export function plannedOut(s: State, months: string[]): number {
  let total = 0
  for (const c of s.categories) if (c.kind === 'EXPENSE') for (const ym of months) total += planned(s, c, ym)
  return total
}

/** Wat een plan verandert, in aantallen: hoeveel vaste bedragen stoppen, hoeveel lager worden en hoeveel categorieën een ander wisselend bedrag krijgen. */
export function planCounts(s: State, plan: SavingPlan) {
  // Wat inmiddels uit het budget is, of er nu net zo in staat als in het plan, is geen verandering meer.
  const amounts = new Map(s.items.map((item) => [item.id, item.amount]))
  const items = plan.items.filter((i) => amounts.has(i.itemId) && amounts.get(i.itemId) !== i.amount)
  const own = categoryMap(s)
  const categories = plan.categories.filter((c) => {
    const category = own.get(c.categoryId)
    return !!category && ((category.budget ?? 0) !== c.budget || (c.budget > 0 && category.period !== c.period))
  })
  return { stopped: items.filter((i) => i.amount <= 0).length, lowered: items.filter((i) => i.amount > 0).length, categories: categories.length }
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
  if (rule.amountMin != null && rule.amountMax != null) parts.push(`€ ${rule.amountMin} tot € ${rule.amountMax}`)
  else if (rule.amountMin != null) parts.push(`vanaf € ${rule.amountMin}`)
  else if (rule.amountMax != null) parts.push(`tot € ${rule.amountMax}`)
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
    // Een onbekende betaling staat hooguit in de restpost; dat is geen idee over de categorie.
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
export function planMove(s: State, key: string, from: number, to: number): Move {
  const all = byMerchant(s).get(key) ?? []
  const here = all.filter((t) => t.cat === from)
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
      copies.set(rule.id, { categoryId: to, merchantKey: key, contains: rule.contains, direction: rule.direction, amountMin: rule.amountMin, amountMax: rule.amountMax, account: rule.account })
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
    const elsewhere = all.some((t) => !chosen.has(t) && t.cat !== to && free(t))
    // Wat zelf gekozen is of onder een regel met tekst valt, wint altijd van een regel op alleen de richting.
    const precise = !mixed && elsewhere ? deriveRules(all, loose, to, (t) => t.src === 'M' || !!ruleOf(t)?.contains) : null
    if (!mixed && !elsewhere) items.push({ merchantKey: key, categoryId: to })
    else if (precise) rules.push(...precise)
    else manual.push(...loose.map((t) => t.n))
    lasting = !mixed && (!elsewhere || precise !== null)
  }
  if (manual.length > 0) items.push({ txns: manual, categoryId: to })
  return { items, rules, moves: [...moved].map((id) => ({ id, categoryId: to })), lasting }
}
