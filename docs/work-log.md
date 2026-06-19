# 작업 로그

---

## Task 1: Project Bootstrap ✅

**날짜:** 2026-06-16  
**상태:** 완료

### 작업 내용

Next.js 프로젝트를 처음부터 세팅했습니다.

**생성된 주요 파일:**

| 파일 | 역할 |
|---|---|
| `package.json` | 프로젝트 의존성 및 스크립트 |
| `jest.config.js` | Jest 테스트 설정 |
| `jest.setup.ts` | @testing-library/jest-dom 로드 |
| `app/layout.tsx` | 루트 레이아웃 (한국어, 다크모드) |
| `.env.local` | 환경변수 템플릿 (5개 변수) |
| `components/ui/` | shadcn/ui 컴포넌트 5개 |
| `__tests__/lib/` | 유닛 테스트 디렉토리 |
| `__tests__/components/` | 컴포넌트 테스트 디렉토리 |

**설치된 패키지:**

- **런타임:** `@upstash/redis`, `yahoo-finance2`, `date-fns-tz`, `@google/generative-ai`
- **테스트:** `jest`, `jest-environment-jsdom`, `@testing-library/react`, `@testing-library/jest-dom`, `@types/jest`, `ts-jest`
- **UI:** `shadcn/ui` (button, card, badge, alert, input)

**주의사항:**
- `create-next-app@latest` 실행 시 Next.js 16.2.9가 설치됨 (스펙은 15 명시, 구조는 동일)
- `ts-jest@29` + `jest@30` 조합 — 테스트 실행 시 문제 발생하면 `ts-jest` 업그레이드 필요

**Git 커밋:** `feat: initialize Next.js 15 project with shadcn/ui and Jest`

---

