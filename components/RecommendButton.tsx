'use client'
import { useState, useRef, useEffect } from 'react'
import { Button } from '@/components/ui/button'
import RecommendationList from './RecommendationList'
import type { RecommendationResult, StreamEvent } from '@/lib/recommend'

export default function RecommendButton() {
  const [loading, setLoading] = useState(false)
  const [progressStep, setProgressStep] = useState('')
  const [result, setResult] = useState<RecommendationResult | null>(null)
  const [error, setError] = useState('')
  const [noCandidates, setNoCandidates] = useState(false)
  const [cached, setCached] = useState(false)
  const esRef = useRef<EventSource | null>(null)

  useEffect(() => {
    return () => { esRef.current?.close() }
  }, [])

  function runAnalysis(force = false) {
    if (loading) return

    setLoading(true)
    setError('')
    setNoCandidates(false)
    setCached(false)
    setProgressStep('연결 중...')

    const url = force ? '/api/recommend?force=true' : '/api/recommend'
    const es = new EventSource(url)
    esRef.current = es

    es.onmessage = (e: MessageEvent) => {
      const event = JSON.parse(e.data as string) as StreamEvent

      switch (event.type) {
        case 'progress':
          setProgressStep(event.step)
          break
        case 'result':
          setResult(event.data)
          break
        case 'cached':
          setResult(event.data)
          setCached(true)
          break
        case 'no_candidates':
          setNoCandidates(true)
          setLoading(false)
          es.close()
          break
        case 'error':
          setError(event.message)
          setLoading(false)
          es.close()
          break
        case 'done':
          setLoading(false)
          es.close()
          break
      }
    }

    es.onerror = () => {
      setError('서버 연결 오류')
      setLoading(false)
      es.close()
    }
  }

  return (
    <div className="space-y-3">
      <div className="flex gap-2">
        <Button
          onClick={() => runAnalysis(false)}
          disabled={loading}
          className="flex-1"
          size="lg"
        >
          {loading ? `${progressStep}` : '📈 분석 실행'}
        </Button>
        {result && !loading && (
          <Button
            onClick={() => runAnalysis(true)}
            disabled={loading}
            variant="outline"
            size="lg"
          >
            재분석
          </Button>
        )}
      </div>

      <RecommendationList
        result={result}
        progressStep={progressStep}
        loading={loading}
        error={error}
        noCandidates={noCandidates}
        cached={cached}
      />
    </div>
  )
}
