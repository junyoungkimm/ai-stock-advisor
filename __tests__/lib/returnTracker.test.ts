jest.mock('yahoo-finance2', () => ({
  __esModule: true,
  default: jest.fn(),
}))

jest.mock('@/lib/redis', () => ({
  __esModule: true,
  default: {
    mget: jest.fn(),
    set: jest.fn().mockResolvedValue('OK'),
  },
}))

import YahooFinance from 'yahoo-finance2'
import redis from '@/lib/redis'
import { fetchHistoryForTicker, updateHistoryReturns } from '@/lib/returnTracker'
import type { HistoryEntry } from '@/lib/recommend'

// 거래일 배열 생성 헬퍼 — index i의 close = baseClose + i
function makeRows(count: number, baseClose = 100) {
  return Array.from({ length: count }, (_, i) => ({
    date: new Date('2026-01-01'),
    close: baseClose + i,
    open: baseClose,
    high: baseClose + 2,
    low: baseClose - 1,
    volume: 1_000_000,
  }))
}

function makeEntry(overrides: Partial<HistoryEntry> = {}): HistoryEntry {
  return {
    ticker: 'AAPL',
    price: 100,
    confidence: 8,
    action: 'BUY',
    reason: 'test reason',
    ...overrides,
  }
}

describe('fetchHistoryForTicker', () => {
  let mockHistorical: jest.Mock

  beforeEach(() => {
    jest.clearAllMocks()
    mockHistorical = jest.fn()
    ;(YahooFinance as jest.MockedClass<typeof YahooFinance>).mockImplementation(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      () => ({ historical: mockHistorical } as any)
    )
  })

  it('returns close7d/30d/90d when array has 91+ rows', async () => {
    mockHistorical.mockResolvedValue(makeRows(100, 100))
    const result = await fetchHistoryForTicker('AAPL', '2026-01-01')
    expect(result.close7d).toBe(107)   // index 7, 100 + 7
    expect(result.close30d).toBe(130)  // index 30, 100 + 30
    expect(result.close90d).toBe(190)  // index 90, 100 + 90
  })

  it('returns null for periods beyond array length', async () => {
    mockHistorical.mockResolvedValue(makeRows(10, 100))
    const result = await fetchHistoryForTicker('AAPL', '2026-01-01')
    expect(result.close7d).toBe(107)   // index 7 exists (10 rows)
    expect(result.close30d).toBeNull() // index 30 missing
    expect(result.close90d).toBeNull() // index 90 missing
  })

  it('returns all null for empty array', async () => {
    mockHistorical.mockResolvedValue([])
    const result = await fetchHistoryForTicker('AAPL', '2026-01-01')
    expect(result.close7d).toBeNull()
    expect(result.close30d).toBeNull()
    expect(result.close90d).toBeNull()
  })

  it('throws when yf.historical throws', async () => {
    mockHistorical.mockRejectedValue(new Error('network error'))
    await expect(fetchHistoryForTicker('AAPL', '2026-01-01')).rejects.toThrow('network error')
  })

  it('calls yf.historical with period1=fromDate and period2=fromDate+135days', async () => {
    mockHistorical.mockResolvedValue([])
    await fetchHistoryForTicker('AAPL', '2026-01-01')
    expect(mockHistorical).toHaveBeenCalledWith('AAPL', {
      period1: '2026-01-01',
      period2: '2026-05-16', // 2026-01-01 + 135 days
      interval: '1d',
    })
  })
})

describe('updateHistoryReturns', () => {
  let mockHistorical: jest.Mock

  beforeEach(() => {
    jest.clearAllMocks()
    mockHistorical = jest.fn().mockResolvedValue(makeRows(100, 100))
    ;(YahooFinance as jest.MockedClass<typeof YahooFinance>).mockImplementation(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      () => ({ historical: mockHistorical } as any)
    )
  })

  function makeMgetResult(indexToEntries: Record<number, HistoryEntry[]>): (HistoryEntry[] | null)[] {
    const result: (HistoryEntry[] | null)[] = new Array(200).fill(null)
    for (const [idx, entries] of Object.entries(indexToEntries)) {
      result[Number(idx)] = entries
    }
    return result
  }

  it('skips entry where returnPct7d already set', async () => {
    // index 25 = 25 days ago, elapsed >= 21 → needs7d
    // but returnPct7d already filled → should skip yf call
    ;(redis.mget as jest.Mock).mockResolvedValue(
      makeMgetResult({ 25: [makeEntry({ returnPct7d: 5.0 })] })
    )
    await updateHistoryReturns()
    expect(mockHistorical).not.toHaveBeenCalled()
  })

  it('skips entry where elapsed time has not reached any threshold', async () => {
    // index 5 = 5 days ago, below all thresholds (21/35/100)
    ;(redis.mget as jest.Mock).mockResolvedValue(
      makeMgetResult({ 5: [makeEntry()] })
    )
    await updateHistoryReturns()
    expect(mockHistorical).not.toHaveBeenCalled()
    expect(redis.set).not.toHaveBeenCalled()
  })

  it('updates returnPct7d for entry 25 days old', async () => {
    // index 25 = 25 days ago, elapsed >= 21 → needs7d
    ;(redis.mget as jest.Mock).mockResolvedValue(
      makeMgetResult({ 25: [makeEntry({ price: 100 })] })
    )
    await updateHistoryReturns()
    expect(mockHistorical).toHaveBeenCalledTimes(1)
    expect(redis.set).toHaveBeenCalledTimes(1)
    const saved: HistoryEntry[] = (redis.set as jest.Mock).mock.calls[0][1]
    // close at index 7 = 100 + 7 = 107, returnPct = (107-100)/100*100 = 7
    expect(saved[0].returnPct7d).toBeCloseTo(7)
    expect(saved[0].returnPct30d).toBeUndefined() // 25 < 35, not yet
  })

  it('skips individual ticker on yf error, continues other tickers', async () => {
    ;(redis.mget as jest.Mock).mockResolvedValue(
      makeMgetResult({
        25: [
          makeEntry({ ticker: 'FAIL', price: 100 }),
          makeEntry({ ticker: 'OK', price: 100 }),
        ],
      })
    )
    mockHistorical
      .mockRejectedValueOnce(new Error('rate limit'))
      .mockResolvedValueOnce(makeRows(100, 100))

    await expect(updateHistoryReturns()).resolves.not.toThrow()
    expect(redis.set).toHaveBeenCalledTimes(1)
    const saved: HistoryEntry[] = (redis.set as jest.Mock).mock.calls[0][1]
    expect(saved.find(e => e.ticker === 'FAIL')?.returnPct7d).toBeUndefined()
    expect(saved.find(e => e.ticker === 'OK')?.returnPct7d).toBeCloseTo(7)
  })

  it('stores null sentinel when yf returns fewer rows than needed and commit threshold passed', async () => {
    // entry 30 days old (>= commit threshold 28), yf returns only 5 rows (< 8 needed for close7d)
    ;(redis.mget as jest.Mock).mockResolvedValue(
      makeMgetResult({ 30: [makeEntry({ price: 100 })] })
    )
    mockHistorical.mockResolvedValue(makeRows(5, 100)) // only 5 rows

    await updateHistoryReturns()

    expect(redis.set).toHaveBeenCalledTimes(1)
    const saved: HistoryEntry[] = (redis.set as jest.Mock).mock.calls[0][1]
    // returnPct7d should be null (sentinel), not undefined — commit threshold passed
    expect(saved[0].returnPct7d).toBeNull()
  })

  it('does not store null sentinel before commit threshold', async () => {
    // entry 25 days old (< commit threshold 28), yf returns only 5 rows
    ;(redis.mget as jest.Mock).mockResolvedValue(
      makeMgetResult({ 25: [makeEntry({ price: 100 })] })
    )
    mockHistorical.mockResolvedValue(makeRows(5, 100)) // only 5 rows

    await updateHistoryReturns()

    expect(redis.set).toHaveBeenCalledTimes(1)
    const saved: HistoryEntry[] = (redis.set as jest.Mock).mock.calls[0][1]
    // returnPct7d should remain undefined — not yet at commit threshold, will retry next run
    expect(saved[0].returnPct7d).toBeUndefined()
  })
})
