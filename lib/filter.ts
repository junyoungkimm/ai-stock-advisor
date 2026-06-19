// lib/filter.ts
import YahooFinance from 'yahoo-finance2'
import { getTickers } from '@/lib/tickers'

export interface FilterCandidate {
  ticker: string
  shortName: string
  currentPrice: number
  marketCap: number
  volumeRatio: number // regularMarketVolume / averageDailyVolume3Month
  priceAbove52wLowPct: number // ((price - 52wLow) / 52wLow) * 100
}

const MARKET_CAP_MIN = 5_000_000_000 // $5B
const PRICE_ABOVE_52W_LOW_MIN = 10 // +10% — 5% was too close to breakdown zone
const VOLUME_THRESHOLD_PRIMARY = 1.5
const VOLUME_THRESHOLD_FALLBACK = 1.2
const VOLUME_THRESHOLD_LAST_RESORT = 0 // 거래량 조건 없음 (시총 + 52w low만)
const MIN_ABSOLUTE_VOLUME = 500_000 // 절대 거래량 하한 — illiquid 종목 차단
const MAX_CANDIDATES = 15
const MIN_CANDIDATES = 5 // 최소 후보 수
const CHUNK_SIZE = 50

type RawQuote = {
  symbol?: string
  shortName?: string
  regularMarketPrice?: number
  marketCap?: number
  regularMarketVolume?: number
  averageDailyVolume3Month?: number
  fiftyTwoWeekLow?: number
}

async function fetchAllQuotes(): Promise<RawQuote[]> {
  const yf = new YahooFinance()
  const tickers = getTickers()
  const results: RawQuote[] = []

  for (let i = 0; i < tickers.length; i += CHUNK_SIZE) {
    const chunk = tickers.slice(i, i + CHUNK_SIZE)
    try {
      const quotes = await yf.quote(chunk)
      results.push(...(quotes as RawQuote[]))
    } catch (err) {
      console.error(`[filter] chunk ${i}–${i + CHUNK_SIZE} failed, skipping:`, err)
    }
  }
  return results
}

function applyFilter(quotes: RawQuote[], volumeThreshold: number): FilterCandidate[] {
  const candidates: FilterCandidate[] = []

  for (const q of quotes) {
    const price = q.regularMarketPrice
    const cap = q.marketCap
    const vol = q.regularMarketVolume
    const avg3m = q.averageDailyVolume3Month
    const low52w = q.fiftyTwoWeekLow

    if (!price || !cap || !vol || !avg3m || !low52w) continue
    if (cap < MARKET_CAP_MIN) continue
    if (vol < Math.max(avg3m * volumeThreshold, MIN_ABSOLUTE_VOLUME)) continue
    if (price < low52w * (1 + PRICE_ABOVE_52W_LOW_MIN / 100)) continue

    candidates.push({
      ticker: q.symbol ?? '',
      shortName: q.shortName ?? q.symbol ?? '',
      currentPrice: price,
      marketCap: cap,
      volumeRatio: vol / avg3m,
      priceAbove52wLowPct: ((price - low52w) / low52w) * 100,
    })
  }

  return candidates
    .sort((a, b) => b.volumeRatio - a.volumeRatio)
    .slice(0, MAX_CANDIDATES)
}

export async function runBatchFilter(): Promise<FilterCandidate[]> {
  const quotes = await fetchAllQuotes()

  let candidates = applyFilter(quotes, VOLUME_THRESHOLD_PRIMARY)
  if (candidates.length < MIN_CANDIDATES) {
    candidates = applyFilter(quotes, VOLUME_THRESHOLD_FALLBACK)
  }
  if (candidates.length < MIN_CANDIDATES) {
    // 거래량 조건 없이 시총 + 52w low 기준만 적용, volumeRatio 내림차순 유지
    candidates = applyFilter(quotes, VOLUME_THRESHOLD_LAST_RESORT)
  }
  return candidates
}
