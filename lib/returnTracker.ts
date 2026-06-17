import YahooFinance from 'yahoo-finance2'
import redis from '@/lib/redis'
import { getNYDate } from '@/lib/date'
import type { HistoryEntry } from '@/lib/recommend'

const THRESHOLDS = { d7: 21, d30: 35, d90: 100 } // calendar days before update

function addDays(dateStr: string, days: number): string {
  const d = new Date(dateStr)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

function daysSince(dateStr: string): number {
  const from = new Date(dateStr).getTime()
  return Math.floor((Date.now() - from) / (1000 * 60 * 60 * 24))
}

export async function fetchHistoryForTicker(
  ticker: string,
  fromDate: string  // YYYY-MM-DD (추천일, index 0 = 추천 당일 종가)
): Promise<{ close7d: number | null; close30d: number | null; close90d: number | null }> {
  const yf = new YahooFinance()
  const period2 = addDays(fromDate, 135)
  const rows = await yf.historical(ticker, { period1: fromDate, period2, interval: '1d' })
  return {
    close7d: rows[7]?.close ?? null,
    close30d: rows[30]?.close ?? null,
    close90d: rows[90]?.close ?? null,
  }
}

export async function updateHistoryReturns(): Promise<void> {
  const today = new Date()
  const keys: string[] = []
  const dates: string[] = []

  for (let i = 0; i < 200; i++) {
    const d = new Date(today)
    d.setDate(d.getDate() - i)
    const dateStr = getNYDate(d)
    dates.push(dateStr)
    keys.push(`history:${dateStr}`)
  }

  const values = await redis.mget<(HistoryEntry[] | null)[]>(...keys)

  for (let i = 0; i < keys.length; i++) {
    const entries = values[i]
    if (!entries || entries.length === 0) continue

    const elapsed = daysSince(dates[i])
    const needs7d = elapsed >= THRESHOLDS.d7
    const needs30d = elapsed >= THRESHOLDS.d30
    const needs90d = elapsed >= THRESHOLDS.d90

    if (!needs7d && !needs30d && !needs90d) continue

    const anyNeedsUpdate = entries.some(e =>
      (needs7d && e.returnPct7d === undefined) ||
      (needs30d && e.returnPct30d === undefined) ||
      (needs90d && e.returnPct90d === undefined)
    )
    if (!anyNeedsUpdate) continue

    const updated: HistoryEntry[] = []
    for (const entry of entries) {
      const needsFetch =
        (needs7d && entry.returnPct7d === undefined) ||
        (needs30d && entry.returnPct30d === undefined) ||
        (needs90d && entry.returnPct90d === undefined)

      if (!needsFetch) {
        updated.push(entry)
        continue
      }

      const e: HistoryEntry = { ...entry }
      try {
        const { close7d, close30d, close90d } = await fetchHistoryForTicker(entry.ticker, dates[i])
        if (needs7d && e.returnPct7d === undefined) {
          e.returnPct7d = close7d !== null ? ((close7d - entry.price) / entry.price) * 100 : null
        }
        if (needs30d && e.returnPct30d === undefined) {
          e.returnPct30d = close30d !== null ? ((close30d - entry.price) / entry.price) * 100 : null
        }
        if (needs90d && e.returnPct90d === undefined) {
          e.returnPct90d = close90d !== null ? ((close90d - entry.price) / entry.price) * 100 : null
        }
      } catch (err) {
        console.error(`[returnTracker] skipping ${entry.ticker} on ${dates[i]}:`, err)
      }
      updated.push(e)
    }

    await redis.set(keys[i], updated)
  }
}
