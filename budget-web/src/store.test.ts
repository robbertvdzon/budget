import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { averages, deriveRules, describeRule, explain, fullMonths, holdings, isCard, isFixed, itemDue, monthBudget, plan, planCounts, planMove, planned, plannedOut, planView, postsPerMonth, review, ruleMatches, siblingCategory, span, squash, tokens, yearBudget, type Category, type Item, type Rule, type State, type Txn } from './store'

let next = 1
const txn = (detail: string, cents: number, key = 'BELASTINGDIENST'): Txn => ({
  n: next++, acc: 'a', date: '2026-11-01', ym: '2026-11', cents, key, name: 'Belastingdienst', detail, cp: 'Belastingdienst', desc: `Naam: Belastingdienst Omschrijving: ${detail}`, cat: null, src: 'S', rule: null,
})

describe('regels afleiden uit een deel van de betalingen', () => {
  const car = [txn('AB-123-C 01-11-2026 t/m 30-11-2026 MEER INFO WWW', -3400), txn('12-ABC-3 20-10-2026 t/m 19-11-2026 MEER INFO WWW', -5100), txn('AB-123-C 01-12-2026 t/m 31-12-2026 MEER INFO WWW', -3400)]
  const tax = [txn('ZVW 2026 MAAND NOVEMBER', -41000), txn('IB/PVV 2026 MAAND DECEMBER', -120000)]
  const refund = [txn('TERUGGAAF NR. IB/PVV 2025', 80000)]
  const all = [...car, ...tax, ...refund]

  it('gebruikt de richting als alleen dit deel geld oplevert', () => {
    expect(deriveRules(all, refund, 7)).toEqual([{ categoryId: 7, merchantKey: 'BELASTINGDIENST', contains: '', direction: 'BIJ', amountMin: null, amountMax: null }])
  })

  it('kiest herkenbare woorden (kentekens) en geen vulwoorden', () => {
    const rules = deriveRules(all, car, 3)!
    expect(rules.map((r) => r.contains).sort()).toEqual(['12-ABC-3', 'AB-123-C'])
    for (const t of all) expect(rules.some((r) => ruleMatches(r, t, new Set()))).toBe(car.includes(t))
  })

  it('vangt met één woord als dat alles dekt', () => {
    expect(deriveRules(all, tax, 5)!.map((r) => r.contains)).toEqual(['MAAND'])
  })

  it('geeft op als er geen onderscheidend woord is', () => {
    const same = [txn('Bestelling', -1000, 'SHOP'), txn('Bestelling', -2000, 'SHOP')]
    expect(deriveRules(same, [same[0]], 1)).toBeNull()
  })

  it('maakt een gewone regel als het deel alles is', () => {
    expect(deriveRules(car, car, 3)).toEqual([{ categoryId: 3, merchantKey: 'BELASTINGDIENST', contains: '', direction: '', amountMin: null, amountMax: null }])
  })
})

describe('tekst vergelijken', () => {
  it('negeert spaties en hoofdletters, want de bank breekt regels midden in een woord af', () => {
    const t = txn('MOTORRIJTUIGEN BELASTING', -100)
    expect(ruleMatches({ categoryId: 1, merchantKey: '', contains: 'motorrijtuigenbelasting', direction: '', amountMin: null, amountMax: null }, t, new Set())).toBe(true)
    expect(squash(' A b\tC ')).toBe('abc')
  })

  it('slaat datums en vulwoorden over', () => {
    expect(tokens(txn('01-11-2026 t/m MEER INFO Zorgpremie 12345', -1))).toEqual(['Zorgpremie'])
  })
})

describe('indelen: alleen wat de app niet herkent', () => {
  const category = (id: number, name: string, kind: Category['kind'], sys = ''): Category => ({ id, name, icon: '', color: '', kind, sort: id, budget: null, period: 'M', sys, description: '', nature: '' })
  const categories = [category(1, 'Boodschappen', 'EXPENSE'), category(2, 'Belastingen', 'EXPENSE'), category(3, 'Vervoer', 'EXPENSE'), category(9, 'Nog te beoordelen', 'EXPENSE', 'ONBEKEND')]
  let rev = 100
  const state = (txns: Txn[]): State => ({
    status: 'ready', error: '', user: '', demo: false, version: 1, rev: ++rev, txns,
    accounts: [{ id: 'a', iban: '', name: 'Rekening', label: '', included: true, balance: null, balanceAt: null }],
    categories, rules: [], items: [], mixed: new Set(), settings: { warnAt: 80, notifyOver: true, notifyReview: true }, lastSync: null, bankLastSync: null,
    notifications: [], readUpTo: 0, pushKey: '', busy: 0, toast: null, hidden: new Set(), notFixed: [], plans: [], stopped: [], cardStatements: [],
  })

  it('legt uit dat de afrekening van een ingelezen creditcardafschrift niet meetelt', () => {
    const settled: Txn = { ...txn('Afrekening', -18045, 'ICS CREDITCARD'), src: 'I' }
    const transfer: Txn = { ...txn('Naar spaarrekening', -5000, 'SPAARREKENING'), src: 'I' }
    const s = { ...state([settled, transfer]), cardStatements: [{ card: '9999', date: '2026-10-01', lines: 6 }] }
    expect(explain(s, settled)).toBe('Afrekening van de creditcard; de aankopen zelf zijn ingelezen')
    expect(explain(s, transfer)).toBe('Overboeking tussen eigen rekeningen')
    expect(isCard('cc-9999')).toBe(true)
    expect(isCard('a')).toBe(false)
  })
  const pay = (key: string, detail: string, cents: number, src: Txn['src'], cat: number | null): Txn => ({ ...txn(detail, cents, key), name: key, src, cat })

  it('zet herkende betalingen bij controleren en de rest bij indelen', () => {
    const s = state([
      pay('SUPER', 'Filiaal 12', -2500, 'S', 1), pay('SUPER', 'Filiaal 12', -1800, 'S', 1),
      pay('ZOMAAR', 'Bestelling 1', -4000, 'N', 9), pay('ZOMAAR', 'Bestelling 2', -900, 'N', 9),
      pay('IEMAND', 'Terugbetaling', 5000, 'N', null), pay('BAKKER', 'Brood', -350, 'R', 1),
    ])
    const data = review(s)
    expect([data.total, data.open, data.auto]).toEqual([6, 3, 2])
    expect(data.groups.map((g) => [g.key, g.txns.length, g.options.length])).toEqual([['ZOMAAR', 2, 0], ['IEMAND', 1, 0]])
    expect(data.checks.map((g) => [g.key, g.options.map((o) => o.categoryId)])).toEqual([['SUPER', [1]]])
  })

  it('maakt een regel op de naam als dat niets anders verplaatst', () => {
    const unknown = [pay('ZOMAAR', 'Bestelling 1', -4000, 'N', 9), pay('ZOMAAR', 'Bestelling 2', -900, 'N', 9)]
    expect(plan(state(unknown), 'ZOMAAR', unknown, 1)).toEqual({ items: [{ merchantKey: 'ZOMAAR', categoryId: 1 }], rules: [], how: 'merchant' })
    // Wat de app zelf al in dezelfde categorie zette, mag gewoon mee.
    const known = pay('ZOMAAR', 'Bestelling 3', -700, 'S', 1)
    expect(plan(state([...unknown, known]), 'ZOMAAR', unknown, 1).how).toBe('merchant')
  })

  it('laat met rust wat de app bij dezelfde tegenpartij anders heeft ingedeeld', () => {
    const tax = [pay('BELASTINGDIENST', 'IB/PVV 2026 MAAND NOVEMBER', -65200, 'S', 2), pay('BELASTINGDIENST', 'ZVW 2026 MAAND NOVEMBER', -35000, 'S', 2)]
    const car = [pay('BELASTINGDIENST', 'AB-123-C 01-11-2026 t/m 30-11-2026', -3400, 'N', 9), pay('BELASTINGDIENST', 'AB-123-C 01-12-2026 t/m 31-12-2026', -3400, 'N', 9)]
    const s = state([...tax, ...car])
    const result = plan(s, 'BELASTINGDIENST', car, 3)
    expect(result.how).toBe('rules')
    expect(result.rules.map((r) => r.contains)).toEqual(['AB-123-C'])
    expect(siblingCategory(s, 'BELASTINGDIENST')).toBe(2)
    // Zonder onderscheidend woord krijgen alleen deze betalingen een eigen keuze.
    const same = [pay('SHOP', 'Bestelling', -1000, 'N', 9), pay('SHOP', 'Bestelling', -2000, 'S', 1)]
    expect(plan(state(same), 'SHOP', [same[0]], 3)).toEqual({ items: [{ txns: [same[0].n], categoryId: 3 }], rules: [], how: 'manual' })
  })
})

describe('wat er in een categorie zit, en een tegenpartij verplaatsen', () => {
  const VERVOER = 3
  const BELASTING = 2
  const ZAKELIJK = 4
  let rev = 500
  const rule = (id: number, categoryId: number, merchantKey: string, extra: Partial<Rule> = {}): Rule => ({
    id, categoryId, merchantKey, contains: '', direction: '', amountMin: null, amountMax: null, createdBy: '', merchantOnly: !!merchantKey && Object.keys(extra).length === 0, account: '', ...extra,
  })
  const state = (txns: Txn[], rules: Rule[] = [], mixed: string[] = []): State => ({
    status: 'ready', error: '', user: '', demo: false, version: 1, rev: ++rev, txns,
    accounts: [
      { id: 'a', iban: '', name: 'Rekening', label: '', included: true, balance: null, balanceAt: null },
      { id: 'uit', iban: '', name: 'Telt niet mee', label: '', included: false, balance: null, balanceAt: null },
    ],
    categories: [], rules, items: [], mixed: new Set(mixed), settings: { warnAt: 80, notifyOver: true, notifyReview: true }, lastSync: null, bankLastSync: null,
    notifications: [], readUpTo: 0, pushKey: '', busy: 0, toast: null, hidden: new Set(), notFixed: [], plans: [], stopped: [], cardStatements: [],
  })
  const pay = (key: string, detail: string, cents: number, src: Txn['src'], cat: number | null, more: Partial<Txn> = {}): Txn => ({ ...txn(detail, cents, key), name: key, src, cat, ...more })

  it('zet de tegenpartijen van een categorie op een rij, het grootste bedrag eerst', () => {
    const s = state([
      pay('TANKSTATION', 'Tanken', -6000, 'S', VERVOER, { date: '2026-10-03' }), pay('TANKSTATION', 'Tanken', -7000, 'R', VERVOER, { date: '2026-11-20', rule: 1 }),
      pay('TANKSTATION', 'Tanken', -5000, 'R', VERVOER, { date: '2026-09-01', rule: 1 }),
      pay('GARAGE', 'Beurt', -45000, 'M', VERVOER), pay('GARAGE', 'Beurt', -9000, 'S', BELASTING),
      pay('TREIN', 'Kaartje', -99000, 'S', VERVOER, { acc: 'uit' }),
    ])
    const list = holdings(s, VERVOER)
    expect(list.map((h) => [h.name, h.txns.length, h.total, h.last, h.sources])).toEqual([
      ['GARAGE', 1, -45000, '2026-11-01', ['M']],
      ['TANKSTATION', 3, -18000, '2026-11-20', ['R', 'S']],
    ])
    expect(list[1].txns.map((t) => t.date)).toEqual(['2026-11-20', '2026-10-03', '2026-09-01'])
  })

  it('telt met een periode alleen de betalingen in die maanden, de duurste bovenaan', () => {
    const on = (date: string) => ({ date, ym: date.slice(0, 7) })
    const s = state([
      pay('HYPOTHEEK', 'Termijn', -120000, 'R', VERVOER, on('2026-02-01')), pay('HYPOTHEEK', 'Termijn', -120000, 'R', VERVOER, on('2026-03-01')),
      pay('GEMEENTE', 'Aanslag', -115000, 'S', VERVOER, on('2026-02-25')),
      pay('WINKEL', 'Retour', 4000, 'S', VERVOER, on('2026-02-10')),
      pay('SLOTENMAKER', 'Slot', -14500, 'M', VERVOER, on('2025-12-30')),
    ])
    expect(holdings(s, VERVOER, { from: '2026-02', to: '2026-02' }).map((h) => [h.name, h.txns.length, h.total]))
      .toEqual([['HYPOTHEEK', 1, -120000], ['GEMEENTE', 1, -115000], ['WINKEL', 1, 4000]])
    expect(holdings(s, VERVOER, { from: '2026-01', to: '2026-12' }).map((h) => [h.name, h.total]))
      .toEqual([['HYPOTHEEK', -240000], ['GEMEENTE', -115000], ['WINKEL', 4000]])
    // Zonder periode alles; bij inkomsten staat bovenaan wie het meeste betaalde.
    expect(holdings(s, VERVOER).map((h) => h.name)).toEqual(['HYPOTHEEK', 'GEMEENTE', 'SLOTENMAKER', 'WINKEL'])
    expect(holdings(s, VERVOER, undefined, true).map((h) => h.name)).toEqual(['WINKEL', 'SLOTENMAKER', 'GEMEENTE', 'HYPOTHEEK'])
  })

  it('verhuist de regel op de naam mee, en maakt er een als de app het zelf herkende', () => {
    const viaRule = [pay('TANKSTATION', 'Tanken', -6000, 'R', VERVOER, { rule: 1 }), pay('TANKSTATION', 'Tanken', -7000, 'R', VERVOER, { rule: 1 })]
    expect(planMove(state(viaRule, [rule(1, VERVOER, 'TANKSTATION')]), 'TANKSTATION', VERVOER, ZAKELIJK))
      .toEqual({ items: [], rules: [], moves: [{ id: 1, categoryId: ZAKELIJK }], lasting: true })
    const recognised = [pay('TANKSTATION', 'Tanken', -6000, 'S', VERVOER), pay('TANKSTATION', 'Tanken', -7000, 'S', VERVOER)]
    expect(planMove(state(recognised), 'TANKSTATION', VERVOER, ZAKELIJK))
      .toEqual({ items: [{ merchantKey: 'TANKSTATION', categoryId: ZAKELIJK }], rules: [], moves: [], lasting: true })
  })

  it('laat de rest van dezelfde tegenpartij staan', () => {
    // De wegenbelasting staat via een eigen regel bij Vervoer, één betaling via een losse keuze; de rest staat elders.
    const car = [pay('BELASTINGDIENST', 'AB-123-C 01-11-2026 t/m 30-11-2026', -3400, 'R', VERVOER, { rule: 7 }), pay('BELASTINGDIENST', 'AB-123-C 01-12-2026 t/m 31-12-2026', -3400, 'R', VERVOER, { rule: 7 })]
    const single = pay('BELASTINGDIENST', 'Naheffing parkeren', -6900, 'M', VERVOER)
    const tax = [pay('BELASTINGDIENST', 'IB/PVV 2026 MAAND NOVEMBER', -65200, 'S', BELASTING), pay('BELASTINGDIENST', 'TERUGGAAF IB/PVV 2025', 80000, 'S', 5)]
    const s = state([...car, single, ...tax], [rule(7, VERVOER, 'BELASTINGDIENST', { contains: 'AB-123-C' })])
    expect(planMove(s, 'BELASTINGDIENST', VERVOER, ZAKELIJK))
      .toEqual({ items: [{ txns: [single.n], categoryId: ZAKELIJK }], rules: [], moves: [{ id: 7, categoryId: ZAKELIJK }], lasting: true })
    // Wat de app zelf bij Belastingen zette, krijgt een preciezere regel: de teruggaaf mag niet mee.
    // De wegenbelasting en de losse keuze zitten al vast en staan een regel op de richting niet in de weg.
    const precise = planMove(s, 'BELASTINGDIENST', BELASTING, ZAKELIJK)
    expect([precise.items, precise.moves, precise.lasting]).toEqual([[], [], true])
    expect(precise.rules.map((r) => [r.merchantKey, r.contains, r.direction, r.categoryId])).toEqual([['BELASTINGDIENST', '', 'AF', ZAKELIJK]])
    // Zegt de richting niets, dan een woord dat alleen in deze betalingen voorkomt.
    const fine = pay('BELASTINGDIENST', 'Boete te late aangifte', -5000, 'S', 8)
    const byWord = planMove(state([...car, single, ...tax, fine], [rule(7, VERVOER, 'BELASTINGDIENST', { contains: 'AB-123-C' })]), 'BELASTINGDIENST', BELASTING, ZAKELIJK)
    expect(byWord.rules.map((r) => [r.contains, r.direction])).toEqual([['NOVEMBER', '']])
    // Is er geen onderscheidend woord, dan verhuizen alleen deze betalingen.
    const same = [pay('SHOP', 'Bestelling', -1000, 'S', VERVOER), pay('SHOP', 'Bestelling', -2000, 'S', BELASTING)]
    expect(planMove(state(same), 'SHOP', VERVOER, ZAKELIJK)).toEqual({ items: [{ txns: [same[0].n], categoryId: ZAKELIJK }], rules: [], moves: [], lasting: false })
  })

  it('maakt een uitzondering op een regel die ook voor anderen geldt', () => {
    const parking = [pay('GARAGE CENTRUM', 'Parkeren 2 uur', -700, 'R', VERVOER, { rule: 3 })]
    const general = rule(3, VERVOER, '', { contains: 'parkeren', direction: 'AF' })
    const p = planMove(state(parking, [general]), 'GARAGE CENTRUM', VERVOER, ZAKELIJK)
    expect(p.moves).toEqual([])
    expect(p.rules).toEqual([{ categoryId: ZAKELIJK, merchantKey: 'GARAGE CENTRUM', contains: 'parkeren', direction: 'AF', amountMin: null, amountMax: null, account: '' }])
    // Een regel voor een hele rekening wijkt voor de regel op de naam.
    const invoice = [pay('EEN KLANT', 'Factuur 12', 121000, 'R', 5, { rule: 4 })]
    expect(planMove(state(invoice, [rule(4, 5, '', { direction: 'BIJ', account: 'a' })]), 'EEN KLANT', 5, 6).items).toEqual([{ merchantKey: 'EEN KLANT', categoryId: 6 }])
  })

  it('verzet bij een wisselende tegenpartij alleen deze betalingen', () => {
    const tikkie = [pay('TIKKIE', 'Etentje', -2500, 'M', VERVOER), pay('TIKKIE', 'Benzine', -4000, 'S', VERVOER), pay('TIKKIE', 'Cadeau', -1500, 'M', 8)]
    expect(planMove(state(tikkie, [], ['TIKKIE']), 'TIKKIE', VERVOER, ZAKELIJK))
      .toEqual({ items: [{ txns: [tikkie[0].n, tikkie[1].n], categoryId: ZAKELIJK }], rules: [], moves: [], lasting: false })
  })
})

describe('een regel voor een hele rekening', () => {
  const on = (acc: string, cents: number): Txn => ({ ...txn('factuur 2026-014', cents, 'EEN KLANT'), acc })
  const rule = { categoryId: 5, merchantKey: '', contains: '', direction: 'BIJ' as const, amountMin: null, amountMax: null, account: 'zak' }

  it('past alleen op die rekening en in die richting', () => {
    expect([on('zak', 121000), on('zak', -5000), on('a', 121000)].map((t) => ruleMatches(rule, t, new Set()))).toEqual([true, false, false])
    // Zonder rekening blijft een regel op tegenpartij gewoon voor alle rekeningen gelden.
    expect(ruleMatches({ ...rule, account: '', merchantKey: 'EEN KLANT' }, on('a', 121000), new Set())).toBe(true)
  })

  it('is in gewone taal te lezen', () => {
    const s = {
      accounts: [{ id: 'zak', iban: '', name: 'Betaalrekening', label: 'Zakelijk', included: true, balance: null, balanceAt: null }], txns: [], rev: 900,
    } as unknown as State
    expect(describeRule(s, rule)).toBe('Alle bijschrijvingen op Zakelijk')
    expect(describeRule(s, { ...rule, direction: '' })).toBe('Alles op Zakelijk')
    expect(describeRule(s, { ...rule, contains: 'factuur' })).toBe('Tekst ‘factuur’, alleen bijschrijvingen, op Zakelijk')
  })
})

describe('posten in het budget', () => {
  const category = (id: number, budget: number | null, period: 'M' | 'Y'): Category => ({ id, name: `C${id}`, icon: '', color: '', kind: 'EXPENSE', sort: id, budget, period, sys: '', description: '', nature: '' })
  const item = (id: number, categoryId: number, amount: number, every: number, start: string): Item => ({ id, categoryId, name: `P${id}`, amount, every, start, merchantKey: '' })
  let rev = 500
  const state = (categories: Category[], items: Item[]): State => ({
    status: 'ready', error: '', user: '', demo: false, version: 1, rev: ++rev, txns: [], accounts: [], categories, rules: [], items, mixed: new Set(),
    settings: { warnAt: 80, notifyOver: true, notifyReview: true }, lastSync: null, bankLastSync: null, notifications: [], readUpTo: 0, pushKey: '', busy: 0, toast: null, hidden: new Set(), notFixed: [], plans: [], stopped: [], cardStatements: [],
  })

  it('weet in welke maanden een post valt', () => {
    expect(['2026-06', '2026-07', '2026-08', '2027-07'].map((ym) => itemDue({ every: 0, start: '2026-07' }, ym))).toEqual([false, true, false, false])
    expect(['2026-01', '2026-02', '2026-05', '2026-08', '2027-02'].map((ym) => itemDue({ every: 3, start: '2026-02' }, ym))).toEqual([false, true, true, true, true])
    expect(['2026-03', '2027-03', '2027-04'].map((ym) => itemDue({ every: 12, start: '2026-03' }, ym))).toEqual([true, true, false])
  })

  it('telt posten in hun maand bij het maandbedrag op', () => {
    const transport = category(1, 600, 'M')
    const holiday = category(2, null, 'M')
    const s = state([transport, holiday], [item(1, 1, 300, 3, '2026-01'), item(2, 2, 3000, 0, '2026-07'), item(3, 1, 58.5, 1, '2026-06')])
    expect(['2026-01', '2026-02', '2026-07'].map((ym) => monthBudget(s, transport, ym))).toEqual([90000, 60000, 95850])
    expect(['2026-06', '2026-07'].map((ym) => monthBudget(s, holiday, ym))).toEqual([0, 300000])
    expect(planned(s, holiday, '2026-07')).toBe(300000)
  })

  it('noemt een categorie vast als de terugkerende posten het grootste deel van het budget zijn', () => {
    const housing = category(1, 360, 'M')
    const transport = category(2, 600, 'M')
    const holiday = category(3, null, 'M')
    const items = [item(1, 1, 736, 1, '2026-01'), item(2, 1, 570, 3, '2026-02'), item(3, 2, 300, 3, '2026-01'), item(4, 3, 3000, 0, '2026-07')]
    const s = state([housing, transport, holiday], items)
    // Wonen: 926 per maand in posten tegenover 360 los. Vervoer: 100 tegenover 600. Een eenmalige vakantie is geen vaste last.
    expect([housing, transport, holiday].map((c) => isFixed(s, c))).toEqual([true, false, false])
    // Een eigen keuze gaat voor wat de app afleidt.
    expect(isFixed(s, { ...housing, nature: 'V' })).toBe(false)
    expect(isFixed(s, { ...transport, nature: 'F' })).toBe(true)
  })

  it('rekent bij een jaarbudget de posten bij het jaar en spreidt de rest over de maanden', () => {
    const trips = category(3, 1200, 'Y')
    const s = state([trips], [item(1, 3, 2000, 0, '2026-07'), item(2, 3, 500, 0, '2027-02')])
    expect([yearBudget(s, trips, '2026'), yearBudget(s, trips, '2027'), monthBudget(s, trips, '2026-07')]).toEqual([320000, 170000, 0])
    expect([planned(s, trips, '2026-06'), planned(s, trips, '2026-07')]).toEqual([10000, 210000])
  })

  it('rekent een bezuinigingsplan door zonder het budget te veranderen', () => {
    const subscriptions = category(1, 48, 'M')
    const groceries = category(2, 700, 'M')
    const items = [item(1, 1, 38, 1, '2026-01'), item(2, 1, 34, 1, '2026-01'), item(3, 1, 183, 3, '2026-02')]
    const s = state([subscriptions, groceries], items)
    const year = Array.from({ length: 12 }, (_, i) => `2026-${String(i + 1).padStart(2, '0')}`)
    // Stoppen met het eerste bedrag, het tweede verlagen, en op boodschappen 50 euro minder.
    const saving = { id: 7, name: 'Voorzichtig', items: [{ itemId: 1, amount: 0 }, { itemId: 2, amount: 25 }], categories: [{ categoryId: 2, budget: 650, period: 'M' as const }] }
    const view = planView(s, saving)
    expect(planned(view, view.categories[0], '2026-01')).toBe(4800 + 2500)
    expect(planned(view, view.categories[0], '2026-02')).toBe(4800 + 2500 + 18300)
    expect(planned(view, view.categories[1], '2026-01')).toBe(65000)
    expect(plannedOut(s, year) - plannedOut(view, year)).toBe((3800 + 900 + 5000) * 12)
    expect(postsPerMonth(view, 1)).toBe(2500 + 6100)
    // Het budget zelf is niet veranderd, en een tweede plan loopt er niet doorheen.
    expect(planned(s, subscriptions, '2026-01')).toBe(4800 + 3800 + 3400)
    const other = planView(s, { id: 8, name: 'Stevig', items: [{ itemId: 3, amount: 0 }], categories: [{ categoryId: 1, budget: 0, period: 'M' as const }] })
    expect(planned(other, other.categories[0], '2026-02')).toBe(3800 + 3400)
    expect(planned(view, view.categories[0], '2026-02')).toBe(4800 + 2500 + 18300)
    expect(planView(s, saving)).toBe(view)
    // Een bedrag dat inmiddels uit het budget is, telt niet meer mee in wat het plan verandert.
    expect(planCounts(s, { ...saving, items: [...saving.items, { itemId: 99, amount: 0 }] })).toEqual({ stopped: 1, lowered: 1, categories: 1 })
    // Net zo min als wat er in het budget inmiddels net zo staat als in het plan.
    const same = { ...saving, items: [{ itemId: 3, amount: 183 }], categories: [{ categoryId: 1, budget: 48, period: 'M' as const }] }
    expect(planCounts(s, same)).toEqual({ stopped: 0, lowered: 0, categories: 0 })
  })
})

describe('twaalf maanden van een categorie', () => {
  // De gegevens beginnen op 21 november 2025; "vandaag" is 16 december 2026.
  beforeAll(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 11, 16))
  })
  afterAll(() => {
    vi.useRealTimers()
  })
  const WONEN = 1
  const at = (date: string, cents: number, cat = WONEN): Txn => ({ ...txn('Termijn', cents, 'VERHUURDER'), date, ym: date.slice(0, 7), cat })
  const state = (txns: Txn[]): State => ({
    status: 'ready', error: '', user: '', demo: false, version: 1, rev: 9000 + next, txns,
    accounts: [{ id: 'a', iban: '', name: 'Rekening', label: '', included: true, balance: null, balanceAt: null }],
    categories: [], rules: [], items: [], mixed: new Set(), settings: { warnAt: 80, notifyOver: true, notifyReview: true }, lastSync: null, bankLastSync: null,
    notifications: [], readUpTo: 0, pushKey: '', busy: 0, toast: null, hidden: new Set(), notFixed: [], plans: [], stopped: [], cardStatements: [],
  })
  const s = state([
    at('2025-11-21', -5000), at('2025-12-05', -9900), at('2026-01-10', -30000), at('2026-06-10', -3000), at('2026-06-20', 500),
    at('2026-11-10', -11000), at('2026-12-02', -700), at('2026-03-03', -1200, 2),
  ])

  it('zet de maanden op een rij en telt alles in het venster op', () => {
    const view = span(s, WONEN, '2026-12')
    expect(view.months.map((m) => m.ym)).toEqual(['2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06', '2026-07', '2026-08', '2026-09', '2026-10', '2026-11', '2026-12'])
    expect(view.months.filter((m) => m.net !== 0)).toEqual([{ ym: '2026-01', net: 30000 }, { ym: '2026-06', net: 2500 }, { ym: '2026-11', net: 11000 }, { ym: '2026-12', net: 700 }])
    expect(view.total).toBe(44200)
  })

  it('rekent het gemiddelde over volle maanden: niet de lopende en niet de eerste, halve maand', () => {
    const view = span(s, WONEN, '2026-12')
    expect(view.counted).toEqual(['2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06', '2026-07', '2026-08', '2026-09', '2026-10', '2026-11'])
    expect(view.average).toBe(43500 / 11)
    // Het budgetvoorstel gaat uit van hetzelfde gemiddelde als de stippellijn op de pagina.
    expect(averages(s)).toMatchObject({ months: 11, from: '2026-01', to: '2026-11' })
    expect(averages(s).byCat.get(WONEN)).toBe(view.average)
    // Een venster dat verder teruggaat: daar blijft alleen december 2025 over als volle maand.
    expect(fullMonths(s, '2025-12')).toEqual(['2025-12'])
    expect(span(s, WONEN, '2025-12')).toMatchObject({ total: 14900, average: 9900 })
  })

  it('heeft zonder volle maand geen gemiddelde', () => {
    const fresh = state([at('2026-12-02', -700)])
    expect(span(fresh, WONEN, '2026-12')).toMatchObject({ total: 700, average: 0, counted: [] })
    expect(averages(fresh).months).toBe(0)
  })
})
