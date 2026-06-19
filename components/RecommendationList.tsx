'use client'
import type { RecommendationResult } from '@/lib/recommend'
import RecommendationCard from './RecommendationCard'

interface Props {
  result: RecommendationResult | null
  progressStep: string
  loading: boolean
  error: string
  noCandidates: boolean
  cached: boolean
}

export default function RecommendationList({
  result,
  progressStep,
  loading,
  error,
  noCandidates,
  cached,
}: Props) {
  if (loading && !result) {
    return (
      <div className="text-center py-8 text-muted-foreground text-sm">
        <div className="animate-pulse">{progressStep || '분석 준비 중...'}</div>
      </div>
    )
  }

  if (error) {
    return (
      <div className="text-center py-4 text-destructive text-sm">
        오류: {error}
      </div>
    )
  }

  if (noCandidates) {
    return (
      <div className="text-center py-4 text-muted-foreground text-sm">
        현재 조건 충족 종목 없음 — 시장 전체 조정 가능성
      </div>
    )
  }

  if (!result) return null

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <h3 className="font-semibold text-sm">
          매수 추천 ({result.items.length}종목)
        </h3>
        {cached && (
          <span className="text-xs text-muted-foreground bg-muted px-2 py-0.5 rounded">
            캐시된 결과
          </span>
        )}
      </div>
      {result.items.map(item => (
        <RecommendationCard key={item.ticker} item={item} />
      ))}
    </div>
  )
}
