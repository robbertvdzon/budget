// Bedragen staan overal in centen; uitgaven zijn negatief, zoals op het afschrift.
const whole = new Intl.NumberFormat('nl-NL', { maximumFractionDigits: 0 })
const exact = new Intl.NumberFormat('nl-NL', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

/** Afgerond op hele euro's, voor overzichten: "€ 1.240". De spatie breekt niet af: het teken blijft bij het bedrag. */
export function euro(cents: number): string {
  const rounded = Math.round(cents / 100)
  return `${rounded < 0 ? '−' : ''}€\u00a0${whole.format(Math.abs(rounded))}`
}

/** Tot op de cent, voor losse betalingen: "€ 12,50". */
export function euroExact(cents: number): string {
  return `${cents < 0 ? '−' : ''}€\u00a0${exact.format(Math.abs(cents) / 100)}`
}

/** Een betaling in een lijst: uitgaven zonder teken, bijschrijvingen met een plus. */
export function amount(cents: number): string {
  return cents > 0 ? `+\u00a0€\u00a0${exact.format(cents / 100)}` : `€\u00a0${exact.format(-cents / 100)}`
}

const MONTHS = ['januari', 'februari', 'maart', 'april', 'mei', 'juni', 'juli', 'augustus', 'september', 'oktober', 'november', 'december']
const MONTHS_SHORT = ['jan', 'feb', 'mrt', 'apr', 'mei', 'jun', 'jul', 'aug', 'sep', 'okt', 'nov', 'dec']
const DAYS = ['zo', 'ma', 'di', 'wo', 'do', 'vr', 'za']

export function monthName(ym: string, withYear = true): string {
  const [year, month] = ym.split('-').map(Number)
  return withYear ? `${MONTHS[month - 1]} ${year}` : MONTHS[month - 1]
}
export function monthShort(ym: string): string {
  return MONTHS_SHORT[Number(ym.slice(5, 7)) - 1]
}

/** Een reeks maanden in het kort: "jan t/m nov", of met [withYear] "jan t/m dec 2026" en "feb 2026 t/m jan 2027". */
export function monthSpan(from: string, to: string, withYear = false): string {
  if (from === to) return monthName(from, withYear)
  if (!withYear) return `${monthShort(from)} t/m ${monthShort(to)}`
  const sameYear = from.slice(0, 4) === to.slice(0, 4)
  return `${monthShort(from)}${sameYear ? '' : ` ${from.slice(0, 4)}`} t/m ${monthShort(to)} ${to.slice(0, 4)}`
}

/** "za 12 dec", met het jaar erbij als dat niet het lopende jaar is. */
export function day(date: string): string {
  const [year, month, d] = date.split('-').map(Number)
  const weekday = DAYS[new Date(year, month - 1, d).getDay()]
  const suffix = year === new Date().getFullYear() ? '' : ` ${year}`
  return `${weekday} ${d} ${MONTHS_SHORT[month - 1]}${suffix}`
}

export function today(): string {
  const now = new Date()
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
}
export function addMonths(ym: string, delta: number): string {
  const [year, month] = ym.split('-').map(Number)
  const date = new Date(year, month - 1 + delta, 1)
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`
}
export function daysInMonth(ym: string): number {
  const [year, month] = ym.split('-').map(Number)
  return new Date(year, month, 0).getDate()
}

/** "3 minuten geleden", "gisteren 14:02", "12 dec". */
export function ago(iso: string | null | undefined): string {
  if (!iso) return 'nog niet'
  const then = new Date(iso)
  const minutes = Math.round((Date.now() - then.getTime()) / 60000)
  if (minutes < 1) return 'zojuist'
  if (minutes < 60) return `${minutes} min geleden`
  if (minutes < 24 * 60) return `${Math.round(minutes / 60)} uur geleden`
  return `${then.getDate()} ${MONTHS_SHORT[then.getMonth()]} ${String(then.getHours()).padStart(2, '0')}:${String(then.getMinutes()).padStart(2, '0')}`
}

export function plural(count: number, one: string, many: string): string {
  return `${whole.format(count)} ${count === 1 ? one : many}`
}
export const count = (value: number) => whole.format(value)

/** Een rond bedrag in euro's net boven [amount], voor een budgetvoorstel: op tientallen, boven de 500 op vijftigtallen. */
export function roundUp(amount: number): number {
  const step = amount >= 500 ? 50 : amount >= 100 ? 10 : 5
  return Math.ceil(amount / step) * step
}

/** Invoer van een bedrag in euro's ("1.250", "12,50") naar een getal, of null als het leeg of ongeldig is. */
export function parseEuro(text: string): number | null {
  const cleaned = text.replace(/[€\s]/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.')
  if (!cleaned) return null
  const value = Number(cleaned)
  return Number.isFinite(value) && value >= 0 ? value : null
}

/**
 * Als [parseEuro], maar een min-teken mag: voor budgetbedragen, waar een negatief bedrag geld is dat
 * terugkomt (zoals een reiskostenvergoeding in Vervoer).
 */
export function parseSignedEuro(text: string): number | null {
  const trimmed = text.trim().replace(/^[−–]/, '-')
  const negative = trimmed.startsWith('-')
  const value = parseEuro(negative ? trimmed.slice(1) : trimmed)
  return value === null ? null : negative ? -value : value
}

/** Een bedrag in euro's voor een regel of formulier: met een komma, zonder overbodige nullen. */
export const plainEuro = (euros: number) => (Number.isInteger(euros) ? String(euros) : euros.toFixed(2).replace('.', ','))
