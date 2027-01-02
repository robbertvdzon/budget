// Rekenwerk voor de kwartaalrapporten; bedragen in euro's, zoals de server ze geeft.
interface Fund { name: string; units: number; price: number; value: number }
export interface Report { year: number; quarter: number; begin: number; flow: number; result: number; end: number; percent: number; costs: number; funds: Fund[] }

export const index = (r: { year: number; quarter: number }) => r.year * 4 + r.quarter - 1
export const nameOf = (i: number) => `${(i % 4) + 1}e kwartaal ${Math.floor(i / 4)}`

/** De kwartalen waarvan het rapport ontbreekt, tussen het eerste en het laatste dat er wel is. */
export function missingQuarters(reports: Report[]): string[] {
  const known = new Set(reports.map(index))
  const all = [...known].sort((a, b) => a - b)
  const missing: string[] = []
  for (let i = all[0]; i < all[all.length - 1]; i++) if (!known.has(i)) missing.push(nameOf(i))
  return missing
}

/** De aaneengesloten reeks tot en met het nieuwste rapport; alleen daarover kloppen inleg en rendement samen. */
export function latestRun(reports: Report[]): Report[] {
  let from = reports.length - 1
  while (from > 0 && index(reports[from - 1]) === index(reports[from]) - 1) from--
  return reports.slice(Math.max(from, 0))
}

export interface Point { label: string; value: number; paid: number }
/** De waarde naast wat erin is gestopt. Wat er bij het begin al stond, telt als ingelegd. */
export function investmentPoints(run: Report[]): Point[] {
  if (run.length === 0) return []
  let paid = run[0].begin
  return [{ label: `Begin ${nameOf(index(run[0]))}`, value: run[0].begin, paid },
    ...run.map((r) => ({ label: `Eind ${nameOf(index(r))}`, value: r.end, paid: (paid += r.flow) }))]
}
