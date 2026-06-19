import { NextRequest, NextResponse } from 'next/server'
import { Redis } from '@upstash/redis'

const redis = new Redis({
  url: process.env.UPSTASH_REDIS_REST_URL!,
  token: process.env.UPSTASH_REDIS_REST_TOKEN!,
})

const PUBLIC_PATHS = ['/login', '/api/auth']

export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl

  const isPublic =
    PUBLIC_PATHS.some(p => pathname === p || pathname.startsWith(p + '/')) ||
    pathname.startsWith('/_next') ||
    pathname.startsWith('/favicon')

  const token = request.cookies.get('session')?.value

  if (!isPublic) {
    if (!token) {
      return NextResponse.redirect(new URL('/login', request.url))
    }
    try {
      const valid = await redis.get(`session:${token}`)
      if (!valid) {
        const res = NextResponse.redirect(new URL('/login', request.url))
        res.cookies.delete('session')
        return res
      }
    } catch (err) {
      console.error('[proxy] Redis error:', err)
      return NextResponse.redirect(new URL('/login', request.url))
    }
  }

  // Already logged in → redirect away from login page
  if (token && pathname === '/login') {
    try {
      const valid = await redis.get(`session:${token}`)
      if (valid) {
        return NextResponse.redirect(new URL('/', request.url))
      }
    } catch {
      // Redis error: allow login page to render
    }
  }

  return NextResponse.next()
}

export const proxyConfig = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'],
}
