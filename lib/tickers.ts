// lib/tickers.ts
import tickerList from '@/data/tickers.json'

export function getTickers(): string[] {
  return (tickerList as string[]).slice()
}
