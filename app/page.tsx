import MarketDashboard from '@/components/MarketDashboard'
import { getMarketDataCached } from '@/lib/market'
import { isMarketOpen } from '@/lib/date'

export default async function HomePage() {
  const [marketData, marketOpen] = await Promise.all([
    getMarketDataCached(),
    Promise.resolve(isMarketOpen()),
  ])

  return (
    <main className="max-w-4xl mx-auto px-4 py-6">
      <MarketDashboard data={marketData} marketOpen={marketOpen} />
    </main>
  )
}
