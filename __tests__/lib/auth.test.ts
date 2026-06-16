/**
 * @jest-environment node
 */
import { POST, DELETE } from '@/app/api/auth/route'
import { NextRequest } from 'next/server'

jest.mock('@/lib/redis', () => ({
  __esModule: true,
  default: {
    set: jest.fn().mockResolvedValue('OK'),
    del: jest.fn().mockResolvedValue(1),
    exists: jest.fn().mockResolvedValue(1),
  },
}))

const VALID_PASSWORD = 'testpass123'

describe('POST /api/auth', () => {
  const ORIGINAL = process.env

  beforeEach(() => {
    process.env = { ...ORIGINAL, APP_PASSWORD: VALID_PASSWORD }
    jest.clearAllMocks()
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

  it('stores session token in Redis on correct password', async () => {
    const { default: redis } = await import('@/lib/redis')
    const req = new NextRequest('http://localhost/api/auth', {
      method: 'POST',
      body: JSON.stringify({ password: VALID_PASSWORD }),
      headers: { 'Content-Type': 'application/json' },
    })
    await POST(req)
    expect(redis.set).toHaveBeenCalledWith(
      expect.stringMatching(/^session:[a-f0-9]{64}$/),
      '1',
      { ex: 60 * 60 * 24 * 30 }
    )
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

  it('returns 400 on malformed JSON', async () => {
    const req = new NextRequest('http://localhost/api/auth', {
      method: 'POST',
      body: 'not-json',
      headers: { 'Content-Type': 'application/json' },
    })
    const res = await POST(req)
    expect(res.status).toBe(400)
  })
})

describe('DELETE /api/auth', () => {
  it('deletes session token from Redis and clears cookie', async () => {
    const { default: redis } = await import('@/lib/redis')
    const token = 'a'.repeat(64)
    const req = new NextRequest('http://localhost/api/auth', {
      method: 'DELETE',
      headers: { Cookie: `session=${token}` },
    })
    const res = await DELETE(req)
    expect(res.status).toBe(200)
    expect(redis.del).toHaveBeenCalledWith(`session:${token}`)
    const setCookie = res.headers.get('set-cookie')
    expect(setCookie).toMatch(/Max-Age=0|expires=.*1970/i)
  })
})
