// lib/date.ts
import { toZonedTime } from 'date-fns-tz'

const TZ = 'America/New_York'

// NYSE full-day holidays 2025–2027. Update annually.
// Source: https://www.nyse.com/markets/hours-calendars
const NYSE_HOLIDAYS = new Set([
  // 2025
  '2025-01-01', '2025-01-20', '2025-02-17', '2025-04-18',
  '2025-05-26', '2025-06-19', '2025-07-04', '2025-09-01', '2025-11-27', '2025-12-25',
  // 2026
  '2026-01-01', '2026-01-19', '2026-02-16', '2026-04-03',
  '2026-05-25', '2026-06-19', '2026-07-03', '2026-09-07', '2026-11-26', '2026-12-25',
  // 2027
  '2027-01-01', '2027-01-18', '2027-02-15', '2027-03-26',
  '2027-05-31', '2027-06-18', '2027-07-05', '2027-09-06', '2027-11-25', '2027-12-24',
])

// NYSE early-close days (1pm ET). Update annually.
// Includes: Black Friday, Christmas Eve (when weekday)
const NYSE_EARLY_CLOSE = new Map<string, number>([
  // 2025
  ['2025-11-28', 13 * 60], // Black Friday
  ['2025-12-24', 13 * 60], // Christmas Eve (Wednesday)
  // 2026
  ['2026-11-27', 13 * 60], // Black Friday
  ['2026-12-24', 13 * 60], // Christmas Eve (Thursday)
  // 2027
  ['2027-11-26', 13 * 60], // Black Friday
  // 2027-12-24 is Friday but 2027-12-24 is listed as full holiday above
])

export function getNYDate(date: Date = new Date()): string {
  const ny = toZonedTime(date, TZ)
  const y = ny.getFullYear()
  const m = String(ny.getMonth() + 1).padStart(2, '0')
  const d = String(ny.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

export function isMarketOpen(date: Date = new Date()): boolean {
  const ny = toZonedTime(date, TZ)
  const dayOfWeek = ny.getDay() // 0=Sun, 6=Sat

  if (dayOfWeek === 0 || dayOfWeek === 6) return false

  const dateStr = getNYDate(date)
  if (NYSE_HOLIDAYS.has(dateStr)) return false

  const totalMinutes = ny.getHours() * 60 + ny.getMinutes()
  const closeMinutes = NYSE_EARLY_CLOSE.get(dateStr) ?? 16 * 60
  return totalMinutes >= 9 * 60 + 30 && totalMinutes < closeMinutes
}

export function getMarketStatus(date: Date = new Date()): {
  isOpen: boolean
  label: '장 중' | '장 마감'
} {
  const open = isMarketOpen(date)
  return { isOpen: open, label: open ? '장 중' : '장 마감' }
}
