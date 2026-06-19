// lib/collectCandidates.ts
import YahooFinance from 'yahoo-finance2'
import {
  finnhubNews, sleep,
} from '@/lib/finnhub'
import {
  calcRSI, calcMACD, calcBollingerBands,
  calcStochastic, calcOBV, calcATR, calcSMA,
} from '@/lib/indicators'
import type { FilterCandidate } from '@/lib/filter'

export interface TechnicalData {
  rsi: number
  macdLine: number
  macdSignal: number
  macdHistogram: number
  bollingerUpper: number
  bollingerMiddle: number
  bollingerLower: number
  stochastic: number
  obv: 'rising' | 'falling' | 'neutral'
  atr: number
  ma20: number
  ma50: number
  ma200: number
  relativeStrengthVsSpy: number // stock 3m return - SPY 3m return
}

export interface CandidateDetail extends FilterCandidate {
  technicals: TechnicalData
  newsHeadlines: string[]
  // Fundamentals from yahoo quoteSummary
  per: number | null
  peg: number | null
  pbr: number | null
  ps: number | null
  roe: number | null
  operatingMargin: number | null
  grossMargin: number | null
  netMargin: number | null
  fcf: number | null
  fcfYield: number | null
  revenueGrowth: number | null
  epsGrowth: number | null
  epsRevisionNet90d: number | null // upLast90days - downLast90days
  analystTargetPrice: number | null
  analystBuyPct: number | null
  insiderBuyValue30d: number | null
  institutionPctChangeAvg: number | null
  shortPercent: number | null
  daysToCover: number | null
  beta: number | null
  earningsWarning: boolean // next earnings within 3 days
  epsSurprisePct: number | null // most recent quarter
}

function calcTechnicals(
  closes: number[],
  highs: number[],
  lows: number[],
  volumes: number[],
  spyCloses: number[],
): TechnicalData {
  const { macd, signal, histogram } = calcMACD(closes)
  const bb = calcBollingerBands(closes)
  const i63 = Math.max(0, closes.length - 64)
  const stockReturn = closes.length > 1
    ? ((closes[closes.length - 1] - closes[i63]) / closes[i63]) * 100
    : 0
  const s63 = Math.max(0, spyCloses.length - 64)
  const spyReturn = spyCloses.length > 1
    ? ((spyCloses[spyCloses.length - 1] - spyCloses[s63]) / spyCloses[s63]) * 100
    : 0

  return {
    rsi: calcRSI(closes),
    macdLine: macd,
    macdSignal: signal,
    macdHistogram: histogram,
    bollingerUpper: bb.upper,
    bollingerMiddle: bb.middle,
    bollingerLower: bb.lower,
    stochastic: calcStochastic(highs, lows, closes),
    obv: calcOBV(closes, volumes),
    atr: calcATR(highs, lows, closes),
    ma20: calcSMA(closes, 20),
    ma50: calcSMA(closes, 50),
    ma200: calcSMA(closes, 200),
    relativeStrengthVsSpy: stockReturn - spyReturn,
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function extractFundamentals(summary: any, marketCap: number) {
  const fd = summary.financialData
  const ks = summary.defaultKeyStatistics
  const sd = summary.summaryDetail
  const rt = summary.recommendationTrend?.trend?.[0]
  const totalRec = (rt?.strongBuy ?? 0) + (rt?.buy ?? 0) + (rt?.hold ?? 0) +
    (rt?.sell ?? 0) + (rt?.strongSell ?? 0)
  const buyCount = (rt?.strongBuy ?? 0) + (rt?.buy ?? 0)

  const revisions = summary.earningsTrend?.trend?.[0]?.epsRevisions
  const epsSurprise = summary.earningsHistory?.history?.[0]?.surprisePercent ?? null

  const insiderTrades: Array<{ startDate: Date; shares: number; value?: number }> =
    summary.insiderTransactions?.transactions ?? []
  const thirtyDaysAgo = Date.now() - 30 * 24 * 60 * 60 * 1000
  const insiderBuys = insiderTrades.filter(t =>
    new Date(t.startDate).getTime() > thirtyDaysAgo && t.shares > 0 && (t.value ?? 0) > 0
  )
  const insiderBuyValue = insiderBuys.length > 0
    ? insiderBuys.reduce((s, t) => s + (t.value ?? 0), 0)
    : null

  const ownershipList: Array<{ pctChange?: number }> =
    summary.institutionOwnership?.ownershipList ?? []
  const pctChanges = ownershipList
    .map(o => o.pctChange ?? 0)
    .filter(v => v !== 0)
  const institutionPctChangeAvg = pctChanges.length > 0
    ? pctChanges.reduce((a, b) => a + b, 0) / pctChanges.length
    : null

  const earningsDates: Date[] = summary.calendarEvents?.earnings?.earningsDate ?? []
  const nextEarnings = earningsDates[0] ? new Date(earningsDates[0]) : null
  const threeDays = 3 * 24 * 60 * 60 * 1000
  const earningsWarning = nextEarnings
    ? nextEarnings.getTime() - Date.now() <= threeDays && nextEarnings.getTime() > Date.now()
    : false

  const fcf: number | null = fd?.freeCashflow ?? null
  const fcfYield = fcf !== null && marketCap > 0 ? (fcf / marketCap) * 100 : null

  return {
    per: ks?.forwardPE ?? null,
    peg: ks?.pegRatio ?? null,
    pbr: ks?.priceToBook ?? null,
    ps: sd?.priceToSalesTrailing12Months ?? null,
    roe: fd?.returnOnEquity !== undefined ? (fd.returnOnEquity as number) * 100 : null,
    operatingMargin: fd?.operatingMargins !== undefined ? (fd.operatingMargins as number) * 100 : null,
    grossMargin: fd?.grossMargins !== undefined ? (fd.grossMargins as number) * 100 : null,
    netMargin: fd?.profitMargins !== undefined ? (fd.profitMargins as number) * 100 : null,
    fcf,
    fcfYield,
    revenueGrowth: fd?.revenueGrowth !== undefined ? (fd.revenueGrowth as number) * 100 : null,
    epsGrowth: fd?.earningsGrowth !== undefined ? (fd.earningsGrowth as number) * 100 : null,
    epsRevisionNet90d: revisions
      ? ((revisions.upLast90days as number | null | undefined) ?? 0) -
        ((revisions.downLast90days as number | null | undefined) ?? 0)
      : null,
    analystTargetPrice: fd?.targetMeanPrice ?? null,
    analystBuyPct: totalRec > 0 ? (buyCount / totalRec) * 100 : null,
    insiderBuyValue30d: insiderBuyValue,
    institutionPctChangeAvg,
    shortPercent: ks?.shortPercentOfFloat !== undefined ? (ks.shortPercentOfFloat as number) * 100 : null,
    daysToCover: ks?.shortRatio ?? null,
    beta: ks?.beta ?? null,
    earningsWarning,
    epsSurprisePct: epsSurprise !== null && epsSurprise !== undefined
      ? (typeof epsSurprise === 'number' ? epsSurprise * 100 : null)
      : null,
  }
}

export async function collectCandidates(
  candidates: FilterCandidate[]
): Promise<CandidateDetail[]> {
  const yf = new YahooFinance()

  // Fetch SPY history once for relative strength calculation
  let spyCloses: number[] = []
  try {
    const spyHistory = await yf.historical('SPY', {
      period1: (() => { const d = new Date(); d.setFullYear(d.getFullYear() - 2); return d.toISOString().slice(0, 10) })(),
      period2: new Date().toISOString().slice(0, 10),
      interval: '1d',
    })
    spyCloses = spyHistory.map(r => r.close).filter((v): v is number => v != null)
  } catch (err) {
    console.error('[collectCandidates] SPY history fetch failed, skipping relative strength:', err)
  }

  const results: CandidateDetail[] = []

  for (const candidate of candidates) {
    try {
      const period1 = (() => { const d = new Date(); d.setFullYear(d.getFullYear() - 2); return d.toISOString().slice(0, 10) })()
      const period2 = new Date().toISOString().slice(0, 10)
      const history = await yf.historical(candidate.ticker, { period1, period2, interval: '1d' })
      // Filter to rows with complete OHLCV to keep arrays aligned
      const aligned = history.filter(
        r => r.close != null && r.high != null && r.low != null && r.volume != null
      )
      const closes = aligned.map(r => r.close as number)
      const highs = aligned.map(r => r.high as number)
      const lows = aligned.map(r => r.low as number)
      const volumes = aligned.map(r => r.volume as number)

      let news: Awaited<ReturnType<typeof finnhubNews>> = []
      try {
        news = await finnhubNews(candidate.ticker, 7)
        await sleep(1000)
      } catch (err) {
        console.error(`[collectCandidates] news failed for ${candidate.ticker}:`, err)
        await sleep(1000)
      }

      let technicals: TechnicalData
      if (closes.length >= 15) {
        technicals = calcTechnicals(closes, highs, lows, volumes, spyCloses)
      } else {
        technicals = {
          rsi: 50, macdLine: 0, macdSignal: 0, macdHistogram: 0,
          bollingerUpper: candidate.currentPrice, bollingerMiddle: candidate.currentPrice,
          bollingerLower: candidate.currentPrice, stochastic: 50, obv: 'neutral',
          atr: 0, ma20: candidate.currentPrice, ma50: candidate.currentPrice,
          ma200: candidate.currentPrice, relativeStrengthVsSpy: 0,
        }
      }

      let summary: Awaited<ReturnType<typeof yf.quoteSummary>> | null = null
      try {
        summary = await yf.quoteSummary(candidate.ticker, {
          modules: [
            'financialData', 'defaultKeyStatistics', 'summaryDetail',
            'earningsHistory', 'earningsTrend', 'recommendationTrend',
            'insiderTransactions', 'institutionOwnership', 'calendarEvents',
          ],
        })
        await sleep(1000)
      } catch (err) {
        console.error(`[collectCandidates] quoteSummary failed for ${candidate.ticker}:`, err)
        await sleep(1000)
      }

      const fundamentals = extractFundamentals(summary, candidate.marketCap)
      const newsHeadlines = news.map(n => n.headline).slice(0, 5)

      results.push({ ...candidate, technicals, newsHeadlines, ...fundamentals })
    } catch (err) {
      console.error(`[collectCandidates] skipping ${candidate.ticker}:`, err)
      // Skip this candidate rather than failing the whole pipeline
    }
  }

  return results
}
