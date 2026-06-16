// app/api/market/route.ts
import { NextResponse } from 'next/server'
import { getMarketDataCached } from '@/lib/market'

export async function GET() {
  try {
    const data = await getMarketDataCached()
    return NextResponse.json(data)
  } catch (err) {
    console.error('[/api/market error]', err)
    return NextResponse.json({ error: '시장 데이터 조회 실패' }, { status: 500 })
  }
}
