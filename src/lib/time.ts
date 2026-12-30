export function parseTime(input: string): number | null {
  const trimmed = input.trim()
  if (!/^(?:\d+:\d{2}|\d{1,2}):\d{2}$/.test(trimmed)) return null
  const nums = trimmed.split(':').map(Number)
  const [h, m, s] = nums.length === 3 ? nums : [0, ...nums]
  if (m > 59 || s > 59) return null
  return h * 3600 + m * 60 + s
}

export function formatTime(totalSeconds: number): string {
  const h = Math.floor(totalSeconds / 3600)
  const m = Math.floor((totalSeconds % 3600) / 60)
  const s = totalSeconds % 60
  return [h, m, s].map((n) => String(n).padStart(2, '0')).join(':')
}

export function normalizeTime(input: string): string | null {
  const secs = parseTime(input)
  return secs === null ? null : formatTime(secs)
}

export function sumTimes(times: string[]): string {
  return formatTime(times.reduce((acc, t) => acc + (parseTime(t) ?? 0), 0))
}

/** Local wall-clock timestamp (no zone suffix), which `new Date()` parses back as local time. */
export function localTimestamp(d: Date = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`
}

/** Stored timestamp -> `datetime-local` input value; empty if unreadable. */
export function toDateInput(loggedAt: string): string {
  const d = new Date(loggedAt)
  return Number.isNaN(d.getTime()) ? '' : localTimestamp(d).slice(0, 16)
}

/** `datetime-local` input value -> stored timestamp; null if incomplete or invalid. */
export function fromDateInput(value: string): string | null {
  const d = new Date(value)
  return !value || Number.isNaN(d.getTime()) ? null : localTimestamp(d)
}

export function formatNumber(n: number): string {
  return n.toLocaleString('en-GB')
}

export function levelColor(level: number, maxLevel = 40): string {
  const t = Math.max(0, Math.min(1, (level - 1) / (maxLevel - 1)))
  const hue = 0 + t * 130
  const light = 28 + t * 14
  return `hsl(${hue.toFixed(0)} 75% ${light.toFixed(0)}%)`
}

export function pickRandom<T>(items: T[]): T | null {
  return items.length ? items[Math.floor(Math.random() * items.length)] : null
}
