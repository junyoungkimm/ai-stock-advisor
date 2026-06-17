import { NextRequest, NextResponse } from 'next/server'
import { getHistoryDates, getHistoryEntries } from '@/lib/historyData'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const searchParams = req.nextUrl.searchParams

  if (searchParams.get('dates') === 'true') {
    const dates = await getHistoryDates()
    return NextResponse.json({ dates })
  }

  const date = searchParams.get('date')
  if (date) {
    const entries = await getHistoryEntries(date)
    return NextResponse.json(entries)
  }

  return NextResponse.json({ error: 'dates=true 또는 date=YYYY-MM-DD 파라미터 필요' }, { status: 400 })
}
