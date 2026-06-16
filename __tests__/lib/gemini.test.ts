jest.mock('@google/generative-ai', () => ({
  GoogleGenerativeAI: jest.fn().mockImplementation(() => ({
    getGenerativeModel: jest.fn().mockReturnValue({
      generateContent: jest.fn().mockResolvedValue({
        response: {
          text: () => JSON.stringify({
            recommendations: [
              { ticker: 'AAPL', action: 'BUY', reason: 'Strong momentum', confidence: 8, sector: 'Technology', earnings_warning: false },
            ],
          }),
        },
      }),
    }),
  })),
}))

jest.mock('@/lib/redis', () => ({
  __esModule: true,
  default: { get: jest.fn().mockResolvedValue(null), set: jest.fn() },
}))

jest.mock('yahoo-finance2', () => ({
  __esModule: true,
  default: jest.fn().mockImplementation(() => ({ quote: jest.fn() })),
}))

import { buildPrompt, getGeminiRecommendations } from '@/lib/gemini'
import type { MarketData } from '@/lib/market'
import type { CandidateDetail } from '@/lib/collectCandidates'

const mockMarket: MarketData = {
  vix: 18.5,
  vixLabel: '안정',
  vixInstruction: '일반 전략: 성장주/모멘텀주 중심으로 추천하라',
  fearGreed: 72,
  fearGreedLabel: 'Greed',
  spyDayReturn: 1.2,
  dxy: 104.2,
  wti: 78.5,
  tnx: 4.35,
  usdkrw: 1340,
  sectors: [],
  topSectors: [
    { ticker: 'XLK', dayReturn: 3.1 },
    { ticker: 'XLC', dayReturn: 2.1 },
    { ticker: 'XLV', dayReturn: 1.8 },
  ],
  nextFomc: { date: '2026-07-29', daysUntil: 42 },
  nextCpi: null,
  fetchedAt: '2026-06-17T14:00:00Z',
}

const mockCandidate: CandidateDetail = {
  ticker: 'AAPL',
  shortName: 'Apple Inc.',
  currentPrice: 195.5,
  marketCap: 3_000_000_000_000,
  volumeRatio: 2.5,
  priceAbove52wLowPct: 35,
  technicals: {
    rsi: 58.3,
    macdLine: 1.2,
    macdSignal: 0.8,
    macdHistogram: 0.4,
    bollingerUpper: 205,
    bollingerMiddle: 192,
    bollingerLower: 179,
    stochastic: 65,
    obv: 'rising',
    atr: 3.2,
    ma20: 191,
    ma50: 185,
    ma200: 170,
    relativeStrengthVsSpy: 8.5,
  },
  newsHeadlines: ['Apple launches new product', 'Strong iPhone sales'],
  per: 28.5,
  peg: 1.8,
  pbr: 45.2,
  ps: 8.1,
  roe: 160,
  operatingMargin: 31.5,
  grossMargin: 45.2,
  netMargin: 25.3,
  fcf: 100_000_000_000,
  fcfYield: 3.3,
  revenueGrowth: 8.5,
  epsGrowth: 12.3,
  epsRevisionNet90d: 3,
  analystTargetPrice: 215,
  analystBuyPct: 85,
  insiderBuyValue30d: null,
  institutionPctChangeAvg: 0.5,
  shortPercent: 0.7,
  daysToCover: 1.2,
  beta: 1.25,
  earningsWarning: false,
  epsSurprisePct: 5.2,
}

describe('buildPrompt', () => {
  it('includes market environment data', () => {
    const prompt = buildPrompt(mockMarket, [mockCandidate])
    expect(prompt).toContain('VIX: 18.5')
    expect(prompt).toContain('Fear&Greed: 72')
    expect(prompt).toContain('일반 전략')
    expect(prompt).toContain('FOMC: 42일 후')
  })

  it('includes top 3 sector momentum', () => {
    const prompt = buildPrompt(mockMarket, [mockCandidate])
    expect(prompt).toContain('XLK')
    expect(prompt).toContain('XLC')
    expect(prompt).toContain('XLV')
  })

  it('includes candidate ticker and key metrics', () => {
    const prompt = buildPrompt(mockMarket, [mockCandidate])
    expect(prompt).toContain('AAPL')
    expect(prompt).toContain('Apple Inc.')
    expect(prompt).toContain('195.5')
    expect(prompt).toContain('RSI')
    expect(prompt).toContain('MACD')
  })

  it('includes earnings warning when true', () => {
    const warnCandidate = { ...mockCandidate, earningsWarning: true }
    const prompt = buildPrompt(mockMarket, [warnCandidate])
    expect(prompt).toContain('⚠️')
  })

  it('includes JSON format instruction', () => {
    const prompt = buildPrompt(mockMarket, [mockCandidate])
    expect(prompt).toContain('recommendations')
    expect(prompt).toContain('confidence')
    expect(prompt).toContain('섹터당 최대 3개')
  })
})

describe('getGeminiRecommendations', () => {
  it('returns parsed recommendations from Gemini JSON response', async () => {
    process.env.GEMINI_API_KEY = 'test-key'
    const result = await getGeminiRecommendations(mockMarket, [mockCandidate])
    expect(result.recommendations).toHaveLength(1)
    expect(result.recommendations[0].ticker).toBe('AAPL')
    expect(result.recommendations[0].confidence).toBe(8)
  })
})
