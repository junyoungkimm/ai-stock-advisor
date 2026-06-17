// lib/finnhub.ts

export interface FinnhubCandle {
  c: number[] // closes
  h: number[] // highs
  l: number[] // lows
  o: number[] // opens
  t: number[] // timestamps (unix)
  v: number[] // volumes
  s: 'ok' | 'no_data'
}

export interface FinnhubNewsItem {
  headline: string
  datetime: number
  source: string
}

const BASE = 'https://finnhub.io/api/v1'

function token(): string {
  const t = process.env.FINNHUB_API_KEY
  if (!t) throw new Error('Missing FINNHUB_API_KEY')
  return t
}

async function get<T>(path: string): Promise<T> {
  const res = await fetch(`${BASE}${path}&token=${token()}`, { cache: 'no-store' })
  if (!res.ok) throw new Error(`Finnhub ${path}: HTTP ${res.status}`)
  return res.json() as Promise<T>
}

// 1-second delay between calls to stay within 60 calls/min
export function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms))
}

export async function finnhubCandle(ticker: string, calendarDays = 400): Promise<FinnhubCandle> {
  const to = Math.floor(Date.now() / 1000)
  const from = to - calendarDays * 24 * 60 * 60
  return get<FinnhubCandle>(
    `/stock/candle?symbol=${encodeURIComponent(ticker)}&resolution=D&from=${from}&to=${to}`
  )
}

export async function finnhubNews(ticker: string, days = 7): Promise<FinnhubNewsItem[]> {
  const to = new Date()
  const from = new Date()
  from.setDate(from.getDate() - days)
  const fmt = (d: Date) => d.toISOString().split('T')[0]
  const items = await get<FinnhubNewsItem[]>(
    `/company-news?symbol=${encodeURIComponent(ticker)}&from=${fmt(from)}&to=${fmt(to)}`
  )
  return Array.isArray(items) ? items.slice(0, 5) : []
}

export interface FinnhubQuote {
  c: number   // current price
  h: number   // high of the day
  l: number   // low of the day
  o: number   // open
  pc: number  // previous close
}

export async function finnhubQuote(ticker: string): Promise<FinnhubQuote> {
  return get<FinnhubQuote>(`/quote?symbol=${encodeURIComponent(ticker)}`)
}
