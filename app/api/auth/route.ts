// app/api/auth/route.ts
import { randomBytes } from 'crypto'
import { NextRequest, NextResponse } from 'next/server'
import redis from '@/lib/redis'

const SESSION_TTL = 60 * 60 * 24 * 30 // 30 days

export async function POST(req: NextRequest) {
  let body: unknown
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: '잘못된 요청입니다' }, { status: 400 })
  }

  const { password } = body as { password?: string }

  if (!password || !process.env.APP_PASSWORD || password !== process.env.APP_PASSWORD) {
    return NextResponse.json({ error: '비밀번호가 틀렸습니다' }, { status: 401 })
  }

  const token = randomBytes(32).toString('hex')
  await redis.set(`session:${token}`, '1', { ex: SESSION_TTL })

  const res = NextResponse.json({ ok: true })
  res.cookies.set('session', token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'strict',
    maxAge: SESSION_TTL,
    path: '/',
  })
  return res
}

export async function DELETE(req: NextRequest) {
  const token = req.cookies.get('session')?.value
  if (token) {
    await redis.del(`session:${token}`)
  }
  const res = NextResponse.json({ ok: true })
  res.cookies.delete('session')
  return res
}
