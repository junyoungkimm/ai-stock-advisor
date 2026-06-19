// lib/indicators.ts

// Internal EMA helper — returns array of EMA values starting after `period` seed
function ema(values: number[], period: number): number[] {
  if (values.length < period) return []
  const k = 2 / (period + 1)
  let seed = values.slice(0, period).reduce((a, b) => a + b, 0) / period
  const result = [seed]
  for (let i = period; i < values.length; i++) {
    seed = values[i] * k + seed * (1 - k)
    result.push(seed)
  }
  return result
}

export function calcSMA(closes: number[], period: number): number {
  if (closes.length === 0) return 0
  if (closes.length < period) return closes[closes.length - 1]
  return closes.slice(-period).reduce((a, b) => a + b, 0) / period
}

export function calcRSI(closes: number[], period = 14): number {
  if (closes.length < period + 1) return 50

  let avgGain = 0
  let avgLoss = 0

  for (let i = 1; i <= period; i++) {
    const diff = closes[i] - closes[i - 1]
    if (diff > 0) avgGain += diff
    else avgLoss -= diff
  }
  avgGain /= period
  avgLoss /= period

  for (let i = period + 1; i < closes.length; i++) {
    const diff = closes[i] - closes[i - 1]
    avgGain = (avgGain * (period - 1) + Math.max(diff, 0)) / period
    avgLoss = (avgLoss * (period - 1) + Math.max(-diff, 0)) / period
  }

  if (avgLoss === 0) return 100
  if (avgGain === 0) return 0
  const rs = avgGain / avgLoss
  return 100 - 100 / (1 + rs)
}

export function calcMACD(closes: number[]): {
  macd: number
  signal: number
  histogram: number
} {
  if (closes.length < 34) return { macd: 0, signal: 0, histogram: 0 }

  const ema12 = ema(closes, 12) // length = closes.length - 11
  const ema26 = ema(closes, 26) // length = closes.length - 25
  const offset = ema12.length - ema26.length // = 14

  const macdLine = ema26.map((v, i) => ema12[i + offset] - v)
  if (macdLine.length < 9) return { macd: 0, signal: 0, histogram: 0 }

  const signalLine = ema(macdLine, 9)

  const macdVal = macdLine[macdLine.length - 1]
  const signalVal = signalLine[signalLine.length - 1]
  return { macd: macdVal, signal: signalVal, histogram: macdVal - signalVal }
}

export function calcBollingerBands(
  closes: number[],
  period = 20,
  stdDev = 2
): { upper: number; middle: number; lower: number } {
  const last = closes[closes.length - 1] ?? 0
  if (closes.length < period) return { upper: last, middle: last, lower: last }

  const slice = closes.slice(-period)
  const middle = slice.reduce((a, b) => a + b, 0) / period
  const variance = slice.reduce((a, b) => a + (b - middle) ** 2, 0) / (period - 1)
  const sd = Math.sqrt(variance)
  return { upper: middle + stdDev * sd, middle, lower: middle - stdDev * sd }
}

export function calcStochastic(
  highs: number[],
  lows: number[],
  closes: number[],
  period = 14
): number {
  if (closes.length < period) return 50
  const highSlice = highs.slice(-period)
  const lowSlice = lows.slice(-period)
  const highestHigh = Math.max(...highSlice)
  const lowestLow = Math.min(...lowSlice)
  if (highestHigh === lowestLow) return 50
  return ((closes[closes.length - 1] - lowestLow) / (highestHigh - lowestLow)) * 100
}

export function calcOBV(
  closes: number[],
  volumes: number[]
): 'rising' | 'falling' | 'neutral' {
  if (closes.length < 6) return 'neutral'

  const obv: number[] = [0]
  for (let i = 1; i < closes.length; i++) {
    if (closes[i] > closes[i - 1]) obv.push(obv[i - 1] + volumes[i])
    else if (closes[i] < closes[i - 1]) obv.push(obv[i - 1] - volumes[i])
    else obv.push(obv[i - 1])
  }

  const recent = obv[obv.length - 1]
  const past = obv[obv.length - 6]
  const delta = recent - past
  // Use avg absolute OBV value over the window to avoid near-zero baseline issues
  const window = obv.slice(-6)
  const baseline = window.reduce((s, v) => s + Math.abs(v), 0) / window.length || 1
  if (delta > baseline * 0.02) return 'rising'
  if (delta < -baseline * 0.02) return 'falling'
  return 'neutral'
}

export function calcATR(
  highs: number[],
  lows: number[],
  closes: number[],
  period = 14
): number {
  if (closes.length < period + 1) return 0

  const trs: number[] = []
  for (let i = 1; i < closes.length; i++) {
    const tr = Math.max(
      highs[i] - lows[i],
      Math.abs(highs[i] - closes[i - 1]),
      Math.abs(lows[i] - closes[i - 1])
    )
    trs.push(tr)
  }

  // Wilder smoothing: seed with first period SMA, then rolling
  let atr = trs.slice(0, period).reduce((a, b) => a + b, 0) / period
  for (let i = period; i < trs.length; i++) {
    atr = (atr * (period - 1) + trs[i]) / period
  }
  return atr
}
