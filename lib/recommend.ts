import redis from '@/lib/redis'
import { getNYDate } from '@/lib/date'
import { getMarketDataCached } from '@/lib/market'
import { runBatchFilter } from '@/lib/filter'
import { collectCandidates } from '@/lib/collectCandidates'
import { getGeminiRecommendations } from '@/lib/gemini'
import { calcPositionSize, type HistoryRecord } from '@/lib/positionSize'
import { updateHistoryReturns } from '@/lib/returnTracker'

// ─── Public Types ────────────────────────────────────────────────────────────

export interface RecommendItem {
  ticker: string
  shortName: string
  currentPrice: number
  action: 'BUY'
  reason: string
  confidence: number
  sector: string
  earningsWarning: boolean
  volumeSurge: boolean // volumeRatio >= 2
  positionSizePct: number
}

export interface RecommendationResult {
  items: RecommendItem[]
  generatedAt: string
}

export interface HistoryEntry {
  ticker: string
  price: number
  confidence: number
  action: 'BUY'
  reason: string
  returnPct7d?: number | null   // +7 거래일 후 수익률 (Half Kelly용)
  returnPct30d?: number | null  // +30 달력일 후 수익률 (표시용)
  returnPct90d?: number | null  // +90 달력일 후 수익률 (표시용)
}

export type StreamEvent =
  | { type: 'progress'; step: string }
  | { type: 'result'; data: RecommendationResult }
  | { type: 'cached'; data: RecommendationResult }
  | { type: 'no_candidates' }
  | { type: 'error'; message: string }
  | { type: 'done' }

// ─── Redis Keys ──────────────────────────────────────────────────────────────

function cacheKey(date: string) { return `cache:recommend:${date}` }
function historyKey(date: string) { return `history:${date}` }

// ─── History Helper ──────────────────────────────────────────────────────────

async function loadHistory(): Promise<HistoryRecord[]> {
  // Gather all history entries across dates for position sizing
  // Single mget batch call to avoid 90 sequential round-trips
  const today = new Date()
  const keys: string[] = []
  for (let i = 0; i < 90; i++) {
    const d = new Date(today)
    d.setDate(d.getDate() - i)
    keys.push(historyKey(getNYDate(d)))
  }
  const values = await redis.mget<(HistoryEntry[] | null)[]>(...keys)
  const records: HistoryRecord[] = []
  for (const entries of values) {
    if (!entries) continue
    for (const e of entries) {
      records.push({
        ticker: e.ticker,
        price: e.price,
        confidence: e.confidence,
        returnPct: e.returnPct7d,  // undefined이면 Half Kelly 계산에서 제외
      })
    }
  }
  return records
}

// ─── Main Pipeline ───────────────────────────────────────────────────────────

export async function runRecommendPipeline(
  emit: (event: StreamEvent) => void,
  force = false
): Promise<void> {
  const todayNY = getNYDate()

  // 1. Check cache (skip when force=true)
  if (!force) {
    const cached = await redis.get<RecommendationResult>(cacheKey(todayNY))
    if (cached) {
      emit({ type: 'cached', data: cached })
      return
    }
  } else {
    await redis.del(cacheKey(todayNY))
  }

  // 2. 수익률 갱신 (캐시 미스일 때만)
  await updateHistoryReturns()

  // 3. Market data (already cached 30 min by getMarketDataCached)
  emit({ type: 'progress', step: '시장 환경 분석 중' })
  const marketData = await getMarketDataCached()

  // 4. Stage 1: batch filter
  emit({ type: 'progress', step: '후보 종목 필터링 중' })
  const filterCandidates = await runBatchFilter()

  if (filterCandidates.length === 0) {
    emit({ type: 'no_candidates' })
    return
  }

  // 5. Stage 2: deep data collection
  emit({ type: 'progress', step: `${filterCandidates.length}개 종목 상세 분석 중` })
  const candidates = await collectCandidates(filterCandidates)
  console.log(`[recommend] filter: ${filterCandidates.length} → collectCandidates: ${candidates.length}`)

  if (candidates.length === 0) {
    emit({ type: 'no_candidates' })
    return
  }

  // 6. Gemini recommendation
  emit({ type: 'progress', step: 'AI 분석 중' })
  const geminiOutput = await getGeminiRecommendations(marketData, candidates)

  // 7. Position sizing
  const historyRecords = await loadHistory()

  const candidateMap = new Map(candidates.map(c => [c.ticker, c]))

  const items: RecommendItem[] = geminiOutput.recommendations
    .filter(rec => candidateMap.has(rec.ticker)) // reject hallucinated tickers
    .map(rec => {
      const candidate = candidateMap.get(rec.ticker)!
      const positionSizePct = calcPositionSize(rec.confidence, historyRecords)

      return {
        ticker: rec.ticker,
        shortName: candidate.shortName,
        currentPrice: candidate.currentPrice,
        action: 'BUY',
        reason: rec.reason,
        confidence: rec.confidence,
        sector: rec.sector,
        earningsWarning: rec.earnings_warning,
        volumeSurge: candidate.volumeRatio >= 2,
        positionSizePct,
      }
    })

  const result: RecommendationResult = {
    items,
    generatedAt: new Date().toISOString(),
  }

  // 8. Save history
  const historyEntries: HistoryEntry[] = items.map(item => ({
    ticker: item.ticker,
    price: item.currentPrice,
    confidence: item.confidence,
    action: 'BUY',
    reason: item.reason,
  }))
  await redis.set(historyKey(todayNY), historyEntries)

  // 9. Cache result (1 hour TTL)
  await redis.set(cacheKey(todayNY), result, { ex: 60 * 60 })

  emit({ type: 'result', data: result })
}
