import YahooFinance from 'yahoo-finance2'
import redis from '@/lib/redis'
import { getNYDate } from '@/lib/date'
import type { PortfolioEntry } from '@/lib/portfolioTypes'

const PORTFOLIO_KEY = 'portfolio'
const MAX_ENTRIES = 20

export async function getPortfolio(): Promise<PortfolioEntry[]> {
  const entries = await redis.get<PortfolioEntry[]>(PORTFOLIO_KEY)
  return entries ?? []
}

export async function addEntry(
  ticker: string,
  buyPrice: number,
  quantity: number,
): Promise<PortfolioEntry> {
  const entries = await getPortfolio()

  if (entries.length >= MAX_ENTRIES) throw new Error('MAX_EXCEEDED')
  if (entries.some(e => e.ticker === ticker)) throw new Error('DUPLICATE_TICKER')

  const yf = new YahooFinance()
  let shortName: string
  try {
    const q = await yf.quote(ticker)
    shortName = q.shortName ?? q.symbol ?? ticker
  } catch {
    throw new Error('TICKER_NOT_FOUND')
  }

  const entry: PortfolioEntry = {
    ticker,
    shortName,
    buyPrice,
    quantity,
    addedAt: getNYDate(),
  }

  await redis.set(PORTFOLIO_KEY, [...entries, entry])
  return entry
}

export async function removeEntry(ticker: string): Promise<void> {
  const entries = await getPortfolio()
  if (!entries.some(e => e.ticker === ticker)) throw new Error('NOT_FOUND')
  await redis.set(PORTFOLIO_KEY, entries.filter(e => e.ticker !== ticker))
}

export async function patchEntry(
  ticker: string,
  updates: { targetPrice?: number | null; stopLoss?: number | null },
): Promise<PortfolioEntry> {
  const entries = await getPortfolio()
  const idx = entries.findIndex(e => e.ticker === ticker)
  if (idx === -1) throw new Error('NOT_FOUND')

  const entry = { ...entries[idx] }

  if ('targetPrice' in updates) {
    if (updates.targetPrice === null) delete entry.targetPrice
    else if (updates.targetPrice !== undefined) entry.targetPrice = updates.targetPrice
  }
  if ('stopLoss' in updates) {
    if (updates.stopLoss === null) delete entry.stopLoss
    else if (updates.stopLoss !== undefined) entry.stopLoss = updates.stopLoss
  }

  const updated = [...entries]
  updated[idx] = entry
  await redis.set(PORTFOLIO_KEY, updated)
  return entry
}
