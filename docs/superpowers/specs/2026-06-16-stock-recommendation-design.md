# 주식 투자 추천 웹 — 설계 문서

**날짜:** 2026-06-16  
**작성자:** 브레인스토밍 세션  
**상태:** 승인됨

---

## 개요

나만 사용하는 미국 주식 투자 추천 웹 애플리케이션. S&P 500 + 나스닥 100 종목을 대상으로 재무지표, 기술적 분석, 뉴스 감성 분석을 종합해 AI(Gemini 2.5 Flash)가 매수/매도를 추천한다.

**목표:**
- 완전 무료 운영 ($0/월)
- 실시간 미국 주가 데이터 기반
- 버튼 클릭으로 즉시 분석 실행
- 나만 접근 가능한 개인용 웹

---

## 기술 스택

| 역할 | 기술 | 비고 |
|---|---|---|
| 프레임워크 | Next.js 15 (App Router) | Vercel 최적화 |
| UI | shadcn/ui + Tailwind CSS | 빠른 개발, 깔끔한 디자인 |
| 차트 | Recharts | 무료, React 친화적 |
| 실시간 주가/뉴스/차트 | Finnhub API | 실시간 무료 (60 calls/분) |
| 재무/애널리스트/내부자거래/스크리너/기관지분 | yahoo-finance2 (npm) | 무료, Node.js 호환 |
| 시장 환경 (VIX, 섹터, 금리, WTI, 환율) | yahoo-finance2 (npm) | `^VIX`, `^TNX`, ETF 티커 |
| Fear & Greed Index | Alternative.me API | 무료, 시장 심리 0~100 |
| FOMC/CPI 경제 일정 | Fed Calendar 공식 API | 무료, 고변동성 이벤트 사전 감지 |
| AI 분석 | Gemini 2.5 Flash API | 무료 (하루 1,500 요청) |
| 시간대 처리 | date-fns-tz | America/New_York 기준 서머타임 자동 계산 |
| 환율 | yahoo-finance2 (`USDKRW=X`) | 실시간 USD/KRW 환산 |
| 데이터 저장 | Upstash Redis | 보유 종목, 추천 히스토리 저장, 무료 티어 |
| 배포 | Vercel | 무료 티어 |

**총 운영 비용: $0**

**주요 제약사항:**
- Vercel Fluid Compute: 함수 실행 최대 300초 (모든 플랜 동일) — 분석 실행 시간 여유 있음
- yahoo-finance2: Yahoo Finance 비공식 API 기반 (서비스 변경 시 영향 가능)
- Gemini 무료 티어: 분당 15 요청, 하루 1,500 요청 제한
- 미국 주식 시장: `America/New_York` 기준 09:30~16:00 운영 (EDT/EST 서머타임 자동 적용)
  - 서머타임(3월 둘째 일요일~11월 첫째 일요일): EDT(UTC-4) → 한국 밤 10:30~새벽 5:00
  - 겨울(11월 첫째 일요일~3월 둘째 일요일): EST(UTC-5) → 한국 밤 11:30~새벽 6:00
  - 장 마감/휴장일 처리: `date-fns-tz` 라이브러리로 동적 계산, NYSE 휴장일 하드코딩
  - 장 마감/휴장 시 → "현재 미국 장 마감 중 — 종가 기준 분석" 배너 표시

---

## 아키텍처

```
[브라우저]
    ↓
[Next.js App (Vercel)]
    ├── /                  메인 - 매수 추천 리스트
    ├── /portfolio         보유 종목 관리 + 매도 추천
    ├── /stock/[ticker]    종목 상세 분석 페이지
    ├── /history           추천 히스토리
    └── /backtest          전략 백테스트

[Next.js API Routes]
    ├── /api/recommend     Gemini 호출 → 매수 추천 생성 + 알림 조건 체크
    ├── /api/analyze       특정 종목 상세 분석
    ├── /api/portfolio     보유 종목 CRUD + 목표가/손절가 설정 (portfolio 키에 저장)
    ├── /api/history       추천 히스토리 조회
    ├── /api/sell-analyze  매도 분석 (단일 Gemini 호출) + 알림 조건 체크
    └── /api/backtest      과거 데이터 기반 전략 시뮬레이션

[외부 API]
    ├── Finnhub            실시간 주가, 뉴스, 과거 캔들 (기술적 지표 계산용)
    ├── yahoo-finance2     재무지표, 애널리스트, 내부자거래, 스크리너, VIX/섹터/금리, 백테스트
    └── Gemini 2.5 Flash   AI 분석 및 추천 (JSON mode)

[Upstash Redis]
    ├── 보유 종목 목록 (목표가/손절가 포함)
    └── 추천 히스토리
```

---

## 인증

- 환경변수에 비밀번호 설정 (`APP_PASSWORD`)
- 첫 접속 시 비밀번호 입력 → 서버 세션 쿠키 발급
- 쿠키 보안 속성: `httpOnly: true, secure: true, sameSite: 'strict'` (XSS/CSRF 방지)
- 나만 사용하는 개인용으로 OAuth 불필요

---

## 주요 기능

### 0. 시장 환경 대시보드 (메인 상단 고정)

분석 실행 전 시장 전체 상황을 먼저 표시. 하락장 신호 시 매수 추천 자동 경고 배너 표시.

- **VIX 지수** (yahoo-finance2 `^VIX`) — 20 미만: 안정, 20 이상 30 미만: 주의, 30 이상 40 미만: 위험, 40 이상: 극단적 공포 (= 역추세 매수 기회 신호)
- **섹터 ETF 모멘텀** (SPDR 11개 전 섹터: XLK, XLV, XLF, XLE, XLI, XLY, XLP, XLU, XLB, XLRE, XLC) — 자금 유입 섹터 파악
- **달러 인덱스 DXY** (`DX=F` 달러 선물) — 강달러 여부
- **원유 가격 WTI** (`CL=F`) — 에너지/운송/소비재 섹터 영향
- **Fear & Greed Index** (Alternative.me 무료 API) — 시장 심리 0~100
- **FOMC 회의 일정 / CPI 발표일** (Fed Calendar 공식 무료 API) — 고변동성 이벤트 사전 경고
- **USD/KRW 환율** (`USDKRW=X`) — 수익률 원화 환산용
- **10년물 국채 금리** (`^TNX`) — 금리 방향성

### 1. 메인 화면 — 매수 추천

- **시장 환경 대시보드** 확인 후 "분석 실행" 버튼 클릭
- VIX 기반 시장 국면 자동 판단:
  - VIX < 20: 안정 → 일반 추천 전략
  - 20 ≤ VIX < 30: 주의 → "⚠️ 변동성 상승 구간" 배너
  - 30 ≤ VIX < 40: 위험 → 방어주(XLU, XLV, XLP) 비중 확대 추천
  - VIX ≥ 40: 공포 → "🔴 극단적 공포 — 우량주 역추세 매수 기회" 배너 (분석 중단 아님)
- 분석 실행 시 **Streaming Response**로 결과를 실시간으로 화면에 표시 (진행 상태 단계별 표시: "시장 환경 분석 중 → 후보 종목 필터링 중 → AI 분석 중 → 완료")
- `America/New_York` 기준 장 운영 시간 감지 (서머타임 자동 적용) → 장 마감/휴장 시 "종가 기준 분석" 배너 표시
- Gemini가 상위 10개 매수 추천 종목 선정 (섹터당 최대 3개 제한)
- 각 종목 카드 표시:
  - 티커, 종목명, 현재가
  - 추천 이유 요약 (2~3줄)
  - 신뢰도 점수 (1~10)
  - **거래량 급증 여부** (3개월 평균 대비 2배 이상 시 표시, `averageDailyVolume3Month` 기준)
  - **포지션 사이징 가이드**: 히스토리 100개 미만 → 고정 2%, 이상 → Half Kelly × confidence 보정 자동 계산 (서버 계산, Full Kelly는 파산 리스크로 미사용)
  - **⚠️ 어닝 발표 3일 이내** 경고 배지 자동 표시
- 섹터별 필터 (테크, 헬스케어, 금융 등)

### 2. 포트폴리오 화면 — 매도 추천

- 보유 종목 추가: 티커 + 매수가 + 수량 입력
- **최대 보유 종목 20개 권장** (Finnhub 60 calls/분 한도 고려 — 20종목 × 3calls = 60 calls, 1초 딜레이 적용 시 약 80초 소요. 초과 시 경고 배지 표시)
- 현재가 기준 수익률 자동 계산 및 표시 (USD 및 KRW 환산 동시 표시)
- "매도 분석" 버튼 → 보유 종목 전체를 **단일 Gemini 호출**로 일괄 분석 (15/분 한도 초과 방지)
  - 사전 데이터 수집: 보유 종목별 Finnhub **quote + candle + company-news** 호출 (RSI/MACD 및 뉴스 판단용), **호출 간 1초 딜레이 적용** (20종목 × 3calls = 60 calls, 1분 한도 내)
  - 판단 기준: 현재 수익률 + 기술적 지표(RSI, MACD) + 최신 뉴스 + 목표가/손절가 도달 여부
  - 결과: 종목별 매도 권고 / 홀드 권고 + 이유 2~3줄
- 목표가/손절가 설정 → 도달 시 브라우저 알림
- **배당락일 표시**: 보유 종목의 Ex-Dividend Date 자동 조회 및 표시 (yahoo-finance2)

### 3. 종목 상세 화면

- 실시간 주가 차트 (Recharts)
**재무 지표** (yahoo-finance2)
- 밸류에이션: PER, **PEG Ratio** (PER÷성장률), PBR, **P/S Ratio** (적자 성장주 평가)
- 기업 규모: **Market Cap** (대형주/중형주/소형주 구분 — 동일 지표라도 규모별 기준 다름)
- 수익성: EPS, **ROE**, **ROIC**, **Gross Margin**, **Operating Margin**, Net Margin
- 현금흐름: **FCF (잉여현금흐름)**, **FCF Yield** (FCF÷시가총액)
- 성장: 매출성장률, EPS 성장률, **EPS Revision** (애널리스트 추정치 상향/하향 추세)
- 재무건전성: 부채비율, Current Ratio
- 주주환원: **Buyback Yield** (자사주 매입 비율), 배당수익률

**기술적 지표** (Finnhub 캔들 기반 서버 계산)
- 모멘텀: RSI, MACD, **Stochastic**, **OBV (On Balance Volume)**
- 추세: 20일/50일/200일 이동평균, 볼린저밴드
- 변동성: ATR, **Beta** (시장 대비 변동성)
- 강도: **Relative Strength vs SPY** (3개월 수익률 기준, 시장 대비 초과 수익률 — yahoo-finance2 SPY historical)
- 레벨: **주요 지지/저항선** (52주 고저, 이동평균선 기반 자동 계산)

**거래량 분석**
- 현재 거래량 vs 20일 평균 비율
- **공매도 잔량** (`shortPercentOfFloat`, yahoo-finance2)
- **Days to Cover** (공매도 잔량 ÷ 일평균 거래량 — 높을수록 쇼트 스퀴즈 위험, yahoo-finance2)

**스마트 머니**
- **기관 투자자 지분 변화** (yahoo-finance2 `institutionOwnership` — 분기별 13F 기반, **최대 45일 지연** 표시 안내 필요)
- 내부자 거래: 최근 임원/대주주 매수·매도 내역 (yahoo-finance2)

**애널리스트 데이터** (yahoo-finance2)
- 컨센서스 목표주가 vs 현재가 괴리율, 매수/중립/매도 의견 비율
- **EPS Revision**: 최근 30/60/90일 EPS 추정치 변화 추세

**이벤트**
- 실적 발표 일정 + **EPS 서프라이즈 + Revenue Surprise** (예상 매출 대비 실제 매출 초과 여부, yahoo-finance2)
- **FOMC 회의 / CPI 발표 3일 이내 경고** (Fed Calendar API)

**뉴스 & 심리**
- 최신 뉴스 5개 (Finnhub 수집) + 감성 분석 결과 (Gemini — `/api/analyze` 종합 리포트 호출에서 통합 처리, 별도 API 호출 없음)
- **Fear & Greed 점수** (Alternative.me API)

**Gemini 종합 분석 리포트** (`/api/analyze` → 해당 종목 전체 데이터 수집 후 Gemini 1회 호출, 결과는 `cache:stock:{ticker}` TTL 15분으로 캐시)

### 4. 추천 히스토리

- AI 추천 내역을 Upstash Redis에 자동 저장
- 날짜별 추천 목록 조회
- 추천 당시 가격 대비 **1주/1개월/3개월 수익률** 자동 계산 및 표시 → 전략 정확도 추적
  - 과거 종가: yahoo-finance2 historical data로 추천일 +7일/+30일/+90일 날짜 종가 조회
  - 해당 날짜가 주말/휴장일이면 다음 거래일 종가 사용 (yahoo-finance2 historical data에 거래일만 존재하므로 해당 날짜 이후 첫 번째 유효 데이터 선택)
  - 해당 기간 미경과 시: 현재가 기준 수익률로 표시 (미확정 표시)

### 5. 목표가/손절가 알림

- 보유 종목별 목표가(Take Profit) / 손절가(Stop Loss) 설정 (`/api/portfolio`에서 portfolio 키에 저장)
- 알림 체크 트리거: **매수 추천 분석** (`/api/recommend`) 및 **매도 분석** (`/api/sell-analyze`) 실행 시 모두 체크
- 현재가가 목표가/손절가 도달 시 → 브라우저 Notification API로 알림
- **제약:** 브라우저가 열려 있을 때만 알림 수신 가능 (서버 푸시 아님)

### 6. 백테스트

- **백테스트 대상 종목**: 사용자가 직접 선택 (최대 20개 권장), 또는 현재 AI 추천 목록 기반 자동 선택
  ※ AI 추천 목록 자동 선택 시 생존 편향 주의 (현재 추천 = 현재 시점 정보 반영 → 역사적 검증의 참고용으로만 활용)
- **초기 자본금**: 사용자 입력 (기본값 $100,000)
- 기간 설정 (예: 최근 1년, 2년)
- **규칙 기반 신호**로 과거 매수/매도 시뮬레이션 (Gemini 미사용 — 과거 날짜별 AI 호출 불가)
- 두 가지 전략 선택 가능:
  - **역추세 전략**: RSI < 35 + 종가 ≤ 볼린저밴드 하단(20일 MA - 2σ) (과매도 반등 포착)
    - **매수 타이밍**: 신호 발생 다음날 시가 (Look-Ahead Bias 방지)
    - **매도 판단**: 당일 종가 기준으로 OR 조건 확인 (RSI > 60 OR 손절가 -5% OR 목표가 +10%)
    - **매도 실행**: 조건 충족 다음날 시가 매도 (Look-Ahead Bias 방지)
  - **추세 추종 전략**: RSI 50~65 + MACD 골든크로스 + 50일MA 위 (모멘텀 추종)
    - **매수 타이밍**: 신호 발생 다음날 시가 (Look-Ahead Bias 방지)
    - **MACD 골든크로스 정의**: 전일 MACD선 < 신호선 AND 당일 MACD선 > 신호선 (당일 교차 발생 이벤트, 이미 크로스된 상태는 신호 아님)
    - **매도 판단**: 당일 종가 기준으로 OR 조건 확인 (MACD 데드크로스 OR 손절가 -8% OR 목표가 +25%)
    - **MACD 데드크로스 정의**: 전일 MACD선 > 신호선 AND 당일 MACD선 < 신호선 (당일 교차 발생 이벤트)
    - **매도 실행**: 조건 충족 다음날 시가 매도 (Look-Ahead Bias 방지)
- **동시 매수 신호 자금 배분**: 현재 총 자산(현금 + 보유 종목 시가) 기준 종목당 최대 10%, 동시 신호 시 RSI 낮은 순(역추세) 또는 MACD histogram 값이 큰 순(추세추종 — 신호선 대비 상승 강도 높은 종목 우선)으로 우선순위 배분. 현금 부족 시 우선순위 낮은 종목 스킵
- 데이터 소스: yahoo-finance2 (npm 패키지, Node.js 호환) → Next.js API Route에서 직접 호출
- **현실적 거래 비용 반영**: 수수료 0.005% + 슬리피지 0.1% 기본값 (사용자 조정 가능)
- 결과 표시:
  - 전략 수익률 vs S&P 500 수익률 비교 차트
  - 총 거래 횟수, 승률, 최대 손실(MDD), 샤프 비율
  - **비용 차감 전/후 수익률 비교** (현실적 수익률 확인)
  - 종목별 거래 내역 테이블 (매수일, 매도일, 수익률)
- 백테스트 기간: 과거 주가는 yahoo-finance2 무료로 5년치 제공
- **백테스트 종료 시 오픈 포지션 처리**: 종료일 마지막 날 종가로 전 보유 종목 강제 청산, 수익률 계산에 포함 (미청산 포지션은 수익률 왜곡 방지를 위해 반드시 반영)
- **S&P 500 벤치마크**: 동일 기간 SPY 과거 데이터(yahoo-finance2)로 매수-보유 수익률 계산하여 전략 수익률과 비교

---

## AI 분석 흐름

Finnhub 무료 티어는 60 calls/분 제한이 있어 약 550개 전 종목을 한 번에 처리할 수 없다. 따라서 2단계 필터링을 사용한다.

```
0. [사전 — 시장 환경 체크]
   yahoo-finance2로 VIX, SPY, QQQ, DXY, TNX, WTI, USDKRW + 11개 섹터 ETF 수집
   + Alternative.me Fear & Greed Index 수집
   → VIX 국면별 전략 자동 설정:
     VIX < 20: 일반 전략 / 20 ≤ VIX < 30: 주의 배너
     30 ≤ VIX < 40: 방어주 비중 확대 / VIX ≥ 40: 역추세 우량주 매수 기회 배너

1. [1단계 — 배치 필터링]
   S&P 500 + 나스닥 100 티커 리스트를 프로젝트 내 JSON 파일로 하드코딩 (약 550개, 중복 제거)
   yahoo-finance2 quote()를 50개씩 청크로 나눠 순차 호출 (타임아웃 방지)
   → 서버에서 직접 필터링 (아래 3가지 조건 모두 충족 시 후보 선정 — AND 조건):
     - Market Cap $5B 이상 (쓰레기 소형주 제거)
     - 거래량 급증 (3개월 평균 대비 2배↑, `averageDailyVolume3Month` 기준)
     - 52주 저점 대비 +10% 이상 반등
   → 후보 최대 15개로 압축 (Finnhub 60 calls/분 한도 준수)
     - 15개 초과 시: 거래량 증가율 높은 순으로 15개 선택
     - **후보 0개 시**: 거래량 조건 완화(2배 → 1.5배) 후 재필터링
       그래도 0개면 → "현재 조건 충족 종목 없음 — 시장 전체 조정 가능성" 메시지 표시 후 종료

2. [2단계 — AI 심층 분석]
   후보 최대 15개 종목에 대해 Finnhub + yahoo-finance2 상세 데이터 수집
   Finnhub 호출 간 1초 딜레이 적용 (60 calls/분 한도 준수)
   종목당 Finnhub 호출 3회: quote(현재가) + candle(기술적 지표용) + company-news(뉴스 감성)
   → 최대 15종목 × 3 = 45 Finnhub calls, 딜레이 포함 약 60초 이내 (300초 타임아웃 여유)
   (재무지표 전체, 기술적 지표 전체, 거래량, 내부자거래, 기관 지분 변화,
    EPS Revision, FCF, ROE, PEG, Beta, Relative Strength, 애널리스트 의견, 공매도 잔량,
    최신 뉴스 5개 — Gemini 프롬프트 뉴스 감성 입력용)
   → 어닝 발표 3일 이내 종목 플래그 처리
   → 시장 환경(VIX, 섹터 모멘텀) 맥락 포함해 Gemini 프롬프트 구성
   → Gemini 2.5 Flash JSON mode로 최종 상위 10개 선정 (섹터당 최대 3개)
   → JSON 파싱 → Streaming Response로 화면에 실시간 표시
   → Upstash Redis에 히스토리 저장

   **캐시 히트 시 (1시간 내 재실행):**
   cache:recommend:{date} 존재 시 → 스트리밍 없이 캐시 결과 즉시 반환 + "캐시된 결과" 배너 표시
```

**Gemini 프롬프트 구성 예시:**
```
[시장 환경]
VIX: 18.5 (안정) | Fear&Greed: 72 (탐욕) | SPY 모멘텀: +2.3% (1주)
금리: 4.35% (횡보) | 달러: 약세 | WTI: $78.2 (안정)
상위 모멘텀 3개 섹터 (11개 중 1주 수익률 상위): XLK +3.1%, XLV +1.8%, XLF +1.2% | FOMC: 23일 후 (이벤트 없음)
(※ 프롬프트에는 11개 전체 아닌 1주 수익률 상위 3개 섹터만 포함 — 토큰 절약)

[투자 전략 지시]
현재 VIX 국면에 해당하는 지시 1개만 동적으로 삽입:
  - VIX < 20  → "일반 전략: 성장주/모멘텀주 중심으로 추천하라"
  - 20 ≤ VIX < 30 → "변동성 주의 구간: 리스크 관리를 강화하고 방어적 종목도 고려하라"
  - 30 ≤ VIX < 40 → "고변동성 위험 구간: 방어주(XLU/XLV/XLP 섹터) 종목을 추천 목록 절반 이상 포함하라"
  - VIX ≥ 40  → "극단적 공포 구간: 시가총액 $100B 이상 우량 대형주 역추세 매수 기회 위주로 추천하라"
(예시는 VIX 18.5 → 일반 전략 지시 삽입)

[종목: NVDA (NVIDIA)]
현재가: $875.40 | Beta: 1.72 | Relative Strength vs SPY: +18.3% (3개월)
거래량: 평균 대비 +180% (급증) | OBV: 상승 추세 | 공매도 잔량: 1.8%

[기업 개요]
Market Cap: $2.16T (대형주) | P/S: 35.2 | PER: 65.2 | PEG: 0.53 (저평가) | PBR: 28.1 | FCF Yield: 2.1%

[수익성]
ROE: 91% | Operating Margin: 61.1% (+8%p YoY 개선) | FCF: $26B

[성장]
매출성장률: +122% | EPS 성장률: +168% | EPS Revision: 최근 90일 +23% 상향

[기술적]
RSI(14): 52.3 | Stochastic: 61 | MACD: 상승 크로스 | 볼린저밴드: 중단
50일MA 위 (+12%) | 200일MA 위 (+38%) | 지지선: $820 | 저항선: $920

[스마트 머니]
기관 지분 변화: 최근 분기 +2.3% 증가 (13F, 최대 45일 지연) | 내부자 거래: CEO $2M 매수 (30일 내)
애널리스트: 목표주가 $950 (+8.5%) | 매수 87% / 중립 11% / 매도 2%
공매도 잔량: 1.8% | Days to Cover: 2.1일

[이벤트]
직전 어닝: EPS 서프라이즈 +12% | Revenue Surprise +8% | 다음 실적발표: 42일 후

최신 뉴스 헤드라인 (Finnhub, 5개): 1."[헤드라인1]" / 2."[헤드라인2]" / 3."[헤드라인3]" / 4."[헤드라인4]" / 5."[헤드라인5]"
(※ 헤드라인 원문을 그대로 입력 → Gemini가 직접 감성 판단, 별도 감성 분석 API 호출 없음)
Fear&Greed: 72 (탐욕)

위 데이터를 종합하여 아래 JSON 형식으로만 응답하세요:
{
  "recommendations": [
    {
      "ticker": "NVDA",
      "action": "BUY",
      "reason": "...",
      "confidence": 8,
      "sector": "Technology",
      "earnings_warning": false
    }
  ]
}
섹터당 최대 3개, 총 10개 이내로 제한하세요.
```

**포지션 사이징 (서버에서 계산 — Gemini 미포함):**
- 히스토리 100개 미만: 고정 2%
- 히스토리 100개 이상: Half Kelly × (confidence / 10) 보정
  - Half Kelly = (win_rate - (1 - win_rate) / avg_rr) / 2
  - win_rate: 히스토리 기반 추천 승률 (1주 기준 양수 수익률 비율, +7 거래일 경과 완료된 항목만 계산 — 미경과 항목 제외하여 편향 방지)
  - avg_rr: 평균 리스크/리워드 비율 (평균 수익 ÷ 평균 손실 절댓값) — 손실 이력 0개 시 기본값 1.0 적용 (0 나누기 방지, 리스크/리워드 1:1 가정)
  - confidence 보정: Gemini confidence 8/10이면 Half Kelly × 0.8 적용 (과신 방지)
  - **Half Kelly ≤ 0이면 해당 종목 포지션 0% (매수 보류)** — 승률 또는 리스크/리워드가 기대 이하일 때
  - **최대 10% 상한** — Kelly 과대 계산 방지

---

## 데이터 저장 구조 (Upstash Redis)

**모든 {date} 키는 America/New_York 기준 YYYY-MM-DD 형식 사용** (한국/UTC 시간 혼용 방지)

```
portfolio                → 보유 종목 배열 (ticker, buyPrice, quantity, targetPrice, stopLoss)
                           ※ targetPrice/stopLoss가 단일 진실 공급원 — alerts:{ticker}는 별도 저장 없이
                             /api/portfolio에서 portfolio 키를 직접 읽어 알림 여부 판단
history:{date}           → 해당 날짜 추천 결과 배열 (ticker, action, price, confidence, reason)
                           ※ score → confidence (1~10, Gemini 출력값)로 명칭 통일
                           ※ 동일 날짜 재실행 시 덮어쓰기 (최신 분석 결과로 갱신, 누적 저장 아님)
alerts:{ticker}          → (제거) portfolio 키로 통합, 별도 alerts 키 미사용
cache:recommend:{date}   → 당일 분석 결과 캐시 (TTL 1시간, 중복 API 호출 방지)
cache:market:{date}      → 당일 시장 환경 데이터 캐시 (TTL 30분)
cache:stock:{ticker}     → 종목 상세 데이터 + Gemini 리포트 캐시 (TTL 15분)
```

---

## 페이지 구성

| 경로 | 설명 |
|---|---|
| `/` | 매수 추천 리스트, 분석 실행 버튼 |
| `/portfolio` | 보유 종목 관리, 매도 분석, 수익률 |
| `/stock/[ticker]` | 상세 차트, 지표, 뉴스, AI 리포트 |
| `/history` | 과거 추천 히스토리, 정확도 추적 |
| `/backtest` | 전략 백테스트, 수익률 vs S&P 500 비교 |

---

## 환경변수

```
APP_PASSWORD=              # 접속 비밀번호
FINNHUB_API_KEY=           # Finnhub API 키 (무료)
GEMINI_API_KEY=            # Google Gemini API 키 (무료)
UPSTASH_REDIS_REST_URL=    # Upstash Redis (Vercel Marketplace 연동)
UPSTASH_REDIS_REST_TOKEN=  # Upstash Redis (Vercel Marketplace 연동)
```

---

## 범위 외 (나중에 추가 가능)

- 한국 주식 지원
- 배당주 전용 필터
- 섹터 비중 분석
- 이메일 알림
- 다중 사용자 지원
