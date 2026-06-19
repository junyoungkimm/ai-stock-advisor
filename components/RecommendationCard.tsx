import { Card, CardContent, CardHeader } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import type { RecommendItem } from '@/lib/recommend'

interface Props {
  item: RecommendItem
}

export default function RecommendationCard({ item }: Props) {
  return (
    <Card className="w-full">
      <CardHeader className="pb-2 pt-3 px-4">
        <div className="flex items-start justify-between gap-2">
          <div>
            <span className="text-base font-bold">{item.ticker}</span>
            <span className="ml-2 text-sm text-muted-foreground">{item.shortName}</span>
          </div>
          <div className="flex flex-wrap gap-1 shrink-0">
            {item.volumeSurge && (
              <Badge variant="secondary" className="text-xs">거래량 급증</Badge>
            )}
            {item.earningsWarning && (
              <Badge variant="destructive" className="text-xs">⚠️ 어닝 3일 이내</Badge>
            )}
          </div>
        </div>
        <div className="flex items-center gap-3 mt-1">
          <span className="text-sm font-semibold">${item.currentPrice.toFixed(2)}</span>
          <span className="text-xs text-muted-foreground">{item.sector}</span>
        </div>
      </CardHeader>

      <CardContent className="px-4 pb-3 space-y-2">
        <p className="text-sm leading-relaxed">{item.reason}</p>

        <div className="flex items-center justify-between text-xs text-muted-foreground">
          <span>
            신뢰도{' '}
            <span className="font-semibold text-foreground">{item.confidence}/10</span>
          </span>
          <span>
            포지션{' '}
            <span className={`font-semibold ${item.positionSizePct === 0 ? 'text-red-400' : 'text-foreground'}`}>
              {item.positionSizePct}%
            </span>
          </span>
        </div>
      </CardContent>
    </Card>
  )
}
