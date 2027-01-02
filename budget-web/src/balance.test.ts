import { expect, test } from 'vitest'
import { axisTicks } from './screens/BalanceChart'

test('de as loopt in ronde stappen langs alle standen, met nul erbij', () => {
  expect(axisTicks(34276, 44279)).toEqual([0, 10000, 20000, 30000, 40000, 50000])
  const below = axisTicks(-3200, 15000)
  expect(below[0]).toBeLessThanOrEqual(-3200)
  expect(below).toContain(0)
  expect(below.at(-1)).toBeGreaterThanOrEqual(15000)
  expect(axisTicks(0, 0).length).toBeGreaterThan(1)
})
