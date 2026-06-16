/**
 * @jest-environment node
 */
import { POST, DELETE } from '@/app/api/auth/route'
import { NextRequest } from 'next/server'

const VALID_PASSWORD = 'testpass123'

describe('POST /api/auth', () => {
  const ORIGINAL = process.env

  beforeEach(() => {
    process.env = { ...ORIGINAL, APP_PASSWORD: VALID_PASSWORD }
  })

  afterEach(() => {
    process.env = ORIGINAL
  })

  it('returns 200 and sets session cookie on correct password', async () => {
    const req = new NextRequest('http://localhost/api/auth', {
      method: 'POST',
      body: JSON.stringify({ password: VALID_PASSWORD }),
      headers: { 'Content-Type': 'application/json' },
    })
    const res = await POST(req)
    expect(res.status).toBe(200)
    const setCookie = res.headers.get('set-cookie')
    expect(setCookie).toContain('session=')
    expect(setCookie).toContain('HttpOnly')
  })

  it('returns 401 on wrong password', async () => {
    const req = new NextRequest('http://localhost/api/auth', {
      method: 'POST',
      body: JSON.stringify({ password: 'wrongpass' }),
      headers: { 'Content-Type': 'application/json' },
    })
    const res = await POST(req)
    expect(res.status).toBe(401)
  })

  it('returns 401 on empty password', async () => {
    const req = new NextRequest('http://localhost/api/auth', {
      method: 'POST',
      body: JSON.stringify({ password: '' }),
      headers: { 'Content-Type': 'application/json' },
    })
    const res = await POST(req)
    expect(res.status).toBe(401)
  })
})

describe('DELETE /api/auth', () => {
  it('clears session cookie', async () => {
    const res = await DELETE()
    expect(res.status).toBe(200)
    const setCookie = res.headers.get('set-cookie')
    expect(setCookie).toMatch(/Max-Age=0|expires=.*1970/i)
  })
})
