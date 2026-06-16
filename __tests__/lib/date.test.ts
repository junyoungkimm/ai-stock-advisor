// __tests__/lib/date.test.ts
import { getNYDate, isMarketOpen, getMarketStatus } from '@/lib/date'

describe('getNYDate', () => {
  it('returns YYYY-MM-DD format with correct date value', () => {
    // 2026-06-16T15:00:00Z = 2026-06-16T11:00:00 EDT
    const result = getNYDate(new Date('2026-06-16T15:00:00Z'))
    expect(result).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    expect(result).toBe('2026-06-16')
  })

  it('converts UTC to New York (EDT = UTC-4): 2am UTC = prev day 10pm NY', () => {
    // 2026-06-16T02:00:00Z = 2026-06-15T22:00:00 EDT
    const result = getNYDate(new Date('2026-06-16T02:00:00Z'))
    expect(result).toBe('2026-06-15')
  })
})

describe('isMarketOpen', () => {
  it('returns false on Saturday', () => {
    // 2026-06-20 is Saturday, 2pm UTC = 10am EDT
    expect(isMarketOpen(new Date('2026-06-20T14:00:00Z'))).toBe(false)
  })

  it('returns false on Sunday', () => {
    expect(isMarketOpen(new Date('2026-06-21T14:00:00Z'))).toBe(false)
  })

  it('returns false on NYSE holiday 2026-01-01 (New Year)', () => {
    // 2026-01-01T15:00:00Z = 2026-01-01T10:00:00 EST (UTC-5)
    expect(isMarketOpen(new Date('2026-01-01T15:00:00Z'))).toBe(false)
  })

  it('returns false on Juneteenth 2026-06-19', () => {
    // 2026-06-19T14:00:00Z = 2026-06-19T10:00:00 EDT
    expect(isMarketOpen(new Date('2026-06-19T14:00:00Z'))).toBe(false)
  })

  it('returns false on Juneteenth observed 2027-06-18 (Sat→Fri)', () => {
    // 2027-06-18T14:00:00Z = 2027-06-18T10:00:00 EDT
    expect(isMarketOpen(new Date('2027-06-18T14:00:00Z'))).toBe(false)
  })

  it('returns false after 1pm on Black Friday 2026-11-27 (early close)', () => {
    // 2026-11-27T18:00:00Z = 2026-11-27T13:00:00 EST (UTC-5)
    expect(isMarketOpen(new Date('2026-11-27T18:00:00Z'))).toBe(false)
  })

  it('returns true at 12:59pm on Black Friday 2026-11-27 (still open)', () => {
    // 2026-11-27T17:59:00Z = 2026-11-27T12:59:00 EST
    expect(isMarketOpen(new Date('2026-11-27T17:59:00Z'))).toBe(true)
  })

  it('returns false at 9:29am NY time (before open)', () => {
    // 2026-06-16 Tuesday. 9:29am EDT = 13:29 UTC
    expect(isMarketOpen(new Date('2026-06-16T13:29:00Z'))).toBe(false)
  })

  it('returns true at exactly 9:30am NY time (open boundary)', () => {
    // 2026-06-16 Tuesday. 9:30am EDT = 13:30 UTC
    expect(isMarketOpen(new Date('2026-06-16T13:30:00Z'))).toBe(true)
  })

  it('returns true at 3:59pm NY time (last minute open)', () => {
    // 2026-06-16 Tuesday. 3:59pm EDT = 19:59 UTC
    expect(isMarketOpen(new Date('2026-06-16T19:59:00Z'))).toBe(true)
  })

  it('returns false at 4:00pm NY time (market closed)', () => {
    // 2026-06-16 Tuesday. 4:00pm EDT = 20:00 UTC
    expect(isMarketOpen(new Date('2026-06-16T20:00:00Z'))).toBe(false)
  })
})

describe('getMarketStatus', () => {
  it('returns isOpen=true and "장 중" during trading hours', () => {
    const result = getMarketStatus(new Date('2026-06-16T14:00:00Z'))
    expect(result.isOpen).toBe(true)
    expect(result.label).toBe('장 중')
  })

  it('returns isOpen=false and "장 마감" on weekend', () => {
    const result = getMarketStatus(new Date('2026-06-20T14:00:00Z'))
    expect(result.isOpen).toBe(false)
    expect(result.label).toBe('장 마감')
  })
})
