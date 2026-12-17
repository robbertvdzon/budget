import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { outlooks, pastOf, rowOf, spentIn } from './outlook'
import { plusMonths } from './recurring'
import type { Category, Item, SavingPlan, State, Txn } from './store'

let next = 1
const pay = (key: string, date: string, euros: number, detail = '', cat = 1): Txn => ({
  n: next++, acc: 'a', date, ym: date.slice(0, 7), cents: -Math.round(euros * 100), key, name: key, detail, cp: key, desc: detail, cat, src: 'R', rule: null,
})
const series = (key: string, start: string, every: number, times: number, euros: number, detail = '', cat = 1) =>
  Array.from({ length: times }, (_, i) => pay(key, plusMonths(start, i * every), euros, detail, cat))
const income = (key: string, start: string, every: number, times: number, euros: number) =>
  series(key, start, every, times, euros, '', 2).map((t) => ({ ...t, cents: -t.cents }))
const category = (id: number, kind: Category['kind'], budget: number | null = null): Category =>
  ({ id, name: `Categorie ${id}`, icon: '📦', color: '#888888', kind, sort: id, budget, period: 'M', sys: '', description: '', nature: '' })
const item = (id: number, categoryId: number, merchantKey: string, amount: number, every: number, start = '2026-01', name = merchantKey || `Post ${id}`): Item =>
  ({ id, categoryId, name, amount, every, start, merchantKey })
let rev = 9000
const state = (txns: Txn[], items: Item[] = [], categories = [category(1, 'EXPENSE'), category(2, 'INCOME')], plans: SavingPlan[] = []): State => ({
  status: 'ready', error: '', user: '', demo: false, version: 1, rev: ++rev, txns,
  accounts: [{ id: 'a', iban: '', name: 'Rekening', label: '', included: true, balance: null, balanceAt: null }],
  categories, rules: [], items, mixed: new Set(),
  settings: { warnAt: 80, notifyOver: true, notifyReview: true }, lastSync: null, bankLastSync: null,
  notifications: [], readUpTo: 0, pushKey: '', busy: 0, toast: null, hidden: new Set(), notFixed: [], plans, stopped: [], cardStatements: [],
})

// Januari t/m november 2026 zijn de elf volle maanden: de gegevens beginnen op 5 oktober 2025 en het is 13 december.
const txns = [
  ...series('HYPOTHEEK', '2025-12-27', 1, 12, 736.47),
  ...series('KRANT', '2025-12-24', 3, 5, 183),
  ...series('MUZIEK', '2025-10-05', 1, 8, 11),
  // Aan de balie gepind, één losse rekening, een aankoop die is terugbetaald en iets kleins: niets ervan heeft een ritme.
  ...series('SPORTSCHOOL', '2026-01-08', 1, 6, 40, 'BEA, Betaalpas'),
  pay('WEBHOST', '2026-03-10', 110),
  pay('WINKEL', '2026-04-01', 20), pay('WINKEL', '2026-04-09', -20), pay('KLEINIGHEID', '2026-05-02', 4),
  ...income('WERKGEVER', '2025-12-24', 1, 12, 3200),
  ...income('UITKERING', '2025-12-20', 3, 5, 450),
  { ...pay('IEMAND', '2026-11-03', -25, '', 2) },
]
const brief = (s: State, categoryId: number) => {
  const o = outlooks(s).get(categoryId)!
  return { lines: o.lines.map((l) => [l.name, l.every, l.paid ?? null, Math.round(l.idle)]), parties: o.parties.map((p) => [p.key, Math.round(p.perMonth), p.count]), rest: Math.round(o.rest), idle: Math.round(o.idle) }
}

describe('als je niets doet', () => {
  beforeAll(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 11, 13))
  })
  afterAll(() => {
    vi.useRealTimers()
  })

  it('telt wat terugkomt tegen de prijs van nu, plus het gemiddelde van al het andere', () => {
    const s = state(txns)
    // Muziek liep tot mei en komt niet terug: dat staat bij de reeksen noch bij al het andere.
    expect(brief(s, 1)).toEqual({
      lines: [['HYPOTHEEK', 1, 73647, 73647], ['KRANT', 3, 18300, 6100]],
      parties: [['SPORTSCHOOL', 2182, 6], ['WEBHOST', 1000, 1]],
      rest: Math.round((24000 + 11000 + 400) / 11), idle: 73647 + 6100 + Math.round((24000 + 11000 + 400) / 11),
    })
    const [gym, host] = outlooks(s).get(1)!.parties
    expect([host.total, host.yearly, host.payments]).toEqual([11000, true, [{ date: '2026-03-10', cents: 11000, detail: '', card: false }]])
    expect([gym.total, gym.yearly, gym.payments.length, gym.payments[0].date, gym.payments[0].card, gym.last]).toEqual([24000, false, 6, '2026-01-08', true, '2026-06-08'])
    // Bij inkomsten gaat het om wat er binnenkomt.
    expect(brief(s, 2)).toEqual({ lines: [['WERKGEVER', 1, 320000, 320000], ['UITKERING', 3, 45000, 15000]], parties: [['IEMAND', 227, 1]], rest: 227, idle: 335227 })
  })

  it('telt elke betaling één keer, ook bij bedragen in het budget zonder eigen reeks', () => {
    const club = [pay('WEGENWACHT', '2026-01-07', 137), pay('WEGENWACHT', '2026-07-22', 60, 'BEA, Betaalpas')]
    const s = state([...txns, ...club], [
      item(1, 1, 'HYPOTHEEK', 700, 1),             // de reeks: telt tegen wat er nu betaald wordt
      item(2, 1, 'WEGENWACHT', 137, 12, '2026-01'), // een jaarbedrag: alleen de betaling van januari hoort erbij
      item(3, 1, 'SPORTSCHOOL', 20, 1),            // per maand, zonder ritme: alles van die tegenpartij hoort erbij
      item(4, 1, '', 10, 1, '2026-01', 'Webhost pakket'), // zelf ingevuld: gaat op de naam
      item(5, 1, '', 3000, 0, '2027-07', 'Zomervakantie'),
      item(6, 1, 'MUZIEK', 11, 1),                 // opgezegd: komt niet terug
    ])
    expect(brief(s, 1)).toEqual({
      lines: [['HYPOTHEEK', 1, 73647, 73647], ['WEGENWACHT', 12, 13700, 1142], ['SPORTSCHOOL', 1, null, 2182], ['Webhost pakket', 1, null, 1000],
        ['Zomervakantie', 0, null, 0], ['MUZIEK', 1, null, 0], ['KRANT', 3, 18300, 6100]],
      // Wat er bij de wegenwacht gepind is, hoort bij al het andere.
      parties: [['WEGENWACHT', 545, 1]],
      rest: Math.round((6000 + 400) / 11), idle: Math.round(73647 + 13700 / 12 + 24000 / 11 + 11000 / 11 + 6100 + (6000 + 400) / 11),
    })
  })

  it('zet uitgegeven, niets doen, budget en plan naast elkaar', () => {
    const categories = [category(1, 'EXPENSE', 50), category(2, 'INCOME')]
    const items = [item(1, 1, 'HYPOTHEEK', 736.47, 1), item(2, 1, 'KRANT', 183, 3, '2025-12')]
    const plan: SavingPlan = { id: 7, name: 'Stevig', items: [{ itemId: 2, amount: 0 }], categories: [{ categoryId: 1, budget: 20, period: 'M' }] }
    const s = state(txns, items, categories, [plan])
    const past = pastOf(s, 'last')
    expect([past.months.length, past.full.length, past.full[0], past.full.at(-1)]).toEqual([12, 11, '2026-01', '2026-11'])
    const row = rowOf(s, categories[0], plan, past)
    // Uitgegeven: elf volle maanden hypotheek, drie keer de krant (maart, juni, september), vijf keer muziek en het losse werk.
    const spent = 11 * 73647 + 3 * 18300 + 5 * 1100 + 24000 + 11000 + 400
    expect(Math.round(row.spent.average)).toBe(Math.round(spent / 11))
    expect(Math.round(row.idle)).toBe(73647 + 6100 + Math.round((24000 + 11000 + 400) / 11))
    // Budget: de hypotheek en de krant elk kwartaal, plus € 50 wisselend. Het plan stopt de krant en houdt € 20 over voor de rest.
    expect([Math.round(row.budget), Math.round(row.plan)]).toEqual([73647 + 6100 + 5000, 73647 + 2000])
    expect(row.uneven?.length).toBe(12)
    expect(Math.round(rowOf(s, categories[0], undefined, past).plan)).toBe(Math.round(row.budget))
    // Een kalenderjaar: het totaal loopt tot en met de lopende maand, het gemiddelde gaat over de volle maanden.
    const year = pastOf(s, '2026')
    expect([year.months.length, year.full.length]).toEqual([12, 11])
    expect(spentIn(s, categories[1], year).total).toBe(11 * 320000 + 4 * 45000 + 2500)
    expect(pastOf(s, '2025').months).toEqual(['2025-10', '2025-11', '2025-12'])
  })
})
