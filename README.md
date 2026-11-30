# AI 주식 추천 & 포트폴리오 매니저

미국 주식(S&P 500 + NASDAQ 100)을 대상으로 **기술적 지표와 Google Gemini를 결합해 매수 후보를 추천**하고, 보유 중인 **포트폴리오의 매도 시점을 분석**하는 Next.js 웹 앱입니다.

> ⚠️ 개인 학습·연구용 프로젝트입니다. 투자 자문이 아니며, 모든 투자 판단과 책임은 본인에게 있습니다.

## 주요 기능

- **마켓 대시보드** — VIX, 공포·탐욕 지수, 섹터별 등락, 다음 FOMC/CPI 일정
- **AI 매수 추천** — 2단계 후보 필터링 → 기술적 지표(RSI·MACD·볼린저밴드·스토캐스틱·OBV·ATR) 계산 → Half Kelly 포지션 사이징 → Gemini가 최종 추천과 근거 생성 (SSE 실시간 스트리밍)
- **추천 히스토리** — 과거 추천을 날짜별로 조회하고 +7일 / +30일 / +90일 실현 수익률을 자동 추적
- **포트폴리오 관리** — 보유 종목 CRUD, 실시간 가격·환율, 목표가/손절가 알림, Gemini 매도 분석
- **비밀번호 인증** — `proxy.ts` 기반 세션 보호

## 기술 스택

| 영역 | 사용 기술 |
|---|---|
| 프레임워크 | Next.js 16 (App Router), React 19 |
| 언어 | TypeScript |
| 데이터 | Upstash Redis · Yahoo Finance(yahoo-finance2) · Finnhub |
| AI | Google Gemini |
| UI | Tailwind CSS v4 · shadcn/ui |
| 테스트 | Jest + Testing Library |

## 시작하기

### 1. 환경 변수 설정

`.env.example`를 복사해 `.env.local`을 만들고 값을 채웁니다.

```bash
cp .env.example .env.local
```

| 변수 | 설명 |
|---|---|
| `APP_PASSWORD` | 앱 로그인 비밀번호 |
| `FINNHUB_API_KEY` | Finnhub API 키 |
| `GEMINI_API_KEY` | Google Gemini API 키 |
| `UPSTASH_REDIS_REST_URL` | Upstash Redis REST URL |
| `UPSTASH_REDIS_REST_TOKEN` | Upstash Redis REST 토큰 |

### 2. 설치 & 실행

```bash
npm install
npm run dev
```

http://localhost:3000 에서 확인합니다.

### 3. 테스트

```bash
npm test
```

## 프로젝트 구조

```
app/         # 라우트 (페이지 + API handler)
components/  # UI 컴포넌트
lib/         # 도메인 로직 (지표·추천·포트폴리오·외부 API 클라이언트)
__tests__/   # 유닛 테스트
docs/        # 설계 문서
```

## 라이선스

[MIT](./LICENSE)
