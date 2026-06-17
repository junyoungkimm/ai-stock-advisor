export interface PortfolioEntry {
  ticker: string
  shortName: string      // 추가 시 yahoo-finance2 quote로 조회
  buyPrice: number       // USD
  quantity: number
  targetPrice?: number   // 목표가 (USD). undefined = 미설정
  stopLoss?: number      // 손절가 (USD). undefined = 미설정
  addedAt: string        // YYYY-MM-DD (America/New_York)
}

export interface SellAnalysisItem {
  ticker: string
  currentPrice: number
  returnPct: number                                // (현재가 - 매수가) / 매수가 × 100
  action: 'SELL' | 'HOLD'
  reason: string
  rsi: number | null                               // null = candle 없음 또는 에러
  macdSignal: 'bullish' | 'bearish' | null         // null = 데이터 없음. bullish = histogram > 0
  bbPosition: 'upper' | 'middle' | 'lower' | null  // null = 데이터 없음
  alertTriggered: 'target' | 'stopLoss' | null
}

// runSellAnalysisPipeline 내부 — buildSellPrompt 입력 타입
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
