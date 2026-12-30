import { useCallback, useEffect, useRef, useState } from 'react'
import type { CoopRun, Player, SoloRun, TrackerBackup } from '../types'
import { buildBackup } from './backup'
import { dbDel, dbGet, dbReplaceIf, dbSet, DB_KEYS, subscribeDbWrites } from './db'
import {
  createDriveSnapshot,
  GOOGLE_CLIENT_ID,
  readDriveSnapshot,
  requestDriveAccessToken,
  updateDriveSnapshot,
  type CloudSnapshot,
} from './googleDrive'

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
  useCloudVersion: () => Promise<void>
  useDeviceVersion: () => Promise<void>
}

const SYNCED_KEYS = new Set<string>([DB_KEYS.players, DB_KEYS.coopRuns, DB_KEYS.soloRuns])

function backupFingerprint(backup: TrackerBackup): string {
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

function isEmpty(backup: TrackerBackup): boolean {
  return backup.players.length === 0 && backup.coop.length === 0 && backup.solo.length === 0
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

  /**
   * Replace local data with the Drive copy. When `expectedLocal` is given and local data no longer
   * matches it (a run was logged while we waited on Drive), nothing is written and a re-sync is queued.
   */
  const applyRemote = useCallback(async (snapshot: CloudSnapshot, startedIn: number, expectedLocal?: string) => {
    const replaced = await dbReplaceIf(
      {
        [DB_KEYS.players]: snapshot.backup.players,
        [DB_KEYS.coopRuns]: snapshot.backup.coop,
        [DB_KEYS.soloRuns]: snapshot.backup.solo,
      },
      (cur) => {
        if (session.current !== startedIn) return false
        if (expectedLocal === undefined) return true
        const local = buildBackup(
          (cur[DB_KEYS.players] as Player[] | undefined) ?? [],
          (cur[DB_KEYS.coopRuns] as CoopRun[] | undefined) ?? [],
          (cur[DB_KEYS.soloRuns] as SoloRun[] | undefined) ?? [],
        )
        return backupFingerprint(local) === expectedLocal
      },
    )
    if (!replaced) {
      if (session.current === startedIn) queued.current = true
      return
    }
    await restoreRef.current()
    await saveMeta(snapshot, startedIn)
  }, [saveMeta])

  const enterConflict = useCallback((local: TrackerBackup, remote: CloudSnapshot) => {
    const next = { local, remote }
    pendingConflict.current = next
    setConflict(next)
    setStatus('conflict')
    setError(null)
  }, [])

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

      const remoteFingerprint = backupFingerprint(remote.backup)
      if (localFingerprint === remoteFingerprint) {
        await saveMeta(remote, startedIn)
        return
      }

      if (previous?.fileId === remote.fileId) {
        if (localFingerprint === previous.fingerprint) {
          await applyRemote(remote, startedIn, localFingerprint)
          return
        }
        // Never auto-upload an empty device over a non-empty cloud copy; ask instead.
        if (remoteFingerprint === previous.fingerprint && !isEmpty(local)) {
          await saveMeta(await updateDriveSnapshot(accessToken, remote.fileId, local), startedIn)
          return
        }
      } else {
        if (isEmpty(local)) {
          await applyRemote(remote, startedIn, localFingerprint)
          return
        }
        if (isEmpty(remote.backup)) {
          await saveMeta(await updateDriveSnapshot(accessToken, remote.fileId, local), startedIn)
          return
        }
      }

      enterConflict(local, remote)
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
  }, [applyRemote, enterConflict, saveMeta])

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

  const useCloudVersion = useCallback(async () => {
    const current = pendingConflict.current
    if (!current) return
    const startedIn = session.current
    setStatus('syncing')
    try {
      await applyRemote(current.remote, startedIn)
    } catch (e) {
      if (session.current !== startedIn) return
      setStatus('error')
      setError((e as Error).message)
    }
  }, [applyRemote])

  const useDeviceVersion = useCallback(async () => {
    const current = pendingConflict.current
    const accessToken = token.current
    if (!current || !accessToken) return
    const startedIn = session.current
    setStatus('syncing')
    try {
      const local = await localBackup()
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
    useCloudVersion,
    useDeviceVersion,
  }
}
