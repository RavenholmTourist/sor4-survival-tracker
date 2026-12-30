import { useCallback, useEffect, useState } from 'react'
import type { CoopRun, Player, SoloRun } from '../types'
import { dbDel, dbGet, dbTransform, DB_KEYS, subscribeDbWrites } from './db'
import { isEmptyData, type TrackerData } from './merge'

/** A device-only copy of the data, taken just before something replaced it. */
export interface SafetyCopy {
  id: string
  takenAt: string
  /** What happened next, e.g. "erasing all data". */
  reason: string
  data: TrackerData
  portraits?: Record<string, Blob>
}

const MAX_SAFETY_COPIES = 10

interface UpdateOptions {
  /** Describes the operation on the safety copy. */
  reason: string
  /** Decide whether this change deserves a safety copy (default: always). */
  keepCopy?: (from: TrackerData, to: TrackerData) => boolean
  /** Include custom portraits in the safety copy. */
  withPortraits?: boolean
  /** Extra copies to store alongside, e.g. a Drive copy about to be overwritten. */
  alsoKeep?: { reason: string; data: TrackerData }[]
  /** Set by Drive sync so its own writes don't trigger another upload. */
  silent?: boolean
}

const makeCopy = (reason: string, data: TrackerData): SafetyCopy => ({
  id: crypto.randomUUID(),
  takenAt: new Date().toISOString(),
  reason,
  data,
})

/**
 * Replace players and runs in one transaction, storing a safety copy of the old data with it: either
 * both are written or neither. `fn` returns null to cancel; resolves to the new data, or null.
 */
export async function updateLocalData(
  fn: (current: TrackerData) => TrackerData | null,
  { reason, keepCopy = () => true, withPortraits, alsoKeep = [], silent }: UpdateOptions,
): Promise<TrackerData | null> {
  let result: TrackerData | null = null
  await dbTransform(
    [DB_KEYS.players, DB_KEYS.coopRuns, DB_KEYS.soloRuns, DB_KEYS.safetyCopies, DB_KEYS.portraits],
    (cur) => {
      const from: TrackerData = {
        players: (cur[DB_KEYS.players] as Player[] | undefined) ?? [],
        coop: (cur[DB_KEYS.coopRuns] as CoopRun[] | undefined) ?? [],
        solo: (cur[DB_KEYS.soloRuns] as SoloRun[] | undefined) ?? [],
      }
      const to = fn(from)
      if (!to) return null
      result = to

      const copies = alsoKeep.filter((c) => !isEmptyData(c.data)).map((c) => makeCopy(c.reason, c.data))
      const portraits = withPortraits ? (cur[DB_KEYS.portraits] as Record<string, Blob> | undefined) : undefined
      const hasPortraits = Boolean(portraits && Object.keys(portraits).length)
      if ((!isEmptyData(from) || hasPortraits) && keepCopy(from, to))
        copies.unshift({ ...makeCopy(reason, from), ...(hasPortraits ? { portraits } : {}) })

      const writes: Record<string, unknown> = {
        [DB_KEYS.players]: to.players,
        [DB_KEYS.coopRuns]: to.coop,
        [DB_KEYS.soloRuns]: to.solo,
      }
      if (copies.length) {
        const existing = (cur[DB_KEYS.safetyCopies] as SafetyCopy[] | undefined) ?? []
        writes[DB_KEYS.safetyCopies] = [...copies, ...existing].slice(0, MAX_SAFETY_COPIES)
      }
      return writes
    },
    silent ? [DB_KEYS.players, DB_KEYS.coopRuns, DB_KEYS.soloRuns] : [],
  )
  return result
}

/** Safety copies, newest first. */
export function useSafetyCopies(): { copies: SafetyCopy[]; clear: () => Promise<void> } {
  const [copies, setCopies] = useState<SafetyCopy[]>([])
  useEffect(() => {
    const load = () =>
      void dbGet<SafetyCopy[]>(DB_KEYS.safetyCopies)
        .then((list) => setCopies(list ?? []))
        .catch(() => {})
    load()
    return subscribeDbWrites((key) => {
      if (key === DB_KEYS.safetyCopies) load()
    })
  }, [])
  const clear = useCallback(() => dbDel(DB_KEYS.safetyCopies), [])
  return { copies, clear }
}
