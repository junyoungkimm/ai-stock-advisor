jest.mock('@/lib/redis', () => ({
  __esModule: true,
  default: { get: jest.fn().mockResolvedValue(null), set: jest.fn().mockResolvedValue('OK') },
}))

jest.mock('@/lib/tickers', () => ({
  getTickers: jest.fn().mockReturnValue(['TEST']),
}))

jest.mock('yahoo-finance2', () => ({
  __esModule: true,
  default: jest.fn().mockImplementation(() => ({
    quote: jest.fn(),
  })),
}))

import YahooFinance from 'yahoo-finance2'
import { runBatchFilter } from '@/lib/filter'

function makeQuote(overrides: Record<string, unknown> = {}) {
  return {
    symbol: 'TEST',
    shortName: 'Test Corp',
    regularMarketPrice: 100,
    marketCap: 10_000_000_000, // 10B
    regularMarketVolume: 6_000_000,
    averageDailyVolume3Month: 2_000_000, // volumeRatio = 3.0
    fiftyTwoWeekLow: 80, // price 100 is +25% above low
    ...overrides,
  }
}

describe('runBatchFilter', () => {
  beforeEach(() => {
    jest.clearAllMocks()
  })

  function setupMockQuote(quotes: unknown[]) {
    const mockYfConstructor = YahooFinance as jest.MockedClass<typeof YahooFinance>
    const mockInstance = {
      quote: jest.fn().mockResolvedValue(quotes),
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    mockYfConstructor.mockImplementation(() => mockInstance as any)
  }

  it('returns empty array when no tickers pass filters', async () => {
    setupMockQuote([
      makeQuote({ marketCap: 1_000_000_000 }), // fails marketCap filter
    ])
    const result = await runBatchFilter()
    expect(result).toEqual([])
  })

  it('keeps tickers passing all 3 filters', async () => {
    setupMockQuote([makeQuote()])
    const result = await runBatchFilter()
    expect(result.length).toBeGreaterThan(0)
    expect(result[0].ticker).toBe('TEST')
  })

  it('rejects tickers below $5B marketCap', async () => {
    setupMockQuote([
      makeQuote({ marketCap: 4_999_999_999 }),
    ])
    expect(await runBatchFilter()).toHaveLength(0)
  })

  it('includes tickers via last-resort (no volume filter) when both thresholds find < MIN_CANDIDATES', async () => {
    // 1.1x — below both 1.5x and 1.2x, but last resort (0x) picks it up
    setupMockQuote([
      makeQuote({ regularMarketVolume: 1_100_000, averageDailyVolume3Month: 1_000_000 }),
    ])
    expect(await runBatchFilter()).toHaveLength(1)
  })

  it('rejects tickers within 10% of 52-week low', async () => {
    setupMockQuote([
      makeQuote({ regularMarketPrice: 100, fiftyTwoWeekLow: 97 }), // only +3.1% above low
    ])
    expect(await runBatchFilter()).toHaveLength(0)
  })

  it('returns at most 15 candidates sorted by volumeRatio desc', async () => {
    const quotes = Array.from({ length: 20 }, (_, i) => makeQuote({
      symbol: `T${i}`,
      regularMarketVolume: (i + 1) * 1_000_000,
      averageDailyVolume3Month: 300_000,
    }))
    setupMockQuote(quotes)
    const result = await runBatchFilter()
    expect(result.length).toBeLessThanOrEqual(15)
    // sorted desc by volumeRatio
    for (let i = 1; i < result.length; i++) {
      expect(result[i - 1].volumeRatio).toBeGreaterThanOrEqual(result[i].volumeRatio)
    }
  })

  it('falls back to 1.2x volume threshold when 1.5x finds nothing', async () => {
    // 1.3x volume — passes 1.2x but not 1.5x
    setupMockQuote([
      makeQuote({ regularMarketVolume: 1_300_000, averageDailyVolume3Month: 1_000_000 }),
    ])
    const result = await runBatchFilter()
    expect(result.length).toBe(1)
    expect(result[0].ticker).toBe('TEST')
  })
})
