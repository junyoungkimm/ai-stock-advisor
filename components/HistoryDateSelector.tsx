'use client'
import { useRouter } from 'next/navigation'

interface Props {
  dates: string[]
  selectedDate: string
}

export default function HistoryDateSelector({ dates, selectedDate }: Props) {
  const router = useRouter()

  if (dates.length === 0) return null

  return (
    <select
      value={selectedDate}
      onChange={(e) => router.replace(`/history?date=${e.target.value}`)}
      className="border rounded px-2 py-1 text-sm bg-background"
    >
      {dates.map((d) => (
        <option key={d} value={d}>{d}</option>
      ))}
    </select>
  )
}
