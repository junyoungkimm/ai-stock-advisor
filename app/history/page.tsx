import { getHistoryDates, getHistoryEntries } from '@/lib/historyData'
import HistoryCard from '@/components/HistoryCard'
import HistoryDateSelector from '@/components/HistoryDateSelector'

interface Props {
  searchParams: Promise<{ date?: string }>
}

export default async function HistoryPage({ searchParams }: Props) {
  const params = await searchParams
  const dates = await getHistoryDates()

  if (dates.length === 0) {
    return (
      <main className="max-w-4xl mx-auto px-4 py-6">
        <p className="text-muted-foreground text-sm">아직 추천 기록이 없습니다.</p>
      </main>
    )
  }

  const selectedDate =
    params.date && dates.includes(params.date) ? params.date : dates[0]
  const entries = await getHistoryEntries(selectedDate)

  return (
    <main className="max-w-4xl mx-auto px-4 py-6 space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-lg font-semibold">추천 히스토리</h1>
        <HistoryDateSelector dates={dates} selectedDate={selectedDate} />
      </div>
      <div className="space-y-3">
        {entries.map((entry) => (
          <HistoryCard key={entry.ticker} entry={entry} />
        ))}
      </div>
    </main>
  )
}
