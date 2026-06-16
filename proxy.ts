// proxy.ts
import { Redis } from '@upstash/redis'
import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'

async function isValidSession(token: string | undefined): Promise<boolean> {
  if (!token || !process.env.UPSTASH_REDIS_REST_URL || !process.env.UPSTASH_REDIS_REST_TOKEN) {
    return false
  }
  const redis = new Redis({
    url: process.env.UPSTASH_REDIS_REST_URL,
    token: process.env.UPSTASH_REDIS_REST_TOKEN,
  })
  const exists = await redis.exists(`session:${token}`)
  return exists === 1
}

export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl

  // These routes never need Redis — pass through immediately
  const skipAuth =
    pathname.startsWith('/api/auth') ||
    pathname.startsWith('/_next') ||
    pathname === '/favicon.ico' ||
    pathname === '/robots.txt' ||
    pathname === '/sitemap.xml' ||
    /\.(svg|png|jpg|jpeg|gif|ico|webp|woff|woff2|ttf|eot|css|js|map)$/.test(pathname)

  if (skipAuth) return NextResponse.next()

  // All other routes need session validation
  const sessionToken = request.cookies.get('session')?.value
  const valid = await isValidSession(sessionToken)

  if (pathname === '/login') {
    // Redirect authenticated users away from login
    if (valid) return NextResponse.redirect(new URL('/', request.url))
    return NextResponse.next()
  }

  // Protected routes — require valid session
  if (!valid) {
    return NextResponse.redirect(new URL('/login', request.url))
  }

  return NextResponse.next()
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'],
}
