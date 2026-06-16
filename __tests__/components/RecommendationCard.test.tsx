import { render, screen } from '@testing-library/react'
import RecommendationCard from '@/components/RecommendationCard'
import type { RecommendItem } from '@/lib/recommend'

const mockItem: RecommendItem = {
  ticker: 'NVDA',
  shortName: 'NVIDIA Corporation',
  currentPrice: 875.40,
  action: 'BUY',
  reason: 'Strong AI demand with accelerating data center revenue growth.',
  confidence: 8,
  sector: 'Technology',
  earningsWarning: false,
  volumeSurge: true,
  positionSizePct: 2,
}

describe('RecommendationCard', () => {
  it('renders ticker and company name', () => {
    render(<RecommendationCard item={mockItem} />)
    expect(screen.getByText('NVDA')).toBeInTheDocument()
    expect(screen.getByText('NVIDIA Corporation')).toBeInTheDocument()
  })

  it('renders current price', () => {
    render(<RecommendationCard item={mockItem} />)
    expect(screen.getByText(/875/)).toBeInTheDocument()
  })

  it('renders confidence score', () => {
    render(<RecommendationCard item={mockItem} />)
    expect(screen.getByText(/8\/10/)).toBeInTheDocument()
  })

  it('renders recommendation reason', () => {
    render(<RecommendationCard item={mockItem} />)
    expect(screen.getByText(/AI demand/)).toBeInTheDocument()
  })

  it('shows volume surge badge when volumeSurge is true', () => {
    render(<RecommendationCard item={mockItem} />)
    expect(screen.getByText(/거래량 급증/)).toBeInTheDocument()
  })

  it('does not show volume surge badge when false', () => {
    render(<RecommendationCard item={{ ...mockItem, volumeSurge: false }} />)
    expect(screen.queryByText(/거래량 급증/)).not.toBeInTheDocument()
  })

  it('shows earnings warning badge when earningsWarning is true', () => {
    render(<RecommendationCard item={{ ...mockItem, earningsWarning: true }} />)
    expect(screen.getByText(/어닝/)).toBeInTheDocument()
  })

  it('does not show earnings warning badge when false', () => {
    render(<RecommendationCard item={mockItem} />)
    expect(screen.queryByText(/어닝 3일 이내/)).not.toBeInTheDocument()
  })

  it('renders position size', () => {
    render(<RecommendationCard item={mockItem} />)
    expect(screen.getByText(/2%/)).toBeInTheDocument()
  })

  it('renders sector', () => {
    render(<RecommendationCard item={mockItem} />)
    expect(screen.getByText('Technology')).toBeInTheDocument()
  })
})
