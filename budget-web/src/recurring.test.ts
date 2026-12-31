import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { detect, endedRecurring, isSkipped, perMonth, plusMonths, recurring, recurringIncome, skippedRecurring, suggestions } from './recurring'
import type { Category, NotFixed, Post, State, Txn } from './store'

let next = 1
const pay = (key: string, date: string, euros: number, detail = '', cat = 1): Txn => ({
  n: next++, acc: 'a', date, ym: date.slice(0, 7), cents: -Math.round(euros * 100), key, name: key, detail, cp: key, desc: detail, post: cat, cat, src: 'R', rule: null, gift: 0,
})
/** Een betaling op dezelfde dag van elke [every] maanden, [times] keer vanaf [start]. */
const series = (key: string, start: string, every: number, times: number, euros: number | ((i: number) => number), detail = '', cat = 1) =>
  Array.from({ length: times }, (_, i) => pay(key, plusMonths(start, i * every), typeof euros === 'number' ? euros : euros(i), detail, cat))
const UNTIL = '2026-12-13'
const brief = (txns: Txn[]) => detect(txns, UNTIL).map((r) => [r.key, r.every, r.cents, r.varying, r.count])

describe('terugkerende kosten herkennen', () => {
  it('vindt maand, kwartaal, halfjaar en jaar', () => {
    const txns = [
      ...series('HYPOTHEEK', '2025-12-27', 1, 12, 736.47),
      ...series('KRANT', '2025-12-24', 3, 5, 183),
      ...series('SPORTCLUB', '2025-11-27', 6, 3, 60),
      ...series('ANWB', '2025-12-02', 12, 2, 95),
    ]
    expect(brief(txns)).toEqual([
      ['HYPOTHEEK', 1, 73647, false, 12],
      ['KRANT', 3, 18300, false, 5],
      ['SPORTCLUB', 6, 6000, false, 3],
      ['ANWB', 12, 9500, false, 2],
    ])
    const paper = detect(txns, UNTIL).find((r) => r.key === 'KRANT')!
    expect([paper.last, paper.next, perMonth(paper)]).toEqual(['2026-12-24', '2027-03-24', 6100])
  })

  it('ziet boodschappen en losse aankopen niet als vaste last', () => {
    const shop = ['2026-09-02', '2026-09-05', '2026-09-19', '2026-10-01', '2026-10-28', '2026-11-03', '2026-11-20', '2026-12-01'].map((d, i) => pay('SUPER', d, 20 + i * 7))
    const twice = [pay('BOUWMARKT', '2026-06-25', 118), pay('BOUWMARKT', '2026-12-10', 119)]
    const coffee = [pay('TANKSTATION', '2025-12-01', 3.5), pay('TANKSTATION', '2026-12-01', 3.5)]
    expect(detect([...shop, ...twice, ...coffee], UNTIL)).toEqual([])
  })

  it('laat een opgezegd abonnement weg', () => {
    expect(detect(series('STREAMING', '2025-12-17', 1, 8, 11.99), UNTIL)).toEqual([])
  })

  it('neemt na een prijswijziging het nieuwe bedrag', () => {
    const one = [...series('ZORG', '2026-01-27', 1, 10, 150), ...series('ZORG', '2026-11-27', 1, 1, 190)]
    expect(brief(one)).toEqual([['ZORG', 1, 19000, false, 11]])
    // Twee polissen op dezelfde dag, waarvan er één duurder wordt.
    const two = [...series('POLIS', '2026-01-30', 1, 10, 82.59), ...series('POLIS', '2026-01-30', 1, 11, 12.24), ...series('POLIS', '2026-11-30', 1, 1, 99)]
    expect(brief(two)).toEqual([['POLIS', 1, 9900, false, 11], ['POLIS', 1, 1224, false, 11]])
  })

  it('middelt een bedrag dat elke keer anders is', () => {
    const energy = series('ENERGIE', '2025-12-26', 1, 12, (i) => [310, 290, 260, 200, 150, 120, 110, 115, 140, 210, 280, 330][i])
    expect(brief(energy)).toEqual([['ENERGIE', 1, 19750, true, 12]])
  })

  it('houdt reeksen bij één tegenpartij uit elkaar en benoemt ze', () => {
    const tax = [
      ...series('BELASTING', '2026-01-30', 1, 11, 652, 'IB/PVV 2026 TERMIJN'),
      ...series('BELASTING', '2026-01-30', 1, 11, 350, 'ZVW 2026 TERMIJN'),
      ...series('BELASTING', '2026-02-16', 3, 4, (i) => [900, 1400, 700, 1100][i], 'Omzetbelasting 2026'),
    ]
    const found = detect(tax, UNTIL).map((r) => [r.every, r.cents, r.label, r.varying])
    expect(found).toEqual([[1, 65200, 'IB/PVV', false], [1, 35000, 'ZVW', false], [3, 102500, 'Omzetbelasting', true]])
  })

  it('laat een losse betaling met toevallig hetzelfde bedrag buiten de reeks', () => {
    const txns = [...series('CLUB', '2026-01-28', 1, 11, 25, 'Contributie'), pay('CLUB', '2026-12-09', 26, 'Kerstborrel')]
    expect(brief(txns)).toEqual([['CLUB', 1, 2500, false, 11]])
  })

  it('vindt een kwartaalreeks met wisselend bedrag naast een losse aanslag', () => {
    const txns = [
      ...series('BELASTING', '2026-01-30', 1, 11, 652, 'IB/PVV TERMIJN'),
      ...series('BELASTING', '2026-01-19', 3, 4, (i) => [10094, 3283, 6958, 814][i], 'Omzetbelasting'),
      pay('BELASTING', '2026-11-16', 26306, 'Aanslag'),
    ]
    expect(detect(txns, UNTIL).map((r) => [r.every, r.cents, r.varying, r.count])).toEqual([[3, 528725, true, 4], [1, 65200, false, 11]])
  })

  it('telt pinbetalingen niet mee', () => {
    const barber = series('KAPPER', '2026-01-10', 1, 12, 47.5).map((t) => ({ ...t, desc: 'BEA, Betaalpas Kapper,PAS123' }))
    expect(detect(barber, UNTIL)).toEqual([])
  })

  it('houdt categorieën gescheiden', () => {
    const txns = [...series('BELASTING', '2026-01-27', 1, 11, 58, 'AB-123-C', 3), ...series('BELASTING', '2026-01-30', 1, 11, 652, 'IB/PVV', 2)]
    expect(detect(txns, UNTIL).map((r) => [r.categoryId, r.cents])).toEqual([[2, 65200], [3, 5800]])
  })
})

describe('geen vaste last', () => {
  const txns = [
    ...series('WEBWINKEL', '2026-01-01', 1, 12, 4.99, 'Bestelling', 5),
    ...series('BELASTING', '2026-01-30', 1, 11, 652, 'IB/PVV 2026 TERMIJN', 3),
    ...series('BELASTING', '2026-01-30', 1, 11, 350, 'ZVW 2026 TERMIJN', 3),
  ]
  const found = detect(txns, UNTIL)
  const kept = (list: { merchantKey: string; categoryId: number; label: string }[]) =>
    found.filter((r) => !isSkipped(list, r)).map((r) => (r.label ? `${r.key} ${r.label}` : r.key))

  it('haalt alleen de gekozen reeks weg', () => {
    expect(kept([])).toEqual(['BELASTING IB/PVV', 'BELASTING ZVW', 'WEBWINKEL'])
    expect(kept([{ merchantKey: 'WEBWINKEL', categoryId: 5, label: '' }])).toEqual(['BELASTING IB/PVV', 'BELASTING ZVW'])
    expect(kept([{ merchantKey: 'BELASTING', categoryId: 3, label: 'ZVW' }])).toEqual(['BELASTING IB/PVV', 'WEBWINKEL'])
  })

  it('geldt per categorie, en zonder label voor alles van die tegenpartij daar', () => {
    // Staat de tegenpartij inmiddels in een andere categorie, dan beoordeel je hem daar opnieuw.
    expect(kept([{ merchantKey: 'WEBWINKEL', categoryId: 9, label: '' }])).toContain('WEBWINKEL')
    expect(kept([{ merchantKey: 'BELASTING', categoryId: 3, label: '' }])).toEqual(['WEBWINKEL'])
  })
})

describe('vaste inkomsten en het budget ernaast', () => {
  const category = (id: number, kind: Category['kind']): Category =>
    ({ id, name: `Categorie ${id}`, icon: '📦', color: '#888888', kind, sort: id, sys: '', description: '' })
  const post = (id: number, categoryId: number, type: Post['type']): Post =>
    ({ id, categoryId, name: `Post ${id}`, description: '', type, level: '', payment: '', every: 1, times: 0, start: '', end: '', sort: id, householdAmount: null, householdAt: null, saveCheck: false, saveNote: '' })
  let rev = 5000
  const state = (txns: Txn[], posts: Post[] = [post(1, 1, 'O'), post(2, 2, 'O')], notFixed: NotFixed[] = []): State => ({
    status: 'ready', countGifts: false, error: '', user: '', demo: false, version: 1, rev: ++rev, txns,
    accounts: [{ id: 'a', iban: '', name: 'Rekening', label: '', included: true, balance: null, balanceAt: null }],
    categories: [category(1, 'EXPENSE'), category(2, 'INCOME')], rules: [], posts, budgets: [], mixed: new Set(),
    settings: { warnAt: 80, notifyOver: true, notifyReview: true }, lastSync: null, bankLastSync: null,
    notifications: [], readUpTo: 0, pushKey: '', busy: 0, toast: null, hidden: new Set(), notFixed, cardStatements: [], choices: [],
  })
  /** Wat er binnenkomt: dezelfde reeks, maar dan bijgeschreven in de inkomstencategorie. */
  const income = (key: string, start: string, every: number, times: number, euros: number) =>
    series(key, start, every, times, euros, '', 2).map((t) => ({ ...t, cents: -t.cents }))
  const txns = [
    ...series('HYPOTHEEK', '2025-12-27', 1, 12, 736.47),
    ...series('KRANT', '2025-12-24', 3, 5, 183),
    ...series('MUZIEK', '2025-10-05', 1, 8, 11),
    ...income('WERKGEVER', '2025-12-24', 1, 12, 3200),
    ...income('UITKERING', '2025-12-20', 3, 5, 450),
    { ...pay('IEMAND', '2026-11-03', -25, '', 2) },
  ]

  describe('bedragen zonder eigen reeks', () => {
    beforeAll(() => {
      vi.useFakeTimers()
      vi.setSystemTime(new Date(2026, 11, 13))
    })
    afterAll(() => {
      vi.useRealTimers()
    })
    // Aan de balie gepind, één losse rekening, een aankoop die is terugbetaald en iets kleins: niets ervan heeft een ritme.
    const extra = [
      ...series('SPORTSCHOOL', '2026-01-08', 1, 6, 40, 'BEA, Betaalpas'),
      pay('WEBHOST', '2026-03-10', 110),
      pay('WINKEL', '2026-04-01', 20), pay('WINKEL', '2026-04-09', -20), pay('KLEINIGHEID', '2026-05-02', 4),
    ]

    it('geeft apart de reeksen die zijn opgehouden', () => {
      // Muziek liep tot mei: geen vaste last meer, wel een reeks die ooit liep.
      expect(endedRecurring(state(txns)).map((r) => [r.key, r.every, r.count])).toEqual([['MUZIEK', 1, 8]])
      expect(endedRecurring(state(txns, undefined, [{ merchantKey: 'MUZIEK', categoryId: 1, label: '' }]))).toEqual([])
    })

    it('stelt een post voor zolang de betalingen nog op Overig staan', () => {
      void extra
      expect(suggestions(state(txns)).map((r) => r.key)).toEqual(['HYPOTHEEK', 'KRANT', 'WERKGEVER', 'UITKERING'])
      // Staat de hypotheek op een eigen post, dan is er niets meer voor te stellen.
      const own = txns.map((t) => (t.key === 'HYPOTHEEK' ? { ...t, post: 5 } : t))
      const s = { ...state(own, [post(1, 1, 'O'), post(2, 2, 'O'), post(5, 1, 'R')]), rev: 99999 }
      expect(suggestions(s).map((r) => r.key)).toEqual(['KRANT', 'WERKGEVER', 'UITKERING'])
    })
  })

  it('herkent wat er met een vast ritme binnenkomt, los van de vaste lasten', () => {
    const s = state(txns)
    expect(recurringIncome(s).map((r) => [r.key, r.every, r.cents, r.categoryId])).toEqual([['WERKGEVER', 1, 320000, 2], ['UITKERING', 3, 45000, 2]])
    expect(recurring(s).map((r) => r.key)).toEqual(['HYPOTHEEK', 'KRANT'])
    expect(detect(txns, UNTIL, true).map((r) => r.key)).toEqual(['WERKGEVER', 'UITKERING'])
  })

  it('haalt een reeks ook bij de inkomsten weg als die geen vast bedrag is', () => {
    const s = state(txns, undefined, [{ merchantKey: 'UITKERING', categoryId: 2, label: '' }])
    expect(recurringIncome(s).map((r) => r.key)).toEqual(['WERKGEVER'])
    expect(skippedRecurring(s).map((r) => r.key)).toEqual(['UITKERING'])
  })
})
