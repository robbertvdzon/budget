import { describe, expect, it } from 'vitest'
import { deriveRules, ruleMatches, squash, tokens, type Txn } from './store'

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
