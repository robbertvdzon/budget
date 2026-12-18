import { today } from '../format'

/** De komende twaalf maanden, te beginnen bij de lopende. */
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
