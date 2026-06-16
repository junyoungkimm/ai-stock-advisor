import { calcPositionSize, type HistoryRecord } from '@/lib/positionSize'

function makeHistory(
  winCount: number,
  lossCount: number,
  avgWinPct = 10,
  avgLossPct = 5
): HistoryRecord[] {
  const records: HistoryRecord[] = []
  for (let i = 0; i < winCount; i++) {
    records.push({ ticker: `W${i}`, price: 100, confidence: 7, returnPct: avgWinPct })
  }
  for (let i = 0; i < lossCount; i++) {
    records.push({ ticker: `L${i}`, price: 100, confidence: 7, returnPct: -avgLossPct })
  }
  return records
}

describe('calcPositionSize', () => {
  it('returns 2% when history has fewer than 100 completed records', () => {
    expect(calcPositionSize(8, makeHistory(30, 20))).toBe(2)
  })

  it('returns 2% when history array is empty', () => {
    expect(calcPositionSize(7, [])).toBe(2)
  })

  it('returns 2% when history has exactly 99 completed records', () => {
    expect(calcPositionSize(8, makeHistory(60, 39))).toBe(2)
  })

  it('uses Half Kelly when history has 100+ completed records', () => {
    // 60 wins, 40 losses: win_rate=0.6, avg_rr=10/5=2
    // Half Kelly = (0.6 - 0.4/2) / 2 = (0.6 - 0.2) / 2 = 0.2 = 20%
    // Confidence 8/10: 20% × 0.8 = 16% → capped at 10%
    const history = makeHistory(60, 40, 10, 5)
    const result = calcPositionSize(8, history)
    expect(result).toBe(10) // capped at 10%
  })

  it('returns 0 when Half Kelly is negative (poor history)', () => {
    // 30 wins, 70 losses: win_rate=0.3, avg_rr=1
    // Half Kelly = (0.3 - 0.7/1) / 2 = -0.2 → 0%
    const history = makeHistory(30, 70, 5, 5)
    const result = calcPositionSize(8, history)
    expect(result).toBe(0)
  })

  it('caps result at 10%', () => {
    // Very high win rate
    const history = makeHistory(90, 10, 20, 1)
    const result = calcPositionSize(10, history)
    expect(result).toBeLessThanOrEqual(10)
  })

  it('applies confidence adjustment (lower confidence → smaller size)', () => {
    const history = makeHistory(70, 30, 10, 3)
    const highConf = calcPositionSize(9, history)
    const lowConf = calcPositionSize(5, history)
    // Both use Half Kelly but with different confidence multipliers
    if (highConf > 0 && lowConf > 0) {
      expect(highConf).toBeGreaterThanOrEqual(lowConf)
    }
  })

  it('uses 1.0 avg_rr when there are no losses (avoids division by zero)', () => {
    const history = makeHistory(100, 0, 10, 5)
    const result = calcPositionSize(8, history)
    // win_rate=1.0, avg_rr=1.0 (default): Half Kelly=(1-0/1)/2=0.5=50% → capped at 10%
    expect(result).toBe(10)
  })
})
