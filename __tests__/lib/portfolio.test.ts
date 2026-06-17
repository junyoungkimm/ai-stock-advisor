jest.mock('yahoo-finance2', () => ({
  __esModule: true,
  default: jest.fn(),
}))

jest.mock('@/lib/redis', () => ({
  __esModule: true,
  default: {
    get: jest.fn(),
    set: jest.fn().mockResolvedValue('OK'),
  },
}))

jest.mock('@/lib/date', () => ({
  getNYDate: jest.fn().mockReturnValue('2026-06-17'),
}))

import YahooFinance from 'yahoo-finance2'
import redis from '@/lib/redis'
import { getPortfolio, addEntry, removeEntry, patchEntry } from '@/lib/portfolio'
import type { PortfolioEntry } from '@/lib/portfolioTypes'

function makeEntry(overrides: Partial<PortfolioEntry> = {}): PortfolioEntry {
  return {
    ticker: 'AAPL',
    shortName: 'Apple Inc.',
    buyPrice: 150,
    quantity: 10,
    addedAt: '2026-06-01',
    ...overrides,
  }
}

describe('getPortfolio', () => {
  beforeEach(() => {
    jest.clearAllMocks()
  })

  it('returns empty array when key is null', async () => {
    ;(redis.get as jest.Mock).mockResolvedValue(null)
    expect(await getPortfolio()).toEqual([])
  })

  it('returns stored entries', async () => {
    const entries = [makeEntry()]
    ;(redis.get as jest.Mock).mockResolvedValue(entries)
    expect(await getPortfolio()).toEqual(entries)
  })
})

describe('addEntry', () => {
  let mockQuote: jest.Mock

  beforeEach(() => {
    jest.clearAllMocks()
    mockQuote = jest.fn().mockResolvedValue({ shortName: 'Apple Inc.', symbol: 'AAPL' })
    ;(YahooFinance as jest.MockedClass<typeof YahooFinance>).mockImplementation(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      () => ({ quote: mockQuote } as any)
    )
    ;(redis.get as jest.Mock).mockResolvedValue(null)
    ;(redis.set as jest.Mock).mockResolvedValue('OK')
  })

  it('adds entry and returns it with shortName from yf', async () => {
    const result = await addEntry('AAPL', 150, 10)
    expect(result.ticker).toBe('AAPL')
    expect(result.shortName).toBe('Apple Inc.')
    expect(result.buyPrice).toBe(150)
    expect(result.quantity).toBe(10)
    expect(result.addedAt).toBe('2026-06-17')
    expect(redis.set).toHaveBeenCalledWith('portfolio', [result])
  })

  it('throws DUPLICATE_TICKER when ticker already exists', async () => {
    ;(redis.get as jest.Mock).mockResolvedValue([makeEntry({ ticker: 'AAPL' })])
    await expect(addEntry('AAPL', 150, 10)).rejects.toThrow('DUPLICATE_TICKER')
    expect(mockQuote).not.toHaveBeenCalled()
  })

  it('throws MAX_EXCEEDED when portfolio has 20 entries', async () => {
    const entries = Array.from({ length: 20 }, (_, i) => makeEntry({ ticker: `T${i}` }))
    ;(redis.get as jest.Mock).mockResolvedValue(entries)
    await expect(addEntry('NEW', 100, 1)).rejects.toThrow('MAX_EXCEEDED')
  })

  it('throws TICKER_NOT_FOUND when yf.quote throws', async () => {
    mockQuote.mockRejectedValue(new Error('not found'))
    await expect(addEntry('INVALID', 100, 1)).rejects.toThrow('TICKER_NOT_FOUND')
  })

  it('falls back to ticker as shortName when shortName is undefined', async () => {
    mockQuote.mockResolvedValue({ shortName: undefined, symbol: 'XYZ' })
    const result = await addEntry('XYZ', 50, 5)
    expect(result.shortName).toBe('XYZ')
  })
})

describe('removeEntry', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    ;(redis.set as jest.Mock).mockResolvedValue('OK')
  })

  it('removes existing entry', async () => {
    ;(redis.get as jest.Mock).mockResolvedValue([makeEntry({ ticker: 'AAPL' })])
    await removeEntry('AAPL')
    expect(redis.set).toHaveBeenCalledWith('portfolio', [])
  })

  it('throws NOT_FOUND when ticker missing', async () => {
    ;(redis.get as jest.Mock).mockResolvedValue([])
    await expect(removeEntry('AAPL')).rejects.toThrow('NOT_FOUND')
    expect(redis.set).not.toHaveBeenCalled()
  })
})

describe('patchEntry', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    ;(redis.set as jest.Mock).mockResolvedValue('OK')
  })

  it('sets targetPrice', async () => {
    ;(redis.get as jest.Mock).mockResolvedValue([makeEntry()])
    const result = await patchEntry('AAPL', { targetPrice: 200 })
    expect(result.targetPrice).toBe(200)
  })

  it('deletes stopLoss when passed null', async () => {
    ;(redis.get as jest.Mock).mockResolvedValue([makeEntry({ stopLoss: 130 })])
    const result = await patchEntry('AAPL', { stopLoss: null })
    expect(result.stopLoss).toBeUndefined()
  })

  it('keeps existing values when fields omitted', async () => {
    ;(redis.get as jest.Mock).mockResolvedValue([makeEntry({ targetPrice: 200, stopLoss: 130 })])
    const result = await patchEntry('AAPL', {})
    expect(result.targetPrice).toBe(200)
    expect(result.stopLoss).toBe(130)
  })

  it('throws NOT_FOUND when ticker missing', async () => {
    ;(redis.get as jest.Mock).mockResolvedValue([])
    await expect(patchEntry('AAPL', { targetPrice: 200 })).rejects.toThrow('NOT_FOUND')
  })
})
