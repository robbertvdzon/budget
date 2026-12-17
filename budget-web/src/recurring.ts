// Terugkerende kosten: betalingen aan één tegenpartij die met een vast ritme terugkomen.
// De app leidt ze af uit de betalingen zelf; er hoeft niets voor ingesteld te worden.
import { active, byMerchant, categoryMap, derived, fullMonths, type Item, type NotFixed, type State, type Stopped, type Txn } from './store'
import { today } from './format'

/** Om de hoeveel maanden een betaling terugkomt. */
export type Every = 1 | 3 | 6 | 12

export interface Recurring {
  id: string
  key: string
  name: string
  /** Wat deze reeks onderscheidt als één tegenpartij er meer heeft (bijvoorbeeld een kenteken of polis). */
  label: string
  categoryId: number
  every: Every
  /** Bedrag per keer in centen (positief). Bij een wisselend bedrag het gemiddelde van de laatste keren. */
  cents: number
  varying: boolean
  /** Hoe vaak deze betaling in de gegevens voorkomt. */
  count: number
  last: string
  /** Wanneer de volgende ongeveer verwacht wordt. */
  next: string
  txns: Txn[]
}

export const perMonth = (r: Recurring) => r.cents / r.every
export const everyText = (every: number) => (every === 1 ? 'elke maand' : every === 3 ? 'elk kwartaal' : every === 6 ? 'elk halfjaar' : 'elk jaar')

interface Occurrence {
  date: string
  cents: number
  txns: Txn[]
}
interface Stream {
  every: Every
  list: Occurrence[]
}

/** Hoe groot een betaling is, als positief getal: wat eraf ging, of bij inkomsten wat erbij kwam. */
type Size = (t: Txn) => number
const paid: Size = (t) => -t.cents
const received: Size = (t) => t.cents

const DAY = 86_400_000
const dayNumber = (date: string) => Math.round(Date.parse(`${date}T00:00:00Z`) / DAY)
const pad = (value: number) => String(value).padStart(2, '0')

/** Dezelfde dag een aantal maanden later; de 31e wordt in een korte maand de laatste dag. */
export function plusMonths(date: string, months: number): string {
  const [year, month, day] = date.split('-').map(Number)
  const target = new Date(Date.UTC(year, month - 1 + months, 1))
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate()
  return `${target.getUTCFullYear()}-${pad(target.getUTCMonth() + 1)}-${pad(Math.min(day, lastDay))}`
}

/** Hoeveel dagen er tussen twee betalingen mag zitten, en hoe vaak we het ritme gezien moeten hebben. */
const RHYTHMS: { every: Every; min: number; max: number; needs: number }[] = [
  { every: 1, min: 24, max: 36, needs: 3 },
  { every: 3, min: 80, max: 100, needs: 3 },
  { every: 6, min: 170, max: 195, needs: 3 },
  { every: 12, min: 350, max: 380, needs: 2 },
]
/** Een incasso schuift door een weekend of feestdag wel eens een paar dagen. */
const SLACK = 6

/** Betalingen die hooguit drie dagen na elkaar vallen, tellen als één keer (twee polissen op dezelfde dag). */
function occurrences(txns: Txn[], size: Size): Occurrence[] {
  const sorted = [...txns].sort((a, b) => a.date.localeCompare(b.date) || a.n - b.n)
  const result: Occurrence[] = []
  let previousDay = 0
  for (const t of sorted) {
    const day = dayNumber(t.date)
    const current = result.at(-1)
    if (current && day - previousDay <= 3) {
      current.cents += size(t)
      current.txns.push(t)
    } else result.push({ date: t.date, cents: size(t), txns: [t] })
    previousDay = day
  }
  return result
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  const middle = sorted.length >> 1
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}

/** Het ritme van een reeks, of `null` als de betalingen niet regelmatig genoeg vallen. */
function rhythm(list: Occurrence[], strict = false): Every | null {
  if (list.length < 2) return null
  const gaps = list.slice(1).map((o, i) => dayNumber(o.date) - dayNumber(list[i].date))
  const middle = median(gaps)
  for (const r of RHYTHMS) {
    if (middle < r.min || middle > r.max) continue
    if (list.length < (strict ? Math.max(r.needs, 4) : r.needs)) continue
    const fitting = gaps.filter((gap) => gap >= r.min - SLACK && gap <= r.max + SLACK).length
    if (fitting / gaps.length >= (strict ? 0.8 : 0.7)) return r.every
  }
  return null
}

/**
 * Haalt betalingen uit een reeks die buiten het ritme vallen: een losse betaling met toevallig
 * hetzelfde bedrag. Van twee betalingen die te kort na elkaar komen, blijft de gewoonste staan.
 */
function onBeat(list: Occurrence[], every: Every): { kept: Occurrence[]; off: Occurrence[] } {
  const shortest = RHYTHMS.find((r) => r.every === every)!.min - SLACK
  const typical = median(list.map((o) => o.cents))
  const kept = [...list]
  const off: Occurrence[] = []
  for (let i = 1; i < kept.length;) {
    if (dayNumber(kept[i].date) - dayNumber(kept[i - 1].date) >= shortest) {
      i++
      continue
    }
    const drop = Math.abs(kept[i].cents - typical) > Math.abs(kept[i - 1].cents - typical) ? i : i - 1
    off.push(...kept.splice(drop, 1))
    if (drop < i) i = Math.max(1, i - 1)
  }
  return { kept, off }
}

/**
 * De reeks in [list] als die een ritme heeft, zonder de betalingen die er niet bij horen.
 * Met [strict] moet wat overblijft strakker in het ritme vallen; dat is voor wisselende bedragen.
 */
function streamIn(list: Occurrence[], strict = false): { stream: Stream; off: Occurrence[] } | null {
  const every = rhythm(list)
  if (!every) return null
  const { kept, off } = onBeat(list, every)
  if (off.length === 0 && !strict) return { stream: { every, list }, off }
  return rhythm(kept, strict) === every ? { stream: { every, list: kept }, off } : null
}

/** Groepen van bijna gelijke bedragen: een abonnement dat een paar procent duurder wordt, blijft één groep. */
function clusters(txns: Txn[], size: Size): Txn[][] {
  const sorted = [...txns].sort((a, b) => size(a) - size(b))
  const result: Txn[][] = []
  let previous = 0
  for (const t of sorted) {
    const value = size(t)
    if (result.length > 0 && value <= previous * 1.12 + 50) result.at(-1)!.push(t)
    else result.push([t])
    previous = value
  }
  return result
}

function streamsOf(txns: Txn[], until: number, size: Size): Stream[] {
  const streams: Stream[] = []
  const whole = occurrences(txns, size)
  const single = whole.length === txns.length ? streamIn(whole) : null
  if (single) {
    // Eén betaling per keer en een vast ritme: één reeks, ook als het bedrag wisselt of gewijzigd is.
    streams.push(single.stream)
  } else {
    const rest: Txn[][] = []
    for (const cluster of clusters(txns, size)) {
      const found = streamIn(occurrences(cluster, size))
      if (!found) rest.push(cluster)
      else {
        streams.push(found.stream)
        if (found.off.length > 0) rest.push(found.off.flatMap((o) => o.txns))
      }
    }
    // Een nieuw bedrag dat precies op het goede moment begint, is dezelfde reeks na een prijswijziging.
    const loose: Txn[] = []
    rest.sort((a, b) => a.map((t) => t.date).sort()[0].localeCompare(b.map((t) => t.date).sort()[0]))
    for (const cluster of rest) {
      const list = occurrences(cluster, size)
      const first = dayNumber(list[0].date)
      let best: Stream | null = null
      let bestRatio = 1.5
      for (const stream of streams) {
        const r = RHYTHMS.find((x) => x.every === stream.every)!
        const last = stream.list.at(-1)!
        const gap = first - dayNumber(last.date)
        if (gap < r.min - SLACK || gap > r.max + SLACK) continue
        const ratio = Math.max(last.cents, list[0].cents) / Math.max(1, Math.min(last.cents, list[0].cents))
        if (ratio <= bestRatio && rhythm([...stream.list, ...list]) === stream.every) {
          best = stream
          bestRatio = ratio
        }
      }
      if (best) best.list = [...best.list, ...list]
      else loose.push(...cluster)
    }
    // Wat overblijft kan een vaste last met een wisselend bedrag zijn (creditcard, afrekening per kwartaal).
    if (loose.length >= 4) {
      const found = streamIn(occurrences(loose, size), true)
      if (found && found.stream.every <= 3) streams.push(found.stream)
    }
  }
  // Een reeks die gestopt is (opgezegd abonnement) telt niet meer mee.
  return streams.filter((stream) => until - dayNumber(stream.list.at(-1)!.date) <= stream.every * 31 + 12)
}

/** Het bedrag per keer: het laatste bedrag, of bij een telkens ander bedrag het gemiddelde van de laatste keren. */
function amountOf(stream: Stream): { cents: number; varying: boolean } {
  const recent = stream.list.slice(stream.every === 1 ? -6 : stream.every === 3 ? -4 : -2).map((o) => o.cents)
  const last = recent.at(-1)!
  let changes = 0
  for (let i = 1; i < recent.length; i++) if (Math.abs(recent[i] - recent[i - 1]) > Math.max(recent[i], recent[i - 1]) * 0.03) changes++
  const spread = (Math.max(...recent) - Math.min(...recent)) / Math.max(...recent)
  // Eén sprong is een prijswijziging: dan geldt het nieuwe bedrag.
  if (changes <= 1 || spread <= 0.12) return { cents: last, varying: false }
  return { cents: Math.round(recent.reduce((sum, value) => sum + value, 0) / recent.length), varying: true }
}

const dateLike = /^\d{1,4}[-/.]\d{1,2}([-/.]\d{1,4})?$/
const small = new Set(['van', 'de', 'het', 'een', 'en', 'voor', 'tm', 't/m', 'nr', 'op', 'in', 'per', 'uw'])
/** Woorden uit de omschrijving die iets over de betaling zeggen: geen losse getallen, datums of lidwoorden. */
function words(t: Txn): string[] {
  return t.detail.split(/\s+/).map((word) => word.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ''))
    .filter((word) => word.length >= 2 && /\p{L}/u.test(word) && !dateLike.test(word) && !small.has(word.toLowerCase()))
}

/** Woorden die in elke betaling van de reeks staan. */
function commonWords(txns: Txn[]): string[] {
  let common: string[] | null = null
  for (const t of txns) {
    const list = words(t)
    const lower = new Set(list.map((word) => word.toLowerCase()))
    common = common === null ? [...new Set(list)] : common.filter((word) => lower.has(word.toLowerCase()))
    if (common.length === 0) break
  }
  return common ?? []
}

/** Per reeks de woorden waaraan je hem herkent; woorden die bij de meeste reeksen van de tegenpartij staan, zeggen niets. */
function labels(streams: Stream[]): string[] {
  if (streams.length < 2) return streams.map(() => '')
  const common = streams.map((stream) => commonWords(stream.list.flatMap((o) => o.txns)))
  const uses = new Map<string, number>()
  for (const list of common) for (const word of list) uses.set(word.toLowerCase(), (uses.get(word.toLowerCase()) ?? 0) + 1)
  return common.map((list, index) => {
    const own = list.filter((word) => uses.get(word.toLowerCase())! * 2 <= streams.length)
    const chosen = (own.length > 0 ? own : list).slice(0, 3).join(' ')
    // Zonder gemeenschappelijk woord helpt de omschrijving van de laatste betaling nog het meest.
    return chosen || streams[index].list.at(-1)!.txns[0].detail.slice(0, 40)
  })
}

/** Pinbetalingen en geldopnames zijn bezoekjes (kapper, sportschool aan de balie), geen vaste last. */
const byCard = (t: Txn) => /^\s*(BEA|GEA)\b/.test(t.desc)

/**
 * Zoekt de terugkerende kosten in [txns] (uitgaven met een categorie). [until] is de laatste dag
 * waarover gegevens bestaan; een reeks waarvan de volgende betaling dan al lang had moeten komen, is gestopt.
 * Met [incoming] zoekt hij in wat er binnenkwam: salaris, een uitkering, een toeslag.
 */
export function detect(txns: Txn[], until: string, incoming = false): Recurring[] {
  const size = incoming ? received : paid
  const groups = new Map<string, Txn[]>()
  for (const t of txns) {
    if (size(t) <= 0 || t.cat === null || (!incoming && byCard(t))) continue
    const id = `${t.key}|${t.cat}`
    const list = groups.get(id)
    if (list) list.push(t)
    else groups.set(id, [t])
  }
  const result: Recurring[] = []
  const limit = dayNumber(until)
  for (const [id, list] of groups) {
    const streams = streamsOf(list, limit, size)
    const names = labels(streams)
    streams.forEach((stream, index) => {
      const all = stream.list.flatMap((o) => o.txns)
      const lastOccurrence = stream.list.at(-1)!
      // Twee betalingen met een jaar ertussen kan toeval zijn; bij kleine bedragen is dat het meestal.
      if (stream.every === 12 && stream.list.length < 3 && lastOccurrence.cents < 1000) return
      result.push({
        id: `${id}|${index}`,
        key: list[0].key,
        name: lastOccurrence.txns[0].name,
        label: names[index],
        categoryId: list[0].cat!,
        every: stream.every,
        ...amountOf(stream),
        count: stream.list.length,
        last: lastOccurrence.date,
        next: plusMonths(lastOccurrence.date, stream.every),
        txns: all,
      })
    })
  }
  return result.sort((a, b) => perMonth(b) - perMonth(a) || a.name.localeCompare(b.name))
}

/** Het label waarmee een reeks wordt onthouden als "geen vaste last". */
export const skipLabel = (r: Recurring) => r.label.slice(0, 120)

/**
 * Staat deze reeks op de lijst "geen vaste last"? Een keuze zonder label geldt voor alles van die
 * tegenpartij in die categorie, zodat ze blijft gelden als er later een tweede reeks bij komt.
 */
export const isSkipped = (list: NotFixed[], r: Recurring) =>
  list.some((n) => n.merchantKey === r.key && n.categoryId === r.categoryId && (n.label === '' || n.label === skipLabel(r)))

/** Alles wat de app als terugkerend herkent, ook wat volgens de gebruiker geen vaste last is. */
const detected = derived((s: State) => {
  const categories = categoryMap(s)
  const expenses = active(s).filter((t) => t.src !== 'I' && t.cat !== null && categories.get(t.cat)?.kind === 'EXPENSE')
  const until = expenses.reduce((latest, t) => (t.date > latest ? t.date : latest), '')
  return until ? detect(expenses, until) : []
})

/** Alle terugkerende kosten van het huishouden, de duurste per maand eerst. */
export const recurring = derived((s: State) => detected(s).filter((r) => !isSkipped(s.notFixed, r)))

/** Wat er met een vast ritme binnenkomt, ook wat volgens de gebruiker geen vaste inkomst is. */
const detectedIncome = derived((s: State) => {
  const categories = categoryMap(s)
  const income = active(s).filter((t) => t.src !== 'I' && t.cat !== null && categories.get(t.cat)?.kind === 'INCOME')
  const until = income.reduce((latest, t) => (t.date > latest ? t.date : latest), '')
  return until ? detect(income, until, true) : []
})

/** Wat de app als vast bedrag herkende (een vaste last of iets wat vast binnenkomt), maar de gebruiker heeft weggehaald. */
export const skippedRecurring = derived((s: State) => [...detected(s), ...detectedIncome(s)].filter((r) => isSkipped(s.notFixed, r)))

/** Dezelfde lijst per categorie. */
export const recurringByCategory = derived((s: State) => {
  const map = new Map<number, Recurring[]>()
  for (const r of recurring(s)) {
    const list = map.get(r.categoryId)
    if (list) list.push(r)
    else map.set(r.categoryId, [r])
  }
  return map
})

/** Wat er met een vast ritme binnenkomt (salaris, uitkering, toeslag), per inkomstencategorie. */
export const recurringIncome = derived((s: State) => detectedIncome(s).filter((r) => !isSkipped(s.notFixed, r)))

/** Alles wat met een vast ritme terugkomt: de vaste lasten en de vaste inkomsten. */
export const allRecurring = derived((s: State) => [...recurring(s), ...recurringIncome(s)])

// ---------------------------------------------------------------- betaald naast budget

/** Eén regel van de lijst "Vast" in een categorie: wat er in het budget staat, wat er betaald wordt, of allebei. */
export interface FixedLine {
  /** Het vaste bedrag in het budget; ontbreekt bij wat de app herkent maar nog niet begroot is. */
  item?: Item
  /** De herkende reeks betalingen; ontbreekt als het bedrag zelf is ingevuld of de betalingen gestopt zijn. */
  stream?: Recurring
  /** De laatste betaling aan deze tegenpartij in deze categorie, als er geen lopende reeks (meer) is. */
  lastPaid?: string
  /** Er had allang weer een betaling moeten zijn: waarschijnlijk is dit opgezegd. */
  stopped: boolean
  /** De herkende reeks die dit bedrag samen met andere bedragen dekt (twee betalingen op één dag, elk apart begroot). */
  together?: Recurring
  /** Zonder eigen reeks: de laatste betaling in een maand waarin dit bedrag valt, het dichtst bij het bedrag (centen, positief). */
  paid?: { date: string; cents: number }
  /** Het budget rekent met veel meer dan er betaald is: waarschijnlijk klopt het ritme niet. */
  mismatch?: Mismatch
}
/**
 * Wat er sinds [since] betaald is tegenover waar het budget over die tijd mee rekent, in centen.
 * [whole]: het gaat over de laatste twaalf maanden. [yearly]: de maand van de ene betaling die bij
 * het bedrag past; dan is het vrijwel zeker een jaarbedrag in die maand.
 */
export interface Mismatch { paid: number; expected: number; since: string; whole: boolean; yearly?: string }

/** Past dit herkende bedrag bij het bedrag in het budget? Binnen [slack] is het hetzelfde bedrag, eventueel na een prijswijziging. */
const near = (item: Item, r: Recurring, slack: number) => Math.abs(item.amount * 100 - r.cents) <= Math.max(item.amount * 100, r.cents) * slack

/**
 * Legt per categorie de vaste bedragen in het budget naast wat de app in de betalingen herkent.
 * Een reeks hoort bij een bedrag als tegenpartij, categorie en ritme gelijk zijn; bij meer reeksen
 * van dezelfde tegenpartij wint het bedrag dat het dichtst in de buurt ligt.
 */
export const fixedLines = derived((s: State) => {
  const streams = allRecurring(s)
  const groupOf = (key: string, categoryId: number, every: number) => `${key}|${categoryId}|${every}`
  const free = new Map<string, Recurring[]>()
  for (const r of streams) {
    const id = groupOf(r.key, r.categoryId, r.every)
    free.set(id, [...(free.get(id) ?? []), r])
  }
  const matched = new Map<number, Recurring>()
  // Eerst wat (bijna) hetzelfde bedrag heeft, daarna wat na een prijswijziging nog herkenbaar hetzelfde is.
  for (const slack of [0.15, 0.4]) {
    for (const item of s.items) {
      if (!item.merchantKey || item.every === 0 || matched.has(item.id)) continue
      const candidates = free.get(groupOf(item.merchantKey, item.categoryId, item.every)) ?? []
      const best = candidates.filter((r) => near(item, r, slack)).sort((a, b) => Math.abs(a.cents - item.amount * 100) - Math.abs(b.cents - item.amount * 100))[0]
      if (!best) continue
      matched.set(item.id, best)
      candidates.splice(candidates.indexOf(best), 1)
    }
  }
  // Wie twee betalingen van één dag elk apart begroot, ziet de app later één reeks van het totaal
  // herkennen. Die reeks staat dan al in het budget en wordt niet nog eens voorgesteld.
  const together = new Map<number, Recurring>()
  const slotOf = (ym: string, every: number) => Number(ym.slice(5, 7)) % every
  const open = new Map<string, Item[]>()
  for (const item of s.items) {
    if (!item.merchantKey || item.every === 0 || matched.has(item.id)) continue
    const id = `${slotOf(item.start, item.every)}|${groupOf(item.merchantKey, item.categoryId, item.every)}`
    open.set(id, [...(open.get(id) ?? []), item])
  }
  for (const group of open.values()) {
    if (group.length < 2) continue
    const { merchantKey, categoryId, every, start } = group[0]
    const sum = group.reduce((total, item) => total + item.amount * 100, 0)
    const candidates = free.get(groupOf(merchantKey, categoryId, every)) ?? []
    const stream = candidates.find((r) => r.txns.some((t) => slotOf(t.ym, every) === slotOf(start, every)) && Math.abs(sum - r.cents) <= Math.max(sum, r.cents) * 0.15)
    if (!stream) continue
    candidates.splice(candidates.indexOf(stream), 1)
    for (const item of group) together.set(item.id, stream)
  }
  const categories = categoryMap(s)
  const included = new Set(s.accounts.filter((a) => a.included).map((a) => a.id))
  const until = active(s).reduce((latest, t) => (t.date > latest ? t.date : latest), '')
  const byCategory = new Map<number, FixedLine[]>()
  const add = (categoryId: number, line: FixedLine) => byCategory.set(categoryId, [...(byCategory.get(categoryId) ?? []), line])
  const taken = new Set<string>()
  for (const item of s.items) {
    const stream = matched.get(item.id)
    if (stream) {
      taken.add(stream.id)
      add(item.categoryId, { item, stream, stopped: false })
      continue
    }
    let lastPaid: string | undefined
    let stopped = false
    let paid: FixedLine['paid']
    let mismatch: Mismatch | undefined
    if (item.merchantKey) {
      const income = categories.get(item.categoryId)?.kind === 'INCOME'
      const own = (byMerchant(s).get(item.merchantKey) ?? []).filter((t) => t.cat === item.categoryId && included.has(t.acc) && (income ? t.cents > 0 : t.cents < 0))
      for (const t of own) if (!lastPaid || t.date > lastPaid) lastPaid = t.date
      // Opgezegd is het pas als de betalingen in dit ritme kwamen en nu uitblijven. Wie onregelmatig
      // betaalt (een bedrag dat je zelf vast hebt gemaakt), is niet gestopt omdat het even stil is.
      const silent = !!lastPaid && item.every > 0 && dayNumber(until) - dayNumber(lastPaid) > item.every * 31 + 12
      stopped = silent && detect(own, lastPaid!, income).some((r) => r.every === item.every)
      // Een bedrag van eens per kwartaal of jaar hoort bij de betaling in zijn eigen maand, niet bij de laatste
      // betaling aan die tegenpartij: wie drie domeinen heeft, betaalt er drie keer per jaar een.
      if (item.every > 1) {
        const mine = own.filter((t) => slotOf(t.ym, item.every) === slotOf(item.start, item.every))
        const latest = mine.reduce((ym, t) => (t.ym > ym ? t.ym : ym), '')
        const off = (t: Txn) => Math.abs(Math.abs(t.cents) - item.amount * 100)
        const best = mine.filter((t) => t.ym === latest).sort((a, b) => off(a) - off(b))[0]
        if (best) paid = { date: best.date, cents: Math.abs(best.cents) }
      }
      // Een jaarbedrag dat op "elke maand" staat, telt twaalf keer mee. Dat valt op doordat er over
      // dezelfde tijd veel minder betaald is dan waar het budget mee rekent.
      if (item.every > 0 && own.length > 0 && !stopped) {
        const first = own.reduce((date, t) => (t.date < date ? t.date : date), own[0].date)
        const yearAgo = plusMonths(until, -12)
        const since = first > yearAgo ? first : yearAgo
        const times = 1 + Math.floor((dayNumber(until) - dayNumber(since)) / (item.every * 30.5))
        const expected = Math.round(times * item.amount * 100)
        const recent = own.filter((t) => t.date >= since)
        const sum = recent.reduce((total, t) => total + Math.abs(t.cents), 0)
        if (times >= 3 && sum < expected * 0.5) {
          const close = recent.filter((t) => Math.abs(Math.abs(t.cents) - item.amount * 100) <= item.amount * 15)
          mismatch = { paid: sum, expected, since, whole: since === yearAgo, yearly: close.length === 1 ? close[0].ym : undefined }
        }
      }
    }
    const shared = together.get(item.id)
    if (shared) taken.add(shared.id)
    add(item.categoryId, shared ? { item, lastPaid, stopped: false, together: shared, paid } : { item, lastPaid, stopped, paid, mismatch })
  }
  for (const r of streams) if (!taken.has(r.id)) add(r.categoryId, { stream: r, stopped: false })
  return byCategory
})

/** De herkende reeksen die al bij een bedrag in het budget horen. */
export const budgetedStreams = derived((s: State) => {
  const ids = new Set<string>()
  for (const lines of fixedLines(s).values()) {
    for (const line of lines) {
      if (line.item && line.stream) ids.add(line.stream.id)
      if (line.together) ids.add(line.together.id)
    }
  }
  return ids
})

// ---------------------------------------------------------------- niet bij Vast

/** Een tegenpartij waar in een categorie wel geld heen ging, maar die niet in de lijst "Vast" staat. */
export interface Loose {
  key: string
  name: string
  /** Gemiddeld per volle maand, in centen. */
  perMonth: number
  /** Het aantal betalingen in die maanden. */
  count: number
  last: string
  /** Wat er in die maanden per saldo heen ging, in centen. */
  total: number
  /** De betalingen zelf, oudste eerst, als positief bedrag in centen; wat is teruggestort staat er niet bij. */
  payments: LoosePayment[]
  /** Zo weinig betalingen dat het eerder losse jaarbedragen zijn dan iets van elke maand. */
  yearly: boolean
}
/** [card]: aan de kassa gepind; dat is zelden een vaste last. */
export interface LoosePayment { date: string; cents: number; detail: string; card: boolean }

const plain = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')

/**
 * Per categorie de tegenpartijen die niet in de lijst "Vast" staan, met wat er gemiddeld per volle maand
 * heen ging (bij inkomsten: vandaan kwam); de duurste bovenaan. Dat is het deel van de uitgaven dat je
 * in die lijst niet terugziet. Een tegenpartij staat bij "Vast" als er een bedrag voor in het budget
 * staat, als de app er een vaste last in herkent of als ermee gestopt is. Het gemiddelde gaat over
 * dezelfde volle maanden als het gemiddelde van de categorie.
 */
export const looseByCategory = derived((s: State) => {
  const result = new Map<number, Loose[]>()
  const full = new Set(fullMonths(s, today().slice(0, 7)))
  if (full.size === 0) return result
  const listed = new Set<string>()
  // Een bedrag dat je zelf hebt ingevuld hoort niet bij een tegenpartij; dan gaat het op de naam.
  const typed = new Map<number, string[]>()
  for (const item of s.items) {
    if (item.merchantKey) listed.add(`${item.merchantKey}|${item.categoryId}`)
    else if (plain(item.name).length >= 4) typed.set(item.categoryId, [...(typed.get(item.categoryId) ?? []), plain(item.name)])
  }
  for (const r of allRecurring(s)) listed.add(`${r.key}|${r.categoryId}`)
  for (const row of s.stopped) listed.add(`${row.merchantKey}|${row.categoryId}`)
  const categories = categoryMap(s)
  const groups = new Map<string, Txn[]>()
  for (const t of active(s)) {
    if (t.cat === null || !full.has(t.ym)) continue
    const id = `${t.key}|${t.cat}`
    if (listed.has(id)) continue
    const list = groups.get(id)
    if (list) list.push(t)
    else groups.set(id, [t])
  }
  for (const list of groups.values()) {
    const categoryId = list[0].cat!
    const sign = categories.get(categoryId)?.kind === 'INCOME' ? 1 : -1
    const total = list.reduce((sum, t) => sum + sign * t.cents, 0)
    // Wat per maand op nog geen halve euro uitkomt (of per saldo is terugbetaald), laat de lijst weg.
    if (total / full.size < 50) continue
    const name = list.reduce((latest, t) => (t.date > latest.date ? t : latest)).name
    const bare = plain(name)
    if (bare.length >= 4 && (typed.get(categoryId) ?? []).some((own) => own.includes(bare) || bare.includes(own))) continue
    const payments = list.filter((t) => sign * t.cents > 0).sort((a, b) => a.date.localeCompare(b.date) || a.n - b.n)
      .map((t) => ({ date: t.date, cents: sign * t.cents, detail: t.detail, card: byCard(t) }))
    const row: Loose = {
      key: list[0].key, name, perMonth: total / full.size, count: list.length, last: list.reduce((latest, t) => (t.date > latest ? t.date : latest), ''),
      total, payments, yearly: payments.length <= Math.max(1, Math.floor(full.size / 2)),
    }
    result.set(categoryId, [...(result.get(categoryId) ?? []), row])
  }
  for (const list of result.values()) list.sort((a, b) => b.perMonth - a.perMonth || a.name.localeCompare(b.name, 'nl'))
  return result
})

// ---------------------------------------------------------------- gestopt na een bezuinigingsplan

/** De gestopte vaste last waar deze reeks bij hoort, als ermee gestopt is bij het doorvoeren van een plan. */
export const stoppedOf = (s: State, r: Pick<Recurring, 'key' | 'categoryId'>): Stopped | undefined =>
  s.stopped.find((row) => row.merchantKey === r.key && row.categoryId === r.categoryId)

/** Wat de app herkent, nog niet in het budget staat en waar ook niet bewust mee gestopt is: dat kan nog in het budget. */
export const unbudgeted = derived((s: State) => allRecurring(s).filter((r) => !budgetedStreams(s).has(r.id) && !stoppedOf(s, r)))

/** Een gestopte vaste last met wat er sindsdien toch nog is afgeschreven. */
export interface Watched {
  row: Stopped
  /** De laatste afschrijving na de dag van stoppen; ontbreekt als het stil is gebleven. */
  again?: Txn
  /** De reeks die de app nog herkent, om het bedrag terug in het budget te kunnen zetten. */
  stream?: Recurring
}
/** Per categorie de vaste lasten waarmee gestopt is, met of er daarna toch weer is afgeschreven. */
export const watched = derived((s: State) => {
  const included = new Set(s.accounts.filter((a) => a.included).map((a) => a.id))
  const streams = allRecurring(s)
  const byCategory = new Map<number, Watched[]>()
  for (const row of s.stopped) {
    let again: Txn | undefined
    for (const t of byMerchant(s).get(row.merchantKey) ?? []) {
      if (t.cat === row.categoryId && included.has(t.acc) && t.cents < 0 && t.date > row.stoppedAt && (!again || t.date > again.date)) again = t
    }
    const stream = streams.find((r) => r.key === row.merchantKey && r.categoryId === row.categoryId)
    byCategory.set(row.categoryId, [...(byCategory.get(row.categoryId) ?? []), { row, again, stream }])
  }
  return byCategory
})
