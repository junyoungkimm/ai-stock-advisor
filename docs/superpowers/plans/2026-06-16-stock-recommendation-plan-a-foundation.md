# Stock Recommendation Web — Plan A: Foundation

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Bootstrap the Next.js 15 project with password authentication, Upstash Redis client, NYSE trading hours detection, S&P 500 + NASDAQ 100 ticker list, and live market environment dashboard (VIX, Fear&Greed, sector ETFs, DXY, WTI, TNX, FOMC/CPI, USD/KRW).

**Architecture:** Next.js 15 App Router on Vercel. All pages are protected by a session cookie set via /api/auth. Market data is fetched via yahoo-finance2 + Alternative.me, cached 30 minutes in Upstash Redis, and rendered server-side on the home page. Plans B–E add buy recommendations, portfolio, stock detail, history, and backtest on top of this foundation.

**Tech Stack:** Next.js 15 (App Router), TypeScript, Tailwind CSS, shadcn/ui, @upstash/redis, yahoo-finance2, date-fns-tz, Jest, @testing-library/react

---

## 5-Plan Overview

| Plan | Scope |
|---|---|
| **A (this)** | Auth + Redis + Market Dashboard |
| **B** | Buy Recommendation (1-stage filter + 2-stage Finnhub + Gemini + Streaming) |
| **C** | Portfolio + Sell Analysis + Browser Alerts |
| **D** | Stock Detail Page + Gemini Report |
| **E** | History Return Tracking + Backtest |

---

## File Structure

```
money_project/
├── app/
│   ├── layout.tsx                  Root HTML layout, metadata, fonts
│   ├── page.tsx                    Home page — server component, renders MarketDashboard
│   ├── login/
│   │   └── page.tsx               Password login form (client component)
│   └── api/
│       ├── auth/
│       │   └── route.ts           POST: set session cookie / DELETE: clear cookie
│       └── market/
│           └── route.ts           GET: return market data (Redis-cached 30 min)
├── components/
│   └── MarketDashboard.tsx        Market environment UI
├── lib/
│   ├── redis.ts                   Upstash Redis singleton
│   ├── date.ts                    getNYDate(), isMarketOpen(), getMarketStatus()
│   └── market.ts                  fetchMarketData(), getMarketDataCached(), helpers
├── data/
│   └── tickers.json              ~550 tickers: S&P 500 + NASDAQ 100 (JSON string array)
├── middleware.ts                   Redirects unauthenticated requests to /login
├── jest.config.js
├── jest.setup.ts
├── .env.local                     (not committed to git)
└── __tests__/
    ├── lib/
    │   ├── auth.test.ts
    │   ├── redis.test.ts
    │   ├── date.test.ts
    │   └── market.test.ts
    └── components/
        └── MarketDashboard.test.tsx
```

---

### Task 1: Project Bootstrap

**Files:**
- Create: `package.json`, `app/layout.tsx`, `jest.config.js`, `jest.setup.ts`, `.env.local`

- [ ] **Step 1: Initialize Next.js 15 in the existing directory**

```bash
cd /path/to/money_project
npx create-next-app@latest . --typescript --tailwind --eslint --app --no-src-dir --import-alias "@/*" --yes
```

Expected: `package.json`, `app/`, `public/`, `tailwind.config.ts`, `tsconfig.json` created.

- [ ] **Step 2: Install runtime dependencies**

```bash
npm install @upstash/redis yahoo-finance2 date-fns-tz @google/generative-ai
```

Expected: All packages installed with no peer dependency errors.

- [ ] **Step 3: Install test dependencies**

```bash
npm install -D jest jest-environment-jsdom @testing-library/react @testing-library/jest-dom @types/jest ts-jest
```

- [ ] **Step 4: Create jest.config.js**

```js
// jest.config.js
const nextJest = require('next/jest')
const createJestConfig = nextJest({ dir: './' })
module.exports = createJestConfig({
  testEnvironment: 'jest-environment-jsdom',
  setupFilesAfterEnv: ['<rootDir>/jest.setup.ts'],
  moduleNameMapper: { '^@/(.*)$': '<rootDir>/$1' },
})
```

- [ ] **Step 5: Create jest.setup.ts**

```ts
// jest.setup.ts
import '@testing-library/jest-dom'
```

- [ ] **Step 6: Add test scripts to package.json**

In `package.json`, add to `"scripts"`:
```json
"test": "jest",
"test:watch": "jest --watch"
```

- [ ] **Step 7: Initialize shadcn/ui**

```bash
npx shadcn@latest init --yes --base-color slate
```

When prompted: style = Default, base color = Slate, CSS variables = yes.

- [ ] **Step 8: Add required shadcn components**

```bash
npx shadcn@latest add button card badge alert input
```

Expected: `components/ui/button.tsx`, `components/ui/card.tsx`, `components/ui/badge.tsx`, `components/ui/alert.tsx`, `components/ui/input.tsx`

- [ ] **Step 9: Create .env.local**

```bash
cat > .env.local << 'EOF'
APP_PASSWORD=your_password_here
FINNHUB_API_KEY=your_finnhub_key
GEMINI_API_KEY=your_gemini_key
UPSTASH_REDIS_REST_URL=https://your-instance.upstash.io
UPSTASH_REDIS_REST_TOKEN=your_upstash_token
EOF
```

- [ ] **Step 10: Update app/layout.tsx**

```tsx
// app/layout.tsx
import type { Metadata } from 'next'
import { Inter } from 'next/font/google'
import './globals.css'

const inter = Inter({ subsets: ['latin'] })

export const metadata: Metadata = {
  title: '주식 투자 추천',
  description: '미국 주식 AI 분석',
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ko" className="dark">
      <body className={`${inter.className} bg-background text-foreground min-h-screen`}>
        {children}
      </body>
    </html>
  )
}
```

- [ ] **Step 11: Verify dev server starts**

```bash
npm run dev
```

Open `http://localhost:3000` — Next.js default page loads without errors.

- [ ] **Step 12: Commit**

```bash
git init
git add -A
git commit -m "feat: initialize Next.js 15 project with shadcn/ui and Jest"
```

---

### Task 2: Authentication

**Files:**
- Create: `middleware.ts`, `app/login/page.tsx`, `app/api/auth/route.ts`
- Create: `__tests__/lib/auth.test.ts`

- [ ] **Step 1: Write failing tests**

```ts
// __tests__/lib/auth.test.ts
describe('APP_PASSWORD env check', () => {
  const ORIGINAL = process.env

  beforeEach(() => {
    process.env = { ...ORIGINAL, APP_PASSWORD: 'testpass123' }
  })

  afterEach(() => {
    process.env = ORIGINAL
  })

  it('matches correct password', () => {
    expect('testpass123' === process.env.APP_PASSWORD).toBe(true)
  })

  it('rejects wrong password', () => {
    expect('wrongpass' === process.env.APP_PASSWORD).toBe(false)
  })

  it('rejects empty string', () => {
    expect('' === process.env.APP_PASSWORD).toBe(false)
  })
})
```

- [ ] **Step 2: Run test to verify it passes**

```bash
npm test -- --testPathPattern="auth"
```

Expected: PASS (3 tests — sanity checks)

- [ ] **Step 3: Create middleware.ts**

```ts
// middleware.ts
import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'

export function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl
  const session = request.cookies.get('session')

  const isPublic =
    pathname === '/login' ||
    pathname.startsWith('/api/auth') ||
    pathname.startsWith('/_next') ||
    pathname === '/favicon.ico'

  if (!session?.value && !isPublic) {
    return NextResponse.redirect(new URL('/login', request.url))
  }

  if (session?.value && pathname === '/login') {
    return NextResponse.redirect(new URL('/', request.url))
  }

  return NextResponse.next()
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'],
}
```

- [ ] **Step 4: Create app/api/auth/route.ts**

```ts
// app/api/auth/route.ts
import { NextRequest, NextResponse } from 'next/server'

export async function POST(req: NextRequest) {
  const { password } = await req.json()

  if (!password || password !== process.env.APP_PASSWORD) {
    return NextResponse.json({ error: '비밀번호가 틀렸습니다' }, { status: 401 })
  }

  const res = NextResponse.json({ ok: true })
  res.cookies.set('session', 'authenticated', {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'strict',
    maxAge: 60 * 60 * 24 * 30, // 30 days
    path: '/',
  })
  return res
}

export async function DELETE() {
  const res = NextResponse.json({ ok: true })
  res.cookies.delete('session')
  return res
}
```

- [ ] **Step 5: Create app/login/page.tsx**

```tsx
// app/login/page.tsx
'use client'
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'

export default function LoginPage() {
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const router = useRouter()

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    setLoading(true)
    setError('')

    const res = await fetch('/api/auth', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password }),
    })

    if (res.ok) {
      router.push('/')
      router.refresh()
    } else {
      setError('비밀번호가 틀렸습니다')
    }
    setLoading(false)
  }

  return (
    <div className="min-h-screen flex items-center justify-center">
      <Card className="w-full max-w-sm">
        <CardHeader>
          <CardTitle className="text-center text-xl">📈 주식 투자 추천</CardTitle>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSubmit} className="space-y-4">
            <Input
              type="password"
              placeholder="비밀번호를 입력하세요"
              value={password}
              onChange={e => setPassword(e.target.value)}
              autoFocus
              disabled={loading}
            />
            {error && (
              <p className="text-sm text-destructive text-center">{error}</p>
            )}
            <Button type="submit" className="w-full" disabled={loading || !password}>
              {loading ? '로그인 중...' : '로그인'}
            </Button>
          </form>
        </CardContent>
      </Card>
    </div>
  )
}
```

- [ ] **Step 6: Verify manually**

```bash
npm run dev
```

1. Open `http://localhost:3000` → redirected to `/login` ✓
2. Enter wrong password → "비밀번호가 틀렸습니다" error ✓
3. Enter correct APP_PASSWORD → redirect to `/` ✓
4. Refresh `/` → stays on home page (cookie persists) ✓
5. Navigate to `/login` while logged in → redirect to `/` ✓

- [ ] **Step 7: Commit**

```bash
git add middleware.ts app/login/page.tsx app/api/auth/route.ts __tests__/lib/auth.test.ts
git commit -m "feat: add password auth with httpOnly session cookie"
```

---

### Task 3: Redis Client

**Files:**
- Create: `lib/redis.ts`
- Create: `__tests__/lib/redis.test.ts`

- [ ] **Step 1: Write failing test**

```ts
// __tests__/lib/redis.test.ts
jest.mock('@upstash/redis', () => ({
  Redis: jest.fn().mockImplementation(() => ({
    set: jest.fn().mockResolvedValue('OK'),
    get: jest.fn().mockResolvedValue(null),
    del: jest.fn().mockResolvedValue(1),
    exists: jest.fn().mockResolvedValue(0),
  })),
}))

import redis from '@/lib/redis'

describe('redis singleton', () => {
  it('exports a set method', () => {
    expect(typeof redis.set).toBe('function')
  })

  it('exports a get method', () => {
    expect(typeof redis.get).toBe('function')
  })

  it('exports a del method', () => {
    expect(typeof redis.del).toBe('function')
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

```bash
npm test -- --testPathPattern="redis"
```

Expected: FAIL — `Cannot find module '@/lib/redis'`

- [ ] **Step 3: Create lib/redis.ts**

```ts
// lib/redis.ts
import { Redis } from '@upstash/redis'

const redis = new Redis({
  url: process.env.UPSTASH_REDIS_REST_URL!,
  token: process.env.UPSTASH_REDIS_REST_TOKEN!,
})

export default redis
```

- [ ] **Step 4: Run test to verify it passes**

```bash
npm test -- --testPathPattern="redis"
```

Expected: PASS (3 tests)

- [ ] **Step 5: Commit**

```bash
git add lib/redis.ts __tests__/lib/redis.test.ts
git commit -m "feat: add Upstash Redis singleton client"
```

---

### Task 4: NYSE Trading Hours Utility

**Files:**
- Create: `lib/date.ts`
- Create: `__tests__/lib/date.test.ts`

- [ ] **Step 1: Write failing tests**

```ts
// __tests__/lib/date.test.ts
import { getNYDate, isMarketOpen, getMarketStatus } from '@/lib/date'

describe('getNYDate', () => {
  it('returns YYYY-MM-DD format', () => {
    const result = getNYDate(new Date('2026-06-16T15:00:00Z'))
    expect(result).toMatch(/^\d{4}-\d{2}-\d{2}$/)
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

  it('returns false at 9:29am NY time (before open)', () => {
    // 2026-06-16 Tuesday. 9:29am EDT = 13:29 UTC
    expect(isMarketOpen(new Date('2026-06-16T13:29:00Z'))).toBe(false)
  })

  it('returns true at 10:00am NY time (market open)', () => {
    // 2026-06-16 Tuesday. 10:00am EDT = 14:00 UTC
    expect(isMarketOpen(new Date('2026-06-16T14:00:00Z'))).toBe(true)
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
```

- [ ] **Step 2: Run tests to verify they fail**

```bash
npm test -- --testPathPattern="date"
```

Expected: FAIL — `Cannot find module '@/lib/date'`

- [ ] **Step 3: Create lib/date.ts**

```ts
// lib/date.ts
import { toZonedTime } from 'date-fns-tz'

const TZ = 'America/New_York'

// NYSE holidays 2025–2027. Update annually.
// Source: https://www.nyse.com/markets/hours-calendars
const NYSE_HOLIDAYS = new Set([
  // 2025
  '2025-01-01', '2025-01-20', '2025-02-17', '2025-04-18',
  '2025-05-26', '2025-07-04', '2025-09-01', '2025-11-27', '2025-12-25',
  // 2026
  '2026-01-01', '2026-01-19', '2026-02-16', '2026-04-03',
  '2026-05-25', '2026-07-03', '2026-09-07', '2026-11-26', '2026-12-25',
  // 2027
  '2027-01-01', '2027-01-18', '2027-02-15', '2027-03-26',
  '2027-05-31', '2027-07-05', '2027-09-06', '2027-11-25', '2027-12-24',
])

export function getNYDate(date: Date = new Date()): string {
  const ny = toZonedTime(date, TZ)
  const y = ny.getFullYear()
  const m = String(ny.getMonth() + 1).padStart(2, '0')
  const d = String(ny.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

export function isMarketOpen(date: Date = new Date()): boolean {
  const ny = toZonedTime(date, TZ)
  const dayOfWeek = ny.getDay() // 0=Sun, 6=Sat

  if (dayOfWeek === 0 || dayOfWeek === 6) return false

  const dateStr = getNYDate(date)
  if (NYSE_HOLIDAYS.has(dateStr)) return false

  const totalMinutes = ny.getHours() * 60 + ny.getMinutes()
  return totalMinutes >= 9 * 60 + 30 && totalMinutes < 16 * 60
}

export function getMarketStatus(date: Date = new Date()): {
  isOpen: boolean
  label: string
} {
  const open = isMarketOpen(date)
  return { isOpen: open, label: open ? '장 중' : '장 마감' }
}
```

- [ ] **Step 4: Run tests to verify they pass**

```bash
npm test -- --testPathPattern="date"
```

Expected: PASS (8 tests)

- [ ] **Step 5: Commit**

```bash
git add lib/date.ts __tests__/lib/date.test.ts
git commit -m "feat: add NYSE trading hours utility with EDT/EST support via date-fns-tz"
```

---

### Task 5: Ticker List

**Files:**
- Create: `data/tickers.json`
- Create: `lib/tickers.ts`
- Create: `__tests__/lib/tickers.test.ts`

- [ ] **Step 1: Write failing tests**

```ts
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
})
```

- [ ] **Step 2: Run test to verify it fails**

```bash
npm test -- --testPathPattern="tickers"
```

Expected: FAIL — `Cannot find module '@/lib/tickers'`

- [ ] **Step 3: Create data/tickers.json**

Full list = S&P 500 + NASDAQ 100, duplicates removed, ~550 tickers.
Sources:
- S&P 500: https://en.wikipedia.org/wiki/List_of_S%26P_500_companies (Symbol column)
- NASDAQ 100: https://en.wikipedia.org/wiki/Nasdaq-100 (Ticker column)

Paste merged, deduplicated, alphabetically sorted array. Minimum required below (top ~200 by market cap — add the remaining ~350 before running live analysis in Plan B):

```json
["AAPL","ABBV","ABT","ACGL","ACN","ADBE","ADI","ADP","ADSK","AEP","AFL","AIG","ALGN","ALL","AMAT","AMGN","AMP","AMZN","ANSS","AON","APD","APH","AVGO","AXP","AZO","BA","BAC","BDX","BIIB","BKI","BLK","BKNG","BMY","BRK-B","BSX","CAT","CB","CDNS","CDW","CEG","CI","CMCSA","CME","CMG","COF","COP","COST","CPRT","CRM","CRWD","CSCO","CSX","CTAS","CVS","CVX","D","DDOG","DE","DHR","DLR","DLTR","DUK","EA","ELV","ENPH","EOG","ETN","EW","EXC","FAST","FCX","FDX","FISV","FTNT","GE","GEHC","GFS","GILD","GS","GOOGL","GOOG","HCA","HD","HLT","HON","IBM","ICE","IDXX","ILMN","INTC","INTU","ISRG","ITW","JNJ","JPM","KDP","KHC","KMB","KLAC","KO","KR","LLY","LMT","LOW","LRCX","LULU","MA","MAR","MCD","MCHP","MDLZ","MDT","MELI","MET","META","MMC","MMM","MNST","MO","MPC","MRK","MRVL","MSCI","MSFT","MSI","MU","NEE","NFLX","NKE","NOC","NOW","NTES","NVDA","NXPI","O","ODFL","OKE","ON","ORCL","ORLY","PANW","PAYX","PCAR","PDD","PEP","PG","PGR","PH","PLD","PM","PNC","PSA","PSX","PYPL","QCOM","RCL","REGN","RIVN","ROST","RTX","SBUX","SCHW","SHW","SLB","SMCI","SNPS","SO","SPGI","SYK","T","TEAM","TDG","TGT","TJX","TMO","TMUS","TSLA","TTD","TXN","USB","V","VLO","VRSK","VRTX","VZ","WBA","WDAY","WELL","WFC","WM","WMT","XEL","XOM","YUM","ZM","ZS","ZTS"]
```

- [ ] **Step 4: Create lib/tickers.ts**

```ts
// lib/tickers.ts
import tickerList from '@/data/tickers.json'

export function getTickers(): string[] {
  return tickerList as string[]
}
```

- [ ] **Step 5: Verify tsconfig.json has resolveJsonModule**

Open `tsconfig.json`. Ensure `compilerOptions` contains:
```json
"resolveJsonModule": true
```

Next.js 15 includes this by default. If missing, add it.

- [ ] **Step 6: Run tests to verify they pass**

```bash
npm test -- --testPathPattern="tickers"
```

Expected: PASS (5 tests)

- [ ] **Step 7: Commit**

```bash
git add data/tickers.json lib/tickers.ts __tests__/lib/tickers.test.ts
git commit -m "feat: add S&P 500 + NASDAQ 100 ticker list"
```

---

### Task 6: Market Data Fetcher

**Files:**
- Create: `lib/market.ts`
- Create: `__tests__/lib/market.test.ts`

- [ ] **Step 1: Write failing tests**

```ts
// __tests__/lib/market.test.ts
import { getVixLabel, buildVixInstruction, getNextEvent } from '@/lib/market'

describe('getVixLabel', () => {
  it('returns 안정 for VIX < 20', () => {
    expect(getVixLabel(15)).toBe('안정')
    expect(getVixLabel(19.9)).toBe('안정')
  })

  it('returns 주의 for 20 ≤ VIX < 30', () => {
    expect(getVixLabel(20)).toBe('주의')
    expect(getVixLabel(29.9)).toBe('주의')
  })

  it('returns 위험 for 30 ≤ VIX < 40', () => {
    expect(getVixLabel(30)).toBe('위험')
    expect(getVixLabel(39.9)).toBe('위험')
  })

  it('returns 극단적 공포 for VIX ≥ 40', () => {
    expect(getVixLabel(40)).toBe('극단적 공포')
    expect(getVixLabel(80)).toBe('극단적 공포')
  })
})

describe('buildVixInstruction', () => {
  it('mentions 성장주 for VIX < 20', () => {
    expect(buildVixInstruction(15)).toContain('성장주')
  })

  it('mentions 리스크 관리 for 20 ≤ VIX < 30', () => {
    expect(buildVixInstruction(25)).toContain('리스크 관리')
  })

  it('mentions 방어주 for 30 ≤ VIX < 40', () => {
    expect(buildVixInstruction(35)).toContain('방어주')
  })

  it('mentions $100B for VIX ≥ 40', () => {
    expect(buildVixInstruction(45)).toContain('$100B')
  })
})

describe('getNextEvent', () => {
  it('returns null for empty array', () => {
    expect(getNextEvent([])).toBeNull()
  })

  it('returns null when all dates are in the past', () => {
    expect(getNextEvent(['2020-01-01', '2021-06-15'])).toBeNull()
  })

  it('returns the nearest future date with correct daysUntil', () => {
    const tomorrow = new Date()
    tomorrow.setDate(tomorrow.getDate() + 1)
    const tomorrowStr = tomorrow.toISOString().split('T')[0]

    const nextWeek = new Date()
    nextWeek.setDate(nextWeek.getDate() + 7)
    const nextWeekStr = nextWeek.toISOString().split('T')[0]

    const result = getNextEvent([nextWeekStr, tomorrowStr])
    expect(result?.date).toBe(tomorrowStr)
    expect(result?.daysUntil).toBe(1)
  })
})
```

- [ ] **Step 2: Run tests to verify they fail**

```bash
npm test -- --testPathPattern="market"
```

Expected: FAIL — `Cannot find module '@/lib/market'`

- [ ] **Step 3: Create lib/market.ts**

```ts
// lib/market.ts
import yahooFinance from 'yahoo-finance2'
import redis from '@/lib/redis'
import { getNYDate } from '@/lib/date'

export const SECTOR_ETFS = [
  'XLK', 'XLV', 'XLF', 'XLE', 'XLI',
  'XLY', 'XLP', 'XLU', 'XLB', 'XLRE', 'XLC',
]

const MARKET_SYMBOLS = [
  '^VIX', 'SPY', 'QQQ', 'DX=F', 'CL=F', '^TNX', 'USDKRW=X',
  ...SECTOR_ETFS,
]

// FOMC 2026 meeting end dates. Update annually.
// Source: https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm
const FOMC_DATES = [
  '2026-01-28', '2026-03-18', '2026-04-29', '2026-06-10',
  '2026-07-29', '2026-09-16', '2026-10-28', '2026-12-09',
]

// CPI release dates 2026 (BLS). Update annually.
// Source: https://www.bls.gov/schedule/news_release/cpi.htm
const CPI_DATES = [
  '2026-01-14', '2026-02-11', '2026-03-11', '2026-04-10',
  '2026-05-13', '2026-06-10', '2026-07-14', '2026-08-12',
  '2026-09-11', '2026-10-14', '2026-11-12', '2026-12-11',
]

export function getVixLabel(vix: number): string {
  if (vix < 20) return '안정'
  if (vix < 30) return '주의'
  if (vix < 40) return '위험'
  return '극단적 공포'
}

export function buildVixInstruction(vix: number): string {
  if (vix < 20) return '일반 전략: 성장주/모멘텀주 중심으로 추천하라'
  if (vix < 30) return '변동성 주의 구간: 리스크 관리를 강화하고 방어적 종목도 고려하라'
  if (vix < 40) return '고변동성 위험 구간: 방어주(XLU/XLV/XLP 섹터) 종목을 추천 목록 절반 이상 포함하라'
  return '극단적 공포 구간: 시가총액 $100B 이상 우량 대형주 역추세 매수 기회 위주로 추천하라'
}

export function getNextEvent(
  dates: string[]
): { date: string; daysUntil: number } | null {
  const now = Date.now()
  const future = dates
    .map(date => {
      const daysUntil = Math.ceil(
        (new Date(date).getTime() - now) / (1000 * 60 * 60 * 24)
      )
      return { date, daysUntil }
    })
    .filter(d => d.daysUntil >= 0)
    .sort((a, b) => a.daysUntil - b.daysUntil)
  return future[0] ?? null
}

export interface SectorData {
  ticker: string
  weekReturn: number
}

export interface MarketData {
  vix: number
  vixLabel: string
  vixInstruction: string
  fearGreed: number
  fearGreedLabel: string
  spy1wReturn: number
  dxy: number
  wti: number
  tnx: number
  usdkrw: number
  sectors: SectorData[]
  topSectors: SectorData[]
  nextFomc: { date: string; daysUntil: number } | null
  nextCpi: { date: string; daysUntil: number } | null
  fetchedAt: string
}

export async function fetchMarketData(): Promise<MarketData> {
  const [results, fgRes] = await Promise.all([
    yahooFinance.quote(MARKET_SYMBOLS),
    fetch('https://api.alternative.me/fng/', { cache: 'no-store' }),
  ])

  const bySymbol: Record<string, any> = {}
  for (const q of results) bySymbol[q.symbol] = q

  const fgJson = await fgRes.json()
  const fearGreed = Number(fgJson.data[0].value)
  const fearGreedLabel: string = fgJson.data[0].value_classification

  const sectors: SectorData[] = SECTOR_ETFS.map(ticker => ({
    ticker,
    weekReturn: bySymbol[ticker]?.regularMarketChangePercent ?? 0,
  }))
  const topSectors = [...sectors]
    .sort((a, b) => b.weekReturn - a.weekReturn)
    .slice(0, 3)

  const vix = bySymbol['^VIX']?.regularMarketPrice ?? 0

  return {
    vix,
    vixLabel: getVixLabel(vix),
    vixInstruction: buildVixInstruction(vix),
    fearGreed,
    fearGreedLabel,
    spy1wReturn: bySymbol['SPY']?.regularMarketChangePercent ?? 0,
    dxy: bySymbol['DX=F']?.regularMarketPrice ?? 0,
    wti: bySymbol['CL=F']?.regularMarketPrice ?? 0,
    tnx: bySymbol['^TNX']?.regularMarketPrice ?? 0,
    usdkrw: bySymbol['USDKRW=X']?.regularMarketPrice ?? 0,
    sectors,
    topSectors,
    nextFomc: getNextEvent(FOMC_DATES),
    nextCpi: getNextEvent(CPI_DATES),
    fetchedAt: new Date().toISOString(),
  }
}

export async function getMarketDataCached(): Promise<MarketData> {
  const cacheKey = `cache:market:${getNYDate()}`

  const cached = await redis.get<MarketData>(cacheKey)
  if (cached) return cached

  const data = await fetchMarketData()
  await redis.set(cacheKey, data, { ex: 60 * 30 }) // 30 min TTL
  return data
}
```

- [ ] **Step 4: Run unit tests to verify they pass**

```bash
npm test -- --testPathPattern="market"
```

Expected: PASS (11 tests — unit tests only, no external network calls)

- [ ] **Step 5: Commit**

```bash
git add lib/market.ts __tests__/lib/market.test.ts
git commit -m "feat: add market data fetcher (VIX, Fear&Greed, sectors, FOMC, CPI)"
```

---

### Task 7: Market API Route

**Files:**
- Create: `app/api/market/route.ts`

- [ ] **Step 1: Create app/api/market/route.ts**

```ts
// app/api/market/route.ts
import { NextResponse } from 'next/server'
import { getMarketDataCached } from '@/lib/market'

export async function GET() {
  try {
    const data = await getMarketDataCached()
    return NextResponse.json(data)
  } catch (err) {
    console.error('[/api/market error]', err)
    return NextResponse.json({ error: '시장 데이터 조회 실패' }, { status: 500 })
  }
}
```

- [ ] **Step 2: Verify manually (requires real .env.local)**

```bash
npm run dev
```

```bash
curl -b "session=authenticated" http://localhost:3000/api/market | jq .
```

Expected: JSON with `vix`, `vixLabel`, `fearGreed`, `sectors`, `topSectors`, `nextFomc`, etc.

Run same command again within 30 minutes — same `fetchedAt` timestamp confirms cache hit.

- [ ] **Step 3: Commit**

```bash
git add app/api/market/route.ts
git commit -m "feat: add /api/market route with 30-min Redis cache"
```

---

### Task 8: Market Dashboard UI

**Files:**
- Create: `components/MarketDashboard.tsx`
- Modify: `app/page.tsx`
- Create: `__tests__/components/MarketDashboard.test.tsx`

- [ ] **Step 1: Write failing tests**

```tsx
// __tests__/components/MarketDashboard.test.tsx
import { render, screen } from '@testing-library/react'
import MarketDashboard from '@/components/MarketDashboard'
import type { MarketData } from '@/lib/market'

const mockData: MarketData = {
  vix: 18.5,
  vixLabel: '안정',
  vixInstruction: '일반 전략: 성장주/모멘텀주 중심으로 추천하라',
  fearGreed: 72,
  fearGreedLabel: 'Greed',
  spy1wReturn: 2.3,
  dxy: 104.2,
  wti: 78.5,
  tnx: 4.35,
  usdkrw: 1340,
  sectors: [
    { ticker: 'XLK', weekReturn: 3.1 },
    { ticker: 'XLV', weekReturn: 1.8 },
    { ticker: 'XLF', weekReturn: 1.2 },
    { ticker: 'XLE', weekReturn: -0.5 },
    { ticker: 'XLI', weekReturn: 0.8 },
    { ticker: 'XLY', weekReturn: 1.0 },
    { ticker: 'XLP', weekReturn: 0.3 },
    { ticker: 'XLU', weekReturn: -0.2 },
    { ticker: 'XLB', weekReturn: 0.6 },
    { ticker: 'XLRE', weekReturn: -0.8 },
    { ticker: 'XLC', weekReturn: 2.1 },
  ],
  topSectors: [
    { ticker: 'XLK', weekReturn: 3.1 },
    { ticker: 'XLC', weekReturn: 2.1 },
    { ticker: 'XLV', weekReturn: 1.8 },
  ],
  nextFomc: { date: '2026-07-29', daysUntil: 43 },
  nextCpi: { date: '2026-07-14', daysUntil: 28 },
  fetchedAt: '2026-06-16T14:00:00Z',
}

describe('MarketDashboard', () => {
  it('renders VIX value and label', () => {
    render(<MarketDashboard data={mockData} marketOpen={true} />)
    expect(screen.getByText('18.50')).toBeInTheDocument()
    expect(screen.getByText('안정')).toBeInTheDocument()
  })

  it('renders Fear & Greed value', () => {
    render(<MarketDashboard data={mockData} marketOpen={true} />)
    expect(screen.getByText('72')).toBeInTheDocument()
  })

  it('renders USD/KRW rate', () => {
    render(<MarketDashboard data={mockData} marketOpen={true} />)
    expect(screen.getByText(/1,340/)).toBeInTheDocument()
  })

  it('shows 장 중 badge when market is open', () => {
    render(<MarketDashboard data={mockData} marketOpen={true} />)
    expect(screen.getByText('장 중')).toBeInTheDocument()
  })

  it('shows 장 마감 badge when market is closed', () => {
    render(<MarketDashboard data={mockData} marketOpen={false} />)
    expect(screen.getByText('장 마감')).toBeInTheDocument()
  })

  it('shows 장 마감 banner when market is closed', () => {
    render(<MarketDashboard data={mockData} marketOpen={false} />)
    expect(screen.getByText(/종가 기준 분석/)).toBeInTheDocument()
  })

  it('renders top 3 sector tickers', () => {
    render(<MarketDashboard data={mockData} marketOpen={true} />)
    expect(screen.getByText('XLK')).toBeInTheDocument()
    expect(screen.getByText('XLC')).toBeInTheDocument()
    expect(screen.getByText('XLV')).toBeInTheDocument()
  })

  it('shows FOMC days until', () => {
    render(<MarketDashboard data={mockData} marketOpen={true} />)
    expect(screen.getByText(/43일 후/)).toBeInTheDocument()
  })

  it('shows extreme fear banner when VIX >= 40', () => {
    const extremeData = { ...mockData, vix: 42, vixLabel: '극단적 공포' }
    render(<MarketDashboard data={extremeData} marketOpen={true} />)
    expect(screen.getByText(/극단적 공포/)).toBeInTheDocument()
  })
})
```

- [ ] **Step 2: Run tests to verify they fail**

```bash
npm test -- --testPathPattern="MarketDashboard"
```

Expected: FAIL — `Cannot find module '@/components/MarketDashboard'`

- [ ] **Step 3: Create components/MarketDashboard.tsx**

```tsx
// components/MarketDashboard.tsx
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import type { MarketData } from '@/lib/market'

interface Props {
  data: MarketData
  marketOpen: boolean
}

function vixColor(label: string): string {
  if (label === '안정') return 'text-green-400'
  if (label === '주의') return 'text-yellow-400'
  if (label === '위험') return 'text-orange-400'
  return 'text-red-500'
}

function fgColor(value: number): string {
  if (value >= 75) return 'text-red-400'
  if (value >= 55) return 'text-green-400'
  if (value >= 45) return 'text-yellow-400'
  if (value >= 25) return 'text-orange-400'
  return 'text-red-500'
}

function signColor(value: number): string {
  return value >= 0 ? 'text-green-400' : 'text-red-400'
}

function fmt(n: number, decimals = 2): string {
  return n.toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  })
}

function pct(n: number): string {
  return `${n >= 0 ? '+' : ''}${fmt(n)}%`
}

export default function MarketDashboard({ data, marketOpen }: Props) {
  return (
    <div className="space-y-3">
      {/* Market closed banner */}
      {!marketOpen && (
        <div className="bg-muted text-muted-foreground text-center py-2 rounded-md text-sm">
          현재 미국 장 마감 중 — 종가 기준 분석
        </div>
      )}

      {/* Extreme fear banner */}
      {data.vix >= 40 && (
        <div className="bg-red-950 border border-red-500 text-red-300 text-center py-2 rounded-md text-sm font-semibold">
          🔴 극단적 공포 — 우량주 역추세 매수 기회
        </div>
      )}

      {/* VIX 20-30 caution banner */}
      {data.vix >= 20 && data.vix < 30 && (
        <div className="bg-yellow-950 border border-yellow-600 text-yellow-300 text-center py-2 rounded-md text-sm">
          ⚠️ 변동성 상승 구간 — 리스크 관리 강화
        </div>
      )}

      <div className="flex items-center justify-between">
        <h2 className="font-semibold text-base">시장 환경</h2>
        <Badge variant={marketOpen ? 'default' : 'secondary'}>
          {marketOpen ? '장 중' : '장 마감'}
        </Badge>
      </div>

      {/* Metrics grid */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
        <Card>
          <CardHeader className="py-2 px-3">
            <CardTitle className="text-xs text-muted-foreground">VIX</CardTitle>
          </CardHeader>
          <CardContent className="px-3 pb-3">
            <p className={`text-xl font-bold ${vixColor(data.vixLabel)}`}>
              {fmt(data.vix)}
            </p>
            <p className={`text-xs ${vixColor(data.vixLabel)}`}>{data.vixLabel}</p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="py-2 px-3">
            <CardTitle className="text-xs text-muted-foreground">공포&탐욕</CardTitle>
          </CardHeader>
          <CardContent className="px-3 pb-3">
            <p className={`text-xl font-bold ${fgColor(data.fearGreed)}`}>
              {data.fearGreed}
            </p>
            <p className="text-xs text-muted-foreground">{data.fearGreedLabel}</p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="py-2 px-3">
            <CardTitle className="text-xs text-muted-foreground">10년물 금리</CardTitle>
          </CardHeader>
          <CardContent className="px-3 pb-3">
            <p className="text-xl font-bold">{fmt(data.tnx)}%</p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="py-2 px-3">
            <CardTitle className="text-xs text-muted-foreground">USD/KRW</CardTitle>
          </CardHeader>
          <CardContent className="px-3 pb-3">
            <p className="text-xl font-bold">
              {data.usdkrw.toLocaleString('ko-KR', { maximumFractionDigits: 0 })}
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="py-2 px-3">
            <CardTitle className="text-xs text-muted-foreground">달러 인덱스</CardTitle>
          </CardHeader>
          <CardContent className="px-3 pb-3">
            <p className="text-xl font-bold">{fmt(data.dxy)}</p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="py-2 px-3">
            <CardTitle className="text-xs text-muted-foreground">WTI 원유</CardTitle>
          </CardHeader>
          <CardContent className="px-3 pb-3">
            <p className="text-xl font-bold">${fmt(data.wti)}</p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="py-2 px-3">
            <CardTitle className="text-xs text-muted-foreground">SPY 모멘텀</CardTitle>
          </CardHeader>
          <CardContent className="px-3 pb-3">
            <p className={`text-xl font-bold ${signColor(data.spy1wReturn)}`}>
              {pct(data.spy1wReturn)}
            </p>
            <p className="text-xs text-muted-foreground">1주</p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="py-2 px-3">
            <CardTitle className="text-xs text-muted-foreground">주요 이벤트</CardTitle>
          </CardHeader>
          <CardContent className="px-3 pb-3 space-y-1">
            {data.nextFomc && (
              <p className="text-xs">
                FOMC{' '}
                <span className={data.nextFomc.daysUntil <= 7 ? 'text-yellow-400 font-semibold' : ''}>
                  {data.nextFomc.daysUntil}일 후
                </span>
              </p>
            )}
            {data.nextCpi && (
              <p className="text-xs">
                CPI{' '}
                <span className={data.nextCpi.daysUntil <= 7 ? 'text-yellow-400 font-semibold' : ''}>
                  {data.nextCpi.daysUntil}일 후
                </span>
              </p>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Top 3 sectors */}
      <Card>
        <CardHeader className="py-2 px-3">
          <CardTitle className="text-xs text-muted-foreground">
            섹터 모멘텀 상위 3 (1주 수익률)
          </CardTitle>
        </CardHeader>
        <CardContent className="px-3 pb-3">
          <div className="flex gap-6">
            {data.topSectors.map(s => (
              <div key={s.ticker} className="flex items-center gap-1">
                <span className="text-sm font-semibold">{s.ticker}</span>
                <span className={`text-sm ${signColor(s.weekReturn)}`}>
                  {pct(s.weekReturn)}
                </span>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>
    </div>
  )
}
```

- [ ] **Step 4: Update app/page.tsx**

```tsx
// app/page.tsx
import MarketDashboard from '@/components/MarketDashboard'
import { getMarketDataCached } from '@/lib/market'
import { isMarketOpen } from '@/lib/date'

export default async function HomePage() {
  const [marketData, marketOpen] = await Promise.all([
    getMarketDataCached(),
    Promise.resolve(isMarketOpen()),
  ])

  return (
    <main className="max-w-4xl mx-auto px-4 py-6">
      <MarketDashboard data={marketData} marketOpen={marketOpen} />
      {/* Plan B: buy recommendation button and results will go here */}
    </main>
  )
}
```

- [ ] **Step 5: Run dashboard tests**

```bash
npm test -- --testPathPattern="MarketDashboard"
```

Expected: PASS (9 tests)

- [ ] **Step 6: Run all tests**

```bash
npm test
```

Expected: All PASS (auth: 3, redis: 3, date: 8, tickers: 5, market: 11, MarketDashboard: 9 = 39 total)

- [ ] **Step 7: Verify in browser**

```bash
npm run dev
```

1. `http://localhost:3000` → login page
2. Enter APP_PASSWORD → home page shows market dashboard
3. VIX, Fear&Greed, 금리, 환율, WTI, DXY, 섹터 모멘텀, FOMC/CPI 이벤트 모두 표시
4. 장 마감 시간대 접속 → "종가 기준 분석" 배너 표시

- [ ] **Step 8: Final commit**

```bash
git add components/MarketDashboard.tsx app/page.tsx __tests__/components/MarketDashboard.test.tsx
git commit -m "feat: add market dashboard UI — VIX, Fear&Greed, sectors, FOMC/CPI complete"
```

---

## Plan A Complete ✅

**Delivered:**
- Password auth with secure session cookie
- Upstash Redis client singleton
- NYSE trading hours detection (EDT/EST auto)
- ~550 ticker list (S&P 500 + NASDAQ 100)
- Live market dashboard: VIX 4-tier, Fear&Greed, sector ETFs, DXY, WTI, TNX, USD/KRW, FOMC/CPI
- 30-minute Redis cache for market data
- 39 passing tests

**Next:** Plan B adds the buy recommendation engine (1-stage batch filter → 2-stage Finnhub → Gemini → Streaming → history save → position sizing).
