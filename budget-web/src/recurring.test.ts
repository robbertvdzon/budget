import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { budgetedStreams, detect, fixedLines, isSkipped, looseByCategory, perMonth, plusMonths, recurring, recurringIncome, skippedRecurring, unbudgeted, watched } from './recurring'
import type { Category, Item, NotFixed, State, Txn } from './store'

let next = 1
const pay = (key: string, date: string, euros: number, detail = '', cat = 1): Txn => ({
  n: next++, acc: 'a', date, ym: date.slice(0, 7), cents: -Math.round(euros * 100), key, name: key, detail, cp: key, desc: detail, cat, src: 'R', rule: null,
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
    ({ id, name: `Categorie ${id}`, icon: '📦', color: '#888888', kind, sort: id, budget: null, period: 'M', sys: '', description: '', nature: '' })
  const item = (id: number, categoryId: number, merchantKey: string, amount: number, every: number, start = '2026-01'): Item =>
    ({ id, categoryId, name: merchantKey || `Post ${id}`, amount, every, start, merchantKey })
  let rev = 5000
  const state = (txns: Txn[], items: Item[] = [], notFixed: NotFixed[] = []): State => ({
    status: 'ready', error: '', user: '', demo: false, version: 1, rev: ++rev, txns,
    accounts: [{ id: 'a', iban: '', name: 'Rekening', label: '', included: true, balance: null, balanceAt: null }],
    categories: [category(1, 'EXPENSE'), category(2, 'INCOME')], rules: [], items, mixed: new Set(),
    settings: { warnAt: 80, notifyOver: true, notifyReview: true }, lastSync: null, bankLastSync: null,
    notifications: [], readUpTo: 0, pushKey: '', busy: 0, toast: null, hidden: new Set(), notFixed, plans: [], stopped: [], cardStatements: [],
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

  describe('wat niet bij Vast staat', () => {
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
    const brief = (s: State, categoryId: number) => (looseByCategory(s).get(categoryId) ?? []).map((l) => [l.key, Math.round(l.perMonth), l.count])

    it('geeft per tegenpartij het gemiddelde per volle maand, de duurste bovenaan', () => {
      const s = state([...txns, ...extra])
      // Januari t/m november 2026 zijn de elf volle maanden. Muziek liep tot mei en is dus geen vaste last meer.
      expect(brief(s, 1)).toEqual([['SPORTSCHOOL', 2182, 6], ['WEBHOST', 1000, 1], ['MUZIEK', 500, 5]])
      expect(looseByCategory(s).get(1)![0].last).toBe('2026-06-08')
      // De betalingen zelf gaan mee, oudste eerst. Eén rekening in elf maanden lijkt een jaarbedrag, zes keer pinnen niet.
      const [gym, host] = looseByCategory(s).get(1)!
      expect([host.total, host.yearly, host.payments]).toEqual([11000, true, [{ date: '2026-03-10', cents: 11000, detail: '', card: false }]])
      expect([gym.total, gym.yearly, gym.payments.length, gym.payments[0].date, gym.payments[0].card]).toEqual([24000, false, 6, '2026-01-08', true])
      // Bij inkomsten gaat het om wat er binnenkwam.
      expect(brief(s, 2)).toEqual([['IEMAND', 227, 1]])
    })

    it('laat weg wat in het budget staat, ook als je het zelf hebt ingevuld, en waarmee gestopt is', () => {
      const typed: Item = { id: 8, categoryId: 1, name: 'Webhost pakket', amount: 10, every: 1, start: '2026-01', merchantKey: '' }
      const s = { ...state([...txns, ...extra], [item(7, 1, 'SPORTSCHOOL', 40, 1), typed]),
        stopped: [{ id: 1, merchantKey: 'MUZIEK', categoryId: 1, name: 'Muziek', amount: 11, stoppedAt: '2026-06-01' }] }
      expect(brief(s, 1)).toEqual([])
      // Wie onregelmatig betaalt, is niet gestopt omdat het even stil is; wie in een vast ritme betaalde wel.
      const uneven = [pay('WEBHOST', '2026-02-03', 90), pay('WEBHOST', '2026-07-20', 60), pay('WEBHOST', '2026-10-01', 80)]
      const lines = fixedLines(state([...txns, ...uneven], [item(5, 1, 'WEBHOST', 20, 1), item(6, 1, 'MUZIEK', 11, 1)])).get(1)!
      expect(lines.filter((l) => l.item).map((l) => [l.item!.merchantKey, l.stopped, l.lastPaid])).toEqual([['WEBHOST', false, '2026-10-01'], ['MUZIEK', true, '2026-05-05']])
      // Twee betalingen van één dag, elk apart begroot: keert dat een jaar later terug, dan herkent de app één reeks
      // van het totaal. Die staat al in het budget en wordt niet nog eens voorgesteld.
      const kluis = [pay('KLUIS', '2025-11-20', 140), pay('KLUIS', '2025-11-20', 142), pay('KLUIS', '2026-11-19', 146), pay('KLUIS', '2026-11-19', 148)]
      const split = state([...txns, ...kluis], [item(9, 1, 'KLUIS', 146, 12, '2026-11'), item(10, 1, 'KLUIS', 148, 12, '2026-11')])
      const own = fixedLines(split).get(1)!.filter((l) => l.item?.merchantKey === 'KLUIS' || l.stream?.key === 'KLUIS')
      expect(own.map((l) => [l.item?.id, l.stream?.cents, l.together?.cents, l.stopped])).toEqual([[9, undefined, 29400, false], [10, undefined, 29400, false]])
      // Elk bedrag toont zijn eigen betaling uit die maand, niet de laatste betaling aan de tegenpartij.
      expect(own.map((l) => l.paid)).toEqual([{ date: '2026-11-19', cents: 14600 }, { date: '2026-11-19', cents: 14800 }])
      const later = fixedLines(state([...txns, ...kluis, pay('KLUIS', '2026-12-02', 5)], [item(9, 1, 'KLUIS', 146, 12, '2026-11')])).get(1)!.find((l) => l.item?.id === 9)!
      expect([later.paid, later.lastPaid]).toEqual([{ date: '2026-11-19', cents: 14600 }, '2026-12-02'])
      expect(unbudgeted(split).map((r) => r.key)).not.toContain('KLUIS')
      // Staat er maar één van de twee in het budget, dan blijft de reeks van het totaal zichtbaar.
      expect(unbudgeted(state([...txns, ...kluis], [item(9, 1, 'KLUIS', 146, 12, '2026-11')])).map((r) => r.key)).toContain('KLUIS')
      // Een jaarbedrag dat op "elke maand" staat: er is veel minder betaald dan waar het budget mee rekent.
      // De ene betaling die bij het bedrag past, wijst de maand aan. Wie elke maand ongeveer zoveel betaalt, krijgt niets te zien.
      const club = [pay('WEGENWACHT', '2026-01-07', 137), pay('WEGENWACHT', '2026-07-22', 60, 'BEA, Betaalpas')]
      const wrong = fixedLines(state([...txns, ...club, ...extra], [item(11, 1, 'WEGENWACHT', 137, 1, '2026-12'), item(12, 1, 'SPORTSCHOOL', 40, 1)])).get(1)!
      const yearly = wrong.find((l) => l.item?.id === 11)!.mismatch!
      expect([yearly.paid, yearly.expected, yearly.since, yearly.whole, yearly.yearly]).toEqual([19700, 164400, '2026-01-07', false, '2026-01'])
      expect(wrong.find((l) => l.item?.id === 12)!.mismatch).toBeUndefined()
      // Staat het al op eens per jaar, dan klopt het.
      expect(fixedLines(state([...txns, ...club], [item(11, 1, 'WEGENWACHT', 137, 12, '2026-01')])).get(1)!.find((l) => l.item?.id === 11)!.mismatch).toBeUndefined()
      // Hetzelfde bedrag in een andere categorie zegt niets over deze.
      expect(brief({ ...state([...txns, ...extra], [item(7, 2, 'SPORTSCHOOL', 40, 1)]) }, 1).map((row) => row[0])).toContain('SPORTSCHOOL')
    })
  })

  it('herkent wat er met een vast ritme binnenkomt, los van de vaste lasten', () => {
    const s = state(txns)
    expect(recurringIncome(s).map((r) => [r.key, r.every, r.cents, r.categoryId])).toEqual([['WERKGEVER', 1, 320000, 2], ['UITKERING', 3, 45000, 2]])
    expect(recurring(s).map((r) => r.key)).toEqual(['HYPOTHEEK', 'KRANT'])
    expect(detect(txns, UNTIL, true).map((r) => r.key)).toEqual(['WERKGEVER', 'UITKERING'])
  })

  it('haalt een reeks ook bij de inkomsten weg als die geen vast bedrag is', () => {
    const s = state(txns, [], [{ merchantKey: 'UITKERING', categoryId: 2, label: '' }])
    expect(recurringIncome(s).map((r) => r.key)).toEqual(['WERKGEVER'])
    expect(skippedRecurring(s).map((r) => r.key)).toEqual(['UITKERING'])
  })

  it('legt het budget naast wat er betaald wordt', () => {
    const items = [
      item(1, 1, 'HYPOTHEEK', 700, 1),   // na een prijswijziging nog steeds dezelfde reeks
      item(2, 1, 'MUZIEK', 11, 1),       // opgezegd: sinds mei niet meer afgeschreven
      item(3, 1, '', 3000, 0, '2027-07'), // zelf ingevuld, eenmalig
      item(4, 2, 'WERKGEVER', 3200, 1),
    ]
    const s = state(txns, items)
    const brief = (categoryId: number) => (fixedLines(s).get(categoryId) ?? [])
      .map((l) => [l.item?.id ?? null, l.stream?.key ?? null, l.stopped, l.lastPaid ?? null])
    expect(brief(1)).toEqual([[1, 'HYPOTHEEK', false, null], [2, null, true, '2026-05-05'], [3, null, false, null], [null, 'KRANT', false, null]])
    expect(brief(2)).toEqual([[4, 'WERKGEVER', false, null], [null, 'UITKERING', false, null]])
    expect([...budgetedStreams(s)].length).toBe(2)
  })

  it('koppelt een budgetbedrag niet aan een reeks met een ander ritme of een heel ander bedrag', () => {
    const s = state(txns, [item(1, 1, 'KRANT', 183, 1), item(2, 1, 'HYPOTHEEK', 300, 1)])
    expect((fixedLines(s).get(1) ?? []).filter((l) => l.item && l.stream)).toEqual([])
    expect((fixedLines(s).get(1) ?? []).filter((l) => !l.item).map((l) => l.stream!.key)).toEqual(['HYPOTHEEK', 'KRANT'])
  })

  it('houdt bij waarmee gestopt is en of er daarna toch weer is afgeschreven', () => {
    const stop = (id: number, merchantKey: string, stoppedAt: string) => ({ id, merchantKey, categoryId: 1, name: merchantKey, amount: 10, stoppedAt })
    const s = { ...state(txns), stopped: [stop(1, 'KRANT', '2026-10-01'), stop(2, 'HYPOTHEEK', '2026-12-01')] }
    // Waarmee gestopt is, hoeft niet meer in het budget.
    expect(unbudgeted(s).map((r) => r.key)).toEqual(['WERKGEVER', 'UITKERING'])
    const rows = (watched(s).get(1) ?? []).map((w) => [w.row.merchantKey, w.again?.date ?? null, w.stream?.key ?? null])
    // De krant schreef op 24 december nog af, na de dag van stoppen; de hypotheek voor het laatst op 27 november.
    expect(rows).toEqual([['KRANT', '2026-12-24', 'KRANT'], ['HYPOTHEEK', null, 'HYPOTHEEK']])
  })
})
