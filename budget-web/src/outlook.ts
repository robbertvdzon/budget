// Vooruitkijken per categorie. Naast elkaar: wat er is uitgegeven, wat het blijft kosten als er niets
// verandert, wat er in het budget staat en wat een besparingsplan ervan maakt.
import { useSyncExternalStore } from 'react'
import {
  active, derived, fullMonths, lastMonths, months, period, planView,
  type Category, type Item, type SavingPlan, type State, type Txn,
} from './store'
import { allRecurring, byCard, endedRecurring, fixedLines, perMonth, stoppedOf, type FixedLine, type Recurring } from './recurring'
import { today } from './format'
import { comingMonths, entryOf, planOf } from './screens/budgetParts'

// ---------------------------------------------------------------- als je niets doet

/** Eén terugkerend bedrag van een categorie: wat er in het budget staat, wat er betaald wordt, of allebei. */
export interface Line {
  id: string
  item?: Item
  stream?: Recurring
  /** Dezelfde regel zoals de herkenning hem kent: gestopt, een ritme dat niet klopt, de betaling van zijn eigen maand. */
  source: FixedLine
  /** De tegenpartij; leeg bij een bedrag dat zelf is ingevuld en bij geen tegenpartij past. */
  key: string
  name: string
  label: string
  /** Om de hoeveel maanden het terugkomt; 0 = eenmalig. */
  every: number
  /** Wat er per keer betaald wordt, in centen; ontbreekt als er geen betaling bij dit bedrag te vinden is. */
  paid?: number
  varying: boolean
  /** Wat dit per maand kost als er niets verandert, in centen. */
  idle: number
  last?: string
}

/** [card]: aan de kassa gepind; dat is zelden iets wat vast terugkomt. */
export interface PartyPayment { date: string; cents: number; detail: string; card: boolean }
/** Een tegenpartij in "al het andere": er ging geld heen, maar niet met een vast ritme. */
export interface Party {
  key: string
  name: string
  /** Gemiddeld per volle maand, in centen. */
  perMonth: number
  count: number
  last: string
  total: number
  /** De betalingen zelf, de oudste eerst, als positief bedrag; wat is teruggestort staat er niet bij. */
  payments: PartyPayment[]
  /** Zo weinig betalingen dat het eerder losse jaarbedragen zijn dan iets van elke maand. */
  yearly: boolean
}

export interface Outlook {
  lines: Line[]
  /** Al het andere: wat er naast de terugkerende bedragen gemiddeld per volle maand uitging, in centen. */
  rest: number
  parties: Party[]
  /** Wat de categorie per maand kost als er niets verandert: alles wat terugkomt plus al het andere. */
  idle: number
  /** De volle maanden waar het gemiddelde van al het andere over gaat. */
  months: string[]
}

const centsOf = (item: Item) => Math.round(item.amount * 100)
const slotOf = (ym: string, every: number) => Number(ym.slice(5, 7)) % every
const plain = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')

/**
 * Per categorie wat er terugkomt en wat de rest gemiddeld kost. Elke betaling telt precies één keer:
 * bij de reeks waar ze in zit, bij het bedrag in het budget waar ze bij hoort, of bij al het andere.
 * Een reeks die is opgehouden (een opgezegd abonnement) komt niet terug en telt nergens meer mee.
 * Het gemiddelde gaat over dezelfde volle maanden als het gemiddelde van de categorie.
 */
export const outlooks = derived((s: State) => {
  const full = fullMonths(s, today().slice(0, 7))
  const inFull = new Set(full)
  const n = full.length
  const claimed = new Set<number>()
  for (const r of allRecurring(s)) for (const t of r.txns) claimed.add(t.n)
  for (const r of endedRecurring(s)) for (const t of r.txns) claimed.add(t.n)
  const perCategory = new Map<number, Txn[]>()
  for (const t of active(s)) {
    if (t.cat === null || !inFull.has(t.ym)) continue
    const list = perCategory.get(t.cat)
    if (list) list.push(t)
    else perCategory.set(t.cat, [t])
  }
  const result = new Map<number, Outlook>()
  for (const c of s.categories) {
    if (c.kind === 'EXCLUDED') continue
    const sign = c.kind === 'INCOME' ? 1 : -1
    const txns = perCategory.get(c.id) ?? []
    const free = () => txns.filter((t) => !claimed.has(t.n))
    /** Neemt deze betalingen voor één regel en geeft wat dat per maand is. */
    const take = (list: Txn[]) => {
      let sum = 0
      for (const t of list) {
        claimed.add(t.n)
        sum += sign * t.cents
      }
      return n > 0 ? Math.max(0, sum) / n : 0
    }
    const latest = (list: Txn[]) => list.reduce((date, t) => (t.date > date ? t.date : date), '') || undefined
    const source = fixedLines(s).get(c.id) ?? []
    const lines = new Map<FixedLine, Line>()
    // Wat de app als reeks herkent, kost wat de reeks nu per maand kost.
    for (const l of source) {
      const { item, stream } = l
      if (stream) {
        // Waarmee bij het doorvoeren van een plan gestopt is, hoort er niet meer bij.
        if (!item && stoppedOf(s, stream)) continue
        lines.set(l, {
          id: item ? `i${item.id}` : `s${stream.id}`, item, stream, source: l, key: stream.key, name: item?.name ?? stream.name, label: item ? '' : stream.label,
          every: item?.every ?? stream.every, paid: stream.cents, varying: stream.varying, idle: perMonth(stream), last: stream.last,
        })
      } else if (item && l.together) {
        lines.set(l, {
          id: `i${item.id}`, item, source: l, key: item.merchantKey, name: item.name, label: '', every: item.every,
          paid: l.paid?.cents ?? centsOf(item), varying: false, idle: (l.paid?.cents ?? centsOf(item)) / item.every, last: l.paid?.date ?? l.together.last,
        })
      }
    }
    // Een bedrag per kwartaal, halfjaar of jaar van een tegenpartij: de betaling uit zijn eigen maand hoort erbij.
    for (const l of source) {
      const item = l.item
      if (!item || lines.has(l) || !item.merchantKey || item.every === 1) continue
      if (item.every > 1) {
        const mine = free().filter((t) => t.key === item.merchantKey && sign * t.cents > 0 && slotOf(t.ym, item.every) === slotOf(item.start, item.every))
        const off = (t: Txn) => Math.abs(sign * t.cents - centsOf(item))
        for (const ym of new Set(mine.map((t) => t.ym))) {
          const best = mine.filter((t) => t.ym === ym && !claimed.has(t.n)).sort((a, b) => off(a) - off(b))[0]
          if (best && off(best) <= centsOf(item) * 0.4) claimed.add(best.n)
        }
      }
      const paid = item.every > 1 ? l.paid : undefined
      lines.set(l, {
        id: `i${item.id}`, item, source: l, key: item.merchantKey, name: item.name, label: '', every: item.every,
        paid: paid?.cents, varying: false, idle: paid && !l.stopped ? paid.cents / item.every : 0, last: paid?.date ?? l.lastPaid,
      })
    }
    // Een bedrag per maand van een tegenpartij zonder vast ritme: alles wat daar verder heen ging, hoort erbij.
    for (const l of source) {
      const item = l.item
      if (!item || lines.has(l) || !item.merchantKey) continue
      const mine = free().filter((t) => t.key === item.merchantKey)
      const average = take(mine)
      lines.set(l, {
        id: `i${item.id}`, item, source: l, key: item.merchantKey, name: item.name, label: '', every: item.every,
        paid: undefined, varying: true, idle: l.stopped ? 0 : average, last: l.lastPaid,
      })
    }
    // Een bedrag dat zelf is ingevuld hoort niet bij een tegenpartij; dan gaat het op de naam.
    for (const l of source) {
      const item = l.item
      if (!item || lines.has(l)) continue
      const bare = plain(item.name)
      const mine = item.every > 0 && bare.length >= 4 ? free().filter((t) => {
        const own = plain(t.name)
        return own.length >= 4 && (own.includes(bare) || bare.includes(own))
      }) : []
      lines.set(l, {
        id: `i${item.id}`, item, source: l, key: mine[0]?.key ?? '', name: item.name, label: '', every: item.every,
        paid: undefined, varying: mine.length > 0, idle: take(mine), last: latest(mine),
      })
    }
    // Al het andere, per tegenpartij; wat per maand op nog geen halve euro uitkomt, laat de lijst weg.
    const groups = new Map<string, Txn[]>()
    let rest = 0
    for (const t of free()) {
      rest += sign * t.cents
      const list = groups.get(t.key)
      if (list) list.push(t)
      else groups.set(t.key, [t])
    }
    const parties: Party[] = []
    for (const list of groups.values()) {
      const total = list.reduce((sum, t) => sum + sign * t.cents, 0)
      if (n === 0 || total / n < 50) continue
      const payments = list.filter((t) => sign * t.cents > 0).sort((a, b) => a.date.localeCompare(b.date) || a.n - b.n)
        .map((t) => ({ date: t.date, cents: sign * t.cents, detail: t.detail, card: byCard(t) }))
      parties.push({
        key: list[0].key, name: list.reduce((newest, t) => (t.date > newest.date ? t : newest)).name, perMonth: total / n, count: list.length,
        last: latest(list) ?? '', total, payments, yearly: payments.length <= Math.max(1, Math.floor(n / 2)),
      })
    }
    parties.sort((a, b) => b.perMonth - a.perMonth || a.name.localeCompare(b.name, 'nl'))
    const average = n > 0 ? rest / n : 0
    const list = source.flatMap((l) => lines.get(l) ?? [])
    result.set(c.id, { lines: list, rest: average, parties, idle: list.reduce((sum, line) => sum + line.idle, 0) + Math.max(0, average), months: full })
  }
  return result
})

// ---------------------------------------------------------------- wat er is uitgegeven

/** Een periode uit het verleden: de laatste twaalf maanden ("last") of een kalenderjaar ("2026"). */
export interface Past {
  key: string
  /** De maanden van de periode, tot en met de lopende maand. */
  months: string[]
  /** De volle maanden daarvan: daar gaat het gemiddelde over. */
  full: string[]
}
export function pastOf(s: State, key: string): Past {
  const current = today().slice(0, 7)
  const oldest = months(s).at(-1) ?? current
  const year = /^\d{4}$/.test(key) ? key : ''
  const list = (year ? lastMonths(`${year}-12`) : lastMonths(current)).filter((ym) => ym <= current && ym >= oldest)
  return { key: year || 'last', months: list, full: fullMonths(s, year ? `${year}-12` : current) }
}
/** De jaren waarover betalingen bestaan, het nieuwste eerst. */
export const pastYears = derived((s: State) => [...new Set(months(s).map((ym) => ym.slice(0, 4)))])

/** Wat er in een categorie over een periode is uitgegeven (bij inkomsten: ontvangen), in centen: het totaal en het gemiddelde per volle maand. */
export function spentIn(s: State, c: Category, past: Past): { total: number; average: number } {
  const sign = c.kind === 'INCOME' ? -1 : 1
  const net = (ym: string) => sign * (period(s, ym).byCat.get(c.id)?.net ?? 0)
  const sum = (list: string[]) => list.reduce((total, ym) => total + net(ym), 0)
  return { total: sum(past.months), average: past.full.length > 0 ? sum(past.full) / past.full.length : 0 }
}

// ---------------------------------------------------------------- de tabel met alle categorieën

/** Eén categorie in de tabel; alle bedragen in centen per maand, bij inkomsten wat er binnenkomt. */
export interface Row {
  category: Category
  spent: { total: number; average: number }
  idle: number
  budget: number
  /** Met het gekozen plan; zonder plan gelijk aan het budget. */
  plan: number
  /** Het budget per maand over de komende twaalf maanden, als die maanden van elkaar verschillen. */
  uneven: number[] | null
  /** Betalingen die de app niet herkent. */
  open: number
}

/** De vier bedragen van één categorie. */
export function rowOf(s: State, c: Category, plan: SavingPlan | undefined, past: Past, ahead = comingMonths()): Row {
  const own = planOf(s, c, entryOf(c), ahead)
  const view = plan ? planView(s, plan) : s
  const inPlan = plan ? view.categories.find((x) => x.id === c.id) ?? c : c
  const planned = plan ? planOf(view, inPlan, entryOf(inPlan), ahead) : own
  let open = 0
  for (const ym of past.months) open += period(s, ym).byCat.get(c.id)?.open ?? 0
  return {
    category: c, spent: spentIn(s, c, past), idle: outlooks(s).get(c.id)?.idle ?? 0, budget: own.total / 12, plan: planned.total / 12,
    uneven: !own.yearly && own.min !== own.max ? own.values : null, open,
  }
}

// ---------------------------------------------------------------- hoe je kijkt

/** Per maand of per jaar, welke periode uit het verleden en welk plan: dat blijft zo tussen de schermen en na herladen. */
export interface Look { per: 'M' | 'Y'; past: string; plan: number }
const STORE = 'budget.look'
function stored(): Look {
  try {
    const value = JSON.parse(window.localStorage.getItem(STORE) ?? '{}') as Partial<Look>
    return { per: value.per === 'Y' ? 'Y' : 'M', past: typeof value.past === 'string' ? value.past : 'last', plan: Number(value.plan) || 0 }
  } catch {
    return { per: 'M', past: 'last', plan: 0 }
  }
}
let look = stored()
const watchers = new Set<() => void>()
export function setLook(change: Partial<Look>) {
  look = { ...look, ...change }
  try {
    window.localStorage.setItem(STORE, JSON.stringify(look))
  } catch {
    /* zonder opslag geldt de keuze tot je de pagina sluit */
  }
  watchers.forEach((watcher) => watcher())
}
export function useLook(): Look {
  return useSyncExternalStore((watcher) => {
    watchers.add(watcher)
    return () => watchers.delete(watcher)
  }, () => look)
}
/** Het gekozen plan, of het eerste als de keuze niet meer bestaat; `undefined` zonder plannen. */
export const chosenPlan = (s: State, chosen: Look): SavingPlan | undefined => s.plans.find((p) => p.id === chosen.plan) ?? s.plans[0]
