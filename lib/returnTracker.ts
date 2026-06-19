import YahooFinance from 'yahoo-finance2'
import redis from '@/lib/redis'
import { getNYDate } from '@/lib/date'
import type { HistoryEntry } from '@/lib/recommend'

// attempt: 데이터 조회 시작 (달력일 경과)
// commit: 이 이후에도 null이면 영구 미확정 sentinel로 저장
// commit < attempt이면 null을 저장하지 않고 다음 run에서 재시도
const THRESHOLDS = {
  d7:  { attempt: 21,  commit: 28  },  // 7 거래일 ≈ 10 달력일, +18d 여유
  d30: { attempt: 35,  commit: 50  },  // 30 거래일 ≈ 43 달력일, +7d 여유
  d90: { attempt: 100, commit: 140 },  // 90 거래일 ≈ 128 달력일, +12d 여유
}

function addDays(dateStr: string, days: number): string {
  const d = new Date(dateStr)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

function daysSince(dateStr: string): number {
  // Use NY date for both sides so elapsed days match calendar days in NY timezone
  const from = new Date(dateStr).getTime()
  const to = new Date(getNYDate()).getTime()
  return Math.floor((to - from) / (1000 * 60 * 60 * 24))
}

export async function fetchHistoryForTicker(
  ticker: string,
  fromDate: string  // YYYY-MM-DD (추천일, index 0 = 추천 당일 종가)
): Promise<{ close7d: number | null; close30d: number | null; close90d: number | null }> {
  const yf = new YahooFinance()
  const period2 = addDays(fromDate, 150) // 90 거래일 ≈ 128 달력일 + 여유 22일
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
    const needs7d  = elapsed >= THRESHOLDS.d7.attempt
    const needs30d = elapsed >= THRESHOLDS.d30.attempt
    const needs90d = elapsed >= THRESHOLDS.d90.attempt
    // commit 이후에야 null sentinel 저장 허용 — 그 이전엔 재시도
    const canCommitNull7d  = elapsed >= THRESHOLDS.d7.commit
    const canCommitNull30d = elapsed >= THRESHOLDS.d30.commit
    const canCommitNull90d = elapsed >= THRESHOLDS.d90.commit

    if (!needs7d && !needs30d && !needs90d) continue

    const anyNeedsUpdate = entries.some(e =>
      (needs7d  && (e.returnPct7d  === undefined || (!canCommitNull7d  && e.returnPct7d  === null))) ||
      (needs30d && (e.returnPct30d === undefined || (!canCommitNull30d && e.returnPct30d === null))) ||
      (needs90d && (e.returnPct90d === undefined || (!canCommitNull90d && e.returnPct90d === null)))
    )
    if (!anyNeedsUpdate) continue

    const updated: HistoryEntry[] = []
    for (const entry of entries) {
      const needsFetch =
        (needs7d  && (entry.returnPct7d  === undefined || (!canCommitNull7d  && entry.returnPct7d  === null))) ||
        (needs30d && (entry.returnPct30d === undefined || (!canCommitNull30d && entry.returnPct30d === null))) ||
        (needs90d && (entry.returnPct90d === undefined || (!canCommitNull90d && entry.returnPct90d === null)))

      if (!needsFetch) {
        updated.push(entry)
        continue
      }

      const e: HistoryEntry = { ...entry }
      try {
        const { close7d, close30d, close90d } = await fetchHistoryForTicker(entry.ticker, dates[i])
        if (needs7d && (e.returnPct7d === undefined || (!canCommitNull7d && e.returnPct7d === null))) {
          if (close7d !== null) {
            e.returnPct7d = ((close7d - entry.price) / entry.price) * 100
          } else if (canCommitNull7d) {
            e.returnPct7d = null  // 영구 미확정 sentinel
          }
          // else: 아직 commit 기준 미달 → undefined 유지, 다음 run에서 재시도
        }
        if (needs30d && (e.returnPct30d === undefined || (!canCommitNull30d && e.returnPct30d === null))) {
          if (close30d !== null) {
            e.returnPct30d = ((close30d - entry.price) / entry.price) * 100
          } else if (canCommitNull30d) {
            e.returnPct30d = null
          }
        }
        if (needs90d && (e.returnPct90d === undefined || (!canCommitNull90d && e.returnPct90d === null))) {
          if (close90d !== null) {
            e.returnPct90d = ((close90d - entry.price) / entry.price) * 100
          } else if (canCommitNull90d) {
            e.returnPct90d = null
          }
        }
      } catch (err) {
        console.error(`[returnTracker] skipping ${entry.ticker} on ${dates[i]}:`, err)
      }
      updated.push(e)
    }

    await redis.set(keys[i], updated)
  }
}
