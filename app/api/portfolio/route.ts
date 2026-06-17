import { NextRequest, NextResponse } from 'next/server'
import { getPortfolio, addEntry, removeEntry, patchEntry } from '@/lib/portfolio'

export const dynamic = 'force-dynamic'

export async function GET() {
  const entries = await getPortfolio()
  return NextResponse.json(entries)
}

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null)
  if (!body) return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })

  const { ticker, buyPrice, quantity } = body
  if (!ticker || typeof ticker !== 'string') {
    return NextResponse.json({ error: 'ticker required' }, { status: 400 })
  }
  if (typeof buyPrice !== 'number' || isNaN(buyPrice) || buyPrice <= 0) {
    return NextResponse.json({ error: 'buyPrice must be a positive number' }, { status: 400 })
  }
  if (typeof quantity !== 'number' || isNaN(quantity) || quantity <= 0 || !Number.isInteger(quantity)) {
    return NextResponse.json({ error: 'quantity must be a positive integer' }, { status: 400 })
  }

  try {
    const entry = await addEntry(ticker.toUpperCase().trim(), buyPrice, quantity)
    return NextResponse.json(entry, { status: 201 })
  } catch (err) {
    const msg = err instanceof Error ? err.message : ''
    if (msg === 'DUPLICATE_TICKER') return NextResponse.json({ error: '이미 존재하는 티커' }, { status: 409 })
    if (msg === 'MAX_EXCEEDED') return NextResponse.json({ error: '최대 20개 초과' }, { status: 400 })
    if (msg === 'TICKER_NOT_FOUND') return NextResponse.json({ error: '유효하지 않은 티커' }, { status: 422 })
    return NextResponse.json({ error: 'Internal error' }, { status: 500 })
  }
}

export async function DELETE(req: NextRequest) {
  const ticker = req.nextUrl.searchParams.get('ticker')
  if (!ticker) return NextResponse.json({ error: 'ticker required' }, { status: 400 })

  try {
    await removeEntry(ticker)
    return NextResponse.json({ ok: true })
  } catch (err) {
    const msg = err instanceof Error ? err.message : ''
    if (msg === 'NOT_FOUND') return NextResponse.json({ error: '존재하지 않는 티커' }, { status: 404 })
    return NextResponse.json({ error: 'Internal error' }, { status: 500 })
  }
}

export async function PATCH(req: NextRequest) {
  const body = await req.json().catch(() => null)
  if (!body) return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })

  const { ticker } = body
  if (!ticker || typeof ticker !== 'string') {
    return NextResponse.json({ error: 'ticker required' }, { status: 400 })
  }

  const updates: { targetPrice?: number | null; stopLoss?: number | null } = {}
  if ('targetPrice' in body) {
    const v = body.targetPrice
    if (v !== null && (typeof v !== 'number' || isNaN(v) || v <= 0)) {
      return NextResponse.json({ error: 'targetPrice must be a positive number' }, { status: 400 })
    }
    updates.targetPrice = v ?? null
  }
  if ('stopLoss' in body) {
    const v = body.stopLoss
    if (v !== null && (typeof v !== 'number' || isNaN(v) || v <= 0)) {
      return NextResponse.json({ error: 'stopLoss must be a positive number' }, { status: 400 })
    }
    updates.stopLoss = v ?? null
  }

  try {
    const entry = await patchEntry(ticker, updates)
    return NextResponse.json(entry)
  } catch (err) {
    const msg = err instanceof Error ? err.message : ''
    if (msg === 'NOT_FOUND') return NextResponse.json({ error: '존재하지 않는 티커' }, { status: 404 })
    return NextResponse.json({ error: 'Internal error' }, { status: 500 })
  }
}
