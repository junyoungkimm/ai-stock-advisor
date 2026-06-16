// __tests__/components/MarketDashboard.test.tsx
import { render, screen } from '@testing-library/react'
import MarketDashboard from '@/components/MarketDashboard'
import type { MarketData } from '@/lib/market'

const mockData: MarketData = {
  vix: 18.5,
  vixLabel: '안정',
  vixInstruction: '일반 전략: 성장주/모멘텀주 중심으로 추천하라',
  fearGreed: 72,
  fearGreedLabel: 'Greed',
  spyDayReturn: 2.3,
  dxy: 104.2,
  wti: 78.5,
  tnx: 4.35,
  usdkrw: 1340,
  sectors: [
    { ticker: 'XLK', dayReturn: 3.1 },
    { ticker: 'XLV', dayReturn: 1.8 },
    { ticker: 'XLF', dayReturn: 1.2 },
    { ticker: 'XLE', dayReturn: -0.5 },
    { ticker: 'XLI', dayReturn: 0.8 },
    { ticker: 'XLY', dayReturn: 1.0 },
    { ticker: 'XLP', dayReturn: 0.3 },
    { ticker: 'XLU', dayReturn: -0.2 },
    { ticker: 'XLB', dayReturn: 0.6 },
    { ticker: 'XLRE', dayReturn: -0.8 },
    { ticker: 'XLC', dayReturn: 2.1 },
  ],
  topSectors: [
    { ticker: 'XLK', dayReturn: 3.1 },
    { ticker: 'XLC', dayReturn: 2.1 },
    { ticker: 'XLV', dayReturn: 1.8 },
  ],
  nextFomc: { date: '2026-07-29', daysUntil: 43 },
  nextCpi: { date: '2026-07-14', daysUntil: 28 },
  fetchedAt: '2026-06-16T14:00:00Z',
}

describe('MarketDashboard', () => {
  it('renders VIX value and label', () => {
    render(<MarketDashboard data={mockData} marketOpen={true} />)
    expect(screen.getByText('18.50')).toBeInTheDocument()
    expect(screen.getByText('안정')).toBeInTheDocument()
  })

  it('renders Fear & Greed value', () => {
    render(<MarketDashboard data={mockData} marketOpen={true} />)
    expect(screen.getByText('72')).toBeInTheDocument()
  })

  it('renders USD/KRW rate', () => {
    render(<MarketDashboard data={mockData} marketOpen={true} />)
    expect(screen.getByText(/1,340/)).toBeInTheDocument()
  })

  it('shows 장 중 badge when market is open', () => {
    render(<MarketDashboard data={mockData} marketOpen={true} />)
    expect(screen.getByText('장 중')).toBeInTheDocument()
  })

  it('shows 장 마감 badge when market is closed', () => {
    render(<MarketDashboard data={mockData} marketOpen={false} />)
    expect(screen.getByText('장 마감')).toBeInTheDocument()
  })

  it('shows 장 마감 banner when market is closed', () => {
    render(<MarketDashboard data={mockData} marketOpen={false} />)
    expect(screen.getByText(/종가 기준 분석/)).toBeInTheDocument()
  })

  it('renders top 3 sector tickers', () => {
    render(<MarketDashboard data={mockData} marketOpen={true} />)
    expect(screen.getByText('XLK')).toBeInTheDocument()
    expect(screen.getByText('XLC')).toBeInTheDocument()
    expect(screen.getByText('XLV')).toBeInTheDocument()
  })

  it('shows FOMC days until', () => {
    render(<MarketDashboard data={mockData} marketOpen={true} />)
    expect(screen.getByText(/43일 후/)).toBeInTheDocument()
  })

  it('shows extreme fear banner when VIX >= 40', () => {
    const extremeData: MarketData = { ...mockData, vix: 42, vixLabel: '극단적 공포' }
    render(<MarketDashboard data={extremeData} marketOpen={true} />)
    expect(screen.getByText(/극단적 공포/)).toBeInTheDocument()
  })

  it('shows VIX caution banner when 20 <= VIX < 30', () => {
    const cautionData: MarketData = { ...mockData, vix: 25, vixLabel: '주의' }
    render(<MarketDashboard data={cautionData} marketOpen={true} />)
    expect(screen.getByText(/변동성 상승 구간/)).toBeInTheDocument()
  })

  it('does not show FOMC entry when nextFomc is null', () => {
    const noFomcData: MarketData = { ...mockData, nextFomc: null }
    render(<MarketDashboard data={noFomcData} marketOpen={true} />)
    expect(screen.queryByText(/FOMC/)).not.toBeInTheDocument()
  })
})
