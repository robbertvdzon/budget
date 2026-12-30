// Rekenwerk achter het scherm "Budgetten invullen": wat de betalingen van een post doen, en hoe één
// bedrag per keer over de twaalf maanden van een budget valt.
import { euro, euroExact, monthShort } from './format'
import type { PostType } from './store'

/** Hoe vaak een post valt: elke maand, om de 3, 6 of 12 maanden, wisselend per maand (0) of eenmalig. */
export interface Rhythm {
  type: PostType
  every: number
  /** De maand (0 = januari) waarin hij valt, of de eerste daarvan. */
  month: number
  /**
   * Zoveel keer per jaar op wisselende momenten (de kapper, 10 keer): dan valt elke maand een gelijk deel,
   * vanaf [month]. Niet gezet of 0 = vaste maanden volgens [every].
   */
  times?: number
}
/** Een post die zoveel keer per jaar valt, op wisselende momenten. */
export const isTimes = (r: Rhythm) => r.type === 'R' && (r.times ?? 0) > 0

/** Hoe vaak per jaar een post betaald wordt. */
export const timesPerYear = (r: Rhythm) => (isTimes(r) ? r.times! : r.type === 'E' ? 1 : r.type === 'O' || r.every <= 1 ? 12 : 12 / r.every)
/** Valt één keer per maand: dan is een bedrag "per maand", anders "per keer". */
export const isMonthly = (r: Rhythm) => r.type === 'O' || (r.type === 'R' && r.every <= 1 && !isTimes(r))
/** Wat een post die [times] keer per jaar valt in één maand vraagt, bij [cents] per keer. */
export const monthShare = (cents: number, times: number) => Math.round((cents * times) / 12)

/** Twaalf bedragen (centen) als [cents] elke keer valt dat de post valt. */
export function shape(cents: number, r: Rhythm): number[] {
  return Array.from({ length: 12 }, (_, i) => {
    if (r.type === 'E') return i === r.month ? cents : 0
    if (isTimes(r)) return i >= r.month ? monthShare(cents, r.times!) : 0
    if (isMonthly(r)) return cents
    return ((i - r.month) % r.every + r.every) % r.every === 0 ? cents : 0
  })
}
/** Het bedrag per keer als de twaalf bedragen precies dat ritme volgen, anders `null`. */
export function uniform(line: number[], r: Rhythm): number | null {
  if (isTimes(r)) {
    // Per maand staat een afgerond deel; het bedrag per keer is het bedrag dat precies die delen geeft.
    const share = Math.max(0, ...line)
    // Meerdere bedragen geven dezelfde afgeronde delen (€ 47,50 en € 47,51 bij 9 keer): dan het rondste.
    const guess = Math.round((share * 12) / r.times!)
    const fits = Array.from({ length: 2 * r.times! + 1 }, (_, k) => guess - r.times! + k).filter((value) => {
      const expected = shape(value, r)
      return value >= 0 && line.every((v, i) => v === expected[i])
    })
    const roundness = (value: number) => [100, 50, 10, 5].findIndex((step) => value % step === 0)
    const rank = (value: number) => { const r = roundness(value); return r < 0 ? 9 : r }
    return fits.sort((a, b) => rank(a) - rank(b) || Math.abs(a - guess) - Math.abs(b - guess))[0] ?? null
  }
  const value = Math.max(0, ...line)
  const expected = shape(value, r)
  return line.every((v, i) => v === expected[i]) ? value : null
}

/** Een bedrag in de kortste nette vorm: "€ 183" of "€ 34,40". */
export const money = (cents: number) => (Math.round(cents) % 100 === 0 ? euro(cents) : euroExact(Math.round(cents)))

/** Wat de betalingen van een post over de laatste maanden doen, in een paar woorden. */
export interface Pattern {
  /** ok = rustig en voorspelbaar, warn = er veranderde iets, '' = wisselend of niets. */
  tone: 'ok' | 'warn' | ''
  text: string
  /** Vanaf deze maand (index in de reeks) geldt een nieuw bedrag. */
  from: number | null
  /** Deze ene maand week af. */
  odd: number | null
}
const close = (a: number, b: number) => Math.abs(a - b) <= Math.max(5, 0.01 * Math.max(Math.abs(a), Math.abs(b)))
const allClose = (list: number[], to: number) => list.every((v) => close(v, to))

/** [amounts] is per maand wat er betaald is (centen, positief), de oudste eerst; [months] zijn die maanden ("2026-07"). */
export function pattern(amounts: number[], months: string[]): Pattern {
  // Een proefbetaling van een paar cent naast echte bedragen telt niet mee.
  const floor = Math.max(...amounts) >= 100 ? 50 : 1
  const paid = amounts.flatMap((v, i) => (v >= floor ? [i] : []))
  const values = paid.map((i) => amounts[i])
  const result = (tone: Pattern['tone'], text: string, from: number | null = null, odd: number | null = null): Pattern => ({ tone, text, from, odd })
  if (paid.length === 0) return result('', 'Geen betalingen')
  if (allClose(values, values[0])) {
    const last = values[values.length - 1]
    if (paid.length === 1) return result('', `Eén keer ${money(last)}, in ${monthShort(months[paid[0]])}`)
    return result('ok', paid.length >= amounts.length - 1 ? `Steeds ${money(last)}` : `Steeds ${money(last)} per keer`)
  }
  for (let k = 2; k <= values.length - 2; k++) {
    const before = values.slice(0, k)
    const after = values.slice(k)
    if (allClose(before, before[0]) && allClose(after, after[0]) && !close(before[0], after[0])) {
      const word = after[0] > before[0] ? 'Duurder' : 'Goedkoper'
      return result('warn', `${word} sinds ${monthShort(months[paid[k]])} · ${money(before[0])} → ${money(after[0])}`, paid[k])
    }
  }
  if (values.length >= 4) {
    const counts = new Map<number, number>()
    for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1)
    const common = [...counts].sort((a, b) => b[1] - a[1])[0][0]
    const off = paid.filter((i) => !close(amounts[i], common))
    if (off.length === 1) return result('warn', `Eén keer ${money(amounts[off[0]])} in ${monthShort(months[off[0]])}, verder ${money(common)}`, null, off[0])
  }
  return result('', `Wisselt · ${money(Math.min(...values))} tot ${money(Math.max(...values))}`)
}

/**
 * Spreidt een jaarbedrag (euro's) over de maanden zoals de post nu in een budget staat ([current], centen);
 * zonder bestaande bedragen gelijk over twaalf maanden. Geeft twaalf bedragen in euro's.
 */
export function spread(current: number[] | undefined, year: number): number[] {
  const total = (current ?? []).reduce((a, v) => a + v, 0)
  if (!current || total <= 0) return Array.from({ length: 12 }, () => Math.round((year / 12) * 100) / 100)
  return current.map((v) => Math.round((v / total) * year * 100) / 100)
}
