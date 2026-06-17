# Plan D: 포트폴리오 + 매도 추천 설계 문서

**날짜:** 2026-06-17  
**상태:** 승인됨

---

## 목표

보유 종목을 관리하고, Finnhub 데이터 + Gemini 단일 호출로 매도/홀드 추천을 실시간 스트리밍으로 제공한다. 목표가/손절가 도달 시 브라우저 알림을 발송한다.

---

## 아키텍처

```
/portfolio (클라이언트 컴포넌트)
    ↓ fetch
/api/portfolio        (CRUD REST)    → lib/portfolio.ts      → Redis `portfolio` 키
/api/portfolio/prices (가격 조회)    → yahoo-finance2 병렬 + USDKRW=X
/api/sell-analyze     (SSE 스트리밍) → lib/sellAnalyze.ts    → Finnhub + lib/market.ts + lib/gemini.ts
```

- `/portfolio` 페이지 전체 `'use client'` — CRUD + SSE 스트리밍 + Notification API가 모두 클라이언트 상태에 의존
- 매도 분석 결과는 캐시 없음 — 매번 새로 분석
- 종목 추가 시 `shortName`은 yahoo-finance2 `quoteSummary`로 서버에서 조회
- `lib/sellAnalyze.ts`는 Finnhub + `getMarketDataCached()` + `getGeminiSellAnalysis()` 사용

### 현재가 일관성

- 테이블 현재가: `/api/portfolio/prices` (yahoo-finance2) — 페이지 진입 시 + 새로고침 버튼으로 갱신
- 매도 분석 현재가: Finnhub `finnhubQuote().c` — 분석 시점 기준
- alertTriggered 체크는 Finnhub 기준 현재가로 수행. 두 소스 간 소폭 차이는 허용

### Finnhub Rate Limit 전략

- `/api/sell-analyze`의 Finnhub 호출은 **모든 요청을 직렬화**: 각 호출 후 무조건 `sleep(1000)` 적용 (quote → sleep → candle → sleep → news → sleep → 다음 티커)
- 20종목 × 3호출 × 1초 = 최소 60초 소요
- Finnhub 429 또는 `finnhubQuote` 에러 시: 해당 티커를 결과에서 **제외** (currentPrice 없이는 returnPct 계산 불가). 스트림은 계속 진행.
- `finnhubCandle` 또는 `finnhubNews` 에러 시: `{ rsi: null, macdSignal: null, bbPosition: null, news: [] }`로 처리 후 계속 (currentPrice는 이미 확보된 상태)

---

## 데이터 구조

모든 공유 타입은 `lib/portfolioTypes.ts`에 export. `lib/portfolio.ts`, `lib/sellAnalyze.ts`, `lib/gemini.ts`, API 라우트, 클라이언트 컴포넌트 모두 이 파일에서 import.

### Redis

```
portfolio  →  PortfolioEntry[]  (TTL 없음, 영구 저장)
```

### `lib/portfolioTypes.ts` 타입 정의

```ts
export interface PortfolioEntry {
  ticker: string
  shortName: string      // 추가 시 yahoo-finance2 quoteSummary로 조회
  buyPrice: number       // USD
  quantity: number
  targetPrice?: number   // 목표가 (USD). undefined = 미설정
  stopLoss?: number      // 손절가 (USD). undefined = 미설정
  addedAt: string        // YYYY-MM-DD (America/New_York 기준)
}

export interface SellAnalysisItem {
  ticker: string
  currentPrice: number
  returnPct: number                                // (현재가 - 매수가) / 매수가 × 100
  action: 'SELL' | 'HOLD'
  reason: string                                   // 2~3줄
  rsi: number | null                               // null = candle 없음 또는 에러
  macdSignal: 'bullish' | 'bearish' | null         // null = 데이터 없음. bullish = histogram > 0
  bbPosition: 'upper' | 'middle' | 'lower' | null  // null = 데이터 없음
  alertTriggered: 'target' | 'stopLoss' | null     // Gemini 전 현재가 체크 결과
}

// buildSellPrompt 입력 타입 — PortfolioEntry + 수집된 시장 데이터 결합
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

**`macdSignal` 정의:** MACD histogram > 0 → `'bullish'`, ≤ 0 → `'bearish'`, 데이터 없음 → `null`

**`bbPosition` 정의:** `calcBollingerBands(candle.c)` 결과 기준. `currentPrice > upper` → `'upper'`, `currentPrice < lower` → `'lower'`, 그 외 → `'middle'`, 데이터 없음 → `null`

**`alertTriggered` 우선순위:** 목표가(`>=`)와 손절가(`<=`) 동시 충족 시 `'target'` 우선.

**`alertTriggered` 진실 공급원:** Gemini 분석 전 서버에서 계산. SSE `type: 'alert'` 이벤트와 최종 `result`의 `alertTriggered` 값은 동일.

**Gemini 응답 처리 규칙:**
- JSON 파싱 실패 → 전체 종목 `action: 'HOLD'`, `reason: 'AI 분석 실패'`
- 누락 티커 → `action: 'HOLD'`, `reason: '분석 결과 없음'`

**`targetPrice` / `stopLoss` PATCH 규칙:**
- 필드 생략 → 기존 값 유지
- `null` → 해당 필드 삭제
- 숫자 → 해당 값으로 업데이트

---

## `lib/sellAnalyze.ts` 함수 인터페이스

```ts
// 메인 export — SSE 라우트에서 호출
export async function runSellAnalysisPipeline(
  emit: (event: SellStreamEvent) => void
): Promise<void>

// 테스트를 위해 named export
export function checkAlerts(
  currentPrice: number,
  targetPrice: number | undefined,
  stopLoss: number | undefined
): 'target' | 'stopLoss' | null

export function buildSellPrompt(
  entries: SellPromptEntry[],
  market: MarketData
): string

export function parseSellResponse(
  text: string,
  originalTickers: string[]
): SellAnalysisItem[]  // 누락 티커는 HOLD 기본값으로 채워 반환
```

`parseSellResponse`는 `text` (Gemini 원본 텍스트)와 `originalTickers` (입력한 전체 티커 목록)를 받아, JSON 파싱 실패 시 전체 HOLD, 누락 티커 시 HOLD 병합. 단 `currentPrice`, `returnPct`, `rsi`, `macdSignal`, `bbPosition`, `alertTriggered`는 호출부에서 merge해야 하므로 이 함수는 `{ ticker, action, reason }[]`을 반환하고, 호출부에서 `SellPromptEntry[]`와 병합해 `SellAnalysisItem[]`을 완성.

---

## `lib/gemini.ts` 추가 함수

```ts
// lib/gemini.ts에 추가 — 기존 getGeminiRecommendations()와 별도
export async function getGeminiSellAnalysis(prompt: string): Promise<GeminiSellOutput>
```

- `responseMimeType: 'application/json'` 동일하게 적용
- JSON 파싱 실패 시 `throw` (호출부 `parseSellResponse`에서 catch 후 HOLD 폴백)

---

## API 라우트

### `GET /api/portfolio`
**응답 200:** `PortfolioEntry[]` (빈 배열 가능)

---

### `GET /api/portfolio/prices`
보유 종목 현재가 + 배당락일 + USD/KRW 환율 일괄 반환.

**데이터 소스:**
- `currentPrice`: yahoo-finance2 `quote(ticker).regularMarketPrice`
- `exDividendDate`: yahoo-finance2 `quoteSummary(ticker, { modules: ['calendarEvents'] })` → `calendarEvents.exDividendDate`
- `usdKrw`: yahoo-finance2 `quote('USDKRW=X').regularMarketPrice`

**병렬 처리:** 모든 티커 + USDKRW=X를 `Promise.all`로 병렬 호출.

**부분 실패:** 개별 티커 실패 시 `{ currentPrice: null, exDividendDate: null }`. `usdKrw` 실패 시만 전체 500.

**응답 200:** `PortfolioPricesResponse`

**에러:**
- 500: usdKrw 조회 실패

---

### `POST /api/portfolio`
**요청 body:** `{ "ticker": "AAPL", "buyPrice": 150.0, "quantity": 10 }`

**응답 201:** 추가된 `PortfolioEntry`

**에러:**
- 400: 티커/매수가/수량 누락 또는 유효하지 않은 숫자
- 409: 이미 존재하는 티커
- 422: yahoo-finance2에서 티커를 찾을 수 없음
- 400: 20개 초과

---

### `DELETE /api/portfolio?ticker=AAPL`
**응답 200:** `{ ok: true }`

**에러:**
- 400: ticker 누락
- 404: 존재하지 않는 티커

---

### `PATCH /api/portfolio`
**요청 body:** `{ "ticker": "AAPL", "targetPrice": 200.0, "stopLoss": null }`

**응답 200:** 업데이트된 `PortfolioEntry`

**에러:**
- 400: ticker 누락
- 404: 존재하지 않는 티커

---

### `GET /api/sell-analyze`
SSE 스트리밍. `runSellAnalysisPipeline(emit)` 호출.

**스트림 순서 (정상):**
1. 보유 종목 없음 → `{ type: 'empty' }` → `{ type: 'done' }` 종료
2. 티커별: `{ type: 'progress', step: 'AAPL 데이터 수집 중' }` → Finnhub 3회 호출 + sleep
3. 알림 조건 도달 시: `{ type: 'alert', ticker: 'AAPL', kind: 'target' }`
4. `{ type: 'progress', step: 'Gemini 분석 중' }`
5. `{ type: 'result', data: SellAnalysisItem[] }`
6. `{ type: 'done' }`

**스트림 순서 (에러):**
- `{ type: 'error', message: '...' }` → `{ type: 'done' }`

**Finnhub 호출 순서 (종목당, 모두 직렬):**
1. `finnhubQuote(ticker)` → `sleep(1000)` — 실패 시 해당 티커 결과에서 제외, 다음 티커로
2. `finnhubCandle(ticker, 400)` → `sleep(1000)` — 실패 시 `rsi/macdSignal/bbPosition: null`
3. `finnhubNews(ticker, 7)` → `sleep(1000)` — 실패 시 `news: []`

**RSI / MACD / BB 계산:**
- `calcRSI(candle.c)` — `lib/indicators.ts`
- `calcMACD(candle.c)` → `histogram > 0 ? 'bullish' : 'bearish'`
- `calcBollingerBands(candle.c)` → `currentPrice > upper ? 'upper' : currentPrice < lower ? 'lower' : 'middle'`
- `candle.s === 'no_data'` 시 모두 `null`

**알림 조건 체크 (Finnhub 수집 완료 후, Gemini 호출 전):**
- `currentPrice >= targetPrice` → `alertTriggered: 'target'` (우선)
- `currentPrice <= stopLoss` → `alertTriggered: 'stopLoss'`
- 조건 미충족 또는 미설정 → `alertTriggered: null`

---

## 파일 구조

| 파일 | 액션 | 역할 |
|------|------|------|
| `lib/portfolioTypes.ts` | 생성 | 공유 타입 (`PortfolioEntry`, `SellAnalysisItem`, `SellPromptEntry`, `GeminiSellOutput`, `SellStreamEvent`, `PortfolioPricesResponse`) |
| `lib/portfolio.ts` | 생성 | Redis CRUD (`getPortfolio`, `addEntry`, `removeEntry`, `patchEntry`) |
| `lib/sellAnalyze.ts` | 생성 | `runSellAnalysisPipeline(emit)` + exported helpers: `checkAlerts`, `buildSellPrompt`, `parseSellResponse` |
| `lib/gemini.ts` | 수정 | `getGeminiSellAnalysis(prompt)` 추가 |
| `lib/finnhub.ts` | 수정 | `FinnhubQuote` 인터페이스 + `finnhubQuote(ticker)` 추가 |
| `app/api/portfolio/route.ts` | 생성 | GET / POST / DELETE / PATCH |
| `app/api/portfolio/prices/route.ts` | 생성 | GET — yahoo-finance2 병렬 |
| `app/api/sell-analyze/route.ts` | 생성 | GET SSE — `runSellAnalysisPipeline(emit)` 호출 |
| `app/portfolio/page.tsx` | 생성 | `'use client'` 포트폴리오 페이지 |
| `__tests__/lib/portfolio.test.ts` | 생성 | CRUD 단위 테스트 |
| `__tests__/lib/sellAnalyze.test.ts` | 생성 | 알림 체크 + 프롬프트 빌드 + Gemini 파싱 테스트 |

### `finnhubQuote` 추가 스펙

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

---

## 페이지 구조 (`/portfolio`)

### 1. 종목 추가 폼 (상단)
- 입력: 티커 | 매수가(USD) | 수량
- "추가" 버튼 → `POST /api/portfolio`
- 20개 초과 시 경고 배지 표시 (추가 버튼 비활성화)

### 2. 보유 종목 테이블 (중간)
- 컬럼: 티커 | 매수가 | 현재가 | 수익률(%) | 수익(KRW) | 목표가 | 손절가 | 배당락일 | 삭제
- 개별 티커 현재가 조회 실패 시: 해당 행 현재가/수익률 "-" 표시
- 목표가/손절가: 인라인 수정 → `PATCH /api/portfolio`
- **"가격 새로고침" 버튼** (테이블 우측 상단):
  - 클릭 시 버튼 비활성화 + 로딩 표시 (in-flight guard)
  - 응답 수신 후 버튼 재활성화
  - 병합 규칙: `currentPrice: null` 응답은 기존 값 유지

### 3. 매도 분석 섹션 (하단)
- "매도 분석 실행" 버튼 (분석 중 비활성화)
- 실행 중: 스트리밍 진행 텍스트 표시
- 완료: 종목별 SELL/HOLD 카드 (SELL 종목 상단 정렬)
  - 카드 내용: 액션 배지(SELL/HOLD) | 수익률 | 이유 | RSI | MACD 신호 | BB 위치 | 알림 트리거 배지
  - 알림 트리거 배지: "⚠️ 목표가 도달 — Gemini 판단 참고" / "⚠️ 손절가 도달 — Gemini 판단 참고"
  - **SELL 카드 "포트폴리오에서 제거" 버튼**:
    - 클릭 시 버튼 비활성화 (중복 클릭 방지)
    - `DELETE /api/portfolio?ticker=...` 성공 시: 테이블 행 + 해당 SELL 카드 동시 제거
    - 실패 시 버튼 재활성화

### 브라우저 알림
- `type: 'alert'` 이벤트 수신 시 `Notification.requestPermission()` → 허용되면 `new Notification(...)` 표시
- 권한 거부 또는 미지원: 알림 없이 계속 (카드 alertTriggered 배지로 표시)

---

## Gemini 프롬프트 구조

`buildSellPrompt(entries: SellPromptEntry[], market: MarketData): string`

**topSectors 포맷:** `market.topSectors` (상위 3개) → `"XLK +1.2%, XLV -0.3%, XLF +0.8%"`

```
당신은 주식 매도 타이밍 분석 전문가입니다. 아래 보유 종목 N개에 대해 매도(SELL) 또는 홀드(HOLD) 판단을 내리세요.

[시장 환경]
VIX: {vix} ({vixLabel}) | SPY 당일: {spyReturn} | 상위 섹터: {topSectors}

[보유 종목]
---
티커: AAPL
매수가: $150.00 | 현재가: $182.50 | 수익률: +21.7% | 수량: 10주 | 총 평가액: $1,825.00
보유기간: 45일 (매수일: 2026-05-03)
RSI(14): 72.3 | MACD signal: bullish | 볼린저밴드: 상단 돌파
뉴스 (최근 7일):
  - [헤드라인1]
  - [헤드라인2]
  - [헤드라인3]
목표가: $200.00 | 손절가: $130.00
---
(목표가/손절가 미설정 시 해당 줄 생략)
(RSI/MACD/BB 데이터 없을 시 "기술적 지표: 데이터 없음"으로 표시)

[지시]
- 반드시 입력된 N개 티커 모두에 대해 결과를 반환하라.
- JSON 외 다른 텍스트 없이 아래 형식만 출력하라.

[출력 형식]
{"results":[{"ticker":"AAPL","action":"HOLD","reason":"RSI 과매수 구간이나 모멘텀 유지 중. 목표가 $200까지 여유 있음."}]}
```

**bbPosition → 텍스트 매핑:** `'upper'` → `"상단 돌파"`, `'middle'` → `"중단"`, `'lower'` → `"하단"`, `null` → 기술적 지표 줄 전체 `"기술적 지표: 데이터 없음"`

---

## 테스트 범위

### `lib/portfolio.ts`
- `addEntry`: 정상 추가, 중복 티커 에러, 20개 초과, 유효하지 않은 숫자
- `removeEntry`: 정상 삭제, 존재하지 않는 티커 에러
- `patchEntry`: 목표가 업데이트, 손절가 삭제(null), 필드 생략 시 기존 값 유지
- `getPortfolio`: 빈 배열, 정상 반환

### `lib/sellAnalyze.ts`
- `checkAlerts`: 목표가 도달(`>=`), 손절가 도달(`<=`), 경계값 일치, 동시 충족 시 `'target'` 우선, 미도달, 미설정 시 null
- `buildSellPrompt`: 티커/매수가/수익률/보유기간/RSI/MACD/BB/뉴스/목표가/손절가 포함, 데이터 없는 필드 → "기술적 지표: 데이터 없음", topSectors 포맷
- `parseSellResponse(text, originalTickers)`: 정상 파싱, JSON 실패 → 전체 HOLD, 누락 티커 → HOLD 병합
- Finnhub `finnhubQuote` 실패 시 해당 티커 결과 제외, 스트림 계속
- Finnhub `finnhubCandle` 429 시 `rsi/macdSignal/bbPosition: null`, 스트림 계속
- SSE 정상 흐름: `progress` × N → `alert`(해당 시) → `progress(Gemini)` → `result` → `done`
- BB 계산: `calcBollingerBands(candle.c)` 호출, `upper`/`middle`/`lower` 매핑 확인

### `app/api/portfolio/prices`
- 정상 응답 구조 (usdKrw, prices 배열)
- 빈 포트폴리오 → 빈 prices 배열
- 개별 티커 실패 → `currentPrice: null` 부분 반환
- usdKrw 실패 → 500

### SSE 동작
- 빈 포트폴리오: `empty` → `done`
- `error` → `done` 항상 마지막
- `alert` 이벤트 → `result.alertTriggered` 일치

---

## 범위 외

- 현재가 자동 갱신 (폴링) — 새로고침 버튼으로 충분
- 배당 히스토리 — 배당락일만 표시
- 종목 상세 페이지 (`/stock/[ticker]`) — Plan E 이후
- 분할 매도 추천 — SELL/HOLD 이진 판단으로 충분
- 평균 매수가 (분할 매수) — 티커당 단일 포지션으로 단순화
- Redis 원자성 잠금 — 개인 사용 도구, 동시 수정 빈도 낮음
- Finnhub 글로벌 rate limit 큐 — 동시 탭 사용 빈도 낮음
