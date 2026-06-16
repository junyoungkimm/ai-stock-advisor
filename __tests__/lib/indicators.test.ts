import {
  calcRSI, calcMACD, calcBollingerBands,
  calcStochastic, calcOBV, calcATR, calcSMA,
} from '@/lib/indicators'

// Helper: generate N linearly rising closes starting from `start` with step `step`
function rising(n: number, start = 100, step = 1): number[] {
  return Array.from({ length: n }, (_, i) => start + i * step)
}
function falling(n: number, start = 100, step = 1): number[] {
  return Array.from({ length: n }, (_, i) => start - i * step)
}

describe('calcRSI', () => {
  it('returns 50 when data is insufficient (< 15 points)', () => {
    expect(calcRSI([100, 101, 102])).toBe(50)
  })

  it('returns ~100 for monotonically rising prices', () => {
    expect(calcRSI(rising(30))).toBeGreaterThan(99)
  })

  it('returns ~0 for monotonically falling prices', () => {
    expect(calcRSI(falling(30))).toBeLessThan(1)
  })

  it('returns value in [0, 100] for mixed prices', () => {
    const closes = [100,102,101,103,102,104,103,105,104,106,105,107,106,108,107,109]
    const rsi = calcRSI(closes)
    expect(rsi).toBeGreaterThanOrEqual(0)
    expect(rsi).toBeLessThanOrEqual(100)
  })
})

describe('calcMACD', () => {
  it('returns zeros when data is insufficient (< 35 points)', () => {
    expect(calcMACD(rising(10))).toEqual({ macd: 0, signal: 0, histogram: 0 })
  })

  it('returns positive macd for steeply rising prices', () => {
    const { macd } = calcMACD(rising(60, 100, 2))
    expect(macd).toBeGreaterThan(0)
  })

  it('returns negative macd for steeply falling prices', () => {
    const { macd } = calcMACD(falling(60, 200, 2))
    expect(macd).toBeLessThan(0)
  })
})

describe('calcBollingerBands', () => {
  it('returns {price, price, price} when data is insufficient', () => {
    const result = calcBollingerBands([100, 101, 102], 20)
    expect(result.upper).toBe(102)
    expect(result.middle).toBe(102)
    expect(result.lower).toBe(102)
  })

  it('returns symmetric bands for flat prices', () => {
    const closes = Array(20).fill(100)
    const { upper, middle, lower } = calcBollingerBands(closes)
    expect(middle).toBe(100)
    expect(upper).toBe(100)
    expect(lower).toBe(100)
  })

  it('returns upper > middle > lower for mixed prices', () => {
    const closes = [98,102,99,103,100,104,101,105,102,106,103,107,104,108,105,109,106,110,107,111]
    const { upper, middle, lower } = calcBollingerBands(closes)
    expect(upper).toBeGreaterThan(middle)
    expect(middle).toBeGreaterThan(lower)
  })
})

describe('calcStochastic', () => {
  it('returns 100 when close equals highest high', () => {
    const highs = Array(14).fill(110)
    const lows = Array(14).fill(90)
    const closes = [...Array(13).fill(100), 110]
    expect(calcStochastic(highs, lows, closes)).toBe(100)
  })

  it('returns 0 when close equals lowest low', () => {
    const highs = Array(14).fill(110)
    const lows = Array(14).fill(90)
    const closes = [...Array(13).fill(100), 90]
    expect(calcStochastic(highs, lows, closes)).toBe(0)
  })

  it('returns 50 when close is midpoint', () => {
    const highs = Array(14).fill(110)
    const lows = Array(14).fill(90)
    const closes = [...Array(13).fill(100), 100]
    expect(calcStochastic(highs, lows, closes)).toBe(50)
  })
})

describe('calcOBV', () => {
  it('returns neutral for insufficient data', () => {
    expect(calcOBV([100, 101], [1000, 1100])).toBe('neutral')
  })

  it('returns rising when prices consistently rise with volume', () => {
    const closes = rising(10, 100)
    const volumes = Array(10).fill(1_000_000)
    expect(calcOBV(closes, volumes)).toBe('rising')
  })

  it('returns falling when prices consistently fall', () => {
    const closes = falling(10, 100)
    const volumes = Array(10).fill(1_000_000)
    expect(calcOBV(closes, volumes)).toBe('falling')
  })
})

describe('calcATR', () => {
  it('returns 0 when data is insufficient', () => {
    expect(calcATR([110], [90], [100])).toBe(0)
  })

  it('returns correct ATR for uniform true ranges', () => {
    // H=105, L=95, prevClose=100 → TR=10 for all bars
    const n = 20
    const highs = Array(n).fill(105)
    const lows = Array(n).fill(95)
    const closes = Array(n).fill(100)
    expect(calcATR(highs, lows, closes, 14)).toBeCloseTo(10, 1)
  })
})

describe('calcSMA', () => {
  it('returns last value when data is insufficient', () => {
    expect(calcSMA([100, 101, 102], 20)).toBe(102)
  })

  it('returns correct average for exactly period points', () => {
    const closes = [100, 102, 104, 106, 108]
    expect(calcSMA(closes, 5)).toBe(104)
  })

  it('uses only last `period` values', () => {
    const closes = [1, 2, 3, 100, 102, 104]
    expect(calcSMA(closes, 3)).toBeCloseTo(102, 5)
  })
})
