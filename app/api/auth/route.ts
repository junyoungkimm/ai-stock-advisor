import { createHmac } from 'crypto'
import { NextRequest, NextResponse } from 'next/server'

function deriveSessionToken(password: string): string {
  return createHmac('sha256', password).update('session').digest('hex')
}

export async function POST(req: NextRequest) {
  const { password } = await req.json()

  if (!password || !process.env.APP_PASSWORD || password !== process.env.APP_PASSWORD) {
    return NextResponse.json({ error: '비밀번호가 틀렸습니다' }, { status: 401 })
  }

  const token = deriveSessionToken(process.env.APP_PASSWORD)
  const res = NextResponse.json({ ok: true })
  res.cookies.set('session', token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'strict',
    maxAge: 60 * 60 * 24 * 30,
    path: '/',
  })
  return res
}

export async function DELETE() {
  const res = NextResponse.json({ ok: true })
  res.cookies.delete('session')
  return res
}
