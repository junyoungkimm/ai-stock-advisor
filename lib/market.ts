// lib/market.ts
import YahooFinance from 'yahoo-finance2'
import redis from '@/lib/redis'
import { getNYDate, isMarketOpen } from '@/lib/date'

export const SECTOR_ETFS = [
  'XLK', 'XLV', 'XLF', 'XLE', 'XLI',
  'XLY', 'XLP', 'XLU', 'XLB', 'XLRE', 'XLC',
]

const MARKET_SYMBOLS = [
  '^VIX', 'SPY', 'QQQ', 'DX-Y.NYB', 'CL=F', '^TNX', 'USDKRW=X',
  ...SECTOR_ETFS,
]

// FOMC 2026-2027 meeting end dates. Update annually.
const FOMC_DATES = [
  '2026-01-28', '2026-03-18', '2026-04-29', '2026-06-10',
  '2026-07-29', '2026-09-16', '2026-10-28', '2026-12-09',
  '2027-01-27', '2027-03-17', '2027-04-28', '2027-06-09',
  '2027-07-28', '2027-09-15', '2027-10-27', '2027-12-08',
]

// CPI release dates 2026-2027 (BLS). Update annually.
const CPI_DATES = [
  '2026-01-14', '2026-02-11', '2026-03-11', '2026-04-10',
  '2026-05-13', '2026-06-10', '2026-07-14', '2026-08-12',
  '2026-09-11', '2026-10-14', '2026-11-12', '2026-12-11',
  '2027-01-13', '2027-02-10', '2027-03-10', '2027-04-14',
  '2027-05-12', '2027-06-09', '2027-07-14', '2027-08-11',
  '2027-09-10', '2027-10-13', '2027-11-10', '2027-12-10',
]

export function getVixLabel(vix: number): string {
  if (vix < 20) return '안정'
  if (vix < 30) return '주의'
  if (vix < 40) return '위험'
  return '극단적 공포'
}

export function buildVixInstruction(vix: number): string {
  if (vix < 20) return '일반 전략: 성장주/모멘텀주 중심으로 추천하라. Fear&Greed가 낮더라도 펀더멘털이 견고하고 기술적으로 반등 가능성이 있는 종목은 적극 추천하라'
  if (vix < 30) return '변동성 주의 구간: 리스크 관리를 강화하되, 과매도된 우량주는 역추세 매수 기회로 판단하라'
  if (vix < 40) return '고변동성 위험 구간: 방어주(XLU/XLV/XLP 섹터) 종목을 추천 목록 절반 이상 포함하라. 단, 시가총액 $50B 이상 대형주 중 RSI 30 이하 과매도 종목은 역추세 매수 기회로 추천하라'
  return '극단적 공포 구간: 시가총액 $100B 이상 우량 대형주 역추세 매수 기회 위주로 추천하라'
}

type FearGreedLabel = 'Extreme Fear' | 'Fear' | 'Neutral' | 'Greed' | 'Extreme Greed' | 'Unknown'

interface QuoteResult {
  symbol: string
  regularMarketPrice?: number
  regularMarketChangePercent?: number
}

export function getNextEvent(
  dates: string[]
): { date: string; daysUntil: number } | null {
  const todayNY = getNYDate()
  const future = dates
    .filter(date => date >= todayNY)
    .map(date => {
      const ms = new Date(date).getTime() - new Date(todayNY).getTime()
      const daysUntil = Math.ceil(ms / (1000 * 60 * 60 * 24))
      return { date, daysUntil }
    })
    .sort((a, b) => a.daysUntil - b.daysUntil)
  return future[0] ?? null
}

export interface SectorData {
  ticker: string
  dayReturn: number
}

export interface MarketData {
  vix: number
  vixLabel: string
  vixInstruction: string
  fearGreed: number
  fearGreedLabel: FearGreedLabel
  spyDayReturn: number
  dxy: number
  wti: number
  tnx: number
  usdkrw: number
  sectors: SectorData[]
  topSectors: SectorData[]
  nextFomc: { date: string; daysUntil: number } | null
  nextCpi: { date: string; daysUntil: number } | null
  fetchedAt: string
}

export async function fetchMarketData(): Promise<MarketData> {
  // yahoo-finance2 v3 requires instantiation — static methods are deprecated and typed as `never`
  const yf = new YahooFinance()

  const [quotes, fgRes] = await Promise.all([
    yf.quote(MARKET_SYMBOLS, { return: 'object' }),
    fetch('https://api.alternative.me/fng/', { cache: 'no-store' }),
  ])

  // quotes is QuoteResponseObject: Record<string, Quote>
  const bySymbol = quotes as Record<string, QuoteResult>

  const vixPrice = bySymbol['^VIX']?.regularMarketPrice
  const spyChange = bySymbol['SPY']?.regularMarketChangePercent

  if (vixPrice === undefined || vixPrice === null) {
    throw new Error('Yahoo Finance: missing critical market data (VIX)')
  }
  if (spyChange === undefined || spyChange === null) {
    throw new Error('Yahoo Finance: missing critical market data (SPY)')
  }

  if (!fgRes.ok) {
    throw new Error(`Fear&Greed API error: ${fgRes.status}`)
  }
  const fgJson = await fgRes.json() as { data?: Array<{ value: string; value_classification: string }> }
  if (!Array.isArray(fgJson.data) || !fgJson.data[0]) {
    throw new Error('Unexpected Fear&Greed API response shape')
  }
  const fearGreed = Number(fgJson.data[0].value)
  if (isNaN(fearGreed)) {
    throw new Error('Fear&Greed API: invalid value format')
  }
  const fearGreedLabel: FearGreedLabel = (fgJson.data[0].value_classification as FearGreedLabel) ?? 'Unknown'

  const sectors: SectorData[] = SECTOR_ETFS.map(ticker => ({
    ticker,
    dayReturn: bySymbol[ticker]?.regularMarketChangePercent ?? 0,
  }))
  const topSectors = [...sectors]
    .sort((a, b) => b.dayReturn - a.dayReturn)
    .slice(0, 3)

  const vix = vixPrice

  return {
    vix,
    vixLabel: getVixLabel(vix),
    vixInstruction: buildVixInstruction(vix),
    fearGreed,
    fearGreedLabel,
    spyDayReturn: spyChange,
    dxy: bySymbol['DX-Y.NYB']?.regularMarketPrice ?? 0,
    wti: bySymbol['CL=F']?.regularMarketPrice ?? 0,
    tnx: bySymbol['^TNX']?.regularMarketPrice ?? 0,
    usdkrw: bySymbol['USDKRW=X']?.regularMarketPrice ?? 0,
    sectors,
    topSectors,
    nextFomc: getNextEvent(FOMC_DATES),
    nextCpi: getNextEvent(CPI_DATES),
    fetchedAt: new Date().toISOString(),
  }
}

export async function getMarketDataCached(): Promise<MarketData> {
  const open = isMarketOpen()
  const ttl = open ? 60 * 5 : 60 * 30 // 5min during market hours, 30min after close
  const cacheKey = open
    ? `cache:market:${getNYDate()}:${Math.floor(Date.now() / (ttl * 1000))}`
    : `cache:market:${getNYDate()}`

  const cached = await redis.get<MarketData>(cacheKey)
  if (cached) return cached

  const data = await fetchMarketData()
  await redis.set(cacheKey, data, { ex: ttl })
  return data
}
