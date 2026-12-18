// Hoe je naar de categorieën kijkt: welke periode uit het verleden, per maand of per jaar en welke
// budgetten als kolom. Plus de bedragen die daarbij horen.
import { useSyncExternalStore } from 'react'
import { activeBudget, budgetOver, derived, fullMonths, lastMonths, months, period, type Budget, type Category, type State } from './store'
import { today } from './format'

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
export const pastText = (past: Past) => (past.key === 'last' ? 'de laatste 12 maanden' : past.key)

/** Optelling over een periode: het totaal en het gemiddelde per volle maand, in centen. */
export interface Spent { total: number; average: number }
/** Telt [net] (wat er per maand is uitgegeven, bij inkomsten ontvangen) op over de periode. */
export function sumOver(past: Past, net: (ym: string) => number): Spent {
  const sum = (list: string[]) => list.reduce((total, ym) => total + net(ym), 0)
  return { total: sum(past.months), average: past.full.length > 0 ? sum(past.full) / past.full.length : 0 }
}
/** Wat er in een categorie over een periode is uitgegeven (bij inkomsten: ontvangen), in centen. */
export function spentIn(s: State, c: Category, past: Past): Spent {
  const sign = c.kind === 'INCOME' ? -1 : 1
  return sumOver(past, (ym) => sign * (period(s, ym).byCat.get(c.id)?.net ?? 0))
}
/** Wat er op één post is uitgegeven (bij inkomsten: ontvangen), in centen. */
export function spentOnPost(s: State, postId: number, income: boolean, past: Past): Spent {
  return sumOver(past, (ym) => (income ? -1 : 1) * (period(s, ym).byPost.get(postId)?.net ?? 0))
}

/** De twaalf maanden van een budget, januari tot en met december van zijn jaar. */
export const budgetMonths = (budget: Budget) => Array.from({ length: 12 }, (_, i) => `${budget.year}-${String(i + 1).padStart(2, '0')}`)
/** Wat een budget voor een categorie of post reserveert over zijn hele jaar, in centen. */
export const yearOf = (s: State, budget: Budget, what: { post?: number; category?: number }) => budgetOver(s, budget, budgetMonths(budget), what)

// ---------------------------------------------------------------- hoe je kijkt

/** Per maand of per jaar, welke periode uit het verleden en welke budgetten: dat blijft zo tussen de schermen en na herladen. */
export interface Look { per: 'M' | 'Y'; past: string; budgets: number[] }
const STORE = 'budget.look'
function stored(): Look {
  try {
    const value = JSON.parse(window.localStorage.getItem(STORE) ?? '{}') as Partial<Look>
    return {
      per: value.per === 'Y' ? 'Y' : 'M', past: typeof value.past === 'string' ? value.past : 'last',
      budgets: Array.isArray(value.budgets) ? value.budgets.filter((id) => typeof id === 'number') : [],
    }
  } catch {
    return { per: 'M', past: 'last', budgets: [] }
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
/**
 * De budgetten die als kolom staan: het actieve altijd, als eerste, en daarna de gekozen andere.
 * Zolang er niets gekozen is, staan alle budgetten er (hooguit vier).
 */
export function shownBudgets(s: State, chosen: Look): Budget[] {
  const main = activeBudget(s)
  if (!main) return []
  const others = s.budgets.filter((b) => b.id !== main.id)
  const picked = chosen.budgets.length > 0 ? others.filter((b) => chosen.budgets.includes(b.id)) : others.slice(0, 3)
  return [main, ...picked]
}
