import { describe, expect, it } from 'vitest'
import { grandTotal, groupPlaces, type Kind, type Place } from './places'

const item = (kind: Kind, balance: number | null, name: string = kind) => ({
  place: { id: 0, accountId: null, name, kind, balance, balanceOn: null, rate: null, rateLimit: null, rateUntil: null, rateAfter: null, reportAccount: null } as Place,
})

describe('waar het geld staat', () => {
  it('verdeelt over de groepen en telt per groep op', () => {
    const groups = groupPlaces([item('PENSION', 300), item('PAY', 100.1), item('OUT', 999), item('INVEST', 200), item('PAY', 0.2), item('RESERVE', 50)])
    expect(groups.map((g) => [g.title, g.total])).toEqual([['Betaalrekeningen', 100.3], ['Spaargeld', 50], ['Beleggingen', 200], ['Telt niet mee', 999], ['Pensioen', 300]])
    expect(grandTotal(groups)).toBe(350.3)
  })
  it('zet de rekeningen in een groep op naam', () => {
    const names = ['Revolut (Robbert)', 'ABN AMRO (zakelijk)', 'Revolut (dagelijks)', 'ABN AMRO (voorheen)', 'ABN AMRO (vaste lasten)']
    expect(groupPlaces(names.map((n) => item('PAY', 1, n)))[0]!.items.map((x) => x.place.name))
      .toEqual(['ABN AMRO (vaste lasten)', 'ABN AMRO (voorheen)', 'ABN AMRO (zakelijk)', 'Revolut (dagelijks)', 'Revolut (Robbert)'])
  })
  it('laat lege groepen weg en telt een onbekende stand als nul', () => {
    const groups = groupPlaces([item('PAY', null), item('PAY', 10)])
    expect(groups.map((g) => g.title)).toEqual(['Betaalrekeningen'])
    expect(groups[0]!.total).toBe(10)
  })
})
