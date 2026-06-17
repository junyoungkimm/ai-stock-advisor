// lib/positionSize.ts

export interface HistoryRecord {
  ticker: string
  price: number
  confidence: number
  returnPct?: number | null // undefined = not yet elapsed; null = fetched but data unavailable
}

const FIXED_PCT = 2
const MAX_PCT = 10
const MIN_HISTORY_FOR_KELLY = 100

export function calcPositionSize(
  confidence: number, // 1-10 from Gemini
  history: HistoryRecord[]
): number {
  // Only use completed records (returnPct is defined)
  const completed = history.filter(r => r.returnPct !== undefined && r.returnPct !== null)

  if (completed.length < MIN_HISTORY_FOR_KELLY) return FIXED_PCT

  const wins = completed.filter(r => (r.returnPct ?? 0) > 0)
  const losses = completed.filter(r => (r.returnPct ?? 0) <= 0)

  const winRate = wins.length / completed.length
  const avgWin = wins.length > 0
    ? wins.reduce((s, r) => s + (r.returnPct ?? 0), 0) / wins.length
    : 0
  const avgLoss = losses.length > 0
    ? Math.abs(losses.reduce((s, r) => s + (r.returnPct ?? 0), 0) / losses.length)
    : 1 // default 1.0 to avoid division by zero

  const avgRR = avgLoss > 0 ? avgWin / avgLoss : 1

  // Half Kelly formula
  const halfKelly = (winRate - (1 - winRate) / avgRR) / 2

  if (halfKelly <= 0) return 0

  // Apply confidence adjustment (confidence/10) and cap
  const adjusted = halfKelly * 100 * (confidence / 10)
  return Math.min(Math.round(adjusted * 10) / 10, MAX_PCT)
}
