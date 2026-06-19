import YahooFinance from 'yahoo-finance2'
import { getPortfolio } from '@/lib/portfolio'
import { getMarketDataCached } from '@/lib/market'
import { finnhubNews, sleep } from '@/lib/finnhub'
import { getGeminiSellAnalysis } from '@/lib/gemini'
import { calcRSI, calcMACD, calcBollingerBands } from '@/lib/indicators'
import { getNYDate } from '@/lib/date'
import type { MarketData } from '@/lib/market'
import type {
  SellStreamEvent,
  SellAnalysisItem,
  SellPromptEntry,
  GeminiSellOutput,
} from '@/lib/portfolioTypes'

export function checkAlerts(
  currentPrice: number,
  targetPrice: number | undefined,
  stopLoss: number | undefined,
): 'target' | 'stopLoss' | null {
  if (targetPrice !== undefined && currentPrice >= targetPrice) return 'target'
  if (stopLoss !== undefined && currentPrice <= stopLoss) return 'stopLoss'
  return null
}

export function buildSellPrompt(entries: SellPromptEntry[], market: MarketData): string {
  const sectors = market.topSectors
    .slice(0, 3)
    .map(s => `${s.ticker} ${s.dayReturn >= 0 ? '+' : ''}${s.dayReturn.toFixed(1)}%`)
    .join(', ')

  const spyStr = `${market.spyDayReturn >= 0 ? '+' : ''}${market.spyDayReturn.toFixed(1)}%`

  const today = getNYDate()

  const entryBlocks = entries.map(e => {
    const holdDays = Math.floor(
      (new Date(today).getTime() - new Date(e.addedAt).getTime()) / (1000 * 60 * 60 * 24),
    )
    const totalValue = (e.currentPrice * e.quantity).toFixed(2)
    const returnStr = `${e.returnPct >= 0 ? '+' : ''}${e.returnPct.toFixed(1)}%`

    let technicals: string
    if (e.rsi === null) {
      technicals = '기술적 지표: 데이터 없음'
    } else {
      const bbText =
        e.bbPosition === 'upper' ? '상단 돌파' :
        e.bbPosition === 'lower' ? '하단' : '중단'
      technicals = `RSI(14): ${e.rsi.toFixed(1)} | MACD signal: ${e.macdSignal ?? 'N/A'} | 볼린저밴드: ${bbText}`
    }

    const newsLines = e.news.length > 0
      ? e.news.map(h => `  - ${h}`).join('\n')
      : '  - 없음'

    const alertLines: string[] = []
    if (e.targetPrice !== undefined) alertLines.push(`목표가: $${e.targetPrice.toFixed(2)}`)
    if (e.stopLoss !== undefined) alertLines.push(`손절가: $${e.stopLoss.toFixed(2)}`)

    return [
      `---`,
      `티커: ${e.ticker}`,
      `매수가: $${e.buyPrice.toFixed(2)} | 현재가: $${e.currentPrice.toFixed(2)} | 수익률: ${returnStr} | 수량: ${e.quantity}주 | 총 평가액: $${totalValue}`,
      `보유기간: ${holdDays}일 (매수일: ${e.addedAt})`,
      technicals,
      `뉴스 (최근 7일):\n${newsLines}`,
      ...(alertLines.length > 0 ? [alertLines.join(' | ')] : []),
    ].join('\n')
  }).join('\n')

  return `당신은 주식 매도 타이밍 분석 전문가입니다. 아래 보유 종목 ${entries.length}개에 대해 매도(SELL) 또는 홀드(HOLD) 판단을 내리세요.

[시장 환경]
VIX: ${market.vix.toFixed(1)} (${market.vixLabel}) | SPY 당일: ${spyStr} | 상위 섹터: ${sectors}

[보유 종목]
${entryBlocks}
---

[지시]
- 반드시 입력된 ${entries.length}개 티커 모두에 대해 결과를 반환하라.
- 보유기간이 90일 이상이고 수익률이 +5% 미만이면 기회비용을 고려해 SELL을 적극 검토하라.
- 보유기간이 60일 이상이고 수익률이 0% 미만이면 손절 여부를 우선 판단하라.
- JSON 외 다른 텍스트 없이 아래 형식만 출력하라.

[출력 형식]
{"results":[{"ticker":"AAPL","action":"HOLD","reason":"RSI 과매수 구간이나 모멘텀 유지 중. 추가 상승 여유 있음."}]}`
}

export function parseSellResponse(
  text: string,
  originalTickers: string[],
): { ticker: string; action: 'SELL' | 'HOLD'; reason: string }[] {
  let parsed: GeminiSellOutput
  try {
    parsed = JSON.parse(text) as GeminiSellOutput
    if (!Array.isArray(parsed.results)) throw new Error('missing results')
  } catch {
    return originalTickers.map(ticker => ({
      ticker,
      action: 'HOLD' as const,
      reason: 'AI 분석 실패',
    }))
  }

  const resultMap = new Map(parsed.results.map(r => [r.ticker, r]))
  return originalTickers.map(ticker => {
    const r = resultMap.get(ticker)
    if (!r) return { ticker, action: 'HOLD' as const, reason: '분석 결과 없음' }
    return { ticker, action: r.action, reason: r.reason }
  })
}

export async function runSellAnalysisPipeline(
  emit: (event: SellStreamEvent) => void,
): Promise<void> {
  const entries = await getPortfolio()
  if (entries.length === 0) {
    emit({ type: 'empty' })
    emit({ type: 'done' })
    return
  }

  const market = await getMarketDataCached()
  const promptEntries: SellPromptEntry[] = []
  const alertEvents: { ticker: string; kind: 'target' | 'stopLoss' }[] = []

  const yf = new YahooFinance()
  const period1 = (() => { const d = new Date(); d.setFullYear(d.getFullYear() - 2); return d.toISOString().slice(0, 10) })()
  const period2 = new Date().toISOString().slice(0, 10)

  for (const entry of entries) {
    emit({ type: 'progress', step: `${entry.ticker} 데이터 수집 중` })

    // 1. Yahoo Finance quote — 실패 시 해당 티커 제외 (returnPct 계산 불가)
    let currentPrice: number
    try {
      const quotes = await yf.quote([entry.ticker])
      const q = Array.isArray(quotes) ? quotes[0] : quotes
      const price = (q as Record<string, unknown>)?.regularMarketPrice
      if (typeof price !== 'number') throw new Error('no price')
      currentPrice = price
    } catch (err) {
      console.error(`[sellAnalyze] skipping ${entry.ticker} on quote failure:`, err)
      continue
    }

    // 2. Yahoo Finance historical — 실패 시 null indicators
    let rsi: number | null = null
    let macdSignal: 'bullish' | 'bearish' | null = null
    let bbPosition: 'upper' | 'middle' | 'lower' | null = null
    try {
      const history = await yf.historical(entry.ticker, { period1, period2, interval: '1d' })
      const closes = history.map(r => r.close).filter((v): v is number => v != null)
      if (closes.length >= 15) {
        rsi = calcRSI(closes)
        const { histogram } = calcMACD(closes)
        macdSignal = histogram > 0 ? 'bullish' : 'bearish'
        const bb = calcBollingerBands(closes)
        bbPosition =
          currentPrice > bb.upper ? 'upper' :
          currentPrice < bb.lower ? 'lower' : 'middle'
      }
    } catch (err) {
      console.error(`[sellAnalyze] history error for ${entry.ticker}:`, err)
    }

    // 3. finnhubNews — 실패 시 빈 배열
    let news: string[] = []
    try {
      const newsItems = await finnhubNews(entry.ticker, 7)
      await sleep(1000)
      news = newsItems.slice(0, 3).map(n => n.headline)
    } catch (err) {
      console.error(`[sellAnalyze] news error for ${entry.ticker}:`, err)
      await sleep(1000)
    }

    const returnPct = ((currentPrice - entry.buyPrice) / entry.buyPrice) * 100
    const alertTriggered = checkAlerts(currentPrice, entry.targetPrice, entry.stopLoss)
    if (alertTriggered) alertEvents.push({ ticker: entry.ticker, kind: alertTriggered })

    promptEntries.push({
      ticker: entry.ticker,
      buyPrice: entry.buyPrice,
      quantity: entry.quantity,
      addedAt: entry.addedAt,
      targetPrice: entry.targetPrice,
      stopLoss: entry.stopLoss,
      currentPrice,
      returnPct,
      rsi,
      macdSignal,
      bbPosition,
      news,
      alertTriggered,
    })
  }

  // alert 이벤트 — 모든 Finnhub 수집 완료 후, Gemini 호출 전
  for (const alert of alertEvents) {
    emit({ type: 'alert', ticker: alert.ticker, kind: alert.kind })
  }

  if (promptEntries.length === 0) {
    // All tickers were skipped — distinguish between truly empty portfolio and all-failed
    // entries.length > 0 means we had holdings but all quote fetches failed
    if (entries.length > 0) {
      emit({ type: 'error', message: '모든 종목의 시세 조회에 실패했습니다. 잠시 후 다시 시도해주세요.' })
    } else {
      emit({ type: 'empty' })
    }
    emit({ type: 'done' })
    return
  }

  emit({ type: 'progress', step: 'Gemini 분석 중' })

  let geminiResults: { ticker: string; action: 'SELL' | 'HOLD'; reason: string }[]
  try {
    const output = await getGeminiSellAnalysis(buildSellPrompt(promptEntries, market))
    const tickers = promptEntries.map(e => e.ticker)
    const resultMap = new Map(output.results.map(r => [r.ticker, r]))
    geminiResults = tickers.map(ticker => {
      const r = resultMap.get(ticker)
      return r
        ? { ticker, action: r.action, reason: r.reason }
        : { ticker, action: 'HOLD' as const, reason: '분석 결과 없음' }
    })
  } catch {
    geminiResults = promptEntries.map(e => ({
      ticker: e.ticker,
      action: 'HOLD' as const,
      reason: 'AI 분석 실패',
    }))
  }

  const resultMap = new Map(geminiResults.map(r => [r.ticker, r]))
  const results: SellAnalysisItem[] = promptEntries.map(e => {
    const r = resultMap.get(e.ticker)!
    return {
      ticker: e.ticker,
      currentPrice: e.currentPrice,
      returnPct: e.returnPct,
      action: r.action,
      reason: r.reason,
      rsi: e.rsi,
      macdSignal: e.macdSignal,
      bbPosition: e.bbPosition,
      alertTriggered: e.alertTriggered,
    }
  })

  results.sort((a, b) =>
    a.action === b.action ? 0 : a.action === 'SELL' ? -1 : 1
  )

  emit({ type: 'result', data: results })
  emit({ type: 'done' })
}
