import { Card, CardContent, CardHeader } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import type { HistoryEntry } from '@/lib/recommend'

interface Props {
  entry: HistoryEntry
}

function ReturnBadge({ value, label }: { value?: number | null; label: string }) {
  if (value === undefined || value === null) {
    return (
      <Badge variant="outline" className="text-xs text-muted-foreground">
        {label} 미확정
      </Badge>
    )
  }
  const positive = value >= 0
  return (
    <Badge
      variant="outline"
      className={`text-xs ${positive ? 'text-green-600 border-green-600' : 'text-red-500 border-red-500'}`}
    >
      {label} {positive ? '+' : ''}{value.toFixed(1)}%
    </Badge>
  )
}

export default function HistoryCard({ entry }: Props) {
  return (
    <Card className="w-full">
      <CardHeader className="pb-2 pt-3 px-4">
        <div className="flex items-start justify-between gap-2">
          <span className="text-base font-bold">{entry.ticker}</span>
          <span className="text-sm text-muted-foreground">매수가 ${entry.price.toFixed(2)}</span>
        </div>
      </CardHeader>
      <CardContent className="px-4 pb-3 space-y-2">
        <p className="text-sm leading-relaxed">{entry.reason}</p>
        <div className="text-xs text-muted-foreground">
          신뢰도 <span className="font-semibold text-foreground">{entry.confidence}/10</span>
        </div>
        <div className="flex flex-wrap gap-1">
          <ReturnBadge value={entry.returnPct7d} label="+7d" />
          <ReturnBadge value={entry.returnPct30d} label="+30d" />
          <ReturnBadge value={entry.returnPct90d} label="+90d" />
        </div>
      </CardContent>
    </Card>
  )
}
