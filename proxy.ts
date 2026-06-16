import { createHmac } from 'crypto'
import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'

function isValidSession(cookieValue: string | undefined): boolean {
  if (!cookieValue || !process.env.APP_PASSWORD) return false
  const expected = createHmac('sha256', process.env.APP_PASSWORD).update('session').digest('hex')
  return cookieValue === expected
}

export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl
  const session = request.cookies.get('session')

  const isPublic =
    pathname === '/login' ||
    pathname.startsWith('/api/auth') ||
    pathname.startsWith('/_next') ||
    pathname === '/favicon.ico'

  if (!isValidSession(session?.value) && !isPublic) {
    return NextResponse.redirect(new URL('/login', request.url))
  }

  if (isValidSession(session?.value) && pathname === '/login') {
    return NextResponse.redirect(new URL('/', request.url))
  }

  return NextResponse.next()
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'],
}
