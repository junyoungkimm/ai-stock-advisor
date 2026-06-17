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
/api/portfolio        (CRUD REST)    → lib/portfolio.ts   → Redis `portfolio` 키
/api/portfolio/prices (가격 조회)    → yahoo-finance2 병렬 + USDKRW=X
/api/sell-analyze     (SSE 스트리밍) → lib/sellAnalyze.ts → Finnhub + Gemini
```

- `/portfolio` 페이지 전체 `'use client'` — CRUD + SSE 스트리밍 + Notification API가 모두 클라이언트 상태에 의존
- 매도 분석 결과는 캐시 없음 — 매번 새로 분석 (실시간성 중요, 보유 종목 변경 가능)
- 종목 추가 시 `shortName`은 yahoo-finance2 `quoteSummary`로 서버에서 조회
- `lib/sellAnalyze.ts`는 Finnhub + Gemini만 사용. yahoo-finance2는 `lib/portfolio.ts`(shortName 조회)와 `/api/portfolio/prices`(현재가·배당락일·환율)에서만 사용

### 현재가 일관성

- 테이블 현재가: `/api/portfolio/prices` (yahoo-finance2) — 페이지 진입 시 + 새로고침 버튼으로 갱신
- 매도 분석 현재가: `/api/sell-analyze` 내 Finnhub `quote` — 분석 시점 기준
- alertTriggered 체크는 Finnhub 기준 현재가로 수행. 두 소스 간 소폭 차이는 허용 (모두 실시간 시세)

### Finnhub Rate Limit 전략

- `/api/sell-analyze`의 Finnhub 호출은 **모든 요청을 직렬화**: 각 Finnhub API 호출 후 무조건 `sleep(1000)` 적용 (quote → sleep → candle → sleep → news → sleep → 다음 티커)
- 20종목 × 3호출 × 1초 = 최소 60초 소요
- `/api/portfolio/prices`의 yahoo-finance2 호출은 Finnhub와 별개 서비스이므로 rate limit 충돌 없음
- Finnhub 429 응답 시: 해당 티커를 `{ rsi: null, macdSignal: null, news: [] }`로 처리하고 스트림 계속 진행 (분석 중단 없음)

---

## 데이터 구조

### Redis

```
portfolio  →  PortfolioEntry[]  (TTL 없음, 영구 저장)
```

### PortfolioEntry

```ts
interface PortfolioEntry {
  ticker: string
  shortName: string      // 추가 시 yahoo-finance2 quoteSummary로 조회
  buyPrice: number       // USD
  quantity: number
  targetPrice?: number   // 목표가 (USD). undefined = 미설정
  stopLoss?: number      // 손절가 (USD). undefined = 미설정
  addedAt: string        // YYYY-MM-DD (America/New_York 기준)
}
```

**targetPrice / stopLoss PATCH 규칙:**
- 필드 생략 → 기존 값 유지
- `null` 전송 → 해당 필드 삭제 (undefined로 저장)
- 숫자 전송 → 해당 값으로 업데이트

### SellAnalysisItem

```ts
interface SellAnalysisItem {
  ticker: string
  currentPrice: number
  returnPct: number                              // (현재가 - 매수가) / 매수가 × 100
  action: 'SELL' | 'HOLD'
  reason: string                                 // 2~3줄
  rsi: number | null                             // null = Finnhub candle 없음
  macdSignal: 'bullish' | 'bearish' | null       // null = 데이터 없음. bullish = MACD histogram > 0
  alertTriggered: 'target' | 'stopLoss' | null  // Gemini 분석 전 현재가 체크 결과
}
```

**`macdSignal` 정의:** MACD histogram > 0 → `'bullish'`, ≤ 0 → `'bearish'`, 데이터 없음 → `null`

**`alertTriggered` 진실 공급원:** Gemini 분석 전 서버에서 계산해 `SellAnalysisItem`에 포함. SSE `type: 'alert'` 이벤트는 클라이언트가 즉시 브라우저 알림을 표시하기 위한 조기 신호이며, 최종 `result`의 `alertTriggered`와 동일한 값. 클라이언트는 `result` 수신 후 `alertTriggered`를 UI 렌더링에 사용.

**`alertTriggered` UI 표시:** 카드에 "⚠️ 목표가 도달 — Gemini 판단 참고" 또는 "⚠️ 손절가 도달 — Gemini 판단 참고"로 표시. 자동 매도 신호가 아님을 명확히.

### GeminiSellOutput

```ts
interface GeminiSellOutput {
  results: { ticker: string; action: 'SELL' | 'HOLD'; reason: string }[]
}
```

**Gemini 응답 처리 규칙:**
- JSON 파싱 실패 시: 전체 종목 `action: 'HOLD'`, `reason: 'AI 분석 실패'`로 기본값 처리
- 누락 티커(입력 N개 중 M개만 반환) 시: 누락 티커는 `action: 'HOLD'`, `reason: '분석 결과 없음'`으로 기본값 처리

Gemini 응답 파싱 후 `SellAnalysisItem[]`로 변환 시 `currentPrice`, `returnPct`, `rsi`, `macdSignal`, `alertTriggered`를 병합.

### SSE 이벤트 타입

```ts
type SellStreamEvent =
  | { type: 'progress'; step: string }
  | { type: 'alert'; ticker: string; kind: 'target' | 'stopLoss' }
  | { type: 'result'; data: SellAnalysisItem[] }
  | { type: 'empty' }      // 보유 종목 없음
  | { type: 'error'; message: string }
  | { type: 'done' }       // error 여부와 무관하게 항상 마지막에 발행
```

---

## API 라우트

### `GET /api/portfolio`
보유 종목 목록 반환.

**응답 200:** `PortfolioEntry[]` (빈 배열 가능)

---

### `GET /api/portfolio/prices`
보유 종목 현재가 + 배당락일 + USD/KRW 환율 일괄 반환. 페이지 진입 시 + "가격 새로고침" 버튼 클릭 시 호출.

**데이터 소스:**
- `currentPrice`: yahoo-finance2 `quote(ticker).regularMarketPrice`
- `exDividendDate`: yahoo-finance2 `quoteSummary(ticker, { modules: ['calendarEvents'] })` → `calendarEvents.exDividendDate`
- `usdKrw`: yahoo-finance2 `quote('USDKRW=X').regularMarketPrice`

**병렬 처리:** 모든 티커의 `quote` + `quoteSummary` + `USDKRW=X`를 `Promise.all`로 병렬 호출. yahoo-finance2는 rate limit 없음.

**부분 실패 처리:** 개별 티커 조회 실패 시 `{ currentPrice: null, exDividendDate: null }`로 처리하고 나머지 계속 반환. `usdKrw` 조회 실패 시만 전체 500 반환.

**응답 200:**
```ts
{
  usdKrw: number
  prices: {
    ticker: string
    currentPrice: number | null    // null = 조회 실패
    exDividendDate: string | null  // YYYY-MM-DD, 없거나 실패 시 null
  }[]
}
```

**에러:**
- 500: usdKrw 조회 실패

---

### `POST /api/portfolio`
종목 추가. `shortName`은 서버에서 yahoo-finance2로 조회.

**요청 body:**
```json
{ "ticker": "AAPL", "buyPrice": 150.0, "quantity": 10 }
```

**응답 201:** 추가된 `PortfolioEntry`

**에러:**
- 400: 티커/매수가/수량 누락 또는 유효하지 않은 숫자
- 409: 이미 존재하는 티커
- 422: yahoo-finance2에서 티커를 찾을 수 없음 (shortName 조회 실패)
- 400: 20개 초과

---

### `DELETE /api/portfolio?ticker=AAPL`
종목 삭제.

**응답 200:** `{ ok: true }`

**에러:**
- 400: ticker 파라미터 누락
- 404: 존재하지 않는 티커

---

### `PATCH /api/portfolio`
목표가/손절가 수정.

**요청 body:**
```json
{ "ticker": "AAPL", "targetPrice": 200.0, "stopLoss": null }
```
- 숫자: 해당 값으로 업데이트
- `null`: 해당 필드 삭제
- 필드 생략: 기존 값 유지

**응답 200:** 업데이트된 `PortfolioEntry`

**에러:**
- 400: ticker 누락
- 404: 존재하지 않는 티커

---

### `GET /api/sell-analyze`
SSE 스트리밍. 보유 종목 전체를 분석.

**스트림 순서 (정상):**
1. 보유 종목 없음 → `{ type: 'empty' }` → `{ type: 'done' }` 종료
2. 티커별: `{ type: 'progress', step: 'AAPL 데이터 수집 중' }` — Finnhub 3회 호출 + sleep
3. 알림 조건 도달 시: `{ type: 'alert', ticker: 'AAPL', kind: 'target' }`
4. `{ type: 'progress', step: 'Gemini 분석 중' }`
5. `{ type: 'result', data: SellAnalysisItem[] }`
6. `{ type: 'done' }`

**스트림 순서 (에러):**
- `{ type: 'error', message: '...' }` → `{ type: 'done' }` (`done`은 항상 마지막)

**Finnhub 호출 순서 (종목당, 모두 직렬):**
1. `quote` → `sleep(1000)`
2. `candle(400일)` → `sleep(1000)`
3. `company-news(7일)` → `sleep(1000)`
4. Finnhub 429 또는 에러 시: 해당 티커 `rsi: null`, `macdSignal: null`, `news: []`로 설정 후 계속 진행

**알림 조건 체크 (Finnhub 수집 완료 후, Gemini 호출 전):**
- `currentPrice >= targetPrice` → `alertTriggered: 'target'`
- `currentPrice <= stopLoss` → `alertTriggered: 'stopLoss'`
- 조건 미충족 또는 targetPrice/stopLoss 미설정 → `alertTriggered: null`

---

## 파일 구조

| 파일 | 액션 | 역할 |
|------|------|------|
| `lib/portfolio.ts` | 생성 | Redis CRUD 헬퍼 (`getPortfolio`, `addEntry`, `removeEntry`, `patchEntry`) |
| `lib/sellAnalyze.ts` | 생성 | Finnhub 수집 + 알림 체크 + Gemini 단일 호출 + `SellAnalysisItem[]` 조립 |
| `app/api/portfolio/route.ts` | 생성 | GET / POST / DELETE / PATCH |
| `app/api/portfolio/prices/route.ts` | 생성 | GET — yahoo-finance2 병렬로 현재가 + 배당락일 + USD/KRW 일괄 조회 |
| `app/api/sell-analyze/route.ts` | 생성 | GET SSE 스트리밍 |
| `app/portfolio/page.tsx` | 생성 | `'use client'` 포트폴리오 페이지 |
| `__tests__/lib/portfolio.test.ts` | 생성 | CRUD 단위 테스트 |
| `__tests__/lib/sellAnalyze.test.ts` | 생성 | 알림 체크 + Gemini 프롬프트 빌드 테스트 |

---

## 페이지 구조 (`/portfolio`)

### 1. 종목 추가 폼 (상단)
- 입력: 티커 | 매수가(USD) | 수량
- "추가" 버튼 → `POST /api/portfolio`
- 20개 초과 시 경고 배지 표시 (추가 버튼 비활성화)

### 2. 보유 종목 테이블 (중간)
- 컬럼: 티커 | 매수가 | 현재가 | 수익률(%) | 수익(KRW) | 목표가 | 손절가 | 배당락일 | 삭제
- 현재가 + 배당락일 + USD/KRW: 페이지 진입 시 `/api/portfolio/prices` 1회 호출로 일괄 조회
- 개별 티커 현재가 조회 실패 시: 해당 행 현재가/수익률 "-" 표시
- 목표가/손절가: 인라인 수정 → `PATCH /api/portfolio` (`null` 전송으로 삭제 가능)
- 배당락일: 없으면 "-" 표시
- **"가격 새로고침" 버튼**: 테이블 우측 상단. `/api/portfolio/prices` 재호출해 현재가 갱신

### 3. 매도 분석 섹션 (하단)
- "매도 분석 실행" 버튼 (분석 중 비활성화)
- 실행 중: 스트리밍 진행 텍스트 표시
- 완료: 종목별 SELL/HOLD 카드 (SELL 종목 상단 정렬)
  - 카드 내용: 액션 배지(SELL/HOLD) | 수익률 | 이유 | RSI | MACD 신호 | 알림 트리거 배지
  - 알림 트리거 배지: "⚠️ 목표가 도달 — Gemini 판단 참고" 또는 "⚠️ 손절가 도달 — Gemini 판단 참고"
  - **SELL 카드에 "포트폴리오에서 제거" 버튼**: 클릭 시 `DELETE /api/portfolio?ticker=...` 호출 후 테이블에서 제거

### 브라우저 알림
- `type: 'alert'` 이벤트 수신 시 `Notification.requestPermission()` → 허용되면 `new Notification(...)` 표시
- 권한 거부 또는 미지원 브라우저: 알림 없이 계속 진행 (카드의 alertTriggered 배지로 표시)

---

## Gemini 프롬프트 구조

단일 호출, JSON-only 출력 강제. 시장 환경은 `getMarketDataCached()`(30분 캐시)로 조회.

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

**프롬프트에 포함되는 시장 환경:**
- `vix`, `vixLabel`: `marketData.vix`, `marketData.vixLabel`
- `spyReturn`: `marketData.spyDayReturn`
- `topSectors`: `marketData.topSectors` (상위 3개 섹터 ETF + 당일 수익률)

**볼린저밴드 위치 계산:** `lib/indicators.ts`의 기존 `bollingerBands()` 함수 활용. Finnhub candle 데이터로 계산. 현재가 > upper → "상단 돌파", lower ~ upper → "중단", < lower → "하단".

---

## 테스트 범위

### `lib/portfolio.ts`
- `addEntry`: 정상 추가, 중복 티커 에러, 20개 초과 에러, 유효하지 않은 숫자 에러
- `removeEntry`: 정상 삭제, 존재하지 않는 티커 에러
- `patchEntry`: 목표가 업데이트, 손절가 삭제(null), 필드 생략 시 기존 값 유지
- `getPortfolio`: 빈 배열 반환, 정상 반환

### `lib/sellAnalyze.ts`
- `checkAlerts`: 목표가 도달(`>=`), 손절가 도달(`<=`), 정확히 같은 경우 포함, 미도달 시 null, targetPrice/stopLoss 미설정 시 null
- `buildSellPrompt`: 티커/매수가/수익률/보유기간/RSI/MACD/BB/뉴스/목표가/손절가 포함 여부, 데이터 없는 필드 처리 여부
- Gemini JSON 파싱 실패 시 전체 HOLD 기본값 반환
- Gemini 누락 티커 시 해당 티커 HOLD 기본값 병합

### `app/api/portfolio/prices`
- 정상 응답 구조 확인 (usdKrw, prices 배열)
- 빈 포트폴리오 시 빈 prices 배열 반환
- 개별 티커 실패 시 `currentPrice: null`로 부분 반환
- usdKrw 조회 실패 시 500 반환

### SSE 동작
- 빈 포트폴리오: `empty` → `done` 이벤트 순서
- `error` 발생 시 `done` 항상 마지막 발행
- `alert` 이벤트 발행 후 `result`의 `alertTriggered` 일치 확인

---

## 범위 외

- 현재가 자동 갱신 (폴링) — "가격 새로고침" 버튼으로 충분
- 배당 히스토리 — 배당락일만 표시
- 종목 상세 페이지 (`/stock/[ticker]`) — Plan E 이후
- 분할 매도 추천 — SELL/HOLD 이진 판단으로 충분
- 평균 매수가 (분할 매수) — 티커당 단일 포지션으로 단순화
- Finnhub 글로벌 rate limit 큐 — 개인 사용 도구, 동시 탭 사용 빈도 낮음
