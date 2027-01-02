// Waar het geld staat: gekoppelde rekeningen en wat je zelf bijhoudt, in groepen met een totaal.
export type Kind = 'PAY' | 'RESERVE' | 'INVEST' | 'PENSION' | 'OUT'
export interface Place {
  id: number; accountId: string | null; name: string; kind: Kind; balance: number | null; balanceOn: string | null
  rate: number | null; rateLimit: number | null; rateUntil: string | null; rateAfter: number | null
  /** Gevuld als de stand uit de kwartaalrapporten komt. */
  reportAccount: string | null
}
export const KINDS: Record<Kind, string> = { PAY: 'Betaalrekening', RESERVE: 'Spaargeld', INVEST: 'Beleggingen', PENSION: 'Pensioen', OUT: 'Telt niet mee' }

const GROUPS: { title: string; note: string; kinds: Kind[] }[] = [
  { title: 'Betaalrekeningen', note: 'Hiermee rekent de Vooruitblik.', kinds: ['PAY'] },
  { title: 'Spaargeld', note: 'Direct op te nemen, maar niet om van te betalen.', kinds: ['RESERVE'] },
  { title: 'Beleggingen en pensioen', note: 'De waarde kan dalen; pensioen staat vast. Telt niet mee in de Vooruitblik.', kinds: ['INVEST', 'PENSION'] },
  { title: 'Telt niet mee', note: 'Zit niet in het totaal.', kinds: ['OUT'] },
]
export interface PlaceGroup<T> { title: string; note: string; counts: boolean; items: T[]; total: number; /** Bedrag per soort, als er meer dan één soort in de groep zit. */ parts: { kind: Kind; total: number }[] }

const sum = (places: Place[]) => places.reduce((total, p) => total + Math.round((p.balance ?? 0) * 100), 0) / 100

/** De groepen waar iets in zit, in vaste volgorde. */
export function groupPlaces<T extends { place: Place }>(all: T[]): PlaceGroup<T>[] {
  return GROUPS.map(({ title, note, kinds }) => {
    const items = all.filter((x) => kinds.includes(x.place.kind))
    const parts = kinds.map((kind) => ({ kind, of: items.filter((x) => x.place.kind === kind).map((x) => x.place) })).filter((x) => x.of.length > 0)
    return { title, note, counts: !kinds.includes('OUT'), items, total: sum(items.map((x) => x.place)), parts: parts.length > 1 ? parts.map(({ kind, of }) => ({ kind, total: sum(of) })) : [] }
  }).filter((group) => group.items.length > 0)
}

/** Alles samen, zonder wat niet meetelt. */
export const grandTotal = (groups: PlaceGroup<unknown>[]) => groups.filter((g) => g.counts).reduce((total, g) => total + Math.round(g.total * 100), 0) / 100
