import { describe, expect, it } from 'vitest'
import { deriveRules, describeRule, isFixed, itemDue, monthBudget, plan, planned, review, ruleMatches, siblingCategory, squash, tokens, yearBudget, type Category, type Item, type State, type Txn } from './store'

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
    notifications: [], readUpTo: 0, pushKey: '', busy: 0, toast: null, hidden: new Set(),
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
    settings: { warnAt: 80, notifyOver: true, notifyReview: true }, lastSync: null, bankLastSync: null, notifications: [], readUpTo: 0, pushKey: '', busy: 0, toast: null, hidden: new Set(),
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
})
