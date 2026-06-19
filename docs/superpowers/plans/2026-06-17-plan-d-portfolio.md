# Plan D: Portfolio + Sell Recommendation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Redis에 보유 종목을 저장·관리하고, Finnhub + Gemini 단일 호출로 매도/홀드 추천을 SSE 스트리밍으로 제공하며, 목표가/손절가 도달 시 브라우저 알림을 표시하는 `/portfolio` 페이지를 구축한다.

**Architecture:** `lib/portfolioTypes.ts`에 공유 타입을 집중, `lib/portfolio.ts`에서 Redis CRUD, `lib/sellAnalyze.ts`에서 Finnhub + Gemini 파이프라인. API 라우트는 각 lib를 호출하는 thin wrapper. UI는 단일 `'use client'` 컴포넌트.

**Tech Stack:** Next.js 16.2.9 App Router, yahoo-finance2 v3 (`new YahooFinance()`), Finnhub REST API, Gemini 2.5 Flash (`@google/generative-ai`), Upstash Redis, Jest

---

## File Map

| 파일 | 액션 | 역할 |
|------|------|------|
| `lib/portfolioTypes.ts` | 생성 | 공유 타입 정의 |
| `lib/portfolio.ts` | 생성 | Redis CRUD |
| `lib/sellAnalyze.ts` | 생성 | helpers + pipeline |
| `lib/finnhub.ts` | 수정 | `FinnhubQuote` + `finnhubQuote()` 추가 |
| `lib/gemini.ts` | 수정 | `getGeminiSellAnalysis()` 추가 |
| `app/api/portfolio/route.ts` | 생성 | GET / POST / DELETE / PATCH |
| `app/api/portfolio/prices/route.ts` | 생성 | GET 현재가 + 환율 |
| `app/api/sell-analyze/route.ts` | 생성 | GET SSE |
| `app/portfolio/page.tsx` | 생성 | `'use client'` 포트폴리오 페이지 |
| `__tests__/lib/portfolio.test.ts` | 생성 | CRUD 단위 테스트 |
| `__tests__/lib/sellAnalyze.test.ts` | 생성 | helpers + pipeline 테스트 |

---

## Task 1: Shared Types — `lib/portfolioTypes.ts`

**Files:**
- Create: `lib/portfolioTypes.ts`

- [ ] **Step 1: `lib/portfolioTypes.ts` 작성**

```ts
export interface PortfolioEntry {
  ticker: string
  shortName: string      // 추가 시 yahoo-finance2 quote로 조회
  buyPrice: number       // USD
  quantity: number
  targetPrice?: number   // 목표가 (USD). undefined = 미설정
  stopLoss?: number      // 손절가 (USD). undefined = 미설정
  addedAt: string        // YYYY-MM-DD (America/New_York)
}

export interface SellAnalysisItem {
  ticker: string
  currentPrice: number
  returnPct: number                                // (현재가 - 매수가) / 매수가 × 100
  action: 'SELL' | 'HOLD'
  reason: string
  rsi: number | null                               // null = candle 없음 또는 에러
  macdSignal: 'bullish' | 'bearish' | null         // null = 데이터 없음. bullish = histogram > 0
  bbPosition: 'upper' | 'middle' | 'lower' | null  // null = 데이터 없음
  alertTriggered: 'target' | 'stopLoss' | null
}

// runSellAnalysisPipeline 내부 — buildSellPrompt 입력 타입
export interface SellPromptEntry {
  ticker: string
  buyPrice: number
  quantity: number
  addedAt: string
  targetPrice?: number
  stopLoss?: number
  currentPrice: number
  returnPct: number
  rsi: number | null
  macdSignal: 'bullish' | 'bearish' | null
  bbPosition: 'upper' | 'middle' | 'lower' | null
  news: string[]          // 헤드라인 배열 (최대 3개)
  alertTriggered: 'target' | 'stopLoss' | null
}

export interface GeminiSellOutput {
  results: { ticker: string; action: 'SELL' | 'HOLD'; reason: string }[]
}

export type SellStreamEvent =
  | { type: 'progress'; step: string }
  | { type: 'alert'; ticker: string; kind: 'target' | 'stopLoss' }
  | { type: 'result'; data: SellAnalysisItem[] }
  | { type: 'empty' }
  | { type: 'error'; message: string }
  | { type: 'done' }

export interface PortfolioPricesResponse {
  usdKrw: number
  prices: {
    ticker: string
    currentPrice: number | null
    exDividendDate: string | null
  }[]
}
```

- [ ] **Step 2: TypeScript 컴파일 확인**

Run: `npx tsc --noEmit`
Expected: 에러 없음

- [ ] **Step 3: Commit**

```bash
git add lib/portfolioTypes.ts
git commit -m "feat: add shared portfolio types"
```

---

## Task 2: Extend `lib/finnhub.ts` and `lib/gemini.ts`

**Files:**
- Modify: `lib/finnhub.ts`
- Modify: `lib/gemini.ts`

- [ ] **Step 1: `lib/finnhub.ts` 맨 끝에 `FinnhubQuote` + `finnhubQuote` 추가**

기존 `finnhubNews` 함수 이후에 추가:

```ts
export interface FinnhubQuote {
  c: number   // current price
  h: number   // high of the day
  l: number   // low of the day
  o: number   // open
  pc: number  // previous close
}

export async function finnhubQuote(ticker: string): Promise<FinnhubQuote> {
  return get<FinnhubQuote>(`/quote?symbol=${encodeURIComponent(ticker)}`)
}
```

참고: 기존 `get<T>(path)` 함수는 `${BASE}${path}&token=${token()}` 형태로 호출. path에 `?` 포함된 `/quote?symbol=AAPL`을 넘기면 `https://finnhub.io/api/v1/quote?symbol=AAPL&token=...` 가 된다.

- [ ] **Step 2: `lib/gemini.ts`에 import 추가 + `getGeminiSellAnalysis` 추가**

파일 상단의 기존 import 블록에 추가:
```ts
import type { GeminiSellOutput } from '@/lib/portfolioTypes'
```

파일 맨 끝 (`getGeminiRecommendations` 이후)에 추가:
```ts
export async function getGeminiSellAnalysis(prompt: string): Promise<GeminiSellOutput> {
  const apiKey = process.env.GEMINI_API_KEY
  if (!apiKey) throw new Error('Missing GEMINI_API_KEY')

  const genAI = new GoogleGenerativeAI(apiKey)
  const model = genAI.getGenerativeModel({
    model: 'gemini-2.5-flash',
    generationConfig: { responseMimeType: 'application/json' },
  })

  const result = await model.generateContent(prompt)
  const text = result.response.text()

  let parsed: GeminiSellOutput
  try {
    parsed = JSON.parse(text) as GeminiSellOutput
  } catch {
    throw new Error(`Gemini sell returned invalid JSON: ${text.slice(0, 200)}`)
  }

  if (!Array.isArray(parsed.results)) {
    throw new Error('Gemini sell response missing results array')
  }

  return parsed
}
```

- [ ] **Step 3: TypeScript 컴파일 확인**

Run: `npx tsc --noEmit`
Expected: 에러 없음

- [ ] **Step 4: Commit**

```bash
git add lib/finnhub.ts lib/gemini.ts
git commit -m "feat: add finnhubQuote and getGeminiSellAnalysis"
```

---

## Task 3: `lib/portfolio.ts` + Tests

**Files:**
- Create: `lib/portfolio.ts`
- Create: `__tests__/lib/portfolio.test.ts`

- [ ] **Step 1: 실패 테스트 작성**

```ts
// __tests__/lib/portfolio.test.ts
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
```

- [ ] **Step 2: 테스트 실패 확인**

Run: `npx jest __tests__/lib/portfolio.test.ts --no-coverage`
Expected: FAIL — `Cannot find module '@/lib/portfolio'`

- [ ] **Step 3: `lib/portfolio.ts` 구현**

```ts
import YahooFinance from 'yahoo-finance2'
import redis from '@/lib/redis'
import { getNYDate } from '@/lib/date'
import type { PortfolioEntry } from '@/lib/portfolioTypes'

const PORTFOLIO_KEY = 'portfolio'
const MAX_ENTRIES = 20

export async function getPortfolio(): Promise<PortfolioEntry[]> {
  const entries = await redis.get<PortfolioEntry[]>(PORTFOLIO_KEY)
  return entries ?? []
}

export async function addEntry(
  ticker: string,
  buyPrice: number,
  quantity: number,
): Promise<PortfolioEntry> {
  const entries = await getPortfolio()

  if (entries.length >= MAX_ENTRIES) throw new Error('MAX_EXCEEDED')
  if (entries.some(e => e.ticker === ticker)) throw new Error('DUPLICATE_TICKER')

  const yf = new YahooFinance()
  let shortName: string
  try {
    const q = await yf.quote(ticker)
    shortName = q.shortName ?? q.symbol ?? ticker
  } catch {
    throw new Error('TICKER_NOT_FOUND')
  }

  const entry: PortfolioEntry = {
    ticker,
    shortName,
    buyPrice,
    quantity,
    addedAt: getNYDate(),
  }

  await redis.set(PORTFOLIO_KEY, [...entries, entry])
  return entry
}

export async function removeEntry(ticker: string): Promise<void> {
  const entries = await getPortfolio()
  if (!entries.some(e => e.ticker === ticker)) throw new Error('NOT_FOUND')
  await redis.set(PORTFOLIO_KEY, entries.filter(e => e.ticker !== ticker))
}

export async function patchEntry(
  ticker: string,
  updates: { targetPrice?: number | null; stopLoss?: number | null },
): Promise<PortfolioEntry> {
  const entries = await getPortfolio()
  const idx = entries.findIndex(e => e.ticker === ticker)
  if (idx === -1) throw new Error('NOT_FOUND')

  const entry = { ...entries[idx] }

  if ('targetPrice' in updates) {
    if (updates.targetPrice === null) delete entry.targetPrice
    else if (updates.targetPrice !== undefined) entry.targetPrice = updates.targetPrice
  }
  if ('stopLoss' in updates) {
    if (updates.stopLoss === null) delete entry.stopLoss
    else if (updates.stopLoss !== undefined) entry.stopLoss = updates.stopLoss
  }

  const updated = [...entries]
  updated[idx] = entry
  await redis.set(PORTFOLIO_KEY, updated)
  return entry
}
```

- [ ] **Step 4: 테스트 통과 확인**

Run: `npx jest __tests__/lib/portfolio.test.ts --no-coverage`
Expected: PASS (all tests)

- [ ] **Step 5: Commit**

```bash
git add lib/portfolio.ts __tests__/lib/portfolio.test.ts
git commit -m "feat: add portfolio Redis CRUD with tests"
```

---

## Task 4: `lib/sellAnalyze.ts` — Helpers + Tests

**Files:**
- Create: `lib/sellAnalyze.ts` (helpers only — pipeline in Task 5)
- Create: `__tests__/lib/sellAnalyze.test.ts`

- [ ] **Step 1: 실패 테스트 작성**

```ts
// __tests__/lib/sellAnalyze.test.ts

jest.mock('@/lib/portfolio', () => ({ getPortfolio: jest.fn() }))
jest.mock('@/lib/market', () => ({ getMarketDataCached: jest.fn() }))
jest.mock('@/lib/finnhub', () => ({
  finnhubQuote: jest.fn(),
  finnhubCandle: jest.fn(),
  finnhubNews: jest.fn(),
  sleep: jest.fn().mockResolvedValue(undefined),
}))
jest.mock('@/lib/gemini', () => ({ getGeminiSellAnalysis: jest.fn() }))

import { checkAlerts, buildSellPrompt, parseSellResponse } from '@/lib/sellAnalyze'
import type { SellPromptEntry } from '@/lib/portfolioTypes'

function makeMarket() {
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
    fearGreedLabel: '탐욕',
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
```

- [ ] **Step 2: 테스트 실패 확인**

Run: `npx jest __tests__/lib/sellAnalyze.test.ts --no-coverage -t "checkAlerts|buildSellPrompt|parseSellResponse"`
Expected: FAIL — `Cannot find module '@/lib/sellAnalyze'`

- [ ] **Step 3: `lib/sellAnalyze.ts` helper 구현 (pipeline은 Task 5에서 추가)**

```ts
import { getPortfolio } from '@/lib/portfolio'
import { getMarketDataCached } from '@/lib/market'
import { finnhubQuote, finnhubCandle, finnhubNews, sleep } from '@/lib/finnhub'
import { getGeminiSellAnalysis } from '@/lib/gemini'
import { calcRSI, calcMACD, calcBollingerBands } from '@/lib/indicators'
import { getNYDate } from '@/lib/date'
import type { MarketData } from '@/lib/market'
import type {
  SellStreamEvent,
  SellAnalysisItem,
  SellPromptEntry,
  GeminiSellOutput,
} from '@/lib/portfolioTypes'

export function checkAlerts(
  currentPrice: number,
  targetPrice: number | undefined,
  stopLoss: number | undefined,
): 'target' | 'stopLoss' | null {
  if (targetPrice !== undefined && currentPrice >= targetPrice) return 'target'
  if (stopLoss !== undefined && currentPrice <= stopLoss) return 'stopLoss'
  return null
}

export function buildSellPrompt(entries: SellPromptEntry[], market: MarketData): string {
  const sectors = market.topSectors
    .slice(0, 3)
    .map(s => `${s.ticker} ${s.dayReturn >= 0 ? '+' : ''}${s.dayReturn.toFixed(1)}%`)
    .join(', ')

  const spyStr = `${market.spyDayReturn >= 0 ? '+' : ''}${market.spyDayReturn.toFixed(1)}%`

  const today = getNYDate()

  const entryBlocks = entries.map(e => {
    const holdDays = Math.floor(
      (new Date(today).getTime() - new Date(e.addedAt).getTime()) / (1000 * 60 * 60 * 24),
    )
    const totalValue = (e.currentPrice * e.quantity).toFixed(2)
    const returnStr = `${e.returnPct >= 0 ? '+' : ''}${e.returnPct.toFixed(1)}%`

    let technicals: string
    if (e.rsi === null) {
      technicals = '기술적 지표: 데이터 없음'
    } else {
      const bbText =
        e.bbPosition === 'upper' ? '상단 돌파' :
        e.bbPosition === 'lower' ? '하단' : '중단'
      technicals = `RSI(14): ${e.rsi.toFixed(1)} | MACD signal: ${e.macdSignal ?? 'N/A'} | 볼린저밴드: ${bbText}`
    }

    const newsLines = e.news.length > 0
      ? e.news.map(h => `  - ${h}`).join('\n')
      : '  - 없음'

    const alertLines: string[] = []
    if (e.targetPrice !== undefined) alertLines.push(`목표가: $${e.targetPrice.toFixed(2)}`)
    if (e.stopLoss !== undefined) alertLines.push(`손절가: $${e.stopLoss.toFixed(2)}`)

    return [
      `---`,
      `티커: ${e.ticker}`,
      `매수가: $${e.buyPrice.toFixed(2)} | 현재가: $${e.currentPrice.toFixed(2)} | 수익률: ${returnStr} | 수량: ${e.quantity}주 | 총 평가액: $${totalValue}`,
      `보유기간: ${holdDays}일 (매수일: ${e.addedAt})`,
      technicals,
      `뉴스 (최근 7일):\n${newsLines}`,
      ...(alertLines.length > 0 ? [alertLines.join(' | ')] : []),
    ].join('\n')
  }).join('\n')

  return `당신은 주식 매도 타이밍 분석 전문가입니다. 아래 보유 종목 ${entries.length}개에 대해 매도(SELL) 또는 홀드(HOLD) 판단을 내리세요.

[시장 환경]
VIX: ${market.vix.toFixed(1)} (${market.vixLabel}) | SPY 당일: ${spyStr} | 상위 섹터: ${sectors}

[보유 종목]
${entryBlocks}
---

[지시]
- 반드시 입력된 ${entries.length}개 티커 모두에 대해 결과를 반환하라.
- JSON 외 다른 텍스트 없이 아래 형식만 출력하라.

[출력 형식]
{"results":[{"ticker":"AAPL","action":"HOLD","reason":"RSI 과매수 구간이나 모멘텀 유지 중. 목표가 $200까지 여유 있음."}]}`
}

export function parseSellResponse(
  text: string,
  originalTickers: string[],
): { ticker: string; action: 'SELL' | 'HOLD'; reason: string }[] {
  let parsed: GeminiSellOutput
  try {
    parsed = JSON.parse(text) as GeminiSellOutput
    if (!Array.isArray(parsed.results)) throw new Error('missing results')
  } catch {
    return originalTickers.map(ticker => ({
      ticker,
      action: 'HOLD' as const,
      reason: 'AI 분석 실패',
    }))
  }

  const resultMap = new Map(parsed.results.map(r => [r.ticker, r]))
  return originalTickers.map(ticker => {
    const r = resultMap.get(ticker)
    if (!r) return { ticker, action: 'HOLD' as const, reason: '분석 결과 없음' }
    return { ticker, action: r.action, reason: r.reason }
  })
}

// runSellAnalysisPipeline — Task 5에서 추가
```

- [ ] **Step 4: 테스트 통과 확인**

Run: `npx jest __tests__/lib/sellAnalyze.test.ts --no-coverage -t "checkAlerts|buildSellPrompt|parseSellResponse"`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add lib/sellAnalyze.ts __tests__/lib/sellAnalyze.test.ts
git commit -m "feat: add sellAnalyze helpers (checkAlerts, buildSellPrompt, parseSellResponse)"
```

---

## Task 5: `lib/sellAnalyze.ts` — Pipeline + SSE Tests

**Files:**
- Modify: `lib/sellAnalyze.ts` (append `runSellAnalysisPipeline`)
- Modify: `__tests__/lib/sellAnalyze.test.ts` (append pipeline tests)

- [ ] **Step 1: 파이프라인 테스트를 `__tests__/lib/sellAnalyze.test.ts` 끝에 추가**

```ts
import { runSellAnalysisPipeline } from '@/lib/sellAnalyze'
import { getPortfolio } from '@/lib/portfolio'
import { getMarketDataCached } from '@/lib/market'
import { finnhubQuote, finnhubCandle, finnhubNews } from '@/lib/finnhub'
import { getGeminiSellAnalysis } from '@/lib/gemini'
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

function makeCandle() {
  return {
    s: 'ok' as const,
    c: Array.from({ length: 100 }, (_, i) => 150 + i * 0.5),
    h: Array.from({ length: 100 }, () => 200),
    l: Array.from({ length: 100 }, () => 100),
    o: Array.from({ length: 100 }, () => 150),
    t: Array.from({ length: 100 }, (_, i) => 1700000000 + i * 86400),
    v: Array.from({ length: 100 }, () => 1_000_000),
  }
}

describe('runSellAnalysisPipeline', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    ;(getMarketDataCached as jest.Mock).mockResolvedValue(makeMarket())
    ;(finnhubQuote as jest.Mock).mockResolvedValue({ c: 182.5, h: 185, l: 180, o: 181, pc: 179 })
    ;(finnhubCandle as jest.Mock).mockResolvedValue(makeCandle())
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

  it('skips ticker when finnhubQuote fails, continues with other tickers', async () => {
    ;(getPortfolio as jest.Mock).mockResolvedValue([
      makePortfolioEntry({ ticker: 'FAIL' }),
      makePortfolioEntry({ ticker: 'OK' }),
    ])
    ;(finnhubQuote as jest.Mock)
      .mockRejectedValueOnce(new Error('rate limit'))
      .mockResolvedValueOnce({ c: 182.5, h: 185, l: 180, o: 181, pc: 179 })
    ;(getGeminiSellAnalysis as jest.Mock).mockResolvedValue({
      results: [{ ticker: 'OK', action: 'HOLD', reason: '모멘텀 유지' }],
    })

    const events: SellStreamEvent[] = []
    await expect(runSellAnalysisPipeline(e => events.push(e))).resolves.not.toThrow()

    const resultEvent = events.find(e => e.type === 'result') as Extract<SellStreamEvent, { type: 'result' }> | undefined
    expect(resultEvent?.data.find(r => r.ticker === 'FAIL')).toBeUndefined()
    expect(resultEvent?.data.find(r => r.ticker === 'OK')).toBeDefined()
  })

  it('sets rsi/macdSignal/bbPosition to null when finnhubCandle fails', async () => {
    ;(getPortfolio as jest.Mock).mockResolvedValue([makePortfolioEntry()])
    ;(finnhubCandle as jest.Mock).mockRejectedValue(new Error('429'))
    const events: SellStreamEvent[] = []
    await runSellAnalysisPipeline(e => events.push(e))
    const resultEvent = events.find(e => e.type === 'result') as Extract<SellStreamEvent, { type: 'result' }> | undefined
    const item = resultEvent?.data[0]
    expect(item?.rsi).toBeNull()
    expect(item?.macdSignal).toBeNull()
    expect(item?.bbPosition).toBeNull()
  })

  it('sets news to [] when finnhubNews fails', async () => {
    ;(getPortfolio as jest.Mock).mockResolvedValue([makePortfolioEntry()])
    ;(finnhubNews as jest.Mock).mockRejectedValue(new Error('error'))
    // still emits result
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
    ;(finnhubQuote as jest.Mock).mockResolvedValue({ c: 182.5, h: 185, l: 180, o: 181, pc: 179 })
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
```

- [ ] **Step 2: 테스트 실패 확인**

Run: `npx jest __tests__/lib/sellAnalyze.test.ts --no-coverage -t "runSellAnalysisPipeline"`
Expected: FAIL — `runSellAnalysisPipeline is not a function`

- [ ] **Step 3: `lib/sellAnalyze.ts` 끝에 `runSellAnalysisPipeline` 추가**

기존 `parseSellResponse` 아래의 `// runSellAnalysisPipeline — Task 5에서 추가` 주석을 아래 코드로 교체:

```ts
export async function runSellAnalysisPipeline(
  emit: (event: SellStreamEvent) => void,
): Promise<void> {
  const entries = await getPortfolio()
  if (entries.length === 0) {
    emit({ type: 'empty' })
    emit({ type: 'done' })
    return
  }

  const market = await getMarketDataCached()
  const promptEntries: SellPromptEntry[] = []
  const alertEvents: { ticker: string; kind: 'target' | 'stopLoss' }[] = []

  for (const entry of entries) {
    emit({ type: 'progress', step: `${entry.ticker} 데이터 수집 중` })

    // 1. finnhubQuote — 실패 시 해당 티커 제외 (returnPct 계산 불가)
    let currentPrice: number
    try {
      const q = await finnhubQuote(entry.ticker)
      currentPrice = q.c
      await sleep(1000)
    } catch (err) {
      console.error(`[sellAnalyze] skipping ${entry.ticker} on quote failure:`, err)
      await sleep(1000)
      continue
    }

    // 2. finnhubCandle — 실패 시 null indicators
    let rsi: number | null = null
    let macdSignal: 'bullish' | 'bearish' | null = null
    let bbPosition: 'upper' | 'middle' | 'lower' | null = null
    try {
      const candle = await finnhubCandle(entry.ticker, 400)
      await sleep(1000)
      if (candle.s !== 'no_data' && candle.c.length > 0) {
        rsi = calcRSI(candle.c)
        const { histogram } = calcMACD(candle.c)
        macdSignal = histogram > 0 ? 'bullish' : 'bearish'
        const bb = calcBollingerBands(candle.c)
        bbPosition =
          currentPrice > bb.upper ? 'upper' :
          currentPrice < bb.lower ? 'lower' : 'middle'
      }
    } catch (err) {
      console.error(`[sellAnalyze] candle error for ${entry.ticker}:`, err)
      await sleep(1000)
    }

    // 3. finnhubNews — 실패 시 빈 배열
    let news: string[] = []
    try {
      const newsItems = await finnhubNews(entry.ticker, 7)
      await sleep(1000)
      news = newsItems.slice(0, 3).map(n => n.headline)
    } catch (err) {
      console.error(`[sellAnalyze] news error for ${entry.ticker}:`, err)
      await sleep(1000)
    }

    const returnPct = ((currentPrice - entry.buyPrice) / entry.buyPrice) * 100
    const alertTriggered = checkAlerts(currentPrice, entry.targetPrice, entry.stopLoss)
    if (alertTriggered) alertEvents.push({ ticker: entry.ticker, kind: alertTriggered })

    promptEntries.push({
      ticker: entry.ticker,
      buyPrice: entry.buyPrice,
      quantity: entry.quantity,
      addedAt: entry.addedAt,
      targetPrice: entry.targetPrice,
      stopLoss: entry.stopLoss,
      currentPrice,
      returnPct,
      rsi,
      macdSignal,
      bbPosition,
      news,
      alertTriggered,
    })
  }

  // alert 이벤트 — 모든 Finnhub 수집 완료 후, Gemini 호출 전
  for (const alert of alertEvents) {
    emit({ type: 'alert', ticker: alert.ticker, kind: alert.kind })
  }

  if (promptEntries.length === 0) {
    emit({ type: 'empty' })
    emit({ type: 'done' })
    return
  }

  emit({ type: 'progress', step: 'Gemini 분석 중' })

  let geminiResults: { ticker: string; action: 'SELL' | 'HOLD'; reason: string }[]
  try {
    const output = await getGeminiSellAnalysis(buildSellPrompt(promptEntries, market))
    const tickers = promptEntries.map(e => e.ticker)
    const resultMap = new Map(output.results.map(r => [r.ticker, r]))
    geminiResults = tickers.map(ticker => {
      const r = resultMap.get(ticker)
      return r
        ? { ticker, action: r.action, reason: r.reason }
        : { ticker, action: 'HOLD' as const, reason: '분석 결과 없음' }
    })
  } catch {
    geminiResults = promptEntries.map(e => ({
      ticker: e.ticker,
      action: 'HOLD' as const,
      reason: 'AI 분석 실패',
    }))
  }

  const resultMap = new Map(geminiResults.map(r => [r.ticker, r]))
  const results: SellAnalysisItem[] = promptEntries.map(e => {
    const r = resultMap.get(e.ticker)!
    return {
      ticker: e.ticker,
      currentPrice: e.currentPrice,
      returnPct: e.returnPct,
      action: r.action,
      reason: r.reason,
      rsi: e.rsi,
      macdSignal: e.macdSignal,
      bbPosition: e.bbPosition,
      alertTriggered: e.alertTriggered,
    }
  })

  results.sort((a, b) => (a.action === 'SELL' && b.action !== 'SELL' ? -1 : 1))

  emit({ type: 'result', data: results })
  emit({ type: 'done' })
}
```

- [ ] **Step 4: 전체 sellAnalyze 테스트 통과 확인**

Run: `npx jest __tests__/lib/sellAnalyze.test.ts --no-coverage`
Expected: PASS (all tests)

- [ ] **Step 5: Commit**

```bash
git add lib/sellAnalyze.ts __tests__/lib/sellAnalyze.test.ts
git commit -m "feat: add runSellAnalysisPipeline with SSE stream"
```

---

## Task 6: API Routes — Portfolio CRUD + Prices

**Files:**
- Create: `app/api/portfolio/route.ts`
- Create: `app/api/portfolio/prices/route.ts`

- [ ] **Step 1: `app/api/portfolio/route.ts` 작성**

```ts
import { NextRequest, NextResponse } from 'next/server'
import { getPortfolio, addEntry, removeEntry, patchEntry } from '@/lib/portfolio'

export const dynamic = 'force-dynamic'

export async function GET() {
  const entries = await getPortfolio()
  return NextResponse.json(entries)
}

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null)
  if (!body) return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })

  const { ticker, buyPrice, quantity } = body
  if (!ticker || typeof ticker !== 'string') {
    return NextResponse.json({ error: 'ticker required' }, { status: 400 })
  }
  if (typeof buyPrice !== 'number' || isNaN(buyPrice) || buyPrice <= 0) {
    return NextResponse.json({ error: 'buyPrice must be a positive number' }, { status: 400 })
  }
  if (typeof quantity !== 'number' || isNaN(quantity) || quantity <= 0 || !Number.isInteger(quantity)) {
    return NextResponse.json({ error: 'quantity must be a positive integer' }, { status: 400 })
  }

  try {
    const entry = await addEntry(ticker.toUpperCase().trim(), buyPrice, quantity)
    return NextResponse.json(entry, { status: 201 })
  } catch (err) {
    const msg = err instanceof Error ? err.message : ''
    if (msg === 'DUPLICATE_TICKER') return NextResponse.json({ error: '이미 존재하는 티커' }, { status: 409 })
    if (msg === 'MAX_EXCEEDED') return NextResponse.json({ error: '최대 20개 초과' }, { status: 400 })
    if (msg === 'TICKER_NOT_FOUND') return NextResponse.json({ error: '유효하지 않은 티커' }, { status: 422 })
    return NextResponse.json({ error: 'Internal error' }, { status: 500 })
  }
}

export async function DELETE(req: NextRequest) {
  const ticker = req.nextUrl.searchParams.get('ticker')
  if (!ticker) return NextResponse.json({ error: 'ticker required' }, { status: 400 })

  try {
    await removeEntry(ticker)
    return NextResponse.json({ ok: true })
  } catch (err) {
    const msg = err instanceof Error ? err.message : ''
    if (msg === 'NOT_FOUND') return NextResponse.json({ error: '존재하지 않는 티커' }, { status: 404 })
    return NextResponse.json({ error: 'Internal error' }, { status: 500 })
  }
}

export async function PATCH(req: NextRequest) {
  const body = await req.json().catch(() => null)
  if (!body) return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })

  const { ticker } = body
  if (!ticker || typeof ticker !== 'string') {
    return NextResponse.json({ error: 'ticker required' }, { status: 400 })
  }

  const updates: { targetPrice?: number | null; stopLoss?: number | null } = {}
  if ('targetPrice' in body) updates.targetPrice = body.targetPrice ?? null
  if ('stopLoss' in body) updates.stopLoss = body.stopLoss ?? null

  try {
    const entry = await patchEntry(ticker, updates)
    return NextResponse.json(entry)
  } catch (err) {
    const msg = err instanceof Error ? err.message : ''
    if (msg === 'NOT_FOUND') return NextResponse.json({ error: '존재하지 않는 티커' }, { status: 404 })
    return NextResponse.json({ error: 'Internal error' }, { status: 500 })
  }
}
```

- [ ] **Step 2: `app/api/portfolio/prices/route.ts` 작성**

```ts
import { NextResponse } from 'next/server'
import YahooFinance from 'yahoo-finance2'
import { getPortfolio } from '@/lib/portfolio'
import type { PortfolioPricesResponse } from '@/lib/portfolioTypes'

export const dynamic = 'force-dynamic'

export async function GET() {
  const entries = await getPortfolio()
  const yf = new YahooFinance()

  // usdKrw 조회 실패 시 500
  let usdKrw: number
  try {
    const fx = await yf.quote('USDKRW=X')
    usdKrw = fx.regularMarketPrice ?? 0
    if (!usdKrw) throw new Error('usdKrw unavailable')
  } catch {
    return NextResponse.json({ error: 'USD/KRW 조회 실패' }, { status: 500 })
  }

  if (entries.length === 0) {
    return NextResponse.json({ usdKrw, prices: [] } satisfies PortfolioPricesResponse)
  }

  const prices = await Promise.all(
    entries.map(async e => {
      try {
        const [quote, summary] = await Promise.all([
          yf.quote(e.ticker),
          yf.quoteSummary(e.ticker, { modules: ['calendarEvents'] }),
        ])
        const currentPrice = quote.regularMarketPrice ?? null
        const rawExDiv = summary.calendarEvents?.exDividendDate
        let exDividendDate: string | null = null
        if (rawExDiv) {
          const d = rawExDiv instanceof Date ? rawExDiv : new Date(rawExDiv)
          exDividendDate = d.toISOString().slice(0, 10)
        }
        return { ticker: e.ticker, currentPrice, exDividendDate }
      } catch {
        return { ticker: e.ticker, currentPrice: null, exDividendDate: null }
      }
    }),
  )

  return NextResponse.json({ usdKrw, prices } satisfies PortfolioPricesResponse)
}
```

- [ ] **Step 3: TypeScript 컴파일 확인**

Run: `npx tsc --noEmit`
Expected: 에러 없음

- [ ] **Step 4: Commit**

```bash
git add app/api/portfolio/route.ts app/api/portfolio/prices/route.ts
git commit -m "feat: add portfolio CRUD and prices API routes"
```

---

## Task 7: SSE Route — `app/api/sell-analyze/route.ts`

**Files:**
- Create: `app/api/sell-analyze/route.ts`

- [ ] **Step 1: `app/api/sell-analyze/route.ts` 작성**

패턴: 기존 `app/api/recommend/route.ts` 와 동일한 SSE 구조.

```ts
import { runSellAnalysisPipeline } from '@/lib/sellAnalyze'
import type { SellStreamEvent } from '@/lib/portfolioTypes'

export const dynamic = 'force-dynamic'

export async function GET() {
  const encoder = new TextEncoder()

  const stream = new ReadableStream({
    async start(controller) {
      function emit(event: SellStreamEvent) {
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`))
      }

      try {
        await runSellAnalysisPipeline(emit)
      } catch (err) {
        emit({ type: 'error', message: String(err) })
        emit({ type: 'done' })
      } finally {
        controller.close()
      }
    },
  })

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    },
  })
}
```

- [ ] **Step 2: TypeScript 컴파일 + 전체 Jest 확인**

Run: `npx tsc --noEmit && npx jest --no-coverage`
Expected: 에러 없음, 전체 테스트 PASS

- [ ] **Step 3: Commit**

```bash
git add app/api/sell-analyze/route.ts
git commit -m "feat: add sell-analyze SSE route"
```

---

## Task 8: Portfolio Page — `app/portfolio/page.tsx`

**Files:**
- Create: `app/portfolio/page.tsx`

- [ ] **Step 1: `app/portfolio/page.tsx` 작성**

3개 섹션: 종목 추가 폼 / 보유 종목 테이블 / 매도 분석.

```tsx
'use client'

import { useState, useEffect, useRef } from 'react'
import type {
  PortfolioEntry,
  SellAnalysisItem,
  SellStreamEvent,
  PortfolioPricesResponse,
} from '@/lib/portfolioTypes'

interface PriceInfo {
  currentPrice: number | null
  exDividendDate: string | null
}

export default function PortfolioPage() {
  const [entries, setEntries] = useState<PortfolioEntry[]>([])
  const [priceMap, setPriceMap] = useState<Record<string, PriceInfo>>({})
  const [usdKrw, setUsdKrw] = useState<number | null>(null)

  // 추가 폼
  const [ticker, setTicker] = useState('')
  const [buyPrice, setBuyPrice] = useState('')
  const [quantity, setQuantity] = useState('')
  const [addError, setAddError] = useState<string | null>(null)
  const [addLoading, setAddLoading] = useState(false)

  // 인라인 수정 상태
  const [editMap, setEditMap] = useState<Record<string, { targetPrice: string; stopLoss: string }>>({})

  // 가격 새로고침
  const [refreshing, setRefreshing] = useState(false)

  // 매도 분석
  const [analyzing, setAnalyzing] = useState(false)
  const [analysisProgress, setAnalysisProgress] = useState<string | null>(null)
  const [analysisResults, setAnalysisResults] = useState<SellAnalysisItem[] | null>(null)
  const [analysisError, setAnalysisError] = useState<string | null>(null)
  const removingRef = useRef<Set<string>>(new Set())

  useEffect(() => {
    fetch('/api/portfolio')
      .then(r => r.json())
      .then((data: PortfolioEntry[]) => {
        setEntries(data)
        setEditMap(buildEditMap(data))
      })
      .catch(console.error)
  }, [])

  function buildEditMap(data: PortfolioEntry[]) {
    return Object.fromEntries(
      data.map(e => [e.ticker, {
        targetPrice: e.targetPrice?.toString() ?? '',
        stopLoss: e.stopLoss?.toString() ?? '',
      }])
    )
  }

  async function refreshPrices() {
    if (refreshing) return
    setRefreshing(true)
    try {
      const res = await fetch('/api/portfolio/prices')
      if (!res.ok) return
      const data: PortfolioPricesResponse = await res.json()
      setUsdKrw(data.usdKrw)
      setPriceMap(prev => {
        const next = { ...prev }
        for (const p of data.prices) {
          next[p.ticker] = {
            currentPrice: p.currentPrice ?? prev[p.ticker]?.currentPrice ?? null,
            exDividendDate: p.exDividendDate ?? prev[p.ticker]?.exDividendDate ?? null,
          }
        }
        return next
      })
    } finally {
      setRefreshing(false)
    }
  }

  async function handleAdd(e: React.FormEvent) {
    e.preventDefault()
    setAddError(null)
    const bp = parseFloat(buyPrice)
    const qty = parseInt(quantity, 10)
    if (!ticker.trim() || isNaN(bp) || isNaN(qty) || bp <= 0 || qty <= 0) {
      setAddError('티커, 매수가, 수량을 올바르게 입력하세요')
      return
    }
    setAddLoading(true)
    try {
      const res = await fetch('/api/portfolio', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ticker: ticker.trim().toUpperCase(), buyPrice: bp, quantity: qty }),
      })
      const data = await res.json()
      if (!res.ok) { setAddError(data.error ?? '추가 실패'); return }
      const newEntry = data as PortfolioEntry
      setEntries(prev => [...prev, newEntry])
      setEditMap(prev => ({ ...prev, [newEntry.ticker]: { targetPrice: '', stopLoss: '' } }))
      setTicker('')
      setBuyPrice('')
      setQuantity('')
    } finally {
      setAddLoading(false)
    }
  }

  async function handleDelete(tickerStr: string) {
    const res = await fetch(`/api/portfolio?ticker=${tickerStr}`, { method: 'DELETE' })
    if (res.ok) {
      setEntries(prev => prev.filter(e => e.ticker !== tickerStr))
      setAnalysisResults(prev => prev ? prev.filter(r => r.ticker !== tickerStr) : null)
    }
  }

  async function handlePatch(tickerStr: string) {
    const edit = editMap[tickerStr]
    if (!edit) return
    const body: Record<string, number | null> = {
      ticker: tickerStr as unknown as number,
      targetPrice: edit.targetPrice ? parseFloat(edit.targetPrice) : null,
      stopLoss: edit.stopLoss ? parseFloat(edit.stopLoss) : null,
    }
    const res = await fetch('/api/portfolio', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ticker: tickerStr, targetPrice: body.targetPrice, stopLoss: body.stopLoss }),
    })
    if (res.ok) {
      const updated = await res.json() as PortfolioEntry
      setEntries(prev => prev.map(e => e.ticker === tickerStr ? updated : e))
    }
  }

  async function handleSellAnalysis() {
    if (analyzing) return
    setAnalyzing(true)
    setAnalysisProgress(null)
    setAnalysisResults(null)
    setAnalysisError(null)

    try {
      const res = await fetch('/api/sell-analyze')
      if (!res.body) throw new Error('No stream body')
      const reader = res.body.getReader()
      const dec = new TextDecoder()
      let buf = ''

      // eslint-disable-next-line no-constant-condition
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        buf += dec.decode(value, { stream: true })
        const chunks = buf.split('\n\n')
        buf = chunks.pop() ?? ''
        for (const chunk of chunks) {
          const raw = chunk.replace(/^data: /, '').trim()
          if (!raw) continue
          const event: SellStreamEvent = JSON.parse(raw)
          if (event.type === 'progress') setAnalysisProgress(event.step)
          else if (event.type === 'alert') sendBrowserNotification(event.ticker, event.kind)
          else if (event.type === 'result') setAnalysisResults(event.data)
          else if (event.type === 'empty') setAnalysisResults([])
          else if (event.type === 'error') setAnalysisError(event.message)
        }
      }
    } catch (err) {
      setAnalysisError(String(err))
    } finally {
      setAnalyzing(false)
      setAnalysisProgress(null)
    }
  }

  function sendBrowserNotification(tickerStr: string, kind: 'target' | 'stopLoss') {
    const msg = kind === 'target' ? `${tickerStr}: 목표가 도달` : `${tickerStr}: 손절가 도달`
    if (!('Notification' in window)) return
    if (Notification.permission === 'granted') {
      new Notification(msg)
    } else if (Notification.permission !== 'denied') {
      Notification.requestPermission().then(p => { if (p === 'granted') new Notification(msg) })
    }
  }

  function calcReturnPct(entry: PortfolioEntry): string | null {
    const price = priceMap[entry.ticker]?.currentPrice
    if (!price) return null
    const pct = ((price - entry.buyPrice) / entry.buyPrice) * 100
    return `${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%`
  }

  function calcProfitKrw(entry: PortfolioEntry): string | null {
    const price = priceMap[entry.ticker]?.currentPrice
    if (!price || !usdKrw) return null
    return ((price - entry.buyPrice) * entry.quantity * usdKrw)
      .toLocaleString('ko-KR', { maximumFractionDigits: 0 })
  }

  const isMax = entries.length >= 20

  return (
    <div className="max-w-6xl mx-auto p-6 space-y-8">
      <h1 className="text-2xl font-bold">포트폴리오</h1>

      {/* ─── 종목 추가 폼 ─── */}
      <section>
        <h2 className="text-lg font-semibold mb-3">종목 추가</h2>
        {isMax && <p className="text-sm text-red-500 mb-2">최대 20개 종목까지 등록 가능합니다.</p>}
        <form onSubmit={handleAdd} className="flex gap-2 flex-wrap items-center">
          <input
            value={ticker}
            onChange={e => setTicker(e.target.value.toUpperCase())}
            placeholder="티커 (예: AAPL)"
            className="border rounded px-3 py-1.5 text-sm w-32"
            disabled={isMax || addLoading}
          />
          <input
            value={buyPrice}
            onChange={e => setBuyPrice(e.target.value)}
            placeholder="매수가 (USD)"
            type="number"
            min="0"
            step="0.01"
            className="border rounded px-3 py-1.5 text-sm w-36"
            disabled={isMax || addLoading}
          />
          <input
            value={quantity}
            onChange={e => setQuantity(e.target.value)}
            placeholder="수량"
            type="number"
            min="1"
            step="1"
            className="border rounded px-3 py-1.5 text-sm w-24"
            disabled={isMax || addLoading}
          />
          <button
            type="submit"
            disabled={isMax || addLoading}
            className="bg-blue-600 text-white px-4 py-1.5 rounded text-sm disabled:opacity-50"
          >
            {addLoading ? '추가 중...' : '추가'}
          </button>
        </form>
        {addError && <p className="text-red-500 text-sm mt-1">{addError}</p>}
      </section>

      {/* ─── 보유 종목 테이블 ─── */}
      <section>
        <div className="flex items-center justify-between mb-3">
          <h2 className="text-lg font-semibold">보유 종목 ({entries.length})</h2>
          <button
            onClick={refreshPrices}
            disabled={refreshing}
            className="text-sm border rounded px-3 py-1 disabled:opacity-50"
          >
            {refreshing ? '조회 중...' : '가격 새로고침'}
          </button>
        </div>

        {entries.length === 0 ? (
          <p className="text-sm text-gray-500">보유 종목이 없습니다.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full text-sm border-collapse">
              <thead>
                <tr className="border-b text-left text-xs text-gray-500">
                  <th className="py-2 px-3">티커</th>
                  <th className="py-2 px-3">매수가</th>
                  <th className="py-2 px-3">현재가</th>
                  <th className="py-2 px-3">수익률</th>
                  <th className="py-2 px-3">수익(KRW)</th>
                  <th className="py-2 px-3">목표가</th>
                  <th className="py-2 px-3">손절가</th>
                  <th className="py-2 px-3">배당락일</th>
                  <th className="py-2 px-3"></th>
                </tr>
              </thead>
              <tbody>
                {entries.map(e => {
                  const ret = calcReturnPct(e)
                  const profit = calcProfitKrw(e)
                  const isPos = ret?.startsWith('+')
                  return (
                    <tr key={e.ticker} className="border-b hover:bg-gray-50">
                      <td className="py-2 px-3">
                        <span className="font-medium">{e.ticker}</span>
                        <br />
                        <span className="text-xs text-gray-400">{e.shortName}</span>
                      </td>
                      <td className="py-2 px-3">${e.buyPrice.toFixed(2)}</td>
                      <td className="py-2 px-3">
                        {priceMap[e.ticker]?.currentPrice != null
                          ? `$${priceMap[e.ticker].currentPrice!.toFixed(2)}`
                          : '-'}
                      </td>
                      <td className={`py-2 px-3 ${isPos ? 'text-green-600' : ret ? 'text-red-500' : ''}`}>
                        {ret ?? '-'}
                      </td>
                      <td className={`py-2 px-3 ${profit && profit.startsWith('-') ? 'text-red-500' : profit ? 'text-green-600' : ''}`}>
                        {profit != null ? `₩${profit}` : '-'}
                      </td>
                      <td className="py-2 px-3">
                        <input
                          value={editMap[e.ticker]?.targetPrice ?? ''}
                          onChange={ev => setEditMap(prev => ({
                            ...prev,
                            [e.ticker]: { ...prev[e.ticker], targetPrice: ev.target.value },
                          }))}
                          onBlur={() => handlePatch(e.ticker)}
                          placeholder="-"
                          type="number"
                          min="0"
                          step="0.01"
                          className="w-20 border rounded px-1 py-0.5 text-xs"
                        />
                      </td>
                      <td className="py-2 px-3">
                        <input
                          value={editMap[e.ticker]?.stopLoss ?? ''}
                          onChange={ev => setEditMap(prev => ({
                            ...prev,
                            [e.ticker]: { ...prev[e.ticker], stopLoss: ev.target.value },
                          }))}
                          onBlur={() => handlePatch(e.ticker)}
                          placeholder="-"
                          type="number"
                          min="0"
                          step="0.01"
                          className="w-20 border rounded px-1 py-0.5 text-xs"
                        />
                      </td>
                      <td className="py-2 px-3 text-xs">
                        {priceMap[e.ticker]?.exDividendDate ?? '-'}
                      </td>
                      <td className="py-2 px-3">
                        <button
                          onClick={() => handleDelete(e.ticker)}
                          className="text-red-500 hover:text-red-700 text-xs"
                        >
                          삭제
                        </button>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* ─── 매도 분석 섹션 ─── */}
      <section>
        <div className="flex items-center gap-4 mb-4">
          <h2 className="text-lg font-semibold">매도 분석</h2>
          <button
            onClick={handleSellAnalysis}
            disabled={analyzing || entries.length === 0}
            className="bg-orange-600 text-white px-4 py-1.5 rounded text-sm disabled:opacity-50"
          >
            {analyzing ? '분석 중...' : '매도 분석 실행'}
          </button>
        </div>

        {analysisProgress && (
          <p className="text-sm text-gray-500 mb-3 animate-pulse">{analysisProgress}</p>
        )}
        {analysisError && (
          <p className="text-sm text-red-500 mb-3">오류: {analysisError}</p>
        )}
        {analysisResults !== null && analysisResults.length === 0 && (
          <p className="text-sm text-gray-500">분석할 종목이 없습니다.</p>
        )}

        {analysisResults && analysisResults.length > 0 && (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {analysisResults.map(result => (
              <div
                key={result.ticker}
                className={`border rounded-lg p-4 space-y-2 ${
                  result.action === 'SELL' ? 'border-red-300 bg-red-50' : 'border-gray-200 bg-white'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="font-semibold">{result.ticker}</span>
                  <span className={`text-xs font-bold px-2 py-0.5 rounded ${
                    result.action === 'SELL' ? 'bg-red-500 text-white' : 'bg-gray-200 text-gray-700'
                  }`}>
                    {result.action}
                  </span>
                </div>

                <p className="text-sm">
                  수익률:{' '}
                  <span className={result.returnPct >= 0 ? 'text-green-600' : 'text-red-500'}>
                    {result.returnPct >= 0 ? '+' : ''}{result.returnPct.toFixed(2)}%
                  </span>
                </p>

                <p className="text-xs text-gray-600 leading-relaxed">{result.reason}</p>

                <div className="text-xs text-gray-500 space-y-0.5">
                  <p>RSI: {result.rsi != null ? result.rsi.toFixed(1) : '-'}</p>
                  <p>MACD: {result.macdSignal ?? '-'}</p>
                  <p>볼린저밴드: {result.bbPosition ?? '-'}</p>
                </div>

                {result.alertTriggered && (
                  <p className="text-xs text-amber-700 font-medium bg-amber-50 rounded px-2 py-1">
                    ⚠️ {result.alertTriggered === 'target' ? '목표가 도달' : '손절가 도달'} — Gemini 판단 참고
                  </p>
                )}

                {result.action === 'SELL' && (
                  <button
                    onClick={async () => {
                      if (removingRef.current.has(result.ticker)) return
                      removingRef.current.add(result.ticker)
                      await handleDelete(result.ticker)
                      removingRef.current.delete(result.ticker)
                    }}
                    className="text-xs text-red-600 border border-red-300 rounded px-2 py-0.5 hover:bg-red-100 w-full"
                  >
                    포트폴리오에서 제거
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  )
}
```

- [ ] **Step 2: TypeScript 컴파일 확인**

Run: `npx tsc --noEmit`
Expected: 에러 없음

- [ ] **Step 3: 전체 테스트 최종 확인**

Run: `npx jest --no-coverage`
Expected: PASS (portfolio, sellAnalyze, returnTracker 포함 전체)

- [ ] **Step 4: Commit**

```bash
git add app/portfolio/page.tsx
git commit -m "feat: add portfolio page with CRUD, prices, and sell analysis"
```
