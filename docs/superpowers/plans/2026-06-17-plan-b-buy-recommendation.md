# Stock Recommendation — Plan B: Buy Recommendation Engine

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Implement the full buy recommendation pipeline: 1-stage Yahoo batch filter → 2-stage Finnhub+Yahoo deep analysis → Gemini 2.5 Flash JSON → SSE streaming → recommendation cards on home page.

**Architecture:** A streaming GET `/api/recommend` handler runs the pipeline server-side. Stage 1 filters ~208 tickers via yahoo-finance2 batch quotes (50 per chunk) down to ≤15 candidates. Stage 2 enriches each candidate with Finnhub candle data + yahoo `quoteSummary` for technicals and fundamentals. Gemini 2.5 Flash picks top 10 in JSON mode. Server-Sent Events stream progress + results to the client. Results cached 1 hour in Redis (`cache:recommend:{nyDate}`); history saved to `history:{nyDate}`.

**Tech Stack:** yahoo-finance2 v3 (`new YahooFinance()`), Finnhub REST API, `@google/generative-ai` 0.24.1, Upstash Redis, Next.js 16 App Router SSE streaming, browser `EventSource`

---

## File Structure

```
lib/
├── indicators.ts         — RSI, MACD, Bollinger, Stochastic, OBV direction, ATR, SMA (pure math)
├── finnhub.ts            — Finnhub REST client: quote, candle, news (1s delay per call)
├── filter.ts             — 1-stage batch filter: chunked yahoo quote → marketCap/volume/52w filter
├── positionSize.ts       — Half Kelly or fixed 2% position sizing
├── collectCandidates.ts  — 2-stage: Finnhub candles + yahoo quoteSummary → CandidateDetail[]
├── gemini.ts             — Gemini 2.5 Flash client: prompt builder + JSON call
└── recommend.ts          — Types + full pipeline orchestrator + cache + history

app/api/recommend/
└── route.ts              — SSE streaming GET handler

components/
├── RecommendButton.tsx   — "분석 실행" client button, manages EventSource
├── RecommendationCard.tsx — single stock recommendation card
└── RecommendationList.tsx — progress display + results list (client component)

Modify:
└── app/page.tsx          — add RecommendButton + RecommendationList below MarketDashboard

Tests:
__tests__/lib/
├── indicators.test.ts
├── filter.test.ts
├── positionSize.test.ts
└── gemini.test.ts
__tests__/components/
└── RecommendationCard.test.tsx
```

---

### Task 1: Technical Indicators Library

**Files:**
- Create: `lib/indicators.ts`
- Create: `__tests__/lib/indicators.test.ts`

- [ ] **Step 1: Write failing tests**

```ts
// __tests__/lib/indicators.test.ts
import {
  calcRSI, calcMACD, calcBollingerBands,
  calcStochastic, calcOBV, calcATR, calcSMA,
} from '@/lib/indicators'

// Helper: generate N linearly rising closes starting from `start` with step `step`
function rising(n: number, start = 100, step = 1): number[] {
  return Array.from({ length: n }, (_, i) => start + i * step)
}
function falling(n: number, start = 100, step = 1): number[] {
  return Array.from({ length: n }, (_, i) => start - i * step)
}

describe('calcRSI', () => {
  it('returns 50 when data is insufficient (< 15 points)', () => {
    expect(calcRSI([100, 101, 102])).toBe(50)
  })

  it('returns ~100 for monotonically rising prices', () => {
    expect(calcRSI(rising(30))).toBeGreaterThan(99)
  })

  it('returns ~0 for monotonically falling prices', () => {
    expect(calcRSI(falling(30))).toBeLessThan(1)
  })

  it('returns value in [0, 100] for mixed prices', () => {
    const closes = [100,102,101,103,102,104,103,105,104,106,105,107,106,108,107,109]
    const rsi = calcRSI(closes)
    expect(rsi).toBeGreaterThanOrEqual(0)
    expect(rsi).toBeLessThanOrEqual(100)
  })
})

describe('calcMACD', () => {
  it('returns zeros when data is insufficient (< 35 points)', () => {
    expect(calcMACD(rising(10))).toEqual({ macd: 0, signal: 0, histogram: 0 })
  })

  it('returns positive macd for steeply rising prices', () => {
    const { macd } = calcMACD(rising(60, 100, 2))
    expect(macd).toBeGreaterThan(0)
  })

  it('returns negative macd for steeply falling prices', () => {
    const { macd } = calcMACD(falling(60, 200, 2))
    expect(macd).toBeLessThan(0)
  })
})

describe('calcBollingerBands', () => {
  it('returns {price, price, price} when data is insufficient', () => {
    const result = calcBollingerBands([100, 101, 102], 20)
    expect(result.upper).toBe(102)
    expect(result.middle).toBe(102)
    expect(result.lower).toBe(102)
  })

  it('returns symmetric bands for flat prices', () => {
    const closes = Array(20).fill(100)
    const { upper, middle, lower } = calcBollingerBands(closes)
    expect(middle).toBe(100)
    expect(upper).toBe(100)
    expect(lower).toBe(100)
  })

  it('returns upper > middle > lower for mixed prices', () => {
    const closes = [98,102,99,103,100,104,101,105,102,106,103,107,104,108,105,109,106,110,107,111]
    const { upper, middle, lower } = calcBollingerBands(closes)
    expect(upper).toBeGreaterThan(middle)
    expect(middle).toBeGreaterThan(lower)
  })
})

describe('calcStochastic', () => {
  it('returns 100 when close equals highest high', () => {
    const highs = Array(14).fill(110)
    const lows = Array(14).fill(90)
    const closes = [...Array(13).fill(100), 110]
    expect(calcStochastic(highs, lows, closes)).toBe(100)
  })

  it('returns 0 when close equals lowest low', () => {
    const highs = Array(14).fill(110)
    const lows = Array(14).fill(90)
    const closes = [...Array(13).fill(100), 90]
    expect(calcStochastic(highs, lows, closes)).toBe(0)
  })

  it('returns 50 when close is midpoint', () => {
    const highs = Array(14).fill(110)
    const lows = Array(14).fill(90)
    const closes = [...Array(13).fill(100), 100]
    expect(calcStochastic(highs, lows, closes)).toBe(50)
  })
})

describe('calcOBV', () => {
  it('returns neutral for insufficient data', () => {
    expect(calcOBV([100, 101], [1000, 1100])).toBe('neutral')
  })

  it('returns rising when prices consistently rise with volume', () => {
    const closes = rising(10, 100)
    const volumes = Array(10).fill(1_000_000)
    expect(calcOBV(closes, volumes)).toBe('rising')
  })

  it('returns falling when prices consistently fall', () => {
    const closes = falling(10, 100)
    const volumes = Array(10).fill(1_000_000)
    expect(calcOBV(closes, volumes)).toBe('falling')
  })
})

describe('calcATR', () => {
  it('returns 0 when data is insufficient', () => {
    expect(calcATR([110], [90], [100])).toBe(0)
  })

  it('returns correct ATR for uniform true ranges', () => {
    // H=105, L=95, prevClose=100 → TR=10 for all bars
    const n = 20
    const highs = Array(n).fill(105)
    const lows = Array(n).fill(95)
    const closes = Array(n).fill(100)
    expect(calcATR(highs, lows, closes, 14)).toBeCloseTo(10, 1)
  })
})

describe('calcSMA', () => {
  it('returns last value when data is insufficient', () => {
    expect(calcSMA([100, 101, 102], 20)).toBe(102)
  })

  it('returns correct average for exactly period points', () => {
    const closes = [100, 102, 104, 106, 108]
    expect(calcSMA(closes, 5)).toBe(104)
  })

  it('uses only last `period` values', () => {
    const closes = [1, 2, 3, 100, 102, 104]
    expect(calcSMA(closes, 3)).toBeCloseTo(102, 5)
  })
})
```

- [ ] **Step 2: Run tests to verify they fail**

```bash
npx jest --testPathPatterns="indicators" 2>&1 | tail -5
```

Expected: FAIL — `Cannot find module '@/lib/indicators'`

- [ ] **Step 3: Create `lib/indicators.ts`**

```ts
// lib/indicators.ts

// Internal EMA helper — returns array of EMA values starting after `period` seed
function ema(values: number[], period: number): number[] {
  if (values.length < period) return []
  const k = 2 / (period + 1)
  let seed = values.slice(0, period).reduce((a, b) => a + b, 0) / period
  const result = [seed]
  for (let i = period; i < values.length; i++) {
    seed = values[i] * k + seed * (1 - k)
    result.push(seed)
  }
  return result
}

export function calcSMA(closes: number[], period: number): number {
  if (closes.length === 0) return 0
  if (closes.length < period) return closes[closes.length - 1]
  return closes.slice(-period).reduce((a, b) => a + b, 0) / period
}

export function calcRSI(closes: number[], period = 14): number {
  if (closes.length < period + 1) return 50

  let avgGain = 0
  let avgLoss = 0

  for (let i = 1; i <= period; i++) {
    const diff = closes[i] - closes[i - 1]
    if (diff > 0) avgGain += diff
    else avgLoss -= diff
  }
  avgGain /= period
  avgLoss /= period

  for (let i = period + 1; i < closes.length; i++) {
    const diff = closes[i] - closes[i - 1]
    avgGain = (avgGain * (period - 1) + Math.max(diff, 0)) / period
    avgLoss = (avgLoss * (period - 1) + Math.max(-diff, 0)) / period
  }

  if (avgLoss === 0) return 100
  if (avgGain === 0) return 0
  const rs = avgGain / avgLoss
  return 100 - 100 / (1 + rs)
}

export function calcMACD(closes: number[]): {
  macd: number
  signal: number
  histogram: number
} {
  if (closes.length < 35) return { macd: 0, signal: 0, histogram: 0 }

  const ema12 = ema(closes, 12) // length = closes.length - 11
  const ema26 = ema(closes, 26) // length = closes.length - 25
  const offset = ema12.length - ema26.length // = 14

  const macdLine = ema26.map((v, i) => ema12[i + offset] - v)
  if (macdLine.length < 9) return { macd: 0, signal: 0, histogram: 0 }

  const signalLine = ema(macdLine, 9)

  const macdVal = macdLine[macdLine.length - 1]
  const signalVal = signalLine[signalLine.length - 1]
  return { macd: macdVal, signal: signalVal, histogram: macdVal - signalVal }
}

export function calcBollingerBands(
  closes: number[],
  period = 20,
  stdDev = 2
): { upper: number; middle: number; lower: number } {
  const last = closes[closes.length - 1] ?? 0
  if (closes.length < period) return { upper: last, middle: last, lower: last }

  const slice = closes.slice(-period)
  const middle = slice.reduce((a, b) => a + b, 0) / period
  const variance = slice.reduce((a, b) => a + (b - middle) ** 2, 0) / period
  const sd = Math.sqrt(variance)
  return { upper: middle + stdDev * sd, middle, lower: middle - stdDev * sd }
}

export function calcStochastic(
  highs: number[],
  lows: number[],
  closes: number[],
  period = 14
): number {
  if (closes.length < period) return 50
  const highSlice = highs.slice(-period)
  const lowSlice = lows.slice(-period)
  const highestHigh = Math.max(...highSlice)
  const lowestLow = Math.min(...lowSlice)
  if (highestHigh === lowestLow) return 50
  return ((closes[closes.length - 1] - lowestLow) / (highestHigh - lowestLow)) * 100
}

export function calcOBV(
  closes: number[],
  volumes: number[]
): 'rising' | 'falling' | 'neutral' {
  if (closes.length < 6) return 'neutral'

  const obv: number[] = [0]
  for (let i = 1; i < closes.length; i++) {
    if (closes[i] > closes[i - 1]) obv.push(obv[i - 1] + volumes[i])
    else if (closes[i] < closes[i - 1]) obv.push(obv[i - 1] - volumes[i])
    else obv.push(obv[i - 1])
  }

  const recent = obv[obv.length - 1]
  const past = obv[obv.length - 6]
  if (recent > past * 1.02) return 'rising'
  if (recent < past * 0.98) return 'falling'
  return 'neutral'
}

export function calcATR(
  highs: number[],
  lows: number[],
  closes: number[],
  period = 14
): number {
  if (closes.length < period + 1) return 0

  const trs: number[] = []
  for (let i = 1; i < closes.length; i++) {
    const tr = Math.max(
      highs[i] - lows[i],
      Math.abs(highs[i] - closes[i - 1]),
      Math.abs(lows[i] - closes[i - 1])
    )
    trs.push(tr)
  }
  return trs.slice(-period).reduce((a, b) => a + b, 0) / period
}
```

- [ ] **Step 4: Run tests to verify they pass**

```bash
npx jest --testPathPatterns="indicators" 2>&1 | tail -5
```

Expected: PASS (16 tests)

- [ ] **Step 5: Commit**

```bash
git add lib/indicators.ts __tests__/lib/indicators.test.ts
git commit -m "feat: add technical indicators library (RSI, MACD, Bollinger, Stochastic, OBV, ATR)"
```

---

### Task 2: Finnhub API Client

**Files:**
- Create: `lib/finnhub.ts`

No unit tests — this is a thin HTTP wrapper. Integration is tested manually after Task 8.

- [ ] **Step 1: Create `lib/finnhub.ts`**

```ts
// lib/finnhub.ts

export interface FinnhubCandle {
  c: number[] // closes
  h: number[] // highs
  l: number[] // lows
  o: number[] // opens
  t: number[] // timestamps (unix)
  v: number[] // volumes
  s: 'ok' | 'no_data'
}

export interface FinnhubNewsItem {
  headline: string
  datetime: number
  source: string
}

const BASE = 'https://finnhub.io/api/v1'

function token(): string {
  const t = process.env.FINNHUB_API_KEY
  if (!t) throw new Error('Missing FINNHUB_API_KEY')
  return t
}

async function get<T>(path: string): Promise<T> {
  const res = await fetch(`${BASE}${path}&token=${token()}`, { cache: 'no-store' })
  if (!res.ok) throw new Error(`Finnhub ${path}: HTTP ${res.status}`)
  return res.json() as Promise<T>
}

// 1-second delay between calls to stay within 60 calls/min
export function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms))
}

export async function finnhubCandle(ticker: string, calendarDays = 400): Promise<FinnhubCandle> {
  const to = Math.floor(Date.now() / 1000)
  const from = to - calendarDays * 24 * 60 * 60
  return get<FinnhubCandle>(
    `/stock/candle?symbol=${encodeURIComponent(ticker)}&resolution=D&from=${from}&to=${to}`
  )
}

export async function finnhubNews(ticker: string, days = 7): Promise<FinnhubNewsItem[]> {
  const to = new Date()
  const from = new Date()
  from.setDate(from.getDate() - days)
  const fmt = (d: Date) => d.toISOString().split('T')[0]
  const items = await get<FinnhubNewsItem[]>(
    `/company-news?symbol=${encodeURIComponent(ticker)}&from=${fmt(from)}&to=${fmt(to)}`
  )
  return Array.isArray(items) ? items.slice(0, 5) : []
}
```

- [ ] **Step 2: Commit**

```bash
git add lib/finnhub.ts
git commit -m "feat: add Finnhub REST client (candle, news)"
```

---

### Task 3: 1-Stage Batch Filter

**Files:**
- Create: `lib/filter.ts`
- Create: `__tests__/lib/filter.test.ts`

- [ ] **Step 1: Write failing tests**

```ts
// __tests__/lib/filter.test.ts
jest.mock('@/lib/redis', () => ({
  __esModule: true,
  default: { get: jest.fn().mockResolvedValue(null), set: jest.fn().mockResolvedValue('OK') },
}))

jest.mock('yahoo-finance2', () => ({
  __esModule: true,
  default: jest.fn().mockImplementation(() => ({ quote: jest.fn() })),
}))

import YahooFinance from 'yahoo-finance2'
import { runBatchFilter } from '@/lib/filter'

const mockQuote = YahooFinance as jest.MockedClass<typeof YahooFinance>

function makeQuote(overrides: Record<string, unknown> = {}) {
  return {
    symbol: 'TEST',
    shortName: 'Test Corp',
    regularMarketPrice: 100,
    marketCap: 10_000_000_000, // 10B
    regularMarketVolume: 6_000_000,
    averageDailyVolume3Month: 2_000_000, // volumeRatio = 3.0
    fiftyTwoWeekLow: 80,  // price 100 is +25% above low
    ...overrides,
  }
}

describe('runBatchFilter', () => {
  beforeEach(() => jest.clearAllMocks())

  it('returns empty array when no tickers pass filters', async () => {
    mockQuote.prototype.quote = jest.fn().mockResolvedValue([
      makeQuote({ marketCap: 1_000_000_000 }), // fails marketCap filter
    ])
    const result = await runBatchFilter()
    expect(result).toEqual([])
  })

  it('keeps tickers passing all 3 filters', async () => {
    mockQuote.prototype.quote = jest.fn().mockResolvedValue([makeQuote()])
    const result = await runBatchFilter()
    expect(result.length).toBeGreaterThan(0)
    expect(result[0].ticker).toBe('TEST')
  })

  it('rejects tickers below $5B marketCap', async () => {
    mockQuote.prototype.quote = jest.fn().mockResolvedValue([
      makeQuote({ marketCap: 4_999_999_999 }),
    ])
    expect(await runBatchFilter()).toHaveLength(0)
  })

  it('rejects tickers with volume < 2x 3-month average', async () => {
    mockQuote.prototype.quote = jest.fn().mockResolvedValue([
      makeQuote({ regularMarketVolume: 1_999_999, averageDailyVolume3Month: 1_000_000 }),
    ])
    expect(await runBatchFilter()).toHaveLength(0)
  })

  it('rejects tickers within 10% of 52-week low', async () => {
    mockQuote.prototype.quote = jest.fn().mockResolvedValue([
      makeQuote({ regularMarketPrice: 100, fiftyTwoWeekLow: 95 }), // only +5.3% above low
    ])
    expect(await runBatchFilter()).toHaveLength(0)
  })

  it('returns at most 15 candidates sorted by volumeRatio desc', async () => {
    const quotes = Array.from({ length: 20 }, (_, i) => makeQuote({
      symbol: `T${i}`,
      regularMarketVolume: (i + 1) * 1_000_000,
      averageDailyVolume3Month: 300_000,
    }))
    mockQuote.prototype.quote = jest.fn().mockResolvedValue(quotes)
    const result = await runBatchFilter()
    expect(result.length).toBeLessThanOrEqual(15)
    // sorted desc by volumeRatio
    for (let i = 1; i < result.length; i++) {
      expect(result[i - 1].volumeRatio).toBeGreaterThanOrEqual(result[i].volumeRatio)
    }
  })

  it('falls back to 1.5x volume threshold when 2x finds nothing', async () => {
    // 1.8x volume — passes 1.5x but not 2x
    mockQuote.prototype.quote = jest.fn().mockResolvedValue([
      makeQuote({ regularMarketVolume: 1_800_000, averageDailyVolume3Month: 1_000_000 }),
    ])
    const result = await runBatchFilter()
    expect(result.length).toBe(1)
    expect(result[0].ticker).toBe('TEST')
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

```bash
npx jest --testPathPatterns="filter" 2>&1 | tail -5
```

Expected: FAIL — `Cannot find module '@/lib/filter'`

- [ ] **Step 3: Create `lib/filter.ts`**

```ts
// lib/filter.ts
import YahooFinance from 'yahoo-finance2'
import { getTickers } from '@/lib/tickers'

export interface FilterCandidate {
  ticker: string
  shortName: string
  currentPrice: number
  marketCap: number
  volumeRatio: number // regularMarketVolume / averageDailyVolume3Month
  priceAbove52wLowPct: number // ((price - 52wLow) / 52wLow) * 100
}

const MARKET_CAP_MIN = 5_000_000_000 // $5B
const PRICE_ABOVE_52W_LOW_MIN = 10 // +10%
const VOLUME_THRESHOLD_PRIMARY = 2.0
const VOLUME_THRESHOLD_FALLBACK = 1.5
const MAX_CANDIDATES = 15
const CHUNK_SIZE = 50

async function fetchAllQuotes() {
  const yf = new YahooFinance()
  const tickers = getTickers()
  const results: Array<{
    symbol?: string
    shortName?: string
    regularMarketPrice?: number
    marketCap?: number
    regularMarketVolume?: number
    averageDailyVolume3Month?: number
    fiftyTwoWeekLow?: number
  }> = []

  for (let i = 0; i < tickers.length; i += CHUNK_SIZE) {
    const chunk = tickers.slice(i, i + CHUNK_SIZE)
    const quotes = await yf.quote(chunk)
    results.push(...(quotes as typeof results))
  }
  return results
}

function applyFilter(
  quotes: ReturnType<typeof fetchAllQuotes> extends Promise<infer T> ? T : never,
  volumeThreshold: number
): FilterCandidate[] {
  const candidates: FilterCandidate[] = []

  for (const q of quotes) {
    const price = q.regularMarketPrice
    const cap = q.marketCap
    const vol = q.regularMarketVolume
    const avg3m = q.averageDailyVolume3Month
    const low52w = q.fiftyTwoWeekLow

    if (!price || !cap || !vol || !avg3m || !low52w) continue
    if (cap < MARKET_CAP_MIN) continue
    if (vol < avg3m * volumeThreshold) continue
    if (price < low52w * (1 + PRICE_ABOVE_52W_LOW_MIN / 100)) continue

    candidates.push({
      ticker: q.symbol ?? '',
      shortName: q.shortName ?? q.symbol ?? '',
      currentPrice: price,
      marketCap: cap,
      volumeRatio: vol / avg3m,
      priceAbove52wLowPct: ((price - low52w) / low52w) * 100,
    })
  }

  return candidates
    .sort((a, b) => b.volumeRatio - a.volumeRatio)
    .slice(0, MAX_CANDIDATES)
}

export async function runBatchFilter(): Promise<FilterCandidate[]> {
  const quotes = await fetchAllQuotes()

  let candidates = applyFilter(quotes, VOLUME_THRESHOLD_PRIMARY)
  if (candidates.length === 0) {
    candidates = applyFilter(quotes, VOLUME_THRESHOLD_FALLBACK)
  }
  return candidates
}
```

- [ ] **Step 4: Run tests to verify they pass**

```bash
npx jest --testPathPatterns="filter" 2>&1 | tail -5
```

Expected: PASS (7 tests)

- [ ] **Step 5: Commit**

```bash
git add lib/filter.ts __tests__/lib/filter.test.ts
git commit -m "feat: add 1-stage batch filter (marketCap/volume/52wLow, chunks of 50)"
```

---

### Task 4: Position Size Calculator

**Files:**
- Create: `lib/positionSize.ts`
- Create: `__tests__/lib/positionSize.test.ts`

- [ ] **Step 1: Write failing tests**

```ts
// __tests__/lib/positionSize.test.ts
import { calcPositionSize, type HistoryRecord } from '@/lib/positionSize'

function makeHistory(
  winCount: number,
  lossCount: number,
  avgWinPct = 10,
  avgLossPct = 5
): HistoryRecord[] {
  const records: HistoryRecord[] = []
  for (let i = 0; i < winCount; i++) {
    records.push({ ticker: `W${i}`, price: 100, confidence: 7, returnPct: avgWinPct })
  }
  for (let i = 0; i < lossCount; i++) {
    records.push({ ticker: `L${i}`, price: 100, confidence: 7, returnPct: -avgLossPct })
  }
  return records
}

describe('calcPositionSize', () => {
  it('returns 2% when history has fewer than 100 completed records', () => {
    expect(calcPositionSize(8, makeHistory(30, 20))).toBe(2)
  })

  it('returns 2% when history array is empty', () => {
    expect(calcPositionSize(7, [])).toBe(2)
  })

  it('returns 2% when history has exactly 99 completed records', () => {
    expect(calcPositionSize(8, makeHistory(60, 39))).toBe(2)
  })

  it('uses Half Kelly when history has 100+ completed records', () => {
    // 60 wins, 40 losses: win_rate=0.6, avg_rr=10/5=2
    // Half Kelly = (0.6 - 0.4/2) / 2 = (0.6 - 0.2) / 2 = 0.2 = 20%
    // Confidence 8/10: 20% × 0.8 = 16% → capped at 10%
    const history = makeHistory(60, 40, 10, 5)
    const result = calcPositionSize(8, history)
    expect(result).toBe(10) // capped at 10%
  })

  it('returns 0 when Half Kelly is negative (poor history)', () => {
    // 30 wins, 70 losses: win_rate=0.3, avg_rr=1
    // Half Kelly = (0.3 - 0.7/1) / 2 = -0.2 → 0%
    const history = makeHistory(30, 70, 5, 5)
    const result = calcPositionSize(8, history)
    expect(result).toBe(0)
  })

  it('caps result at 10%', () => {
    // Very high win rate
    const history = makeHistory(90, 10, 20, 1)
    const result = calcPositionSize(10, history)
    expect(result).toBeLessThanOrEqual(10)
  })

  it('applies confidence adjustment (lower confidence → smaller size)', () => {
    const history = makeHistory(70, 30, 10, 3)
    const highConf = calcPositionSize(9, history)
    const lowConf = calcPositionSize(5, history)
    // Both use Half Kelly but with different confidence multipliers
    if (highConf > 0 && lowConf > 0) {
      expect(highConf).toBeGreaterThanOrEqual(lowConf)
    }
  })

  it('uses 1.0 avg_rr when there are no losses (avoids division by zero)', () => {
    const history = makeHistory(100, 0, 10, 5)
    const result = calcPositionSize(8, history)
    // win_rate=1.0, avg_rr=1.0 (default): Half Kelly=(1-0/1)/2=0.5=50% → capped at 10%
    expect(result).toBe(10)
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

```bash
npx jest --testPathPatterns="positionSize" 2>&1 | tail -5
```

Expected: FAIL — `Cannot find module '@/lib/positionSize'`

- [ ] **Step 3: Create `lib/positionSize.ts`**

```ts
// lib/positionSize.ts

export interface HistoryRecord {
  ticker: string
  price: number
  confidence: number
  returnPct?: number // undefined = not yet elapsed (7 trading days)
}

const FIXED_PCT = 2
const MAX_PCT = 10
const MIN_HISTORY_FOR_KELLY = 100

export function calcPositionSize(
  confidence: number, // 1-10 from Gemini
  history: HistoryRecord[]
): number {
  // Only use completed records (returnPct is defined)
  const completed = history.filter(r => r.returnPct !== undefined)

  if (completed.length < MIN_HISTORY_FOR_KELLY) return FIXED_PCT

  const wins = completed.filter(r => (r.returnPct ?? 0) > 0)
  const losses = completed.filter(r => (r.returnPct ?? 0) <= 0)

  const winRate = wins.length / completed.length
  const avgWin = wins.length > 0
    ? wins.reduce((s, r) => s + (r.returnPct ?? 0), 0) / wins.length
    : 0
  const avgLoss = losses.length > 0
    ? Math.abs(losses.reduce((s, r) => s + (r.returnPct ?? 0), 0) / losses.length)
    : 1 // default 1.0 to avoid division by zero

  const avgRR = avgLoss > 0 ? avgWin / avgLoss : 1

  // Half Kelly formula
  const halfKelly = (winRate - (1 - winRate) / avgRR) / 2

  if (halfKelly <= 0) return 0

  // Apply confidence adjustment (confidence/10) and cap
  const adjusted = halfKelly * 100 * (confidence / 10)
  return Math.min(Math.round(adjusted * 10) / 10, MAX_PCT)
}
```

- [ ] **Step 4: Run tests to verify they pass**

```bash
npx jest --testPathPatterns="positionSize" 2>&1 | tail -5
```

Expected: PASS (7 tests)

- [ ] **Step 5: Commit**

```bash
git add lib/positionSize.ts __tests__/lib/positionSize.test.ts
git commit -m "feat: add Half Kelly position size calculator"
```

---

### Task 5: Candidate Data Collector

**Files:**
- Create: `lib/collectCandidates.ts`

No unit tests — depends on both Finnhub and yahoo-finance2. Integration-tested after Task 8.

- [ ] **Step 1: Create `lib/collectCandidates.ts`**

Note: before writing, check `node_modules/yahoo-finance2/esm/src/modules/quoteSummary-iface.d.ts` for exact field names. Key confirmed types: `financialData.returnOnEquity`, `financialData.revenueGrowth`, `financialData.freeCashflow`, `financialData.operatingMargins`, `financialData.grossMargins`, `financialData.earningsGrowth`, `financialData.targetMeanPrice`, `defaultKeyStatistics.forwardPE`, `defaultKeyStatistics.pegRatio`, `defaultKeyStatistics.priceToBook`, `defaultKeyStatistics.beta`, `defaultKeyStatistics.shortPercentOfFloat`, `defaultKeyStatistics.shortRatio`, `summaryDetail.priceToSalesTrailing12Months`, `earningsHistory.history[0].surprisePercent`, `earningsTrend.trend[0].epsRevisions.upLast90days/downLast90days`, `recommendationTrend.trend[0].{strongBuy,buy,hold,sell,strongSell}`, `insiderTransactions.transactions[].{value,shares,startDate}`, `institutionOwnership.ownershipList[].pctChange`, `calendarEvents.earnings.earningsDate[0]`.

```ts
// lib/collectCandidates.ts
import YahooFinance from 'yahoo-finance2'
import {
  finnhubCandle, finnhubNews, sleep,
  type FinnhubCandle, type FinnhubNewsItem,
} from '@/lib/finnhub'
import {
  calcRSI, calcMACD, calcBollingerBands,
  calcStochastic, calcOBV, calcATR, calcSMA,
} from '@/lib/indicators'
import type { FilterCandidate } from '@/lib/filter'

export interface TechnicalData {
  rsi: number
  macdLine: number
  macdSignal: number
  macdHistogram: number
  bollingerUpper: number
  bollingerMiddle: number
  bollingerLower: number
  stochastic: number
  obv: 'rising' | 'falling' | 'neutral'
  atr: number
  ma20: number
  ma50: number
  ma200: number
  relativeStrengthVsSpy: number // stock 3m return - SPY 3m return
}

export interface CandidateDetail extends FilterCandidate {
  technicals: TechnicalData
  newsHeadlines: string[]
  // Fundamentals from yahoo quoteSummary
  per: number | null
  peg: number | null
  pbr: number | null
  ps: number | null
  roe: number | null
  operatingMargin: number | null
  grossMargin: number | null
  netMargin: number | null
  fcf: number | null
  fcfYield: number | null
  revenueGrowth: number | null
  epsGrowth: number | null
  epsRevisionNet90d: number | null // upLast90days - downLast90days
  analystTargetPrice: number | null
  analystBuyPct: number | null
  insiderBuyValue30d: number | null
  institutionPctChangeAvg: number | null
  shortPercent: number | null
  daysToCover: number | null
  beta: number | null
  earningsWarning: boolean // next earnings within 3 days
  epsSurprisePct: number | null // most recent quarter
}

function calcTechnicals(candle: FinnhubCandle, spyCandle: FinnhubCandle): TechnicalData {
  const { c: closes, h: highs, l: lows, v: volumes } = candle
  const { macd, signal, histogram } = calcMACD(closes)
  const bb = calcBollingerBands(closes)
  // 3-month return: ~63 trading days back
  const i63 = Math.max(0, closes.length - 64)
  const stockReturn = closes.length > 1
    ? ((closes[closes.length - 1] - closes[i63]) / closes[i63]) * 100
    : 0
  const { c: spyCloses } = spyCandle
  const s63 = Math.max(0, spyCloses.length - 64)
  const spyReturn = spyCloses.length > 1
    ? ((spyCloses[spyCloses.length - 1] - spyCloses[s63]) / spyCloses[s63]) * 100
    : 0

  return {
    rsi: calcRSI(closes),
    macdLine: macd,
    macdSignal: signal,
    macdHistogram: histogram,
    bollingerUpper: bb.upper,
    bollingerMiddle: bb.middle,
    bollingerLower: bb.lower,
    stochastic: calcStochastic(highs, lows, closes),
    obv: calcOBV(closes, volumes),
    atr: calcATR(highs, lows, closes),
    ma20: calcSMA(closes, 20),
    ma50: calcSMA(closes, 50),
    ma200: calcSMA(closes, 200),
    relativeStrengthVsSpy: stockReturn - spyReturn,
  }
}

function extractFundamentals(summary: Awaited<ReturnType<InstanceType<typeof YahooFinance>['quoteSummary']>>) {
  const fd = summary.financialData
  const ks = summary.defaultKeyStatistics
  const sd = summary.summaryDetail
  const rt = summary.recommendationTrend?.trend?.[0]
  const totalRec = (rt?.strongBuy ?? 0) + (rt?.buy ?? 0) + (rt?.hold ?? 0) +
    (rt?.sell ?? 0) + (rt?.strongSell ?? 0)
  const buyCount = (rt?.strongBuy ?? 0) + (rt?.buy ?? 0)

  const revisions = summary.earningsTrend?.trend?.[0]?.epsRevisions
  const epsSurprise = summary.earningsHistory?.history?.[0]?.surprisePercent ?? null

  const insiderTrades = summary.insiderTransactions?.transactions ?? []
  const thirtyDaysAgo = Date.now() - 30 * 24 * 60 * 60 * 1000
  const insiderBuys = insiderTrades.filter(t =>
    new Date(t.startDate).getTime() > thirtyDaysAgo && (t.shares ?? 0) > 0 && (t.value ?? 0) > 0
  )
  const insiderBuyValue = insiderBuys.length > 0
    ? insiderBuys.reduce((s, t) => s + (t.value ?? 0), 0)
    : null

  const ownershipList = summary.institutionOwnership?.ownershipList ?? []
  const pctChanges = ownershipList.map(o => o.pctChange ?? 0).filter(v => v !== 0)
  const institutionPctChangeAvg = pctChanges.length > 0
    ? pctChanges.reduce((a, b) => a + b, 0) / pctChanges.length
    : null

  const earningsDates = summary.calendarEvents?.earnings?.earningsDate ?? []
  const nextEarnings = earningsDates[0] ? new Date(earningsDates[0]) : null
  const threeDays = 3 * 24 * 60 * 60 * 1000
  const earningsWarning = nextEarnings
    ? nextEarnings.getTime() - Date.now() <= threeDays && nextEarnings.getTime() > Date.now()
    : false

  const fcf = fd?.freeCashflow ?? null
  const mcap = ks?.marketCap ?? null
  const fcfYield = fcf !== null && mcap !== null && mcap > 0 ? (fcf / mcap) * 100 : null

  return {
    per: ks?.forwardPE ?? null,
    peg: ks?.pegRatio ?? null,
    pbr: ks?.priceToBook ?? null,
    ps: sd?.priceToSalesTrailing12Months ?? null,
    roe: fd?.returnOnEquity !== undefined ? fd.returnOnEquity * 100 : null,
    operatingMargin: fd?.operatingMargins !== undefined ? fd.operatingMargins * 100 : null,
    grossMargin: fd?.grossMargins !== undefined ? fd.grossMargins * 100 : null,
    netMargin: fd?.profitMargins !== undefined ? fd.profitMargins * 100 : null,
    fcf,
    fcfYield,
    revenueGrowth: fd?.revenueGrowth !== undefined ? fd.revenueGrowth * 100 : null,
    epsGrowth: fd?.earningsGrowth !== undefined ? fd.earningsGrowth * 100 : null,
    epsRevisionNet90d: revisions
      ? (revisions.upLast90days ?? 0) - (revisions.downLast90days ?? 0)
      : null,
    analystTargetPrice: fd?.targetMeanPrice ?? null,
    analystBuyPct: totalRec > 0 ? (buyCount / totalRec) * 100 : null,
    insiderBuyValue30d: insiderBuyValue,
    institutionPctChangeAvg,
    shortPercent: ks?.shortPercentOfFloat !== undefined ? ks.shortPercentOfFloat * 100 : null,
    daysToCover: ks?.shortRatio ?? null,
    beta: ks?.beta ?? null,
    earningsWarning,
    epsSurprisePct: epsSurprise !== undefined ? epsSurprise * 100 : null,
  }
}

export async function collectCandidates(
  candidates: FilterCandidate[]
): Promise<CandidateDetail[]> {
  const yf = new YahooFinance()

  // Fetch SPY candles once for relative strength calculation
  await sleep(1000)
  const spyCandle = await finnhubCandle('SPY', 400)

  const results: CandidateDetail[] = []

  for (const candidate of candidates) {
    try {
      await sleep(1000)
      const candle = await finnhubCandle(candidate.ticker, 400)
      await sleep(1000)
      const news = await finnhubNews(candidate.ticker, 7)

      let technicals: TechnicalData
      if (candle.s === 'ok' && candle.c.length >= 15) {
        technicals = calcTechnicals(candle, spyCandle.s === 'ok' ? spyCandle : { c: [], h: [], l: [], o: [], t: [], v: [], s: 'no_data' })
      } else {
        // Fallback: all zeros if candle data unavailable
        technicals = {
          rsi: 50, macdLine: 0, macdSignal: 0, macdHistogram: 0,
          bollingerUpper: candidate.currentPrice, bollingerMiddle: candidate.currentPrice,
          bollingerLower: candidate.currentPrice, stochastic: 50, obv: 'neutral',
          atr: 0, ma20: candidate.currentPrice, ma50: candidate.currentPrice,
          ma200: candidate.currentPrice, relativeStrengthVsSpy: 0,
        }
      }

      const summary = await yf.quoteSummary(candidate.ticker, {
        modules: [
          'financialData', 'defaultKeyStatistics', 'summaryDetail',
          'earningsHistory', 'earningsTrend', 'recommendationTrend',
          'insiderTransactions', 'institutionOwnership', 'calendarEvents',
        ],
      })
      await sleep(1000)

      const fundamentals = extractFundamentals(summary)
      const newsHeadlines = news.map(n => n.headline).slice(0, 5)

      results.push({ ...candidate, technicals, newsHeadlines, ...fundamentals })
    } catch (err) {
      console.error(`[collectCandidates] skipping ${candidate.ticker}:`, err)
      // Skip this candidate rather than failing the whole pipeline
    }
  }

  return results
}
```

- [ ] **Step 2: Commit**

```bash
git add lib/collectCandidates.ts
git commit -m "feat: add 2-stage candidate data collector (Finnhub candles + yahoo quoteSummary)"
```

---

### Task 6: Gemini Client

**Files:**
- Create: `lib/gemini.ts`
- Create: `__tests__/lib/gemini.test.ts`

- [ ] **Step 1: Write failing tests**

```ts
// __tests__/lib/gemini.test.ts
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
```

- [ ] **Step 2: Run test to verify it fails**

```bash
npx jest --testPathPatterns="gemini.test" 2>&1 | tail -5
```

Expected: FAIL — `Cannot find module '@/lib/gemini'`

- [ ] **Step 3: Create `lib/gemini.ts`**

```ts
// lib/gemini.ts
import { GoogleGenerativeAI } from '@google/generative-ai'
import type { MarketData } from '@/lib/market'
import type { CandidateDetail } from '@/lib/collectCandidates'

export interface GeminiRecommendItem {
  ticker: string
  action: 'BUY'
  reason: string
  confidence: number // 1-10
  sector: string
  earnings_warning: boolean
}

export interface GeminiRecommendOutput {
  recommendations: GeminiRecommendItem[]
}

function fmtPct(v: number | null, label = ''): string {
  if (v === null) return 'N/A'
  return `${v >= 0 ? '+' : ''}${v.toFixed(1)}%${label}`
}

function fmtNum(v: number | null): string {
  if (v === null) return 'N/A'
  return v.toFixed(2)
}

function formatMarketCap(cap: number): string {
  if (cap >= 1e12) return `$${(cap / 1e12).toFixed(2)}T (대형주)`
  if (cap >= 1e11) return `$${(cap / 1e9).toFixed(0)}B (대형주)`
  if (cap >= 1e10) return `$${(cap / 1e9).toFixed(0)}B (중형주)`
  return `$${(cap / 1e9).toFixed(1)}B (소형주)`
}

export function buildPrompt(market: MarketData, candidates: CandidateDetail[]): string {
  const sectors = market.topSectors
    .map(s => `${s.ticker} ${s.dayReturn >= 0 ? '+' : ''}${s.dayReturn.toFixed(1)}%`)
    .join(', ')

  const fomcLine = market.nextFomc ? `FOMC: ${market.nextFomc.daysUntil}일 후` : 'FOMC: N/A'
  const cpiLine = market.nextCpi ? `CPI: ${market.nextCpi.daysUntil}일 후` : 'CPI: N/A'

  const marketSection = `[시장 환경]
VIX: ${market.vix.toFixed(1)} (${market.vixLabel}) | Fear&Greed: ${market.fearGreed} (${market.fearGreedLabel}) | SPY 당일: ${fmtPct(market.spyDayReturn)}
금리: ${market.tnx.toFixed(2)}% | 달러: ${market.dxy.toFixed(1)} | WTI: $${market.wti.toFixed(1)}
상위 모멘텀 3개 섹터 (당일 수익률): ${sectors} | ${fomcLine} | ${cpiLine}

[투자 전략 지시]
${market.vixInstruction}`

  const candidateSections = candidates.map(c => {
    const t = c.technicals
    const macdLabel = t.macdHistogram > 0 ? '상승' : '하락'
    const bbLabel = c.currentPrice > t.bollingerUpper ? '상단 돌파'
      : c.currentPrice < t.bollingerLower ? '하단'
      : '중단'
    const ma50Status = c.currentPrice > t.ma50
      ? `50일MA 위 (+${(((c.currentPrice - t.ma50) / t.ma50) * 100).toFixed(1)}%)`
      : `50일MA 아래 (${(((c.currentPrice - t.ma50) / t.ma50) * 100).toFixed(1)}%)`
    const ma200Status = c.currentPrice > t.ma200
      ? `200일MA 위 (+${(((c.currentPrice - t.ma200) / t.ma200) * 100).toFixed(1)}%)`
      : `200일MA 아래`
    const earningsFlag = c.earningsWarning ? ' ⚠️ 어닝 3일 이내' : ''

    const insiderLine = c.insiderBuyValue30d
      ? `내부자 매수 $${(c.insiderBuyValue30d / 1e6).toFixed(1)}M (30일 내)`
      : '내부자 거래 없음'
    const instLine = c.institutionPctChangeAvg !== null
      ? `기관 지분 변화: ${fmtPct(c.institutionPctChangeAvg)} (QoQ)`
      : '기관 데이터 없음'
    const analystLine = c.analystTargetPrice
      ? `목표주가 $${c.analystTargetPrice.toFixed(1)} (${fmtPct(((c.analystTargetPrice - c.currentPrice) / c.currentPrice) * 100)}) | 매수 ${fmtNum(c.analystBuyPct)}%`
      : '애널리스트 데이터 없음'
    const newsLine = c.newsHeadlines.length > 0
      ? c.newsHeadlines.map((h, i) => `${i + 1}."${h}"`).join(' / ')
      : '없음'
    const epsRevLine = c.epsRevisionNet90d !== null
      ? c.epsRevisionNet90d > 0 ? `+${c.epsRevisionNet90d}건 상향`
      : c.epsRevisionNet90d < 0 ? `${c.epsRevisionNet90d}건 하향`
      : '중립'
      : 'N/A'

    return `
[종목: ${c.ticker} (${c.shortName})${earningsFlag}]
현재가: $${c.currentPrice.toFixed(2)} | Beta: ${fmtNum(c.beta)} | Relative Strength vs SPY: ${fmtPct(t.relativeStrengthVsSpy)} (3개월)
거래량: 평균 대비 +${((c.volumeRatio - 1) * 100).toFixed(0)}% | OBV: ${t.obv === 'rising' ? '상승 추세' : t.obv === 'falling' ? '하락 추세' : '중립'} | 공매도 잔량: ${fmtNum(c.shortPercent)}%

[기업 개요]
Market Cap: ${formatMarketCap(c.marketCap)} | P/S: ${fmtNum(c.ps)} | PER: ${fmtNum(c.per)} | PEG: ${fmtNum(c.peg)} | PBR: ${fmtNum(c.pbr)} | FCF Yield: ${fmtPct(c.fcfYield)}

[수익성]
ROE: ${fmtPct(c.roe)} | Operating Margin: ${fmtPct(c.operatingMargin)} | Gross Margin: ${fmtPct(c.grossMargin)} | FCF: $${c.fcf !== null ? (c.fcf / 1e9).toFixed(1) + 'B' : 'N/A'}

[성장]
매출성장률: ${fmtPct(c.revenueGrowth)} | EPS 성장률: ${fmtPct(c.epsGrowth)} | EPS Revision 90일: ${epsRevLine}

[기술적]
RSI(14): ${t.rsi.toFixed(1)} | Stochastic: ${t.stochastic.toFixed(0)} | MACD: ${macdLabel} (${t.macdHistogram > 0 ? '+' : ''}${t.macdHistogram.toFixed(2)}) | 볼린저밴드: ${bbLabel}
${ma50Status} | ${ma200Status} | 지지선: $${t.bollingerLower.toFixed(1)} | 저항선: $${t.bollingerUpper.toFixed(1)}

[스마트 머니]
${instLine} | ${insiderLine}
${analystLine}
공매도 잔량: ${fmtNum(c.shortPercent)}% | Days to Cover: ${fmtNum(c.daysToCover)}일

[이벤트]
직전 어닝 EPS 서프라이즈: ${c.epsSurprisePct !== null ? fmtPct(c.epsSurprisePct) : 'N/A'}

최신 뉴스 헤드라인 (Finnhub, 5개): ${newsLine}
Fear&Greed: ${market.fearGreed} (${market.fearGreedLabel})`
  }).join('\n')

  return `${marketSection}
${candidateSections}

위 데이터를 종합하여 아래 JSON 형식으로만 응답하세요:
{"recommendations": [{"ticker": "AAPL", "action": "BUY", "reason": "...", "confidence": 8, "sector": "Technology", "earnings_warning": false}]}
섹터당 최대 3개, 총 10개 이내로 제한하세요.`
}

export async function getGeminiRecommendations(
  market: MarketData,
  candidates: CandidateDetail[]
): Promise<GeminiRecommendOutput> {
  const apiKey = process.env.GEMINI_API_KEY
  if (!apiKey) throw new Error('Missing GEMINI_API_KEY')

  const genAI = new GoogleGenerativeAI(apiKey)
  const model = genAI.getGenerativeModel({
    model: 'gemini-2.5-flash',
    generationConfig: { responseMimeType: 'application/json' },
  })

  const prompt = buildPrompt(market, candidates)
  const result = await model.generateContent(prompt)
  const text = result.response.text()

  let parsed: GeminiRecommendOutput
  try {
    parsed = JSON.parse(text) as GeminiRecommendOutput
  } catch {
    throw new Error(`Gemini returned invalid JSON: ${text.slice(0, 200)}`)
  }

  if (!Array.isArray(parsed.recommendations)) {
    throw new Error('Gemini response missing recommendations array')
  }

  return parsed
}
```

- [ ] **Step 4: Run tests to verify they pass**

```bash
npx jest --testPathPatterns="gemini.test" 2>&1 | tail -5
```

Expected: PASS (6 tests)

- [ ] **Step 5: Commit**

```bash
git add lib/gemini.ts __tests__/lib/gemini.test.ts
git commit -m "feat: add Gemini 2.5 Flash client with prompt builder"
```

---

### Task 7: Recommend Types + Orchestrator

**Files:**
- Create: `lib/recommend.ts`

No unit tests — orchestrator integrates all modules. Tested end-to-end after Task 8.

- [ ] **Step 1: Create `lib/recommend.ts`**

```ts
// lib/recommend.ts
import redis from '@/lib/redis'
import { getNYDate } from '@/lib/date'
import { getMarketDataCached } from '@/lib/market'
import { runBatchFilter } from '@/lib/filter'
import { collectCandidates } from '@/lib/collectCandidates'
import { getGeminiRecommendations } from '@/lib/gemini'
import { calcPositionSize, type HistoryRecord } from '@/lib/positionSize'

// ─── Public Types ────────────────────────────────────────────────────────────

export interface RecommendItem {
  ticker: string
  shortName: string
  currentPrice: number
  action: 'BUY'
  reason: string
  confidence: number
  sector: string
  earningsWarning: boolean
  volumeSurge: boolean // volumeRatio >= 2
  positionSizePct: number
}

export interface RecommendationResult {
  items: RecommendItem[]
  generatedAt: string
}

export interface HistoryEntry {
  ticker: string
  price: number
  confidence: number
  action: 'BUY'
  reason: string
}

export type StreamEvent =
  | { type: 'progress'; step: string }
  | { type: 'result'; data: RecommendationResult }
  | { type: 'cached'; data: RecommendationResult }
  | { type: 'no_candidates' }
  | { type: 'error'; message: string }
  | { type: 'done' }

// ─── Redis Keys ──────────────────────────────────────────────────────────────

function cacheKey(date: string) { return `cache:recommend:${date}` }
function historyKey(date: string) { return `history:${date}` }

// ─── History Helper ──────────────────────────────────────────────────────────

async function loadHistory(): Promise<HistoryRecord[]> {
  // Gather all history entries across dates for position sizing
  // Simple approach: scan the last 90 days of history keys
  const records: HistoryRecord[] = []
  const today = new Date()
  for (let i = 0; i < 90; i++) {
    const d = new Date(today)
    d.setDate(d.getDate() - i)
    const dateStr = getNYDate(d)
    const entries = await redis.get<HistoryEntry[]>(historyKey(dateStr))
    if (entries) {
      for (const e of entries) {
        records.push({ ticker: e.ticker, price: e.price, confidence: e.confidence })
      }
    }
  }
  return records
}

// ─── Main Pipeline ───────────────────────────────────────────────────────────

export async function runRecommendPipeline(
  emit: (event: StreamEvent) => void
): Promise<void> {
  const todayNY = getNYDate()

  // 1. Check cache
  const cached = await redis.get<RecommendationResult>(cacheKey(todayNY))
  if (cached) {
    emit({ type: 'cached', data: cached })
    return
  }

  // 2. Market data (already cached 30 min by getMarketDataCached)
  emit({ type: 'progress', step: '시장 환경 분석 중' })
  const marketData = await getMarketDataCached()

  // 3. Stage 1: batch filter
  emit({ type: 'progress', step: '후보 종목 필터링 중' })
  const filterCandidates = await runBatchFilter()

  if (filterCandidates.length === 0) {
    emit({ type: 'no_candidates' })
    return
  }

  // 4. Stage 2: deep data collection
  emit({ type: 'progress', step: `${filterCandidates.length}개 종목 상세 분석 중` })
  const candidates = await collectCandidates(filterCandidates)

  if (candidates.length === 0) {
    emit({ type: 'no_candidates' })
    return
  }

  // 5. Gemini recommendation
  emit({ type: 'progress', step: 'AI 분석 중' })
  const geminiOutput = await getGeminiRecommendations(marketData, candidates)

  // 6. Position sizing
  const historyRecords = await loadHistory()

  const candidateMap = new Map(candidates.map(c => [c.ticker, c]))

  const items: RecommendItem[] = geminiOutput.recommendations.map(rec => {
    const candidate = candidateMap.get(rec.ticker)
    const positionSizePct = calcPositionSize(rec.confidence, historyRecords)

    return {
      ticker: rec.ticker,
      shortName: candidate?.shortName ?? rec.ticker,
      currentPrice: candidate?.currentPrice ?? 0,
      action: 'BUY',
      reason: rec.reason,
      confidence: rec.confidence,
      sector: rec.sector,
      earningsWarning: rec.earnings_warning,
      volumeSurge: (candidate?.volumeRatio ?? 0) >= 2,
      positionSizePct,
    }
  })

  const result: RecommendationResult = {
    items,
    generatedAt: new Date().toISOString(),
  }

  // 7. Save history
  const historyEntries: HistoryEntry[] = items.map(item => ({
    ticker: item.ticker,
    price: item.currentPrice,
    confidence: item.confidence,
    action: 'BUY',
    reason: item.reason,
  }))
  await redis.set(historyKey(todayNY), historyEntries)

  // 8. Cache result (1 hour TTL)
  await redis.set(cacheKey(todayNY), result, { ex: 60 * 60 })

  emit({ type: 'result', data: result })
}
```

- [ ] **Step 2: Run all existing tests to verify nothing broke**

```bash
npx jest 2>&1 | tail -8
```

Expected: all 54 previous tests still PASS

- [ ] **Step 3: Commit**

```bash
git add lib/recommend.ts
git commit -m "feat: add recommendation pipeline orchestrator with cache and history"
```

---

### Task 8: Streaming API Route

**Files:**
- Create: `app/api/recommend/route.ts`

Before writing: check `node_modules/next/dist/docs/` for the current streaming/SSE route handler pattern in Next.js 16.

- [ ] **Step 1: Create `app/api/recommend/route.ts`**

```ts
// app/api/recommend/route.ts
import { runRecommendPipeline, type StreamEvent } from '@/lib/recommend'

export const dynamic = 'force-dynamic'

export async function GET() {
  const encoder = new TextEncoder()

  const stream = new ReadableStream({
    async start(controller) {
      function emit(event: StreamEvent) {
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`))
      }

      try {
        await runRecommendPipeline(emit)
      } catch (err) {
        emit({ type: 'error', message: String(err) })
      } finally {
        emit({ type: 'done' })
        controller.close()
      }
    },
  })

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      'Connection': 'keep-alive',
    },
  })
}
```

- [ ] **Step 2: Run all tests**

```bash
npx jest 2>&1 | tail -8
```

Expected: all 54 tests PASS

- [ ] **Step 3: Commit**

```bash
git add app/api/recommend/route.ts
git commit -m "feat: add /api/recommend SSE streaming route"
```

---

### Task 9: Recommendation UI

**Files:**
- Create: `components/RecommendButton.tsx`
- Create: `components/RecommendationCard.tsx`
- Create: `components/RecommendationList.tsx`
- Create: `__tests__/components/RecommendationCard.test.tsx`
- Modify: `app/page.tsx`

- [ ] **Step 1: Write failing tests**

```tsx
// __tests__/components/RecommendationCard.test.tsx
import { render, screen } from '@testing-library/react'
import RecommendationCard from '@/components/RecommendationCard'
import type { RecommendItem } from '@/lib/recommend'

const mockItem: RecommendItem = {
  ticker: 'NVDA',
  shortName: 'NVIDIA Corporation',
  currentPrice: 875.40,
  action: 'BUY',
  reason: 'Strong AI demand with accelerating data center revenue growth.',
  confidence: 8,
  sector: 'Technology',
  earningsWarning: false,
  volumeSurge: true,
  positionSizePct: 2,
}

describe('RecommendationCard', () => {
  it('renders ticker and company name', () => {
    render(<RecommendationCard item={mockItem} />)
    expect(screen.getByText('NVDA')).toBeInTheDocument()
    expect(screen.getByText('NVIDIA Corporation')).toBeInTheDocument()
  })

  it('renders current price', () => {
    render(<RecommendationCard item={mockItem} />)
    expect(screen.getByText(/875/)).toBeInTheDocument()
  })

  it('renders confidence score', () => {
    render(<RecommendationCard item={mockItem} />)
    expect(screen.getByText(/8/)).toBeInTheDocument()
  })

  it('renders recommendation reason', () => {
    render(<RecommendationCard item={mockItem} />)
    expect(screen.getByText(/AI demand/)).toBeInTheDocument()
  })

  it('shows volume surge badge when volumeSurge is true', () => {
    render(<RecommendationCard item={mockItem} />)
    expect(screen.getByText(/거래량 급증/)).toBeInTheDocument()
  })

  it('does not show volume surge badge when false', () => {
    render(<RecommendationCard item={{ ...mockItem, volumeSurge: false }} />)
    expect(screen.queryByText(/거래량 급증/)).not.toBeInTheDocument()
  })

  it('shows earnings warning badge when earningsWarning is true', () => {
    render(<RecommendationCard item={{ ...mockItem, earningsWarning: true }} />)
    expect(screen.getByText(/어닝/)).toBeInTheDocument()
  })

  it('does not show earnings warning badge when false', () => {
    render(<RecommendationCard item={mockItem} />)
    expect(screen.queryByText(/어닝 발표/)).not.toBeInTheDocument()
  })

  it('renders position size', () => {
    render(<RecommendationCard item={mockItem} />)
    expect(screen.getByText(/2%/)).toBeInTheDocument()
  })

  it('renders sector', () => {
    render(<RecommendationCard item={mockItem} />)
    expect(screen.getByText('Technology')).toBeInTheDocument()
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

```bash
npx jest --testPathPatterns="RecommendationCard" 2>&1 | tail -5
```

Expected: FAIL — `Cannot find module '@/components/RecommendationCard'`

- [ ] **Step 3: Create `components/RecommendationCard.tsx`**

```tsx
// components/RecommendationCard.tsx
import { Card, CardContent, CardHeader } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import type { RecommendItem } from '@/lib/recommend'

interface Props {
  item: RecommendItem
}

export default function RecommendationCard({ item }: Props) {
  return (
    <Card className="w-full">
      <CardHeader className="pb-2 pt-3 px-4">
        <div className="flex items-start justify-between gap-2">
          <div>
            <span className="text-base font-bold">{item.ticker}</span>
            <span className="ml-2 text-sm text-muted-foreground">{item.shortName}</span>
          </div>
          <div className="flex flex-wrap gap-1 shrink-0">
            {item.volumeSurge && (
              <Badge variant="secondary" className="text-xs">거래량 급증</Badge>
            )}
            {item.earningsWarning && (
              <Badge variant="destructive" className="text-xs">⚠️ 어닝 3일 이내</Badge>
            )}
          </div>
        </div>
        <div className="flex items-center gap-3 mt-1">
          <span className="text-sm font-semibold">${item.currentPrice.toFixed(2)}</span>
          <span className="text-xs text-muted-foreground">{item.sector}</span>
        </div>
      </CardHeader>

      <CardContent className="px-4 pb-3 space-y-2">
        <p className="text-sm leading-relaxed">{item.reason}</p>

        <div className="flex items-center justify-between text-xs text-muted-foreground">
          <span>
            신뢰도{' '}
            <span className="font-semibold text-foreground">{item.confidence}/10</span>
          </span>
          <span>
            포지션{' '}
            <span className={`font-semibold ${item.positionSizePct === 0 ? 'text-red-400' : 'text-foreground'}`}>
              {item.positionSizePct}%
            </span>
          </span>
        </div>
      </CardContent>
    </Card>
  )
}
```

- [ ] **Step 4: Create `components/RecommendationList.tsx`**

```tsx
// components/RecommendationList.tsx
'use client'
import type { RecommendItem, RecommendationResult } from '@/lib/recommend'
import RecommendationCard from './RecommendationCard'

interface Props {
  result: RecommendationResult | null
  progressStep: string
  loading: boolean
  error: string
  noCandidates: boolean
  cached: boolean
}

export default function RecommendationList({
  result,
  progressStep,
  loading,
  error,
  noCandidates,
  cached,
}: Props) {
  if (loading && !result) {
    return (
      <div className="text-center py-8 text-muted-foreground text-sm">
        <div className="animate-pulse">{progressStep || '분석 준비 중...'}</div>
      </div>
    )
  }

  if (error) {
    return (
      <div className="text-center py-4 text-destructive text-sm">
        오류: {error}
      </div>
    )
  }

  if (noCandidates) {
    return (
      <div className="text-center py-4 text-muted-foreground text-sm">
        현재 조건 충족 종목 없음 — 시장 전체 조정 가능성
      </div>
    )
  }

  if (!result) return null

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <h3 className="font-semibold text-sm">
          매수 추천 ({result.items.length}종목)
        </h3>
        {cached && (
          <span className="text-xs text-muted-foreground bg-muted px-2 py-0.5 rounded">
            캐시된 결과
          </span>
        )}
      </div>
      {result.items.map(item => (
        <RecommendationCard key={item.ticker} item={item} />
      ))}
    </div>
  )
}
```

- [ ] **Step 5: Create `components/RecommendButton.tsx`**

```tsx
// components/RecommendButton.tsx
'use client'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import RecommendationList from './RecommendationList'
import type { RecommendationResult, StreamEvent } from '@/lib/recommend'

export default function RecommendButton() {
  const [loading, setLoading] = useState(false)
  const [progressStep, setProgressStep] = useState('')
  const [result, setResult] = useState<RecommendationResult | null>(null)
  const [error, setError] = useState('')
  const [noCandidates, setNoCandidates] = useState(false)
  const [cached, setCached] = useState(false)

  function runAnalysis() {
    if (loading) return

    setLoading(true)
    setError('')
    setNoCandidates(false)
    setCached(false)
    setProgressStep('연결 중...')

    const es = new EventSource('/api/recommend')

    es.onmessage = (e: MessageEvent) => {
      const event = JSON.parse(e.data as string) as StreamEvent

      switch (event.type) {
        case 'progress':
          setProgressStep(event.step)
          break
        case 'result':
          setResult(event.data)
          break
        case 'cached':
          setResult(event.data)
          setCached(true)
          break
        case 'no_candidates':
          setNoCandidates(true)
          setLoading(false)
          es.close()
          break
        case 'error':
          setError(event.message)
          setLoading(false)
          es.close()
          break
        case 'done':
          setLoading(false)
          es.close()
          break
      }
    }

    es.onerror = () => {
      setError('서버 연결 오류')
      setLoading(false)
      es.close()
    }
  }

  return (
    <div className="space-y-3">
      <Button
        onClick={runAnalysis}
        disabled={loading}
        className="w-full"
        size="lg"
      >
        {loading ? `${progressStep}` : '📈 분석 실행'}
      </Button>

      <RecommendationList
        result={result}
        progressStep={progressStep}
        loading={loading}
        error={error}
        noCandidates={noCandidates}
        cached={cached}
      />
    </div>
  )
}
```

- [ ] **Step 6: Update `app/page.tsx`**

Read current `app/page.tsx` first, then replace:

```tsx
// app/page.tsx
import MarketDashboard from '@/components/MarketDashboard'
import RecommendButton from '@/components/RecommendButton'
import { getMarketDataCached } from '@/lib/market'
import { isMarketOpen } from '@/lib/date'

export default async function HomePage() {
  const [marketData, marketOpen] = await Promise.all([
    getMarketDataCached(),
    Promise.resolve(isMarketOpen()),
  ])

  return (
    <main className="max-w-4xl mx-auto px-4 py-6 space-y-4">
      <MarketDashboard data={marketData} marketOpen={marketOpen} />
      <RecommendButton />
    </main>
  )
}
```

- [ ] **Step 7: Run RecommendationCard tests**

```bash
npx jest --testPathPatterns="RecommendationCard" 2>&1 | tail -5
```

Expected: PASS (10 tests)

- [ ] **Step 8: Run all tests**

```bash
npx jest 2>&1 | tail -8
```

Expected: all 64 tests PASS (54 previous + 10 new)

- [ ] **Step 9: Run TypeScript check**

```bash
npx tsc --noEmit 2>&1 | head -20
```

Expected: no errors

- [ ] **Step 10: Final commit**

```bash
git add components/RecommendButton.tsx components/RecommendationCard.tsx \
        components/RecommendationList.tsx app/page.tsx \
        __tests__/components/RecommendationCard.test.tsx
git commit -m "feat: add recommendation UI (button, cards, SSE streaming progress)"
```

---

## Plan B Complete ✅

**Delivered:**
- Technical indicators library (RSI, MACD, Bollinger, Stochastic, OBV, ATR, SMA)
- Finnhub REST client with 1s rate limiting
- 1-stage batch filter (yahoo-finance2 chunked, marketCap/volume/52wLow criteria)
- Half Kelly position size calculator
- 2-stage candidate data collector (Finnhub candles + yahoo quoteSummary)
- Gemini 2.5 Flash client with full prompt builder
- Recommendation pipeline orchestrator (cache + history)
- `/api/recommend` SSE streaming route
- RecommendButton + RecommendationCard + RecommendationList UI
- 64 passing tests

**Next:** Plan C adds portfolio management, sell analysis, and browser price alerts.
