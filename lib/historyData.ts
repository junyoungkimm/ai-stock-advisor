import redis from '@/lib/redis'
import { getNYDate } from '@/lib/date'
import type { HistoryEntry } from '@/lib/recommend'

// 최근 90일 중 데이터 있는 날짜 목록 (최신순)
export async function getHistoryDates(): Promise<string[]> {
  const today = new Date()
  const dates: string[] = []
  const keys: string[] = []

  for (let i = 0; i < 90; i++) {
    const d = new Date(today)
    d.setDate(d.getDate() - i)
    const dateStr = getNYDate(d)
    dates.push(dateStr)
    keys.push(`history:${dateStr}`)
  }

  const values = await redis.mget<(HistoryEntry[] | null)[]>(...keys)
  return dates.filter((_, i) => {
    const v = values[i]
    return v !== null && (v as HistoryEntry[]).length > 0
  })
}

// 특정 날짜의 HistoryEntry 배열 반환
export async function getHistoryEntries(date: string): Promise<HistoryEntry[]> {
  const entries = await redis.get<HistoryEntry[]>(`history:${date}`)
  return entries ?? []
}
