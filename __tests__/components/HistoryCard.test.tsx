import { render, screen } from '@testing-library/react'
import HistoryCard from '@/components/HistoryCard'
import type { HistoryEntry } from '@/lib/recommend'

const baseEntry: HistoryEntry = {
  ticker: 'NVDA',
  price: 875.40,
  confidence: 8,
  action: 'BUY',
  reason: 'Strong AI demand with accelerating data center revenue.',
}

describe('HistoryCard', () => {
  it('renders ticker, price, confidence, and reason', () => {
    render(<HistoryCard entry={baseEntry} />)
    expect(screen.getByText('NVDA')).toBeInTheDocument()
    expect(screen.getByText(/875/)).toBeInTheDocument()
    expect(screen.getByText(/8\/10/)).toBeInTheDocument()
    expect(screen.getByText(/AI demand/)).toBeInTheDocument()
  })

  it('shows 미확정 for all periods when returnPcts are undefined', () => {
    render(<HistoryCard entry={baseEntry} />)
    const badges = screen.getAllByText(/미확정/)
    expect(badges).toHaveLength(3)
  })

  it('shows green positive percentage for returnPct7d > 0', () => {
    render(<HistoryCard entry={{ ...baseEntry, returnPct7d: 8.3 }} />)
    expect(screen.getByText('+7d +8.3%')).toBeInTheDocument()
  })

  it('shows negative percentage for returnPct7d < 0', () => {
    render(<HistoryCard entry={{ ...baseEntry, returnPct7d: -3.1 }} />)
    expect(screen.getByText('+7d -3.1%')).toBeInTheDocument()
  })

  it('shows 미확정 for +30d when returnPct30d is undefined', () => {
    render(<HistoryCard entry={{ ...baseEntry, returnPct7d: 5.0 }} />)
    expect(screen.getByText('+30d 미확정')).toBeInTheDocument()
    expect(screen.getByText('+90d 미확정')).toBeInTheDocument()
  })

  it('shows all three return badges when all returnPcts are defined', () => {
    render(<HistoryCard entry={{ ...baseEntry, returnPct7d: 5.0, returnPct30d: -2.5, returnPct90d: 12.0 }} />)
    expect(screen.getByText('+7d +5.0%')).toBeInTheDocument()
    expect(screen.getByText('+30d -2.5%')).toBeInTheDocument()
    expect(screen.getByText('+90d +12.0%')).toBeInTheDocument()
  })
})
