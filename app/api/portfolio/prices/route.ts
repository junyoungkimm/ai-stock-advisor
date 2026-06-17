import { NextResponse } from 'next/server'
import YahooFinance from 'yahoo-finance2'
import { getPortfolio } from '@/lib/portfolio'
import type { PortfolioPricesResponse } from '@/lib/portfolioTypes'

export const dynamic = 'force-dynamic'

export async function GET() {
  const entries = await getPortfolio()
  const yf = new YahooFinance()

  // usdKrw 조회 실패 시 500
  let usdKrw: number
  try {
    const fx = await yf.quote('USDKRW=X')
    usdKrw = fx.regularMarketPrice ?? 0
    if (!usdKrw) throw new Error('usdKrw unavailable')
  } catch {
    return NextResponse.json({ error: 'USD/KRW 조회 실패' }, { status: 500 })
  }

  if (entries.length === 0) {
    return NextResponse.json({ usdKrw, prices: [] } satisfies PortfolioPricesResponse)
  }

  const prices = await Promise.all(
    entries.map(async e => {
      try {
        const [quote, summary] = await Promise.all([
          yf.quote(e.ticker),
          yf.quoteSummary(e.ticker, { modules: ['calendarEvents'] }),
        ])
        const currentPrice = quote.regularMarketPrice ?? null
        const rawExDiv = summary.calendarEvents?.exDividendDate
        let exDividendDate: string | null = null
        if (rawExDiv) {
          const d = rawExDiv instanceof Date ? rawExDiv : new Date(rawExDiv)
          exDividendDate = d.toISOString().slice(0, 10)
        }
        return { ticker: e.ticker, currentPrice, exDividendDate }
      } catch {
        return { ticker: e.ticker, currentPrice: null, exDividendDate: null }
      }
    }),
  )

  return NextResponse.json({ usdKrw, prices } satisfies PortfolioPricesResponse)
}
