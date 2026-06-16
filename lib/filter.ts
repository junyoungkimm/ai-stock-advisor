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
const PRICE_ABOVE_52W_LOW_MIN = 10 // +10%
const VOLUME_THRESHOLD_PRIMARY = 2.0
const VOLUME_THRESHOLD_FALLBACK = 1.5
const MAX_CANDIDATES = 15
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
    const quotes = await yf.quote(chunk)
    results.push(...(quotes as RawQuote[]))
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
    if (vol < avg3m * volumeThreshold) continue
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
  if (candidates.length === 0) {
    candidates = applyFilter(quotes, VOLUME_THRESHOLD_FALLBACK)
  }
  return candidates
}
