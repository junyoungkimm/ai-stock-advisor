import { GoogleGenerativeAI } from '@google/generative-ai'
import type { MarketData } from '@/lib/market'
import type { CandidateDetail } from '@/lib/collectCandidates'
import type { GeminiSellOutput } from '@/lib/portfolioTypes'

export interface GeminiRecommendItem {
  ticker: string
  action: 'BUY'
  reason: string
  confidence: number // 1-10
  sector: string
  earnings_warning: boolean
}

export interface GeminiRecommendOutput {
  recommendations: GeminiRecommendItem[]
}

function fmtPct(v: number | null, label = ''): string {
  if (v === null) return 'N/A'
  return `${v >= 0 ? '+' : ''}${v.toFixed(1)}%${label}`
}

function fmtNum(v: number | null): string {
  if (v === null) return 'N/A'
  return v.toFixed(2)
}

function formatMarketCap(cap: number): string {
  if (cap >= 1e12) return `$${(cap / 1e12).toFixed(2)}T (대형주)`
  if (cap >= 1e11) return `$${(cap / 1e9).toFixed(0)}B (대형주)`
  if (cap >= 1e10) return `$${(cap / 1e9).toFixed(0)}B (중형주)`
  return `$${(cap / 1e9).toFixed(1)}B (소형주)`
}

export function buildPrompt(market: MarketData, candidates: CandidateDetail[]): string {
  const sectors = market.topSectors
    .map(s => `${s.ticker} ${s.dayReturn >= 0 ? '+' : ''}${s.dayReturn.toFixed(1)}%`)
    .join(', ')

  const fomcLine = market.nextFomc ? `FOMC: ${market.nextFomc.daysUntil}일 후` : 'FOMC: N/A'
  const cpiLine = market.nextCpi ? `CPI: ${market.nextCpi.daysUntil}일 후` : 'CPI: N/A'

  const marketSection = `[시장 환경]
VIX: ${market.vix.toFixed(1)} (${market.vixLabel}) | Fear&Greed: ${market.fearGreed} (${market.fearGreedLabel}) | SPY 당일: ${fmtPct(market.spyDayReturn)}
금리: ${market.tnx.toFixed(2)}% | 달러: ${market.dxy.toFixed(1)} | WTI: $${market.wti.toFixed(1)}
상위 모멘텀 3개 섹터 (당일 수익률): ${sectors} | ${fomcLine} | ${cpiLine}

[투자 전략 지시]
${market.vixInstruction}`

  const candidateSections = candidates.map(c => {
    const t = c.technicals
    const macdLabel = t.macdHistogram > 0 ? '상승' : '하락'
    const bbLabel = c.currentPrice > t.bollingerUpper ? '상단 돌파'
      : c.currentPrice < t.bollingerLower ? '하단'
      : '중단'
    const ma50Status = c.currentPrice > t.ma50
      ? `50일MA 위 (+${(((c.currentPrice - t.ma50) / t.ma50) * 100).toFixed(1)}%)`
      : `50일MA 아래 (${(((c.currentPrice - t.ma50) / t.ma50) * 100).toFixed(1)}%)`
    const ma200Status = c.currentPrice > t.ma200
      ? `200일MA 위 (+${(((c.currentPrice - t.ma200) / t.ma200) * 100).toFixed(1)}%)`
      : `200일MA 아래`
    const earningsFlag = c.earningsWarning ? ' ⚠️ 어닝 3일 이내' : ''

    const insiderLine = c.insiderBuyValue30d
      ? `내부자 매수 $${(c.insiderBuyValue30d / 1e6).toFixed(1)}M (30일 내)`
      : '내부자 거래 없음'
    const instLine = c.institutionPctChangeAvg !== null
      ? `기관 지분 변화: ${fmtPct(c.institutionPctChangeAvg)} (QoQ)`
      : '기관 데이터 없음'
    const analystLine = c.analystTargetPrice
      ? `목표주가 $${c.analystTargetPrice.toFixed(1)} (${fmtPct(((c.analystTargetPrice - c.currentPrice) / c.currentPrice) * 100)}) | 매수 ${fmtNum(c.analystBuyPct)}%`
      : '애널리스트 데이터 없음'
    const newsLine = c.newsHeadlines.length > 0
      ? c.newsHeadlines.map((h, i) => `${i + 1}."${h}"`).join(' / ')
      : '없음'
    const epsRevLine = c.epsRevisionNet90d !== null
      ? c.epsRevisionNet90d > 0 ? `+${c.epsRevisionNet90d}건 상향`
      : c.epsRevisionNet90d < 0 ? `${c.epsRevisionNet90d}건 하향`
      : '중립'
      : 'N/A'

    return `
[종목: ${c.ticker} (${c.shortName})${earningsFlag}]
현재가: $${c.currentPrice.toFixed(2)} | Beta: ${fmtNum(c.beta)} | Relative Strength vs SPY: ${fmtPct(t.relativeStrengthVsSpy)} (3개월)
거래량: 평균 대비 +${((c.volumeRatio - 1) * 100).toFixed(0)}% | OBV: ${t.obv === 'rising' ? '상승 추세' : t.obv === 'falling' ? '하락 추세' : '중립'} | 공매도 잔량: ${fmtNum(c.shortPercent)}%

[기업 개요]
Market Cap: ${formatMarketCap(c.marketCap)} | P/S: ${fmtNum(c.ps)} | PER: ${fmtNum(c.per)} | PEG: ${fmtNum(c.peg)} | PBR: ${fmtNum(c.pbr)} | FCF Yield: ${fmtPct(c.fcfYield)}

[수익성]
ROE: ${fmtPct(c.roe)} | Operating Margin: ${fmtPct(c.operatingMargin)} | Gross Margin: ${fmtPct(c.grossMargin)} | FCF: $${c.fcf !== null ? (c.fcf / 1e9).toFixed(1) + 'B' : 'N/A'}

[성장]
매출성장률: ${fmtPct(c.revenueGrowth)} | EPS 성장률: ${fmtPct(c.epsGrowth)} | EPS Revision 90일: ${epsRevLine}

[기술적]
RSI(14): ${t.rsi.toFixed(1)} | Stochastic: ${t.stochastic.toFixed(0)} | MACD: ${macdLabel} (${t.macdHistogram > 0 ? '+' : ''}${t.macdHistogram.toFixed(2)}) | 볼린저밴드: ${bbLabel}
${ma50Status} | ${ma200Status} | 지지선: $${t.bollingerLower.toFixed(1)} | 저항선: $${t.bollingerUpper.toFixed(1)}

[스마트 머니]
${instLine} | ${insiderLine}
${analystLine}
공매도 잔량: ${fmtNum(c.shortPercent)}% | Days to Cover: ${fmtNum(c.daysToCover)}일

[이벤트]
직전 어닝 EPS 서프라이즈: ${c.epsSurprisePct !== null ? fmtPct(c.epsSurprisePct) : 'N/A'}

최신 뉴스 헤드라인 (Finnhub, 5개): ${newsLine}
Fear&Greed: ${market.fearGreed} (${market.fearGreedLabel})`
  }).join('\n')

  return `${marketSection}
${candidateSections}

위 데이터를 종합하여 아래 JSON 형식으로만 응답하세요:
{"recommendations": [{"ticker": "AAPL", "action": "BUY", "reason": "...", "confidence": 8, "sector": "Technology", "earnings_warning": false}]}
규칙: 후보 종목이 있으면 반드시 최소 1개 이상 추천하세요. 후보가 여러 개라면 가능한 한 많이 추천하되 섹터당 최대 3개, 총 10개 이내로 제한하세요. confidence 6 이상이면 추천 대상입니다.`
}

export async function getGeminiRecommendations(
  market: MarketData,
  candidates: CandidateDetail[]
): Promise<GeminiRecommendOutput> {
  const apiKey = process.env.GEMINI_API_KEY
  if (!apiKey) throw new Error('Missing GEMINI_API_KEY')

  const genAI = new GoogleGenerativeAI(apiKey)
  const model = genAI.getGenerativeModel({
    model: 'gemini-2.5-flash',
    generationConfig: { responseMimeType: 'application/json' },
  })

  const prompt = buildPrompt(market, candidates)
  const result = await model.generateContent(prompt)
  const text = result.response.text()

  let parsed: GeminiRecommendOutput
  try {
    parsed = JSON.parse(text) as GeminiRecommendOutput
  } catch {
    throw new Error(`Gemini returned invalid JSON: ${text.slice(0, 200)}`)
  }

  if (!Array.isArray(parsed.recommendations)) {
    throw new Error('Gemini response missing recommendations array')
  }

  return parsed
}

export async function getGeminiSellAnalysis(prompt: string): Promise<GeminiSellOutput> {
  const apiKey = process.env.GEMINI_API_KEY
  if (!apiKey) throw new Error('Missing GEMINI_API_KEY')

  const genAI = new GoogleGenerativeAI(apiKey)
  const model = genAI.getGenerativeModel({
    model: 'gemini-2.5-flash',
    generationConfig: { responseMimeType: 'application/json' },
  })

  const result = await model.generateContent(prompt)
  const text = result.response.text()

  let parsed: GeminiSellOutput
  try {
    parsed = JSON.parse(text) as GeminiSellOutput
  } catch {
    throw new Error(`Gemini sell returned invalid JSON: ${text.slice(0, 200)}`)
  }

  if (!Array.isArray(parsed.results)) {
    throw new Error('Gemini sell response missing results array')
  }

  return parsed
}
