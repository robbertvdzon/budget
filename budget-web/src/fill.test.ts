import { describe, expect, it } from 'vitest'
import { isMonthly, pattern, shape, timesPerYear, uniform } from './fill'

const MONTHS = Array.from({ length: 12 }, (_, i) => `2026-${String(i + 1).padStart(2, '0')}`)
const euros = (list: number[]) => list.map((v) => Math.round(v * 100))
/** Met gewone spaties, zodat de verwachte teksten leesbaar blijven. */
const text = (list: number[]) => {
  const p = pattern(euros(list), MONTHS)
  return { ...p, text: p.text.replace(/\u00a0/g, ' ') }
}

describe('wat de betalingen van een post doen', () => {
  it('ziet een vast bedrag, ook per kwartaal', () => {
    expect(text(Array(12).fill(34.4))).toMatchObject({ tone: 'ok', text: 'Steeds € 34,40' })
    expect(text([183, 0, 0, 183, 0, 0, 183, 0, 0, 183, 0, 0]).text).toBe('Steeds € 183 per keer')
  })
  it('ziet een prijsverhoging en vanaf wanneer', () => {
    const p = text([112, 112, 112, 112, 112, 112, 117.6, 117.6, 117.6, 117.6, 117.6, 117.6])
    expect(p).toMatchObject({ tone: 'warn', text: 'Duurder sinds jul · € 112 → € 117,60', from: 6 })
    expect(text([20, 20, 20, 20, 15, 15, 15, 15, 15, 15, 15, 15]).text).toBe('Goedkoper sinds mei · € 20 → € 15')
  })
  it('ziet één afwijkende maand', () => {
    const p = text([16, 16, 16, 16, 16, 16, 16, 16, 16, 16, 16, 459])
    expect(p).toMatchObject({ text: 'Eén keer € 459 in dec, verder € 16', odd: 11 })
  })
  it('noemt de rest wisselend, en zegt het als er niets is betaald', () => {
    expect(text([40, 95, 20, 60, 140, 55, 70, 30, 85, 120, 45, 35])).toMatchObject({ tone: '', text: 'Wisselt · € 20 tot € 140' })
    expect(text(Array(12).fill(0)).text).toBe('Geen betalingen')
    expect(text([0, 0, 0, 0, 0, 0, 0, 0.01, 3.49, 3.49, 3.49, 3.49]).text).toBe('Steeds € 3,49 per keer')
  })
})

describe('een bedrag over de maanden van een budget', () => {
  it('volgt het ritme van de post', () => {
    expect(shape(100, { type: 'R', every: 3, month: 1 })).toEqual([0, 100, 0, 0, 100, 0, 0, 100, 0, 0, 100, 0])
    expect(shape(100, { type: 'E', every: 1, month: 4 }).filter(Boolean)).toEqual([100])
    expect(timesPerYear({ type: 'R', every: 6, month: 0 })).toBe(2)
  })
  it('herkent of een budgetregel dat ritme volgt', () => {
    const r = { type: 'R' as const, every: 3, month: 0 }
    expect(uniform(shape(18300, r), r)).toBe(18300)
    expect(uniform([18300, 0, 0, 20000, 0, 0, 18300, 0, 0, 18300, 0, 0], r)).toBeNull()
    expect(uniform(Array(12).fill(0), r)).toBe(0)
  })
  it('verdeelt zoveel keer per jaar gelijk over de maanden, vanaf de startmaand', () => {
    const kapper = { type: 'R' as const, every: 0, month: 0, times: 10 }
    expect(timesPerYear(kapper)).toBe(10)
    expect(isMonthly(kapper)).toBe(false)
    expect(shape(4700, kapper)).toEqual(Array(12).fill(3917))
    expect(uniform(shape(4700, kapper), kapper)).toBe(4700)
    const fromApril = { ...kapper, month: 3 }
    expect(shape(4700, fromApril)).toEqual([0, 0, 0, ...Array(9).fill(3917)])
    expect(uniform(shape(4700, fromApril), fromApril)).toBe(4700)
    expect(uniform([3917, 0, ...Array(10).fill(3917)], kapper)).toBeNull()
    const nine = { ...kapper, times: 9 }
    expect(uniform(shape(4750, nine), nine)).toBe(4750)
    expect(uniform(shape(4683, nine), nine)).toBe(4683)
  })
})
