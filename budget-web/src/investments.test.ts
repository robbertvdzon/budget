import { expect, test } from 'vitest'
import { investmentPoints, latestRun, missingQuarters, type Report } from './investments'

const report = (year: number, quarter: number, begin: number, flow: number, result: number): Report =>
  ({ year, quarter, begin, flow, result, end: begin + flow + result, percent: 0, costs: 0, funds: [] })

test('waarde en inleg lopen over de kwartalen door, ook over de jaargrens', () => {
  const run = [report(2025, 4, 1000, 100, 50), report(2026, 1, 1150, -200, -30)]
  expect(latestRun(run)).toEqual(run)
  expect(missingQuarters(run)).toEqual([])
  expect(investmentPoints(run)).toEqual([
    { label: 'Begin 4e kwartaal 2025', value: 1000, paid: 1000 },
    { label: 'Eind 4e kwartaal 2025', value: 1150, paid: 1100 },
    { label: 'Eind 1e kwartaal 2026', value: 920, paid: 900 },
  ])
})

test('bij een ontbrekend rapport telt alleen de reeks erna', () => {
  const reports = [report(2025, 2, 1, 0, 0), report(2025, 4, 1, 0, 0), report(2026, 1, 1, 0, 0)]
  expect(missingQuarters(reports)).toEqual(['3e kwartaal 2025'])
  expect(latestRun(reports)).toEqual(reports.slice(1))
  expect(latestRun([])).toEqual([])
  expect(investmentPoints([])).toEqual([])
})
