import MarketDashboard from '@/components/MarketDashboard'
import RecommendButton from '@/components/RecommendButton'
import { getMarketDataCached } from '@/lib/market'
import { isMarketOpen } from '@/lib/date'

export default async function HomePage() {
  const [marketData, marketOpen] = await Promise.all([
    getMarketDataCached(),
    Promise.resolve(isMarketOpen()),
  ])

  return (
    <main className="max-w-4xl mx-auto px-4 py-6 space-y-4">
      <MarketDashboard data={marketData} marketOpen={marketOpen} />
      <RecommendButton />
    </main>
  )
}
