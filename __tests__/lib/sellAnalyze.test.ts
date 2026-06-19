jest.mock('@/lib/portfolio', () => ({ getPortfolio: jest.fn() }))
jest.mock('@/lib/market', () => ({ getMarketDataCached: jest.fn() }))
jest.mock('@/lib/finnhub', () => ({
  finnhubNews: jest.fn(),
  sleep: jest.fn().mockResolvedValue(undefined),
}))
jest.mock('@/lib/gemini', () => ({ getGeminiSellAnalysis: jest.fn() }))
jest.mock('yahoo-finance2', () => ({
  __esModule: true,
  default: jest.fn(),
}))

import { checkAlerts, buildSellPrompt, parseSellResponse } from '@/lib/sellAnalyze'
import type { SellPromptEntry } from '@/lib/portfolioTypes'
import type { MarketData } from '@/lib/market'

function makeMarket(): MarketData {
  return {
    vix: 15.5,
    vixLabel: '안정',
    spyDayReturn: 0.5,
    topSectors: [
      { ticker: 'XLK', dayReturn: 1.2 },
      { ticker: 'XLV', dayReturn: -0.3 },
      { ticker: 'XLF', dayReturn: 0.8 },
    ],
    fearGreed: 60,
    fearGreedLabel: 'Greed',
    vixInstruction: '공격적 매수 허용',
    tnx: 4.5,
    dxy: 104.0,
    wti: 75.0,
    usdkrw: 1380,
    sectors: [],
    nextFomc: null,
    nextCpi: null,
    fetchedAt: '2026-06-17',
  }
}

function makePromptEntry(overrides: Partial<SellPromptEntry> = {}): SellPromptEntry {
  return {
    ticker: 'AAPL',
    buyPrice: 150,
    quantity: 10,
    addedAt: '2026-05-03',
    currentPrice: 182.5,
    returnPct: 21.67,
    rsi: 72.3,
    macdSignal: 'bullish',
    bbPosition: 'upper',
    news: ['Apple reports strong earnings', 'iPhone demand up'],
    alertTriggered: null,
    ...overrides,
  }
}

describe('checkAlerts', () => {
  it('returns target when currentPrice >= targetPrice', () => {
    expect(checkAlerts(200, 200, 130)).toBe('target')
    expect(checkAlerts(201, 200, 130)).toBe('target')
  })

  it('returns stopLoss when currentPrice <= stopLoss', () => {
    expect(checkAlerts(130, 200, 130)).toBe('stopLoss')
    expect(checkAlerts(129, 200, 130)).toBe('stopLoss')
  })

  it('returns target when both triggered simultaneously (tie-break)', () => {
    expect(checkAlerts(100, 100, 100)).toBe('target')
  })

  it('returns null when neither triggered', () => {
    expect(checkAlerts(160, 200, 130)).toBeNull()
  })

  it('returns null when targetPrice and stopLoss are both undefined', () => {
    expect(checkAlerts(160, undefined, undefined)).toBeNull()
  })

  it('checks stopLoss only when targetPrice is undefined', () => {
    expect(checkAlerts(100, undefined, 130)).toBe('stopLoss')
  })

  it('checks targetPrice only when stopLoss is undefined', () => {
    expect(checkAlerts(200, 200, undefined)).toBe('target')
  })
})

describe('buildSellPrompt', () => {
  it('includes ticker, buyPrice, returnPct, RSI, MACD, bbPosition', () => {
    const prompt = buildSellPrompt([makePromptEntry()], makeMarket())
    expect(prompt).toContain('티커: AAPL')
    expect(prompt).toContain('$150.00')
    expect(prompt).toContain('+21.7%')
    expect(prompt).toContain('RSI(14): 72.3')
    expect(prompt).toContain('bullish')
    expect(prompt).toContain('상단 돌파')
  })

  it('shows "기술적 지표: 데이터 없음" when rsi is null', () => {
    const prompt = buildSellPrompt(
      [makePromptEntry({ rsi: null, macdSignal: null, bbPosition: null })],
      makeMarket(),
    )
    expect(prompt).toContain('기술적 지표: 데이터 없음')
    expect(prompt).not.toContain('RSI(14)')
  })

  it('includes targetPrice and stopLoss when set', () => {
    const prompt = buildSellPrompt(
      [makePromptEntry({ targetPrice: 200, stopLoss: 130 })],
      makeMarket(),
    )
    expect(prompt).toContain('$200.00')
    expect(prompt).toContain('$130.00')
  })

  it('omits 목표가/손절가 line when both undefined', () => {
    const entry = makePromptEntry()
    delete entry.targetPrice
    delete entry.stopLoss
    const prompt = buildSellPrompt([entry], makeMarket())
    expect(prompt).not.toContain('목표가')
  })

  it('formats topSectors as "XLK +1.2%, XLV -0.3%, XLF +0.8%"', () => {
    const prompt = buildSellPrompt([makePromptEntry()], makeMarket())
    expect(prompt).toContain('XLK +1.2%')
    expect(prompt).toContain('XLV -0.3%')
    expect(prompt).toContain('XLF +0.8%')
  })

  it('includes news headlines', () => {
    const prompt = buildSellPrompt([makePromptEntry()], makeMarket())
    expect(prompt).toContain('Apple reports strong earnings')
  })

  it('maps bbPosition lower to "하단"', () => {
    const prompt = buildSellPrompt([makePromptEntry({ bbPosition: 'lower' })], makeMarket())
    expect(prompt).toContain('하단')
  })
})

describe('parseSellResponse', () => {
  it('parses valid JSON and returns results', () => {
    const text = JSON.stringify({
      results: [{ ticker: 'AAPL', action: 'SELL', reason: 'RSI 과매수' }],
    })
    const results = parseSellResponse(text, ['AAPL'])
    expect(results).toHaveLength(1)
    expect(results[0]).toEqual({ ticker: 'AAPL', action: 'SELL', reason: 'RSI 과매수' })
  })

  it('returns all HOLD on JSON parse failure', () => {
    const results = parseSellResponse('invalid json', ['AAPL', 'MSFT'])
    expect(results).toHaveLength(2)
    expect(results.every(r => r.action === 'HOLD')).toBe(true)
    expect(results[0].reason).toBe('AI 분석 실패')
  })

  it('fills missing ticker with HOLD and "분석 결과 없음"', () => {
    const text = JSON.stringify({
      results: [{ ticker: 'AAPL', action: 'SELL', reason: 'RSI 과매수' }],
    })
    const results = parseSellResponse(text, ['AAPL', 'MSFT'])
    expect(results).toHaveLength(2)
    const msft = results.find(r => r.ticker === 'MSFT')!
    expect(msft.action).toBe('HOLD')
    expect(msft.reason).toBe('분석 결과 없음')
  })

  it('returns all HOLD when parsed.results is not an array', () => {
    const text = JSON.stringify({ results: 'bad' })
    const results = parseSellResponse(text, ['AAPL'])
    expect(results[0].action).toBe('HOLD')
    expect(results[0].reason).toBe('AI 분석 실패')
  })
})

import { runSellAnalysisPipeline } from '@/lib/sellAnalyze'
import { getPortfolio } from '@/lib/portfolio'
import { getMarketDataCached } from '@/lib/market'
import { finnhubNews } from '@/lib/finnhub'
import { getGeminiSellAnalysis } from '@/lib/gemini'
import YahooFinance from 'yahoo-finance2'
import type { PortfolioEntry, SellStreamEvent } from '@/lib/portfolioTypes'

function makePortfolioEntry(overrides: Partial<PortfolioEntry> = {}): PortfolioEntry {
  return {
    ticker: 'AAPL',
    shortName: 'Apple Inc.',
    buyPrice: 150,
    quantity: 10,
    addedAt: '2026-05-03',
    ...overrides,
  }
}

function makeHistory(length = 100) {
  return Array.from({ length }, (_, i) => ({
    date: new Date(2024, 0, i + 1),
    open: 150,
    high: 200,
    low: 100,
    close: 150 + i * 0.5,
    volume: 1_000_000,
    adjClose: 150 + i * 0.5,
  }))
}

function setupYfMocks(overrides: { quoteFail?: boolean; histFail?: boolean } = {}) {
  const mockQuote = overrides.quoteFail
    ? jest.fn().mockRejectedValue(new Error('rate limit'))
    : jest.fn().mockResolvedValue([{ regularMarketPrice: 182.5 }])
  const mockHistorical = overrides.histFail
    ? jest.fn().mockRejectedValue(new Error('429'))
    : jest.fn().mockResolvedValue(makeHistory())
  ;(YahooFinance as jest.MockedClass<typeof YahooFinance>).mockImplementation(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    () => ({ quote: mockQuote, historical: mockHistorical }) as any
  )
  return { mockQuote, mockHistorical }
}

describe('runSellAnalysisPipeline', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    ;(getMarketDataCached as jest.Mock).mockResolvedValue(makeMarket())
    setupYfMocks()
    ;(finnhubNews as jest.Mock).mockResolvedValue([
      { headline: 'Apple news', datetime: 0, source: 'Reuters' },
    ])
    ;(getGeminiSellAnalysis as jest.Mock).mockResolvedValue({
      results: [{ ticker: 'AAPL', action: 'HOLD', reason: '모멘텀 유지' }],
    })
  })

  it('emits [empty, done] when portfolio is empty', async () => {
    ;(getPortfolio as jest.Mock).mockResolvedValue([])
    const events: SellStreamEvent[] = []
    await runSellAnalysisPipeline(e => events.push(e))
    expect(events.map(e => e.type)).toEqual(['empty', 'done'])
  })

  it('emits progress events, result, then done on normal flow', async () => {
    ;(getPortfolio as jest.Mock).mockResolvedValue([makePortfolioEntry()])
    const events: SellStreamEvent[] = []
    await runSellAnalysisPipeline(e => events.push(e))
    const types = events.map(e => e.type)
    expect(types).toContain('progress')
    expect(types).toContain('result')
    expect(types[types.length - 1]).toBe('done')
  })

  it('emits alert event when targetPrice reached, result.alertTriggered matches', async () => {
    ;(getPortfolio as jest.Mock).mockResolvedValue([
      makePortfolioEntry({ targetPrice: 180 }),  // currentPrice 182.5 >= 180
    ])
    const events: SellStreamEvent[] = []
    await runSellAnalysisPipeline(e => events.push(e))

    const alertEvent = events.find(e => e.type === 'alert') as Extract<SellStreamEvent, { type: 'alert' }> | undefined
    expect(alertEvent).toBeDefined()
    expect(alertEvent?.ticker).toBe('AAPL')
    expect(alertEvent?.kind).toBe('target')

    const resultEvent = events.find(e => e.type === 'result') as Extract<SellStreamEvent, { type: 'result' }> | undefined
    expect(resultEvent?.data[0].alertTriggered).toBe('target')
  })

  it('skips ticker when yf.quote fails, continues with other tickers', async () => {
    ;(getPortfolio as jest.Mock).mockResolvedValue([
      makePortfolioEntry({ ticker: 'FAIL' }),
      makePortfolioEntry({ ticker: 'OK' }),
    ])
    const mockQuote = jest.fn()
      .mockRejectedValueOnce(new Error('rate limit'))
      .mockResolvedValueOnce([{ regularMarketPrice: 182.5 }])
    ;(YahooFinance as jest.MockedClass<typeof YahooFinance>).mockImplementation(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      () => ({ quote: mockQuote, historical: jest.fn().mockResolvedValue(makeHistory()) }) as any
    )
    ;(getGeminiSellAnalysis as jest.Mock).mockResolvedValue({
      results: [{ ticker: 'OK', action: 'HOLD', reason: '모멘텀 유지' }],
    })

    const events: SellStreamEvent[] = []
    await expect(runSellAnalysisPipeline(e => events.push(e))).resolves.not.toThrow()

    const resultEvent = events.find(e => e.type === 'result') as Extract<SellStreamEvent, { type: 'result' }> | undefined
    expect(resultEvent?.data.find(r => r.ticker === 'FAIL')).toBeUndefined()
    expect(resultEvent?.data.find(r => r.ticker === 'OK')).toBeDefined()
  })

  it('sets rsi/macdSignal/bbPosition to null when yf.historical fails', async () => {
    ;(getPortfolio as jest.Mock).mockResolvedValue([makePortfolioEntry()])
    setupYfMocks({ histFail: true })
    const events: SellStreamEvent[] = []
    await runSellAnalysisPipeline(e => events.push(e))
    const resultEvent = events.find(e => e.type === 'result') as Extract<SellStreamEvent, { type: 'result' }> | undefined
    const item = resultEvent?.data[0]
    expect(item?.rsi).toBeNull()
    expect(item?.macdSignal).toBeNull()
    expect(item?.bbPosition).toBeNull()
  })

  it('sets news to [] when finnhubNews fails, still emits result', async () => {
    ;(getPortfolio as jest.Mock).mockResolvedValue([makePortfolioEntry()])
    ;(finnhubNews as jest.Mock).mockRejectedValue(new Error('error'))
    const events: SellStreamEvent[] = []
    await runSellAnalysisPipeline(e => events.push(e))
    const types = events.map(e => e.type)
    expect(types).toContain('result')
  })

  it('SELL results appear before HOLD in result.data', async () => {
    ;(getPortfolio as jest.Mock).mockResolvedValue([
      makePortfolioEntry({ ticker: 'HOLD1' }),
      makePortfolioEntry({ ticker: 'SELL1' }),
    ])
    ;(getGeminiSellAnalysis as jest.Mock).mockResolvedValue({
      results: [
        { ticker: 'HOLD1', action: 'HOLD', reason: '홀드' },
        { ticker: 'SELL1', action: 'SELL', reason: '매도' },
      ],
    })
    const events: SellStreamEvent[] = []
    await runSellAnalysisPipeline(e => events.push(e))
    const resultEvent = events.find(e => e.type === 'result') as Extract<SellStreamEvent, { type: 'result' }> | undefined
    expect(resultEvent?.data[0].action).toBe('SELL')
    expect(resultEvent?.data[1].action).toBe('HOLD')
  })
})
