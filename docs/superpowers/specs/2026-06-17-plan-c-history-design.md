# Plan C: 추천 히스토리 + 수익률 추적 설계 문서

**날짜:** 2026-06-17
**상태:** 승인됨

---

## 목표

AI 매수 추천 내역을 날짜별로 조회하고, 추천 이후 +7일/+30일/+90일 수익률을 자동 계산해 전략 정확도를 추적한다. 수익률 데이터가 쌓이면 Half Kelly 포지션 사이징이 자동으로 활성화된다.

---

## 아키텍처

```
[/api/recommend 실행 시]
    └── 캐시 확인 (캐시 히트 시 updateHistoryReturns 미실행)
            ↓ (캐시 미스)
    updateHistoryReturns()   — 캐시 미스 시에만 과거 히스토리 수익률 갱신
            ↓
    yf.historical() 호출 → returnPct7d/30d/90d 계산 → Redis 저장
            ↓
    loadHistory() — returnPct7d → HistoryRecord.returnPct 매핑 → Half Kelly 활성화

[/history 페이지]
    app/history/page.tsx (서버 컴포넌트)
        └── /api/history?dates=true  → 날짜 목록
        └── HistoryDateSelector (client) — URL ?date=YYYY-MM-DD 쿼리로 전환
        └── /api/history?date=YYYY-MM-DD → 해당 날짜 항목 로드
        └── HistoryCard (순수 컴포넌트) × N
```

---

## 파일 구조

```
lib/returnTracker.ts                      — 신규: 수익률 계산 + Redis 갱신
lib/historyData.ts                        — 신규: Redis 직접 읽기 헬퍼 (server-only)
lib/recommend.ts                          — 수정: HistoryEntry 스키마, loadHistory, 파이프라인
app/api/history/route.ts                  — 신규: 날짜 목록 + 날짜별 항목 조회 (historyData 재사용)
app/history/page.tsx                      — 신규: 서버 컴포넌트 (historyData 직접 호출)
components/HistoryDateSelector.tsx        — 신규: client, 날짜 드롭다운
components/HistoryCard.tsx                — 신규: 순수 컴포넌트
__tests__/lib/returnTracker.test.ts       — 신규
__tests__/components/HistoryCard.test.tsx — 신규
```

---

## 데이터 스키마 변경

### `HistoryEntry` (recommend.ts 수정)

```ts
export interface HistoryEntry {
  ticker: string
  price: number        // 추천 당시 가격
  confidence: number
  action: 'BUY'
  reason: string
  returnPct7d?: number   // +7 거래일 후 수익률 (Half Kelly용)
  returnPct30d?: number  // +30 달력일 후 수익률 (표시용)
  returnPct90d?: number  // +90 달력일 후 수익률 (표시용)
}
```

- `returnPct7d`는 Half Kelly의 `HistoryRecord.returnPct`에 매핑됨
- 기간 미경과 시 해당 필드 `undefined` — "미확정" 표시
- 이미 값이 있는 필드는 재계산 스킵

---

## lib/returnTracker.ts

### 핵심 함수

```ts
// 종목 1회 호출로 7d/30d/90d 종가를 모두 반환
// period2 = fromDate + 120 달력일 (주말/휴장일 여유분 포함)
// historical() 결과(거래일 배열)에서 각 기간 인덱스 위치의 종가를 추출
export async function fetchHistoryForTicker(
  ticker: string,
  fromDate: string   // YYYY-MM-DD (추천일)
): Promise<{ close7d: number | null; close30d: number | null; close90d: number | null }>

// 과거 200일 히스토리 스캔 → 경과된 항목의 returnPct 갱신 → Redis 저장
// (returnPct90d 갱신 조건이 +100일이므로 스캔 창을 200일로 설정)
export async function updateHistoryReturns(): Promise<void>
```

### 수익률 계산 로직

- `fetchHistoryForTicker`는 `yf.historical(ticker, { period1: fromDate, period2: fromDate+120일 })` 단일 호출
- `period1 = fromDate` — 추천 당일부터 조회 시작 (index 0 = 추천 당일 종가, 매수 기준가)
- `period2 = fromDate + 120 달력일` — 주말/휴장일 여유분 포함
- 반환 배열(거래일 오름차순)에서 `arr[7]`(7거래일 후), `arr[30]`, `arr[90]` 종가 추출
- 인덱스가 배열 범위를 초과하면 해당 필드 `null` (기간 미경과)
- `returnPct = ((closePrice - entryPrice) / entryPrice) * 100`

### 갱신 조건

| 필드 | 갱신 조건 |
|------|-----------|
| `returnPct7d` | 추천일 + 21 달력일 경과 (7 거래일 + 연휴 여유분) |
| `returnPct30d` | 추천일 + 35 달력일 경과 |
| `returnPct90d` | 추천일 + 100 달력일 경과 |

- 이미 값이 있으면 스킵
- yahoo-finance2 호출 실패 시 해당 항목 스킵 (전체 중단 안 함)

---

## recommend.ts 수정

### loadHistory() 변경

```ts
records.push({
  ticker: e.ticker,
  price: e.price,
  confidence: e.confidence,
  returnPct: e.returnPct7d,   // undefined이면 Half Kelly 계산에서 제외됨
})
```

### runRecommendPipeline() 변경

캐시 미스 시에만 수익률 갱신 호출 (캐시 히트 시 불필요한 yf 호출 차단):

```ts
// 1. 캐시 확인
const cached = await redis.get<RecommendationResult>(cacheKey(todayNY))
if (cached) { emit({ type: 'cached', data: cached }); return }

// 2. 수익률 갱신 (캐시 미스일 때만)
await updateHistoryReturns()

// 3. 이후 파이프라인 진행 ...
```

---

## app/api/history/route.ts

```
GET /api/history?dates=true   → { dates: string[] }  — 추천 이력 있는 날짜 목록 (최신순)
GET /api/history?date=YYYY-MM-DD → HistoryEntry[]    — 해당 날짜 항목
```

- 날짜 목록/항목 조회는 `lib/historyData.ts` 헬퍼를 호출 — route handler와 server component 공유
- 날짜 목록: `lib/historyData.ts`에서 최근 90일 키를 `redis.mget(...keys)` 배치 호출로 존재 여부 확인 — 데이터 있는 날짜만 반환
- 결과 없는 날짜는 목록에서 제외
- 인증은 proxy.ts가 처리하므로 route에서 별도 처리 불필요

---

## /history 페이지 흐름

1. `app/history/page.tsx` (서버 컴포넌트) — `lib/historyData.ts`의 `getHistoryDates()` 직접 호출로 날짜 목록 로드 (HTTP 라운드트립 없음)
2. URL의 `?date=` 파라미터로 선택된 날짜 감지 (없으면 가장 최근 날짜 기본값)
3. 선택된 날짜의 항목을 `lib/historyData.ts`의 `getHistoryEntries(date)` 직접 호출로 로드
4. `HistoryDateSelector` (client) — 드롭다운 선택 시 `router.push('/history?date=...')`
5. `HistoryCard` × N — 각 항목 카드

### HistoryCard 표시 항목

- 티커, 추천 이유, 신뢰도
- 수익률 뱃지:
  - 값 있음 → `+8.3%` 초록 / `-3.1%` 빨강 (확정)
  - 값 없고 기간 미경과 → `미확정` 회색
- 표시 기간: +7d / +30d / +90d 3개 배지

---

## 테스트 계획

### `__tests__/lib/returnTracker.test.ts`

- `fetchHistoryForTicker`: yf.historical mock — 정상 반환(7d/30d/90d 모두 채워짐), 배열 부족(일부 null), 오류 처리
- `updateHistoryReturns`: 경과된 항목 갱신, 미경과 항목 스킵, 이미 값 있는 항목 스킵

### `__tests__/components/HistoryCard.test.tsx`

- 티커/이유/신뢰도 렌더링
- returnPct7d 있을 때 수익률 표시 (양수/음수 색상)
- returnPct 없을 때 "미확정" 표시

---

## lib/historyData.ts (server-only 헬퍼)

```ts
// 최근 90일 중 데이터 있는 날짜 목록 반환 (최신순)
export async function getHistoryDates(): Promise<string[]>

// 특정 날짜의 HistoryEntry 배열 반환
export async function getHistoryEntries(date: string): Promise<HistoryEntry[]>
```

- `getHistoryDates()`: 최근 90일 날짜 배열 생성 → `redis.mget(...keys)` 배치 조회 → null 아닌 날짜만 최신순 반환
- `app/history/page.tsx`(서버 컴포넌트)와 `app/api/history/route.ts` 모두 이 헬퍼를 import해 사용

---

## 제약사항

- yahoo-finance2 `historical()` 호출은 종목당 1회 — 7d/30d/90d를 단일 요청으로 처리 (`period1 = fromDate`, `period2 = fromDate + 120일`)
- `updateHistoryReturns()` 스캔 창 200일 — returnPct90d 갱신 조건 +100일을 커버
- `updateHistoryReturns()`는 `/api/recommend` 캐시 미스 시에만 트리거 — 별도 스케줄러 없음
- 히스토리 없는 경우(`dates=[]`) → 페이지에서 "아직 추천 기록이 없습니다" 메시지 표시
