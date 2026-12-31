import { describe, expect, it } from 'vitest'
import { parseEuro, parseSignedEuro, plainEuro } from './format'

describe('bedragen invullen', () => {
  it('een gewoon bedrag weigert een min-teken', () => {
    expect(parseEuro('-180')).toBeNull()
    expect(parseEuro('1.234,50')).toBe(1234.5)
  })
  it('een budgetbedrag mag negatief zijn', () => {
    expect(parseSignedEuro('-180')).toBe(-180)
    expect(parseSignedEuro('−1.234,50')).toBe(-1234.5)
    expect(parseSignedEuro(' 75 ')).toBe(75)
    expect(parseSignedEuro('-')).toBeNull()
  })
  it('een regelbedrag staat met een komma', () => {
    expect(plainEuro(999.99)).toBe('999,99')
    expect(plainEuro(1000)).toBe('1000')
  })
})
