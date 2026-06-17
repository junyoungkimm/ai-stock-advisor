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
/api/portfolio (CRUD REST)          → lib/portfolio.ts → Redis `portfolio` 키
/api/sell-analyze (SSE 스트리밍)    → lib/sellAnalyze.ts → Finnhub + yahoo-finance2 + Gemini
```

- `/portfolio` 페이지 전체 `'use client'` — CRUD + SSE 스트리밍 + Notification API가 모두 클라이언트 상태에 의존
- 매도 분석 결과는 캐시 없음 — 매번 새로 분석 (실시간성 중요, 보유 종목 변경 가능)
- 종목 추가 시 `shortName`은 yahoo-finance2 `quoteSummary`로 서버에서 조회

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
  shortName: string      // 추가 시 yahoo-finance2로 조회
  buyPrice: number       // USD
  quantity: number
  targetPrice?: number   // 목표가 (USD)
  stopLoss?: number      // 손절가 (USD)
  addedAt: string        // YYYY-MM-DD (America/New_York 기준)
}
```

### SellAnalysisItem

```ts
interface SellAnalysisItem {
  ticker: string
  currentPrice: number
  returnPct: number                              // (현재가 - 매수가) / 매수가 × 100
  action: 'SELL' | 'HOLD'
  reason: string                                 // 2~3줄
  rsi: number | null
  macdSignal: 'bullish' | 'bearish' | null
  alertTriggered: 'target' | 'stopLoss' | null  // 목표가/손절가 도달 여부
}
```

### SSE 이벤트 타입

```ts
type SellStreamEvent =
  | { type: 'progress'; step: string }
  | { type: 'result'; data: SellAnalysisItem[] }
  | { type: 'alert'; ticker: string; kind: 'target' | 'stopLoss' }
  | { type: 'error'; message: string }
  | { type: 'done' }
```

---

## API 라우트

### `GET /api/portfolio`
보유 종목 목록 반환.

**응답:** `PortfolioEntry[]`

---

### `GET /api/portfolio/prices`
보유 종목 현재가 + 배당락일 + USD/KRW 환율 일괄 반환. 페이지 진입 시 1회 호출.

**응답:**
```ts
{
  usdKrw: number
  prices: {
    ticker: string
    currentPrice: number
    exDividendDate: string | null  // YYYY-MM-DD, 없으면 null
  }[]
}
```

---

### `POST /api/portfolio`
종목 추가. `shortName`은 서버에서 yahoo-finance2로 조회.

**요청 body:**
```json
{ "ticker": "AAPL", "buyPrice": 150.0, "quantity": 10 }
```

**응답:** 추가된 `PortfolioEntry`

**에러:**
- 400: 티커/매수가/수량 누락
- 400: 이미 존재하는 티커
- 400: 20개 초과

---

### `DELETE /api/portfolio?ticker=AAPL`
종목 삭제.

**에러:**
- 400: ticker 파라미터 누락
- 404: 존재하지 않는 티커

---

### `PATCH /api/portfolio`
목표가/손절가 수정.

**요청 body:**
```json
{ "ticker": "AAPL", "targetPrice": 200.0, "stopLoss": 130.0 }
```

**에러:**
- 400: ticker 누락
- 404: 존재하지 않는 티커

---

### `GET /api/sell-analyze`
SSE 스트리밍. 보유 종목 전체를 분석.

**스트림 순서:**
1. `{ type: 'progress', step: 'AAPL 데이터 수집 중' }` — 티커별 반복
2. `{ type: 'progress', step: 'Gemini 분석 중' }`
3. `{ type: 'alert', ticker: 'AAPL', kind: 'target' }` — 해당 종목 도달 시
4. `{ type: 'result', data: SellAnalysisItem[] }`
5. `{ type: 'done' }`

**Finnhub 호출 순서 (종목당):**
1. `quote` — 현재가
2. `candle` (400일) — RSI, MACD 계산용
3. `company-news` (7일) — 감성 분석용
4. 호출 간 1초 딜레이 (`sleep(1000)`)

**알림 조건 체크:** Gemini 분석 전에 현재가 vs targetPrice/stopLoss 비교. 도달 시 `type: 'alert'` 이벤트 발행. 클라이언트에서 `Notification API`로 브라우저 알림 표시.

---

## 파일 구조

| 파일 | 액션 | 역할 |
|------|------|------|
| `lib/portfolio.ts` | 생성 | Redis CRUD 헬퍼 (`getPortfolio`, `addEntry`, `removeEntry`, `patchEntry`) |
| `lib/sellAnalyze.ts` | 생성 | Finnhub 수집 + Gemini 단일 호출 + 알림 체크 |
| `app/api/portfolio/route.ts` | 생성 | GET / POST / DELETE / PATCH |
| `app/api/portfolio/prices/route.ts` | 생성 | GET — 현재가 + 배당락일 + USD/KRW 일괄 조회 |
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
- 목표가/손절가: 인라인 수정 → `PATCH /api/portfolio`
- 배당락일: 없으면 "-" 표시

### 3. 매도 분석 섹션 (하단)
- "매도 분석 실행" 버튼
- 실행 중: 스트리밍 진행 텍스트 표시
- 완료: 종목별 SELL/HOLD 카드
  - 카드 내용: 액션 배지(SELL/HOLD) | 수익률 | 이유 | RSI | MACD 신호
  - SELL 종목 상단 정렬

---

## Gemini 프롬프트 구조

단일 호출로 전체 보유 종목 일괄 분석.

```
[매도 분석 요청]
보유 종목 N개에 대해 매도(SELL) 또는 홀드(HOLD) 판단을 JSON으로 반환하라.

[시장 환경]
... (VIX, 섹터 등 생략 — 매수 추천과 달리 간략화)

[보유 종목]
AAPL | 매수가: $150 | 현재가: $182 | 수익률: +21.3%
RSI: 72 | MACD: 상승 크로스 | 뉴스: [헤드라인 3개]
목표가: $200 | 손절가: $130

...

[출력 형식]
{ "results": [{ "ticker": "AAPL", "action": "HOLD"|"SELL", "reason": "...(2~3줄)" }] }
```

---

## 테스트 범위

### `lib/portfolio.ts`
- `addEntry`: 정상 추가, 중복 티커 에러, 20개 초과 에러
- `removeEntry`: 정상 삭제, 존재하지 않는 티커 에러
- `patchEntry`: 목표가/손절가 업데이트

### `lib/sellAnalyze.ts`
- `checkAlerts`: 목표가 도달 감지, 손절가 도달 감지, 미도달 시 null
- `buildSellPrompt`: 프롬프트 문자열에 티커/매수가/수익률 포함 여부

---

## 범위 외

- 현재가 자동 갱신 (폴링) — 수동 새로고침으로 충분
- 배당 히스토리 — 배당락일만 표시
- 종목 상세 페이지 (`/stock/[ticker]`) — Plan E 이후
