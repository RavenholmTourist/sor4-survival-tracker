const DB_NAME = 'sor4-survival-tracker'
const STORE = 'kv'

let dbPromise: Promise<IDBDatabase> | null = null
const writeListeners = new Set<(key: string) => void>()
let notificationMuteDepth = 0

function openDb(): Promise<IDBDatabase> {
  // One shared connection for the app's lifetime — closing it per-transaction
  // leaves later calls with a closing connection.
  dbPromise ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1)
    req.onupgradeneeded = () => req.result.createObjectStore(STORE)
    req.onsuccess = () => {
      req.result.onversionchange = () => req.result.close()
      resolve(req.result)
    }
    req.onerror = () => reject(req.error)
  })
  return dbPromise
}

async function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDb()
  return new Promise((resolve, reject) => {
    const t = db.transaction(STORE, mode)
    const req = fn(t.objectStore(STORE))
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
    t.onerror = () => reject(t.error)
  })
}

export const dbGet = <T>(key: string) => tx<T | undefined>('readonly', (s) => s.get(key))

function notifyWrite(key: string) {
  if (notificationMuteDepth > 0) return
  for (const listener of writeListeners) {
    try {
      listener(key)
    } catch {
      // Storage changes must not fail because a sync observer failed.
    }
  }
}

export async function dbSet(key: string, value: unknown): Promise<void> {
  await tx('readwrite', (s) => s.put(value, key))
  notifyWrite(key)
}

export async function dbDel(key: string): Promise<void> {
  await tx('readwrite', (s) => s.delete(key))
  notifyWrite(key)
}

export function subscribeDbWrites(listener: (key: string) => void): () => void {
  writeListeners.add(listener)
  return () => writeListeners.delete(listener)
}

export async function withoutDbWriteNotifications<T>(run: () => Promise<T>): Promise<T> {
  notificationMuteDepth++
  try {
    return await run()
  } finally {
    notificationMuteDepth--
  }
}

export const DB_KEYS = {
  coopRuns: 'runs:coop',
  soloRuns: 'runs:solo',
  players: 'players',
  portraits: 'portraits',
  cloudSync: 'cloud:sync',
} as const

// Ask the browser not to evict stored data under storage pressure.
if (typeof navigator !== 'undefined') void navigator.storage?.persist?.()
