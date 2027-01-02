import { expect, test } from 'vitest'
import { yearLines } from './screens/YearChart'

test('de verwachting begint waar de echte stand ophoudt', () => {
  const lines = yearLines({ ahead: 0, start: 100, points: [
    { month: '2027-01', plan: 90, actual: 95, expected: null }, { month: '2027-02', plan: 80, actual: null, expected: 85 }, { month: '2027-03', plan: 70, actual: null, expected: 75 }] })
  expect(lines.plan).toEqual([100, 90, 80, 70])
  expect(lines.actual).toEqual([100, 95])
  expect(lines.expected).toEqual([95, 85, 75])
  expect(lines.from).toBe(1)
})

test('in januari is er nog geen echte maand, dan loopt de verwachting vanaf 1 januari', () => {
  const lines = yearLines({ ahead: 0, start: 100, points: [{ month: '2027-01', plan: 90, actual: null, expected: 92 }] })
  expect(lines.actual).toEqual([100])
  expect(lines.expected).toEqual([100, 92])
})
