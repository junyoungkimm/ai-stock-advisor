// __tests__/lib/tickers.test.ts
import { getTickers } from '@/lib/tickers'

describe('getTickers', () => {
  it('returns an array', () => {
    expect(Array.isArray(getTickers())).toBe(true)
  })

  it('contains at least 100 tickers', () => {
    expect(getTickers().length).toBeGreaterThanOrEqual(100)
  })

  it('contains major S&P 500 stocks', () => {
    const t = getTickers()
    expect(t).toContain('AAPL')
    expect(t).toContain('MSFT')
    expect(t).toContain('NVDA')
    expect(t).toContain('JPM')
  })

  it('contains major NASDAQ 100 stocks', () => {
    const t = getTickers()
    expect(t).toContain('META')
    expect(t).toContain('AMZN')
    expect(t).toContain('GOOGL')
  })

  it('has no duplicate tickers', () => {
    const t = getTickers()
    expect(new Set(t).size).toBe(t.length)
  })

  it('is sorted alphabetically', () => {
    const t = getTickers()
    expect(t).toEqual([...t].sort())
  })

  it('returns a copy (mutation-safe)', () => {
    const t1 = getTickers()
    t1.push('FAKE')
    expect(getTickers()).not.toContain('FAKE')
  })
})
