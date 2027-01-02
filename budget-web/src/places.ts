// Waar het geld staat: gekoppelde rekeningen en wat je zelf bijhoudt, in groepen met een totaal.
export type Kind = 'PAY' | 'RESERVE' | 'INVEST' | 'PENSION' | 'OUT'
export interface Place {
  id: number; accountId: string | null; name: string; kind: Kind; balance: number | null; balanceOn: string | null
  rate: number | null; rateLimit: number | null; rateUntil: string | null; rateAfter: number | null
  /** Gevuld als de stand uit de kwartaalrapporten komt. */
  reportAccount: string | null
}
export const KINDS: Record<Kind, string> = { PAY: 'Betaalrekening', RESERVE: 'Spaargeld', INVEST: 'Beleggingen', PENSION: 'Pensioen', OUT: 'Telt niet mee' }

const GROUPS: { title: string; note: string; kind: Kind }[] = [
  { title: 'Betaalrekeningen', note: 'Hiermee rekent de Vooruitblik.', kind: 'PAY' },
  { title: 'Spaargeld', note: 'Direct op te nemen, maar niet om van te betalen.', kind: 'RESERVE' },
  { title: 'Beleggingen', note: 'De waarde kan dalen. Telt niet mee in de Vooruitblik.', kind: 'INVEST' },
  { title: 'Telt niet mee', note: 'Zit niet in het totaal.', kind: 'OUT' },
  { title: 'Pensioen', note: 'Staat vast tot jullie pensioen en is niet vrij te besteden. Zit daarom niet in het totaal hierboven.', kind: 'PENSION' },
]
export interface PlaceGroup<T> { title: string; note: string; kind: Kind; /** Zit in het totaal: geld waar jullie zelf over kunnen beschikken. */ counts: boolean; items: T[]; total: number }

const sum = (places: Place[]) => places.reduce((total, p) => total + Math.round((p.balance ?? 0) * 100), 0) / 100

/** De groepen waar iets in zit, in vaste volgorde; pensioen altijd als laatste. Binnen een groep op naam. */
export function groupPlaces<T extends { place: Place }>(all: T[]): PlaceGroup<T>[] {
  return GROUPS.map((group) => {
    const items = all.filter((x) => x.place.kind === group.kind).sort((a, b) => a.place.name.localeCompare(b.place.name, 'nl'))
    return { ...group, counts: group.kind !== 'OUT' && group.kind !== 'PENSION', items, total: sum(items.map((x) => x.place)) }
  }).filter((group) => group.items.length > 0)
}

/** Alles samen, zonder wat niet meetelt. */
export const grandTotal = (groups: PlaceGroup<unknown>[]) => groups.filter((g) => g.counts).reduce((total, g) => total + Math.round(g.total * 100), 0) / 100
