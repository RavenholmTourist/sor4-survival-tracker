import { useCallback, useEffect, useRef, useState } from 'react'
import type { CoopRun, Player, SoloRun, TrackerBackup } from '../types'
import { buildBackup, parseBackup } from './backup'
import { dbDel, dbGet, dbSet, DB_KEYS, subscribeDbWrites } from './db'
import {
  createDriveSnapshot,
  GOOGLE_CLIENT_ID,
  isSnapshotCurrent,
  readDriveSnapshot,
  requestDriveAccessToken,
  updateDriveSnapshot,
  type CloudSnapshot,
} from './googleDrive'
import { updateLocalData } from './localData'
import { isEmptyData, losesData, mergeData, type MergeChoices, type MergeConflict, type TrackerData } from './merge'

type SyncMeta = {
  fileId: string
  version: string
  fingerprint: string
  lastSyncedAt: string
}

export type DriveSyncStatus = 'unconfigured' | 'disconnected' | 'connecting' | 'syncing' | 'connected' | 'conflict' | 'error'

export interface DriveConflict {
  local: TrackerBackup
  remote: CloudSnapshot
  /** Last synced state shared by both copies; null when they have no known common history. */
  base: TrackerData | null
  /** Records that differ on both sides and need an answer before merging. */
  items: MergeConflict[]
  /** False when merging would exceed the player limit. */
  canMerge: boolean
}

export interface DriveSyncController {
  configured: boolean
  status: DriveSyncStatus
  error: string | null
  lastSyncedAt: string | null
  conflict: DriveConflict | null
  connect: () => Promise<void>
  disconnect: () => void
  /** Disconnect and forget this device's sync history, leaving the Drive copy untouched. */
  forget: () => Promise<void>
  syncNow: () => Promise<void>
  /** Combine both copies, answering each conflict item by key. */
  mergeVersions: (choices: MergeChoices) => Promise<void>
  useCloudVersion: () => Promise<void>
  useDeviceVersion: () => Promise<void>
}

const SYNCED_KEYS = new Set<string>([DB_KEYS.players, DB_KEYS.coopRuns, DB_KEYS.soloRuns])

function backupFingerprint(backup: TrackerData): string {
  return JSON.stringify({ players: backup.players, coop: backup.coop, solo: backup.solo })
}

async function localBackup(): Promise<TrackerBackup> {
  const [players, coop, solo] = await Promise.all([
    dbGet<Player[]>(DB_KEYS.players),
    dbGet<CoopRun[]>(DB_KEYS.coopRuns),
    dbGet<SoloRun[]>(DB_KEYS.soloRuns),
  ])
  return buildBackup(players ?? [], coop ?? [], solo ?? [])
}

const toBackup = (d: TrackerData) => buildBackup(d.players, d.coop, d.solo)

/** The sync fingerprint is the full synced content, so it doubles as the merge base. */
function baseFromMeta(meta: SyncMeta | null, fileId: string): TrackerData | null {
  if (meta?.fileId !== fileId) return null
  try {
    const { players, coop, solo } = JSON.parse(meta.fingerprint) as TrackerData
    return parseBackup(buildBackup(players, coop, solo))
  } catch {
    return null
  }
}

export function useDriveSync(onRestore: () => Promise<void>): DriveSyncController {
  const [status, setStatus] = useState<DriveSyncStatus>(GOOGLE_CLIENT_ID ? 'disconnected' : 'unconfigured')
  const [error, setError] = useState<string | null>(null)
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null)
  const [conflict, setConflict] = useState<DriveConflict | null>(null)
  const token = useRef<string | null>(null)
  const meta = useRef<SyncMeta | null>(null)
  const pendingConflict = useRef<DriveConflict | null>(null)
  const busy = useRef(false)
  // Bumped on disconnect so in-flight work can tell it has been superseded.
  const session = useRef(0)
  const queued = useRef(false)
  const debounce = useRef<ReturnType<typeof setTimeout> | null>(null)
  const syncNowRef = useRef<() => Promise<void>>(async () => {})
  const restoreRef = useRef(onRestore)
  restoreRef.current = onRestore

  const saveMeta = useCallback(async (snapshot: CloudSnapshot, startedIn: number) => {
    if (session.current !== startedIn) return
    const next: SyncMeta = {
      fileId: snapshot.fileId,
      version: snapshot.version,
      fingerprint: backupFingerprint(snapshot.backup),
      lastSyncedAt: new Date().toISOString(),
    }
    await dbSet(DB_KEYS.cloudSync, next)
    if (session.current !== startedIn) return
    meta.current = next
    setLastSyncedAt(next.lastSyncedAt)
    setError(null)
    setConflict(null)
    pendingConflict.current = null
    setStatus('connected')
  }, [])

  const enterConflict = useCallback((next: DriveConflict) => {
    pendingConflict.current = next
    setConflict(next)
    setStatus('conflict')
    setError(null)
  }, [])

  /**
   * Merge the Drive copy into local data, then upload the result if Drive lacks any of it. The merge
   * runs against local data as it is at write time, so runs logged while we waited are included.
   */
  const mergeAndUpload = useCallback(
    async (accessToken: string, remote: CloudSnapshot, base: TrackerData | null, startedIn: number, choices: MergeChoices = {}) => {
      if (!(await isSnapshotCurrent(accessToken, remote))) {
        // Another device uploaded since we read Drive: start over from its copy.
        pendingConflict.current = null
        setConflict(null)
        queued.current = true
        return
      }
      let blocked: DriveConflict | null = null
      const answered = Object.keys(choices).length > 0
      const merged = await updateLocalData(
        (local) => {
          if (session.current !== startedIn) return null
          const result = mergeData(base, local, remote.backup, choices)
          if (!result.conflicts.length && !result.tooManyPlayers) return result.merged
          blocked = { local: toBackup(local), remote, base, items: result.conflicts, canMerge: !result.tooManyPlayers }
          return null
        },
        {
          reason: 'merging with Google Drive',
          keepCopy: losesData,
          alsoKeep: answered ? [{ reason: 'merging (Google Drive copy)', data: remote.backup }] : [],
          silent: true,
        },
      )
      if (session.current !== startedIn) return
      if (blocked) return enterConflict(blocked)
      if (!merged) return
      await restoreRef.current()
      const upload = backupFingerprint(merged) !== backupFingerprint(remote.backup)
      await saveMeta(
        upload ? await updateDriveSnapshot(accessToken, remote.fileId, toBackup(merged)) : remote,
        startedIn,
      )
    },
    [enterConflict, saveMeta],
  )

  const syncNow = useCallback(async () => {
    const accessToken = token.current
    if (!accessToken) throw new Error('Connect Google Drive before syncing.')
    if (busy.current) {
      queued.current = true
      return
    }
    if (pendingConflict.current) return

    const startedIn = session.current
    busy.current = true
    setStatus('syncing')
    setError(null)
    try {
      const local = await localBackup()
      const localFingerprint = backupFingerprint(local)
      const previous = meta.current ?? (await dbGet<SyncMeta>(DB_KEYS.cloudSync)) ?? null
      meta.current = previous
      const remote = await readDriveSnapshot(accessToken)
      if (session.current !== startedIn) return

      if (!remote) {
        await saveMeta(await createDriveSnapshot(accessToken, local), startedIn)
        return
      }

      if (localFingerprint === backupFingerprint(remote.backup)) {
        await saveMeta(remote, startedIn)
        return
      }

      const base = baseFromMeta(previous, remote.fileId)
      const localEmpty = isEmptyData(local)
      const oneSideEmpty = localEmpty || isEmptyData(remote.backup)
      // An emptied copy must never delete the other one automatically: ask, and don't use the base,
      // so that merging brings everything back.
      const automatic = oneSideEmpty ? !base || isEmptyData(base) : base !== null
      if (automatic) {
        await mergeAndUpload(accessToken, remote, oneSideEmpty ? null : base, startedIn)
        return
      }
      const preview = mergeData(null, local, remote.backup)
      enterConflict({ local, remote, base: null, items: preview.conflicts, canMerge: !preview.tooManyPlayers })
    } catch (e) {
      if (session.current !== startedIn) return
      setStatus('error')
      setError((e as Error).message)
    } finally {
      busy.current = false
      if (queued.current && token.current && !pendingConflict.current) {
        queued.current = false
        window.setTimeout(() => void syncNowRef.current(), 250)
      }
    }
  }, [enterConflict, mergeAndUpload, saveMeta])

  syncNowRef.current = syncNow

  const connect = useCallback(async () => {
    if (!GOOGLE_CLIENT_ID) {
      setStatus('unconfigured')
      setError('Google Drive is not configured in this build.')
      return
    }
    setStatus('connecting')
    setError(null)
    const startedIn = session.current
    try {
      const accessToken = await requestDriveAccessToken()
      if (session.current !== startedIn) return
      token.current = accessToken
      // Reconnecting re-evaluates any earlier conflict against fresh data.
      pendingConflict.current = null
      setConflict(null)
      const savedMeta = await dbGet<SyncMeta>(DB_KEYS.cloudSync)
      meta.current = savedMeta ?? null
      await syncNowRef.current()
    } catch (e) {
      if (session.current !== startedIn) return
      setStatus('error')
      setError((e as Error).message)
    }
  }, [])

  const disconnect = useCallback(() => {
    session.current++
    token.current = null
    queued.current = false
    if (debounce.current) clearTimeout(debounce.current)
    debounce.current = null
    pendingConflict.current = null
    setConflict(null)
    setError(null)
    setStatus(GOOGLE_CLIENT_ID ? 'disconnected' : 'unconfigured')
  }, [])

  const forget = useCallback(async () => {
    disconnect()
    await dbDel(DB_KEYS.cloudSync)
    meta.current = null
    setLastSyncedAt(null)
  }, [disconnect])

  const mergeVersions = useCallback(async (choices: MergeChoices) => {
    const current = pendingConflict.current
    const accessToken = token.current
    if (!current || !accessToken) return
    const startedIn = session.current
    setStatus('syncing')
    try {
      await mergeAndUpload(accessToken, current.remote, current.base, startedIn, choices)
      if (session.current === startedIn && !pendingConflict.current) await syncNowRef.current()
    } catch (e) {
      if (session.current !== startedIn) return
      setStatus('error')
      setError((e as Error).message)
    }
  }, [mergeAndUpload])

  const useCloudVersion = useCallback(async () => {
    const current = pendingConflict.current
    if (!current) return
    const startedIn = session.current
    setStatus('syncing')
    try {
      const { players, coop, solo } = current.remote.backup
      const replaced = await updateLocalData(
        () => (session.current === startedIn ? { players, coop, solo } : null),
        { reason: 'replacing this device with Google Drive', silent: true },
      )
      if (!replaced) return
      await restoreRef.current()
      await saveMeta(current.remote, startedIn)
    } catch (e) {
      if (session.current !== startedIn) return
      setStatus('error')
      setError((e as Error).message)
    }
  }, [saveMeta])

  const useDeviceVersion = useCallback(async () => {
    const current = pendingConflict.current
    const accessToken = token.current
    if (!current || !accessToken) return
    const startedIn = session.current
    setStatus('syncing')
    try {
      // Local data is unchanged here; this only stores a copy of what Drive is about to lose.
      const kept = await updateLocalData((data) => (session.current === startedIn ? data : null), {
        reason: '',
        keepCopy: () => false,
        alsoKeep: [{ reason: 'replacing Google Drive (Drive copy)', data: current.remote.backup }],
        silent: true,
      })
      if (!kept) return
      const local = toBackup(kept)
      await saveMeta(await updateDriveSnapshot(accessToken, current.remote.fileId, local), startedIn)
      // Pick up anything logged while the upload was in flight.
      if (session.current === startedIn) await syncNowRef.current()
    } catch (e) {
      if (session.current !== startedIn) return
      setStatus('error')
      setError((e as Error).message)
    }
  }, [saveMeta])

  useEffect(() => {
    const unsubscribe = subscribeDbWrites((key) => {
      if (!SYNCED_KEYS.has(key) || !token.current || pendingConflict.current) return
      if (debounce.current) clearTimeout(debounce.current)
      debounce.current = setTimeout(() => {
        debounce.current = null
        void syncNowRef.current()
      }, 900)
    })
    return () => {
      unsubscribe()
      if (debounce.current) clearTimeout(debounce.current)
    }
  }, [])

  useEffect(() => {
    void dbGet<SyncMeta>(DB_KEYS.cloudSync).then((saved) => {
      if (saved) {
        meta.current = saved
        setLastSyncedAt(saved.lastSyncedAt)
      }
    })
  }, [])

  return {
    configured: Boolean(GOOGLE_CLIENT_ID),
    status,
    error,
    lastSyncedAt,
    conflict,
    connect,
    disconnect,
    forget,
    syncNow,
    mergeVersions,
    useCloudVersion,
    useDeviceVersion,
  }
}
