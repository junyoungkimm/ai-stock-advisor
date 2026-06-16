// __tests__/lib/market.test.ts

// Mock side-effectful modules so pure-function tests don't need real credentials or network
jest.mock('@/lib/redis', () => ({
  __esModule: true,
  default: {
    get: jest.fn().mockResolvedValue(null),
    set: jest.fn().mockResolvedValue('OK'),
  },
}))

jest.mock('yahoo-finance2', () => ({
  __esModule: true,
  default: jest.fn().mockImplementation(() => ({
    quote: jest.fn().mockResolvedValue({}),
  })),
}))

import { getVixLabel, buildVixInstruction, getNextEvent } from '@/lib/market'
import { getNYDate } from '@/lib/date'

describe('getVixLabel', () => {
  it('returns 안정 for VIX < 20', () => {
    expect(getVixLabel(15)).toBe('안정')
    expect(getVixLabel(19.9)).toBe('안정')
  })

  it('returns 주의 for 20 ≤ VIX < 30', () => {
    expect(getVixLabel(20)).toBe('주의')
    expect(getVixLabel(29.9)).toBe('주의')
  })

  it('returns 위험 for 30 ≤ VIX < 40', () => {
    expect(getVixLabel(30)).toBe('위험')
    expect(getVixLabel(39.9)).toBe('위험')
  })

  it('returns 극단적 공포 for VIX ≥ 40', () => {
    expect(getVixLabel(40)).toBe('극단적 공포')
    expect(getVixLabel(80)).toBe('극단적 공포')
  })
})

describe('buildVixInstruction', () => {
  it('mentions 성장주 for VIX < 20', () => {
    expect(buildVixInstruction(15)).toContain('성장주')
  })

  it('mentions 리스크 관리 for 20 ≤ VIX < 30', () => {
    expect(buildVixInstruction(25)).toContain('리스크 관리')
  })

  it('mentions 방어주 for 30 ≤ VIX < 40', () => {
    expect(buildVixInstruction(35)).toContain('방어주')
  })

  it('mentions $100B for VIX ≥ 40', () => {
    expect(buildVixInstruction(45)).toContain('$100B')
  })
})

describe('getNextEvent', () => {
  it('returns null for empty array', () => {
    expect(getNextEvent([])).toBeNull()
  })

  it('returns null when all dates are in the past', () => {
    expect(getNextEvent(['2020-01-01', '2021-06-15'])).toBeNull()
  })

  it('returns the nearest future date with correct daysUntil', () => {
    const tomorrow = new Date()
    tomorrow.setDate(tomorrow.getDate() + 1)
    const tomorrowStr = getNYDate(tomorrow)

    const nextWeek = new Date()
    nextWeek.setDate(nextWeek.getDate() + 7)
    const nextWeekStr = getNYDate(nextWeek)

    const result = getNextEvent([nextWeekStr, tomorrowStr])
    expect(result?.date).toBe(tomorrowStr)
    expect(result?.daysUntil).toBe(1)
  })
})
