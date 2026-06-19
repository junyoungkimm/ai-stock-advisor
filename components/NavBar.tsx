'use client'
import Link from 'next/link'
import { usePathname } from 'next/navigation'

export default function NavBar() {
  const pathname = usePathname()
  if (pathname === '/login') return null

  return (
    <nav className="border-b border-border">
      <div className="max-w-4xl mx-auto px-4 h-12 flex items-center gap-6">
        <Link href="/" className={`text-sm font-semibold transition-colors ${pathname === '/' ? 'text-primary' : 'text-muted-foreground hover:text-foreground'}`}>
          📈 추천
        </Link>
        <Link href="/portfolio" className={`text-sm transition-colors ${pathname === '/portfolio' ? 'text-foreground font-semibold' : 'text-muted-foreground hover:text-foreground'}`}>
          💼 포트폴리오
        </Link>
        <Link href="/history" className={`text-sm transition-colors ${pathname === '/history' ? 'text-foreground font-semibold' : 'text-muted-foreground hover:text-foreground'}`}>
          📋 히스토리
        </Link>
      </div>
    </nav>
  )
}
