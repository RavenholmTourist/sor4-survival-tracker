import { isCharacterId } from '../characters'
import type { CoopRun, LegacyCoopRun, LegacySoloRun, Player, SoloRun, TrackerBackup } from '../types'

/** Serialize the full app state. Shared by JSON export and (later) Drive sync. */
export function buildBackup(players: Player[], coop: CoopRun[], solo: SoloRun[]): TrackerBackup {
  return {
    app: 'sor4-survival-tracker',
    version: 2,
    exportedAt: new Date().toISOString(),
    players,
    coop,
    solo,
  }
}

/** Validate a parsed JSON value as a TrackerBackup; null if it's not ours. */
export function parseBackup(value: unknown): TrackerBackup | null {
  if (!value || typeof value !== 'object') return null
  const v = value as Partial<TrackerBackup>
  const isSide = (side: unknown) => {
    if (!side || typeof side !== 'object') return false
    const s = side as { playerId?: unknown; char?: unknown; score?: unknown }
    return typeof s.playerId === 'string' && isCharacterId(s.char) && typeof s.score === 'number'
  }
  const isCoop = (run: unknown) => {
    if (!run || typeof run !== 'object') return false
    const r = run as { id?: unknown; loggedAt?: unknown; players?: unknown; level?: unknown; time?: unknown }
    return (
      typeof r.id === 'string' &&
      typeof r.loggedAt === 'string' &&
      Array.isArray(r.players) &&
      r.players.length === 2 &&
      isSide(r.players[0]) &&
      isSide(r.players[1]) &&
      typeof r.level === 'number' &&
      typeof r.time === 'string'
    )
  }
  const isSolo = (run: unknown) => {
    if (!run || typeof run !== 'object') return false
    const r = run as Record<string, unknown>
    return (
      typeof r.id === 'string' &&
      typeof r.loggedAt === 'string' &&
      typeof r.playerId === 'string' &&
      isCharacterId(r.character) &&
      (r.blitz === 'default' || r.blitz === 'alternate') &&
      (r.star === 'default' || r.star === 'alternate') &&
      typeof r.level === 'number' &&
      typeof r.time === 'string' &&
      typeof r.score === 'number'
    )
  }
  if (
    v?.app === 'sor4-survival-tracker' &&
    v.version === 2 &&
    typeof v.exportedAt === 'string' &&
    Array.isArray(v.players) &&
    Array.isArray(v.coop) &&
    Array.isArray(v.solo) &&
    v.players.every((p) => {
      if (!p || typeof p !== 'object') return false
      const player = p as { id?: unknown; name?: unknown; color?: unknown }
      return typeof player.id === 'string' && typeof player.name === 'string' && typeof player.color === 'string'
    }) &&
    v.coop.every(isCoop) &&
    v.solo.every(isSolo)
  )
    return v as TrackerBackup
  return null
}

const isRecord = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === 'object'

const hasLegacyBase = (r: Record<string, unknown>) =>
  typeof r.id === 'string' && typeof r.loggedAt === 'string' && typeof r.level === 'number' && typeof r.time === 'string'

export function isLegacyCoopRun(r: unknown): r is LegacyCoopRun {
  return (
    isRecord(r) &&
    hasLegacyBase(r) &&
    isCharacterId(r.thomas) &&
    isCharacterId(r.craig) &&
    typeof r.thomasScore === 'number' &&
    typeof r.craigScore === 'number'
  )
}

export function isLegacySoloRun(r: unknown): r is LegacySoloRun {
  return (
    isRecord(r) &&
    hasLegacyBase(r) &&
    isCharacterId(r.character) &&
    (r.blitz === 'default' || r.blitz === 'alternate') &&
    (r.star === 'default' || r.star === 'alternate') &&
    typeof r.score === 'number'
  )
}

export function downloadJson(data: unknown, filename: string) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = filename
  a.click()
  URL.revokeObjectURL(a.href)
}
