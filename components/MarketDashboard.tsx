'use client'
// components/MarketDashboard.tsx
import { useEffect, useState } from 'react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import type { MarketData } from '@/lib/market'

const POLL_INTERVAL_MS = 5 * 60 * 1000 // 5 minutes

interface Props {
  data: MarketData
  marketOpen: boolean
}

function vixColor(label: string): string {
  if (label === '안정') return 'text-green-400'
  if (label === '주의') return 'text-yellow-400'
  if (label === '위험') return 'text-orange-400'
  return 'text-red-500'
}

function fgColor(value: number): string {
  if (value >= 75) return 'text-red-400'
  if (value >= 55) return 'text-green-400'
  if (value >= 45) return 'text-yellow-400'
  if (value >= 25) return 'text-orange-400'
  return 'text-red-500'
}

function signColor(value: number): string {
  return value >= 0 ? 'text-green-400' : 'text-red-400'
}

function fmt(n: number, decimals = 2): string {
  return n.toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  })
}

function pct(n: number): string {
  return `${n >= 0 ? '+' : ''}${fmt(n)}%`
}

export default function MarketDashboard({ data: initialData, marketOpen: initialMarketOpen }: Props) {
  const [data, setData] = useState(initialData)
  const [marketOpen, setMarketOpen] = useState(initialMarketOpen)

  useEffect(() => {
    const poll = async () => {
      try {
        const res = await fetch('/api/market')
        if (!res.ok) return
        const json = await res.json() as { data: MarketData; marketOpen: boolean }
        setData(json.data)
        setMarketOpen(json.marketOpen)
      } catch {
        // silent fail — stale data is fine
      }
    }

    const id = setInterval(poll, POLL_INTERVAL_MS)
    return () => clearInterval(id)
  }, [])

  return (
    <div className="space-y-3">
      {/* Market closed banner */}
      {!marketOpen && (
        <div className="bg-muted text-muted-foreground text-center py-2 rounded-md text-sm">
          현재 미국 장 마감 중 — 종가 기준 분석
        </div>
      )}

      {/* Extreme fear banner */}
      {data.vix >= 40 && (
        <div className="bg-red-950 border border-red-500 text-red-300 text-center py-2 rounded-md text-sm font-semibold">
          🔴 극단적 공포 — 우량주 역추세 매수 기회
        </div>
      )}

      {/* VIX 20-30 caution banner */}
      {data.vix >= 20 && data.vix < 30 && (
        <div className="bg-yellow-950 border border-yellow-600 text-yellow-300 text-center py-2 rounded-md text-sm">
          ⚠️ 변동성 상승 구간 — 리스크 관리 강화
        </div>
      )}

      <div className="flex items-center justify-between">
        <h2 className="font-semibold text-base">시장 환경</h2>
        <Badge variant={marketOpen ? 'default' : 'secondary'}>
          {marketOpen ? '장 중' : '장 마감'}
        </Badge>
      </div>

      {/* Metrics grid */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
        <Card>
          <CardHeader className="py-2 px-3">
            <CardTitle className="text-xs text-muted-foreground">VIX</CardTitle>
          </CardHeader>
          <CardContent className="px-3 pb-3">
            <p className={`text-xl font-bold ${vixColor(data.vixLabel)}`}>
              {fmt(data.vix)}
            </p>
            {data.vix < 40 && (
              <p className={`text-xs ${vixColor(data.vixLabel)}`}>{data.vixLabel}</p>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="py-2 px-3">
            <CardTitle className="text-xs text-muted-foreground">공포&탐욕</CardTitle>
          </CardHeader>
          <CardContent className="px-3 pb-3">
            <p className={`text-xl font-bold ${fgColor(data.fearGreed)}`}>
              {data.fearGreed}
            </p>
            <p className="text-xs text-muted-foreground">{data.fearGreedLabel}</p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="py-2 px-3">
            <CardTitle className="text-xs text-muted-foreground">10년물 금리</CardTitle>
          </CardHeader>
          <CardContent className="px-3 pb-3">
            <p className="text-xl font-bold">{fmt(data.tnx)}%</p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="py-2 px-3">
            <CardTitle className="text-xs text-muted-foreground">USD/KRW</CardTitle>
          </CardHeader>
          <CardContent className="px-3 pb-3">
            <p className="text-xl font-bold">
              {data.usdkrw.toLocaleString('ko-KR', { maximumFractionDigits: 0 })}
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="py-2 px-3">
            <CardTitle className="text-xs text-muted-foreground">달러 인덱스</CardTitle>
          </CardHeader>
          <CardContent className="px-3 pb-3">
            <p className="text-xl font-bold">{fmt(data.dxy)}</p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="py-2 px-3">
            <CardTitle className="text-xs text-muted-foreground">WTI 원유</CardTitle>
          </CardHeader>
          <CardContent className="px-3 pb-3">
            <p className="text-xl font-bold">${fmt(data.wti)}</p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="py-2 px-3">
            <CardTitle className="text-xs text-muted-foreground">SPY 당일</CardTitle>
          </CardHeader>
          <CardContent className="px-3 pb-3">
            <p className={`text-xl font-bold ${signColor(data.spyDayReturn)}`}>
              {pct(data.spyDayReturn)}
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="py-2 px-3">
            <CardTitle className="text-xs text-muted-foreground">주요 이벤트</CardTitle>
          </CardHeader>
          <CardContent className="px-3 pb-3 space-y-1">
            {data.nextFomc && (
              <p className="text-xs">
                FOMC{' '}
                <span className={data.nextFomc.daysUntil <= 7 ? 'text-yellow-400 font-semibold' : ''}>
                  {data.nextFomc.daysUntil}일 후
                </span>
              </p>
            )}
            {data.nextCpi && (
              <p className="text-xs">
                CPI{' '}
                <span className={data.nextCpi.daysUntil <= 7 ? 'text-yellow-400 font-semibold' : ''}>
                  {data.nextCpi.daysUntil}일 후
                </span>
              </p>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Top 3 sectors */}
      <Card>
        <CardHeader className="py-2 px-3">
          <CardTitle className="text-xs text-muted-foreground">
            섹터 모멘텀 상위 3 (당일 수익률)
          </CardTitle>
        </CardHeader>
        <CardContent className="px-3 pb-3">
          <div className="flex gap-6">
            {data.topSectors.map(s => (
              <div key={s.ticker} className="flex items-center gap-1">
                <span className="text-sm font-semibold">{s.ticker}</span>
                <span className={`text-sm ${signColor(s.dayReturn)}`}>
                  {pct(s.dayReturn)}
                </span>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>
    </div>
  )
}
