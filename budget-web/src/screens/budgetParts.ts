import { dueCents, type Category, type State } from '../store'
import { parseEuro, today } from '../format'

/** Wat er in het vak van een wisselend bedrag staat: de tekst zoals getypt, en of het per maand of per jaar is. */
export type Entry = { text: string; per: 'M' | 'Y' }

// Wie vanaf Budgetten naar een categorie of haar betalingen gaat en terugkomt, vindt het scherm zoals
// het was: dezelfde categorieën open, en de bedragen die nog niet waren opgeslagen. Een plan klapt
// dezelfde categorieën open als het budget, zodat je ze naast elkaar kunt leggen.
export const unsaved = new Map<number, Entry>()
export const opened = new Set<number>()
/** Of de kaart "Komen we uit?" per maand of per jaar rekent; blijft zo tot je het omzet. */
export const balance: { per: 'M' | 'Y' } = { per: 'M' }

/** De komende twaalf maanden, te beginnen bij de lopende: daar gaat een budget over. */
export function comingMonths(): string[] {
  const now = today()
  const first = Number(now.slice(0, 4)) * 12 + Number(now.slice(5, 7)) - 1
  return Array.from({ length: 12 }, (_, i) => `${Math.floor((first + i) / 12)}-${String(((first + i) % 12) + 1).padStart(2, '0')}`)
}

/** De waarde die het vaakst voorkomt: zo ziet een gewone maand eruit. Bij gelijke stand de laagste. */
export function usual(values: number[]): number {
  const seen = new Map<number, number>()
  for (const value of values) seen.set(value, (seen.get(value) ?? 0) + 1)
  return [...seen].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]?.[0] ?? 0
}

/** Het wisselende bedrag van een categorie zoals het in een vak komt te staan. */
export const entryOf = (c: Category): Entry => ({ text: c.budget ? String(c.budget).replace('.', ',') : '', per: c.period })

/** Wat een categorie de komende twaalf maanden kost, met het wisselende bedrag zoals het nu in het vak staat. */
export function planOf(s: State, c: Category, entry: Entry, ahead: string[]) {
  const variable = Math.round((parseEuro(entry.text) ?? 0) * 100)
  const yearly = entry.per === 'Y'
  const due = ahead.map((ym) => dueCents(s, c.id, ym))
  const total = (yearly ? variable : variable * 12) + due.reduce((sum, value) => sum + value, 0)
  // Bij een jaarbudget is er geen grens per maand; de staafjes tonen dan alleen wat er vast in een maand valt.
  const values = due.map((value) => (yearly ? value : variable + value))
  return { variable, yearly, total, values, min: Math.min(...values), max: Math.max(...values), typical: usual(values) }
}
