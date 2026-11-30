'use client'

import { useState, useEffect, useRef } from 'react'
import type {
  PortfolioEntry,
  SellAnalysisItem,
  SellStreamEvent,
  PortfolioPricesResponse,
} from '@/lib/portfolioTypes'

interface PriceInfo {
  currentPrice: number | null
  exDividendDate: string | null
}

export default function PortfolioPage() {
  const [entries, setEntries] = useState<PortfolioEntry[]>([])
  const [priceMap, setPriceMap] = useState<Record<string, PriceInfo>>({})
  const [usdKrw, setUsdKrw] = useState<number | null>(null)

  // 추가 폼
  const [ticker, setTicker] = useState('')
  const [buyPrice, setBuyPrice] = useState('')
  const [quantity, setQuantity] = useState('')
  const [addError, setAddError] = useState<string | null>(null)
  const [addLoading, setAddLoading] = useState(false)

  // 인라인 수정 상태
  const [editMap, setEditMap] = useState<Record<string, { targetPrice: string; stopLoss: string }>>({})

  // 가격 새로고침
  const [refreshing, setRefreshing] = useState(false)

  const [loadError, setLoadError] = useState<string | null>(null)

  // 매도 분석
  const [analyzing, setAnalyzing] = useState(false)
  const [analysisProgress, setAnalysisProgress] = useState<string | null>(null)
  const [analysisResults, setAnalysisResults] = useState<SellAnalysisItem[] | null>(null)
  const [analysisError, setAnalysisError] = useState<string | null>(null)
  const removingRef = useRef<Set<string>>(new Set())
  const deletingRef = useRef<Set<string>>(new Set())
  const abortRef = useRef<AbortController | null>(null)
  const patchTimerRef = useRef<Record<string, ReturnType<typeof setTimeout>>>({})

  useEffect(() => () => { abortRef.current?.abort() }, [])

  // 장 중 자동 가격 갱신 (2분마다)
  useEffect(() => {
    const AUTO_REFRESH_MS = 2 * 60 * 1000
    const id = setInterval(async () => {
      try {
        const res = await fetch('/api/market')
        if (!res.ok) return
        const json = await res.json() as { marketOpen: boolean }
        if (json.marketOpen) refreshPrices()
      } catch { /* silent */ }
    }, AUTO_REFRESH_MS)
    return () => clearInterval(id)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    fetch('/api/portfolio')
      .then(r => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`)
        return r.json()
      })
      .then((data: PortfolioEntry[]) => {
        setEntries(data)
        setEditMap(buildEditMap(data))
        if (data.length > 0) refreshPrices()
      })
      .catch(() => setLoadError('포트폴리오를 불러오는데 실패했습니다. 페이지를 새로고침해주세요.'))
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  function buildEditMap(data: PortfolioEntry[]) {
    return Object.fromEntries(
      data.map(e => [e.ticker, {
        targetPrice: e.targetPrice?.toString() ?? '',
        stopLoss: e.stopLoss?.toString() ?? '',
      }])
    )
  }

  async function refreshPrices() {
    if (refreshing) return
    setRefreshing(true)
    try {
      const res = await fetch('/api/portfolio/prices')
      if (!res.ok) return
      const data: PortfolioPricesResponse = await res.json()
      setUsdKrw(data.usdKrw)
      setPriceMap(prev => {
        const next = { ...prev }
        for (const p of data.prices) {
          next[p.ticker] = {
            currentPrice: p.currentPrice ?? prev[p.ticker]?.currentPrice ?? null,
            exDividendDate: p.exDividendDate ?? prev[p.ticker]?.exDividendDate ?? null,
          }
        }
        return next
      })
    } finally {
      setRefreshing(false)
    }
  }

  async function handleAdd(e: React.FormEvent) {
    e.preventDefault()
    setAddError(null)
    const bp = parseFloat(buyPrice)
    const qty = parseInt(quantity, 10)
    if (!ticker.trim() || isNaN(bp) || isNaN(qty) || bp <= 0 || qty <= 0) {
      setAddError('티커, 매수가, 수량을 올바르게 입력하세요')
      return
    }
    setAddLoading(true)
    try {
      const res = await fetch('/api/portfolio', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ticker: ticker.trim().toUpperCase(), buyPrice: bp, quantity: qty }),
      })
      const data = await res.json()
      if (!res.ok) { setAddError(data.error ?? '추가 실패'); return }
      const newEntry = data as PortfolioEntry
      setEntries(prev => [...prev, newEntry])
      setEditMap(prev => ({ ...prev, [newEntry.ticker]: { targetPrice: '', stopLoss: '' } }))
      setTicker('')
      setBuyPrice('')
      setQuantity('')
    } catch {
      setAddError('네트워크 오류가 발생했습니다')
    } finally {
      setAddLoading(false)
    }
  }

  async function handleDelete(tickerStr: string) {
    if (deletingRef.current.has(tickerStr)) return
    deletingRef.current.add(tickerStr)
    try {
      const res = await fetch(`/api/portfolio?ticker=${tickerStr}`, { method: 'DELETE' })
      if (res.ok) {
        setEntries(prev => prev.filter(e => e.ticker !== tickerStr))
        setAnalysisResults(prev => prev ? prev.filter(r => r.ticker !== tickerStr) : null)
      }
    } catch {
      console.error(`[handleDelete] ${tickerStr} failed`)
    } finally {
      deletingRef.current.delete(tickerStr)
    }
  }

  async function handlePatch(tickerStr: string) {
    const edit = editMap[tickerStr]
    if (!edit) return

    // Dirty check: compare against persisted entry
    const existing = entries.find(e => e.ticker === tickerStr)
    const existingTarget = existing?.targetPrice?.toString() ?? ''
    const existingStop = existing?.stopLoss?.toString() ?? ''
    if (edit.targetPrice === existingTarget && edit.stopLoss === existingStop) return

    const targetVal = edit.targetPrice ? parseFloat(edit.targetPrice) : null
    const stopVal = edit.stopLoss ? parseFloat(edit.stopLoss) : null

    if (edit.targetPrice && isNaN(targetVal!)) return
    if (edit.stopLoss && isNaN(stopVal!)) return

    try {
      const res = await fetch('/api/portfolio', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ticker: tickerStr,
          targetPrice: targetVal,
          stopLoss: stopVal,
        }),
      })
      if (res.ok) {
        const updated = await res.json() as PortfolioEntry
        setEntries(prev => prev.map(e => e.ticker === tickerStr ? updated : e))
      } else {
        // Restore previous persisted values on save failure
        setEditMap(prev => ({
          ...prev,
          [tickerStr]: {
            targetPrice: existing?.targetPrice?.toString() ?? '',
            stopLoss: existing?.stopLoss?.toString() ?? '',
          },
        }))
        console.error(`[handlePatch] ${tickerStr} save failed: ${res.status}`)
      }
    } catch {
      console.error(`[handlePatch] ${tickerStr} failed`)
    }
  }

  async function handleSellAnalysis() {
    if (analyzing) return
    setAnalyzing(true)
    setAnalysisProgress(null)
    setAnalysisResults(null)
    setAnalysisError(null)

    try {
      abortRef.current = new AbortController()
      const res = await fetch('/api/sell-analyze', { signal: abortRef.current.signal })
      if (!res.ok || !res.headers.get('content-type')?.startsWith('text/event-stream')) {
        throw new Error(`서버 오류: ${res.status}`)
      }
      if (!res.body) throw new Error('No stream body')
      const reader = res.body.getReader()
      const dec = new TextDecoder()
      let buf = ''

      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        buf += dec.decode(value, { stream: true })
        const chunks = buf.split('\n\n')
        buf = chunks.pop() ?? ''
        for (const chunk of chunks) {
          const raw = chunk.replace(/^data: /, '').trim()
          if (!raw) continue
          const event: SellStreamEvent = JSON.parse(raw)
          if (event.type === 'progress') setAnalysisProgress(event.step)
          else if (event.type === 'alert') sendBrowserNotification(event.ticker, event.kind)
          else if (event.type === 'result') setAnalysisResults(event.data)
          else if (event.type === 'empty') setAnalysisResults([])
          else if (event.type === 'error') setAnalysisError(event.message)
        }
      }
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') return
      setAnalysisError(String(err))
    } finally {
      setAnalyzing(false)
      setAnalysisProgress(null)
    }
  }

  function sendBrowserNotification(tickerStr: string, kind: 'target' | 'stopLoss') {
    const msg = kind === 'target' ? `${tickerStr}: 목표가 도달` : `${tickerStr}: 손절가 도달`
    if (!('Notification' in window)) return
    if (Notification.permission === 'granted') {
      new Notification(msg)
    } else if (Notification.permission !== 'denied') {
      Notification.requestPermission().then(p => { if (p === 'granted') new Notification(msg) })
    }
  }

  function calcReturnPct(entry: PortfolioEntry): string | null {
    const price = priceMap[entry.ticker]?.currentPrice
    if (!price) return null
    const pct = ((price - entry.buyPrice) / entry.buyPrice) * 100
    return `${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%`
  }

  function calcProfitKrw(entry: PortfolioEntry): string | null {
    const price = priceMap[entry.ticker]?.currentPrice
    if (!price || !usdKrw) return null
    return ((price - entry.buyPrice) * entry.quantity * usdKrw)
      .toLocaleString('ko-KR', { maximumFractionDigits: 0 })
  }

  const isMax = entries.length >= 20

  return (
    <div className="max-w-6xl mx-auto p-6 space-y-8">
      <h1 className="text-2xl font-bold">포트폴리오</h1>
      {loadError && <p className="text-red-500 text-sm">{loadError}</p>}

      {/* ─── 종목 추가 폼 ─── */}
      <section>
        <h2 className="text-lg font-semibold mb-3">종목 추가</h2>
        {isMax && <p className="text-sm text-red-500 mb-2">최대 20개 종목까지 등록 가능합니다.</p>}
        <form onSubmit={handleAdd} className="flex gap-2 flex-wrap items-center">
          <input
            value={ticker}
            onChange={e => setTicker(e.target.value.toUpperCase())}
            placeholder="티커 (예: AAPL)"
            className="border rounded px-3 py-1.5 text-sm w-32"
            disabled={isMax || addLoading}
          />
          <input
            value={buyPrice}
            onChange={e => setBuyPrice(e.target.value)}
            placeholder="매수가 (USD)"
            type="number"
            min="0"
            step="0.01"
            className="border rounded px-3 py-1.5 text-sm w-36"
            disabled={isMax || addLoading}
          />
          <input
            value={quantity}
            onChange={e => setQuantity(e.target.value)}
            placeholder="수량"
            type="number"
            min="1"
            step="1"
            className="border rounded px-3 py-1.5 text-sm w-24"
            disabled={isMax || addLoading}
          />
          <button
            type="submit"
            disabled={isMax || addLoading}
            className="bg-blue-600 text-white px-4 py-1.5 rounded text-sm disabled:opacity-50"
          >
            {addLoading ? '추가 중...' : '추가'}
          </button>
        </form>
        {addError && <p className="text-red-500 text-sm mt-1">{addError}</p>}
      </section>

      {/* ─── 보유 종목 테이블 ─── */}
      <section>
        <div className="flex items-center justify-between mb-3">
          <h2 className="text-lg font-semibold">보유 종목 ({entries.length})</h2>
          <button
            onClick={refreshPrices}
            disabled={refreshing}
            className="text-sm border rounded px-3 py-1 disabled:opacity-50"
          >
            {refreshing ? '조회 중...' : '가격 새로고침'}
          </button>
        </div>

        {entries.length === 0 ? (
          <p className="text-sm text-gray-500">보유 종목이 없습니다.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full text-sm border-collapse">
              <thead>
                <tr className="border-b text-left text-xs text-gray-500">
                  <th className="py-2 px-3">티커</th>
                  <th className="py-2 px-3">매수가</th>
                  <th className="py-2 px-3">현재가</th>
                  <th className="py-2 px-3">수익률</th>
                  <th className="py-2 px-3">수익(KRW)</th>
                  <th className="py-2 px-3">목표가</th>
                  <th className="py-2 px-3">손절가</th>
                  <th className="py-2 px-3">배당락일</th>
                  <th className="py-2 px-3"></th>
                </tr>
              </thead>
              <tbody>
                {entries.map(e => {
                  const ret = calcReturnPct(e)
                  const profit = calcProfitKrw(e)
                  const isPos = ret?.startsWith('+')
                  return (
                    <tr key={e.ticker} className="border-b hover:bg-gray-50">
                      <td className="py-2 px-3">
                        <span className="font-medium">{e.ticker}</span>
                        <br />
                        <span className="text-xs text-gray-400">{e.shortName}</span>
                      </td>
                      <td className="py-2 px-3">${e.buyPrice.toFixed(2)}</td>
                      <td className="py-2 px-3">
                        {priceMap[e.ticker]?.currentPrice != null
                          ? `$${priceMap[e.ticker].currentPrice!.toFixed(2)}`
                          : '-'}
                      </td>
                      <td className={`py-2 px-3 ${isPos ? 'text-green-600' : ret ? 'text-red-500' : ''}`}>
                        {ret ?? '-'}
                      </td>
                      <td className={`py-2 px-3 ${profit && profit.startsWith('-') ? 'text-red-500' : profit ? 'text-green-600' : ''}`}>
                        {profit != null ? `₩${profit}` : '-'}
                      </td>
                      <td className="py-2 px-3">
                        <input
                          value={editMap[e.ticker]?.targetPrice ?? ''}
                          onChange={ev => setEditMap(prev => ({
                            ...prev,
                            [e.ticker]: { ...prev[e.ticker], targetPrice: ev.target.value },
                          }))}
                          onBlur={() => {
                            clearTimeout(patchTimerRef.current[e.ticker])
                            patchTimerRef.current[e.ticker] = setTimeout(() => handlePatch(e.ticker), 300)
                          }}
                          placeholder="-"
                          type="number"
                          min="0"
                          step="0.01"
                          className="w-20 border rounded px-1 py-0.5 text-xs"
                        />
                      </td>
                      <td className="py-2 px-3">
                        <input
                          value={editMap[e.ticker]?.stopLoss ?? ''}
                          onChange={ev => setEditMap(prev => ({
                            ...prev,
                            [e.ticker]: { ...prev[e.ticker], stopLoss: ev.target.value },
                          }))}
                          onBlur={() => {
                            clearTimeout(patchTimerRef.current[e.ticker])
                            patchTimerRef.current[e.ticker] = setTimeout(() => handlePatch(e.ticker), 300)
                          }}
                          placeholder="-"
                          type="number"
                          min="0"
                          step="0.01"
                          className="w-20 border rounded px-1 py-0.5 text-xs"
                        />
                      </td>
                      <td className="py-2 px-3 text-xs">
                        {priceMap[e.ticker]?.exDividendDate ?? '-'}
                      </td>
                      <td className="py-2 px-3">
                        <button
                          onClick={() => handleDelete(e.ticker)}
                          className="text-red-500 hover:text-red-700 text-xs"
                        >
                          삭제
                        </button>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* ─── 매도 분석 섹션 ─── */}
      <section>
        <div className="flex items-center gap-4 mb-4">
          <h2 className="text-lg font-semibold">매도 분석</h2>
          <button
            onClick={handleSellAnalysis}
            disabled={analyzing || entries.length === 0}
            className="bg-orange-600 text-white px-4 py-1.5 rounded text-sm disabled:opacity-50"
          >
            {analyzing ? '분석 중...' : '매도 분석 실행'}
          </button>
        </div>

        {analysisProgress && (
          <p className="text-sm text-gray-500 mb-3 animate-pulse">{analysisProgress}</p>
        )}
        {analysisError && (
          <p className="text-sm text-red-500 mb-3">오류: {analysisError}</p>
        )}
        {analysisResults !== null && analysisResults.length === 0 && (
          <p className="text-sm text-gray-500">분석할 종목이 없습니다.</p>
        )}

        {analysisResults && analysisResults.length > 0 && (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {analysisResults.map(result => (
              <div
                key={result.ticker}
                className={`border rounded-lg p-4 space-y-2 ${
                  result.action === 'SELL' ? 'border-red-300 bg-red-50' : 'border-gray-200 bg-white'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="font-semibold">{result.ticker}</span>
                  <span className={`text-xs font-bold px-2 py-0.5 rounded ${
                    result.action === 'SELL' ? 'bg-red-500 text-white' : 'bg-gray-200 text-gray-700'
                  }`}>
                    {result.action}
                  </span>
                </div>

                <p className="text-sm">
                  수익률:{' '}
                  <span className={result.returnPct >= 0 ? 'text-green-600' : 'text-red-500'}>
                    {result.returnPct >= 0 ? '+' : ''}{result.returnPct.toFixed(2)}%
                  </span>
                </p>

                <p className="text-xs text-gray-600 leading-relaxed">{result.reason}</p>

                <div className="text-xs text-gray-500 space-y-0.5">
                  <p>RSI: {result.rsi != null ? result.rsi.toFixed(1) : '-'}</p>
                  <p>MACD: {result.macdSignal ?? '-'}</p>
                  <p>볼린저밴드: {result.bbPosition ?? '-'}</p>
                </div>

                {result.alertTriggered && (
                  <p className="text-xs text-amber-700 font-medium bg-amber-50 rounded px-2 py-1">
                    ⚠️ {result.alertTriggered === 'target' ? '목표가 도달' : '손절가 도달'} — Gemini 판단 참고
                  </p>
                )}

                {result.action === 'SELL' && (
                  <button
                    onClick={async () => {
                      if (removingRef.current.has(result.ticker)) return
                      removingRef.current.add(result.ticker)
                      await handleDelete(result.ticker)
                      removingRef.current.delete(result.ticker)
                    }}
                    className="text-xs text-red-600 border border-red-300 rounded px-2 py-0.5 hover:bg-red-100 w-full"
                  >
                    포트폴리오에서 제거
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  )
}
