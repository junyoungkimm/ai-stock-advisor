# Plan C: History + Return Tracking Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** AI 매수 추천 내역을 날짜별로 조회하고 +7d/+30d/+90d 수익률을 자동 계산해 Half Kelly 포지션 사이징을 활성화한다.

**Architecture:** `lib/returnTracker.ts`가 yahoo-finance2 단일 호출로 수익률을 계산해 Redis에 저장한다. `lib/historyData.ts`가 Redis 읽기 헬퍼를 server component와 API route에 공유한다. `/history` 페이지는 App Router 서버 컴포넌트로 Redis를 직접 읽고, 클라이언트 드롭다운으로 날짜를 전환한다.

**Tech Stack:** Next.js 16.2.9 App Router, Upstash Redis (`@upstash/redis`), yahoo-finance2 v3 (`new YahooFinance()`), shadcn/ui (Card, Badge), Jest + @testing-library/react

---

## File Map

| File | Action | Purpose |
|------|--------|---------|
| `lib/recommend.ts` | Modify | HistoryEntry에 returnPct7d/30d/90d 추가, loadHistory() 수정, 파이프라인에 updateHistoryReturns 추가 |
| `lib/returnTracker.ts` | Create | fetchHistoryForTicker + updateHistoryReturns |
| `lib/historyData.ts` | Create | getHistoryDates + getHistoryEntries (server-only Redis 헬퍼) |
| `app/api/history/route.ts` | Create | GET /api/history?dates=true, GET /api/history?date=YYYY-MM-DD |
| `components/HistoryCard.tsx` | Create | 순수 컴포넌트 — 수익률 배지 포함 |
| `components/HistoryDateSelector.tsx` | Create | client 날짜 드롭다운 |
| `app/history/page.tsx` | Create | 서버 컴포넌트 — historyData 직접 호출 |
| `__tests__/lib/returnTracker.test.ts` | Create | fetchHistoryForTicker + updateHistoryReturns 테스트 |
| `__tests__/components/HistoryCard.test.tsx` | Create | HistoryCard 렌더링 테스트 |

---

## Task 1: Update HistoryEntry Schema + loadHistory()

**Files:**
- Modify: `lib/recommend.ts`

`HistoryEntry`에 수익률 필드를 추가하고, `loadHistory()`가 `returnPct7d`를 `HistoryRecord.returnPct`에 매핑하도록 수정한다.

- [ ] **Step 1: HistoryEntry 인터페이스 수정**

`lib/recommend.ts`의 `HistoryEntry` 인터페이스를 다음으로 교체:

```ts
export interface HistoryEntry {
  ticker: string
  price: number
  confidence: number
  action: 'BUY'
  reason: string
  returnPct7d?: number   // +7 거래일 후 수익률 (Half Kelly용)
  returnPct30d?: number  // +30 달력일 후 수익률 (표시용)
  returnPct90d?: number  // +90 달력일 후 수익률 (표시용)
}
```

- [ ] **Step 2: loadHistory() 수정**

`lib/recommend.ts`의 `loadHistory()` 함수에서 `records.push(...)` 부분을:

```ts
records.push({ ticker: e.ticker, price: e.price, confidence: e.confidence })
```

다음으로 교체:

```ts
records.push({
  ticker: e.ticker,
  price: e.price,
  confidence: e.confidence,
  returnPct: e.returnPct7d,  // undefined이면 Half Kelly 계산에서 제외
})
```

- [ ] **Step 3: 빌드 에러 없는지 확인**

```bash
cd /path/to/money_project && npx tsc --noEmit
```

Expected: 에러 없음

- [ ] **Step 4: Commit**

```bash
cd /path/to/money_project
git add lib/recommend.ts
git commit -m "feat(history): add returnPct7d/30d/90d to HistoryEntry, wire loadHistory to Half Kelly"
```

---

## Task 2: lib/returnTracker.ts + Tests

**Files:**
- Create: `lib/returnTracker.ts`
- Create: `__tests__/lib/returnTracker.test.ts`

yahoo-finance2 단일 호출로 7d/30d/90d 종가를 가져오고, 200일치 히스토리를 스캔해 Redis를 갱신한다.

- [ ] **Step 1: 테스트 파일 작성**

`__tests__/lib/returnTracker.test.ts` 생성:

```ts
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

  it('calls yf.historical with period1=fromDate and period2=fromDate+120days', async () => {
    mockHistorical.mockResolvedValue([])
    await fetchHistoryForTicker('AAPL', '2026-01-01')
    expect(mockHistorical).toHaveBeenCalledWith('AAPL', {
      period1: '2026-01-01',
      period2: '2026-05-01', // 2026-01-01 + 120 days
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
})
```

- [ ] **Step 2: 테스트 실행 — FAIL 확인**

```bash
cd /path/to/money_project && npx jest __tests__/lib/returnTracker.test.ts --no-coverage
```

Expected: `Cannot find module '@/lib/returnTracker'`

- [ ] **Step 3: lib/returnTracker.ts 구현**

`lib/returnTracker.ts` 생성:

```ts
import YahooFinance from 'yahoo-finance2'
import redis from '@/lib/redis'
import { getNYDate } from '@/lib/date'
import type { HistoryEntry } from '@/lib/recommend'

const THRESHOLDS = { d7: 21, d30: 35, d90: 100 } // calendar days before update

function addDays(dateStr: string, days: number): string {
  const d = new Date(dateStr)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

function daysSince(dateStr: string): number {
  const from = new Date(dateStr).getTime()
  return Math.floor((Date.now() - from) / (1000 * 60 * 60 * 24))
}

export async function fetchHistoryForTicker(
  ticker: string,
  fromDate: string  // YYYY-MM-DD (추천일, index 0 = 추천 당일 종가)
): Promise<{ close7d: number | null; close30d: number | null; close90d: number | null }> {
  const yf = new YahooFinance()
  const period2 = addDays(fromDate, 120)
  const rows = await yf.historical(ticker, { period1: fromDate, period2, interval: '1d' })
  return {
    close7d: rows[7]?.close ?? null,
    close30d: rows[30]?.close ?? null,
    close90d: rows[90]?.close ?? null,
  }
}

export async function updateHistoryReturns(): Promise<void> {
  const today = new Date()
  const keys: string[] = []
  const dates: string[] = []

  for (let i = 0; i < 200; i++) {
    const d = new Date(today)
    d.setDate(d.getDate() - i)
    const dateStr = getNYDate(d)
    dates.push(dateStr)
    keys.push(`history:${dateStr}`)
  }

  const values = await redis.mget<(HistoryEntry[] | null)[]>(...keys)

  for (let i = 0; i < keys.length; i++) {
    const entries = values[i]
    if (!entries || entries.length === 0) continue

    const elapsed = daysSince(dates[i])
    const needs7d = elapsed >= THRESHOLDS.d7
    const needs30d = elapsed >= THRESHOLDS.d30
    const needs90d = elapsed >= THRESHOLDS.d90

    if (!needs7d && !needs30d && !needs90d) continue

    const anyNeedsUpdate = entries.some(e =>
      (needs7d && e.returnPct7d === undefined) ||
      (needs30d && e.returnPct30d === undefined) ||
      (needs90d && e.returnPct90d === undefined)
    )
    if (!anyNeedsUpdate) continue

    const updated: HistoryEntry[] = []
    for (const entry of entries) {
      const needsFetch =
        (needs7d && entry.returnPct7d === undefined) ||
        (needs30d && entry.returnPct30d === undefined) ||
        (needs90d && entry.returnPct90d === undefined)

      if (!needsFetch) {
        updated.push(entry)
        continue
      }

      const e: HistoryEntry = { ...entry }
      try {
        const { close7d, close30d, close90d } = await fetchHistoryForTicker(entry.ticker, dates[i])
        if (needs7d && e.returnPct7d === undefined && close7d !== null) {
          e.returnPct7d = ((close7d - entry.price) / entry.price) * 100
        }
        if (needs30d && e.returnPct30d === undefined && close30d !== null) {
          e.returnPct30d = ((close30d - entry.price) / entry.price) * 100
        }
        if (needs90d && e.returnPct90d === undefined && close90d !== null) {
          e.returnPct90d = ((close90d - entry.price) / entry.price) * 100
        }
      } catch (err) {
        console.error(`[returnTracker] skipping ${entry.ticker} on ${dates[i]}:`, err)
      }
      updated.push(e)
    }

    await redis.set(keys[i], updated)
  }
}
```

- [ ] **Step 4: 테스트 실행 — PASS 확인**

```bash
cd /path/to/money_project && npx jest __tests__/lib/returnTracker.test.ts --no-coverage
```

Expected: 모든 테스트 PASS

- [ ] **Step 5: Commit**

```bash
cd /path/to/money_project
git add lib/returnTracker.ts __tests__/lib/returnTracker.test.ts
git commit -m "feat(history): add returnTracker with fetchHistoryForTicker and updateHistoryReturns"
```

---

## Task 3: Wire updateHistoryReturns into runRecommendPipeline()

**Files:**
- Modify: `lib/recommend.ts`

캐시 미스 직후 `updateHistoryReturns()`를 호출해 Half Kelly용 수익률 데이터를 최신으로 유지한다.

- [ ] **Step 1: import 추가**

`lib/recommend.ts` 상단에 import 추가:

```ts
import { updateHistoryReturns } from '@/lib/returnTracker'
```

- [ ] **Step 2: runRecommendPipeline() 수정**

`lib/recommend.ts`의 캐시 확인 블록 바로 다음 (캐시 미스 후, market data 호출 전)에 삽입:

현재 코드:
```ts
  // 2. Market data (already cached 30 min by getMarketDataCached)
  emit({ type: 'progress', step: '시장 환경 분석 중' })
  const marketData = await getMarketDataCached()
```

다음으로 교체:
```ts
  // 2. 수익률 갱신 (캐시 미스일 때만)
  await updateHistoryReturns()

  // 3. Market data (already cached 30 min by getMarketDataCached)
  emit({ type: 'progress', step: '시장 환경 분석 중' })
  const marketData = await getMarketDataCached()
```

- [ ] **Step 3: 빌드 에러 없는지 확인**

```bash
cd /path/to/money_project && npx tsc --noEmit
```

Expected: 에러 없음

- [ ] **Step 4: Commit**

```bash
cd /path/to/money_project
git add lib/recommend.ts
git commit -m "feat(history): call updateHistoryReturns on cache miss in recommend pipeline"
```

---

## Task 4: lib/historyData.ts

**Files:**
- Create: `lib/historyData.ts`

server component와 API route에서 공유할 Redis 읽기 헬퍼. getHistoryDates()는 mget 배치 호출로 성능을 최적화한다.

- [ ] **Step 1: lib/historyData.ts 생성**

```ts
import redis from '@/lib/redis'
import { getNYDate } from '@/lib/date'
import type { HistoryEntry } from '@/lib/recommend'

// 최근 90일 중 데이터 있는 날짜 목록 (최신순)
export async function getHistoryDates(): Promise<string[]> {
  const today = new Date()
  const dates: string[] = []
  const keys: string[] = []

  for (let i = 0; i < 90; i++) {
    const d = new Date(today)
    d.setDate(d.getDate() - i)
    const dateStr = getNYDate(d)
    dates.push(dateStr)
    keys.push(`history:${dateStr}`)
  }

  const values = await redis.mget<(HistoryEntry[] | null)[]>(...keys)
  return dates.filter((_, i) => {
    const v = values[i]
    return v !== null && (v as HistoryEntry[]).length > 0
  })
}

// 특정 날짜의 HistoryEntry 배열 반환
export async function getHistoryEntries(date: string): Promise<HistoryEntry[]> {
  const entries = await redis.get<HistoryEntry[]>(`history:${date}`)
  return entries ?? []
}
```

- [ ] **Step 2: 빌드 에러 없는지 확인**

```bash
cd /path/to/money_project && npx tsc --noEmit
```

Expected: 에러 없음

- [ ] **Step 3: Commit**

```bash
cd /path/to/money_project
git add lib/historyData.ts
git commit -m "feat(history): add historyData server-only Redis helpers (getHistoryDates, getHistoryEntries)"
```

---

## Task 5: app/api/history/route.ts

**Files:**
- Create: `app/api/history/route.ts`

`GET /api/history?dates=true` — 날짜 목록 반환  
`GET /api/history?date=YYYY-MM-DD` — 해당 날짜 항목 반환

- [ ] **Step 1: route.ts 생성**

`app/api/history/route.ts` 생성:

```ts
import { NextRequest, NextResponse } from 'next/server'
import { getHistoryDates, getHistoryEntries } from '@/lib/historyData'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const { searchParams } = req.nextUrl

  if (searchParams.get('dates') === 'true') {
    const dates = await getHistoryDates()
    return NextResponse.json({ dates })
  }

  const date = searchParams.get('date')
  if (date) {
    const entries = await getHistoryEntries(date)
    return NextResponse.json(entries)
  }

  return NextResponse.json({ error: 'dates=true 또는 date=YYYY-MM-DD 파라미터 필요' }, { status: 400 })
}
```

- [ ] **Step 2: 빌드 에러 없는지 확인**

```bash
cd /path/to/money_project && npx tsc --noEmit
```

Expected: 에러 없음

- [ ] **Step 3: Commit**

```bash
cd /path/to/money_project
git add app/api/history/route.ts
git commit -m "feat(history): add /api/history route handler"
```

---

## Task 6: HistoryCard Component + Tests

**Files:**
- Create: `components/HistoryCard.tsx`
- Create: `__tests__/components/HistoryCard.test.tsx`

수익률 배지(+7d/+30d/+90d)를 포함하는 순수 presentational 컴포넌트.

- [ ] **Step 1: 테스트 파일 작성**

`__tests__/components/HistoryCard.test.tsx` 생성:

```tsx
import { render, screen } from '@testing-library/react'
import HistoryCard from '@/components/HistoryCard'
import type { HistoryEntry } from '@/lib/recommend'

const baseEntry: HistoryEntry = {
  ticker: 'NVDA',
  price: 875.40,
  confidence: 8,
  action: 'BUY',
  reason: 'Strong AI demand with accelerating data center revenue.',
}

describe('HistoryCard', () => {
  it('renders ticker, price, confidence, and reason', () => {
    render(<HistoryCard entry={baseEntry} />)
    expect(screen.getByText('NVDA')).toBeInTheDocument()
    expect(screen.getByText(/875/)).toBeInTheDocument()
    expect(screen.getByText(/8\/10/)).toBeInTheDocument()
    expect(screen.getByText(/AI demand/)).toBeInTheDocument()
  })

  it('shows 미확정 for all periods when returnPcts are undefined', () => {
    render(<HistoryCard entry={baseEntry} />)
    const badges = screen.getAllByText(/미확정/)
    expect(badges).toHaveLength(3)
  })

  it('shows green positive percentage for returnPct7d > 0', () => {
    render(<HistoryCard entry={{ ...baseEntry, returnPct7d: 8.3 }} />)
    expect(screen.getByText('+7d +8.3%')).toBeInTheDocument()
  })

  it('shows negative percentage for returnPct7d < 0', () => {
    render(<HistoryCard entry={{ ...baseEntry, returnPct7d: -3.1 }} />)
    expect(screen.getByText('+7d -3.1%')).toBeInTheDocument()
  })

  it('shows 미확정 for +30d when returnPct30d is undefined', () => {
    render(<HistoryCard entry={{ ...baseEntry, returnPct7d: 5.0 }} />)
    expect(screen.getByText('+30d 미확정')).toBeInTheDocument()
    expect(screen.getByText('+90d 미확정')).toBeInTheDocument()
  })

  it('shows all three return badges when all returnPcts are defined', () => {
    render(<HistoryCard entry={{ ...baseEntry, returnPct7d: 5.0, returnPct30d: -2.5, returnPct90d: 12.0 }} />)
    expect(screen.getByText('+7d +5.0%')).toBeInTheDocument()
    expect(screen.getByText('+30d -2.5%')).toBeInTheDocument()
    expect(screen.getByText('+90d +12.0%')).toBeInTheDocument()
  })
})
```

- [ ] **Step 2: 테스트 실행 — FAIL 확인**

```bash
cd /path/to/money_project && npx jest __tests__/components/HistoryCard.test.tsx --no-coverage
```

Expected: `Cannot find module '@/components/HistoryCard'`

- [ ] **Step 3: HistoryCard 구현**

`components/HistoryCard.tsx` 생성:

```tsx
import { Card, CardContent, CardHeader } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import type { HistoryEntry } from '@/lib/recommend'

interface Props {
  entry: HistoryEntry
}

function ReturnBadge({ value, label }: { value?: number | null; label: string }) {
  if (value === undefined || value === null) {
    return (
      <Badge variant="outline" className="text-xs text-muted-foreground">
        {label} 미확정
      </Badge>
    )
  }
  const positive = value >= 0
  return (
    <Badge
      variant="outline"
      className={`text-xs ${positive ? 'text-green-600 border-green-600' : 'text-red-500 border-red-500'}`}
    >
      {label} {positive ? '+' : ''}{value.toFixed(1)}%
    </Badge>
  )
}

export default function HistoryCard({ entry }: Props) {
  return (
    <Card className="w-full">
      <CardHeader className="pb-2 pt-3 px-4">
        <div className="flex items-start justify-between gap-2">
          <span className="text-base font-bold">{entry.ticker}</span>
          <span className="text-sm text-muted-foreground">매수가 ${entry.price.toFixed(2)}</span>
        </div>
      </CardHeader>
      <CardContent className="px-4 pb-3 space-y-2">
        <p className="text-sm leading-relaxed">{entry.reason}</p>
        <div className="text-xs text-muted-foreground">
          신뢰도 <span className="font-semibold text-foreground">{entry.confidence}/10</span>
        </div>
        <div className="flex flex-wrap gap-1">
          <ReturnBadge value={entry.returnPct7d} label="+7d" />
          <ReturnBadge value={entry.returnPct30d} label="+30d" />
          <ReturnBadge value={entry.returnPct90d} label="+90d" />
        </div>
      </CardContent>
    </Card>
  )
}
```

- [ ] **Step 4: 테스트 실행 — PASS 확인**

```bash
cd /path/to/money_project && npx jest __tests__/components/HistoryCard.test.tsx --no-coverage
```

Expected: 모든 테스트 PASS

- [ ] **Step 5: Commit**

```bash
cd /path/to/money_project
git add components/HistoryCard.tsx __tests__/components/HistoryCard.test.tsx
git commit -m "feat(history): add HistoryCard component with return percentage badges"
```

---

## Task 7: HistoryDateSelector Component

**Files:**
- Create: `components/HistoryDateSelector.tsx`

날짜 선택 시 URL을 `?date=YYYY-MM-DD`로 변경하는 client 드롭다운.

- [ ] **Step 1: HistoryDateSelector 생성**

`components/HistoryDateSelector.tsx` 생성:

```tsx
'use client'
import { useRouter } from 'next/navigation'

interface Props {
  dates: string[]
  selectedDate: string
}

export default function HistoryDateSelector({ dates, selectedDate }: Props) {
  const router = useRouter()

  if (dates.length === 0) return null

  return (
    <select
      value={selectedDate}
      onChange={(e) => router.push(`/history?date=${e.target.value}`)}
      className="border rounded px-2 py-1 text-sm bg-background"
    >
      {dates.map((d) => (
        <option key={d} value={d}>{d}</option>
      ))}
    </select>
  )
}
```

- [ ] **Step 2: 빌드 에러 없는지 확인**

```bash
cd /path/to/money_project && npx tsc --noEmit
```

Expected: 에러 없음

- [ ] **Step 3: Commit**

```bash
cd /path/to/money_project
git add components/HistoryDateSelector.tsx
git commit -m "feat(history): add HistoryDateSelector client dropdown"
```

---

## Task 8: app/history/page.tsx

**Files:**
- Create: `app/history/page.tsx`

서버 컴포넌트. `lib/historyData.ts`를 직접 호출해 HTTP 라운드트립 없이 날짜 목록과 항목을 로드한다.

- [ ] **Step 1: app/history/page.tsx 생성**

```tsx
import { getHistoryDates, getHistoryEntries } from '@/lib/historyData'
import HistoryCard from '@/components/HistoryCard'
import HistoryDateSelector from '@/components/HistoryDateSelector'

interface Props {
  searchParams: Promise<{ date?: string }>
}

export default async function HistoryPage({ searchParams }: Props) {
  const params = await searchParams
  const dates = await getHistoryDates()

  if (dates.length === 0) {
    return (
      <main className="max-w-4xl mx-auto px-4 py-6">
        <p className="text-muted-foreground text-sm">아직 추천 기록이 없습니다.</p>
      </main>
    )
  }

  const selectedDate =
    params.date && dates.includes(params.date) ? params.date : dates[0]
  const entries = await getHistoryEntries(selectedDate)

  return (
    <main className="max-w-4xl mx-auto px-4 py-6 space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-lg font-semibold">추천 히스토리</h1>
        <HistoryDateSelector dates={dates} selectedDate={selectedDate} />
      </div>
      <div className="space-y-3">
        {entries.map((entry) => (
          <HistoryCard key={entry.ticker} entry={entry} />
        ))}
      </div>
    </main>
  )
}
```

- [ ] **Step 2: 빌드 에러 없는지 확인**

```bash
cd /path/to/money_project && npx tsc --noEmit
```

Expected: 에러 없음

- [ ] **Step 3: 전체 테스트 실행**

```bash
cd /path/to/money_project && npx jest --no-coverage
```

Expected: 모든 기존 테스트 + 신규 테스트 PASS

- [ ] **Step 4: Commit**

```bash
cd /path/to/money_project
git add app/history/page.tsx
git commit -m "feat(history): add /history server component page with date selector"
```
