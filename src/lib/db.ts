const DB_NAME = 'sor4-survival-tracker'
const STORE = 'kv'

let dbPromise: Promise<IDBDatabase> | null = null
const writeListeners = new Set<(key: string) => void>()

function openDb(): Promise<IDBDatabase> {
  // One shared connection for the app's lifetime — closing it per-transaction
  // leaves later calls with a closing connection.
  dbPromise ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1)
    req.onupgradeneeded = () => req.result.createObjectStore(STORE)
    req.onsuccess = () => {
      req.result.onversionchange = () => {
        req.result.close()
        dbPromise = null
      }
      resolve(req.result)
    }
    req.onerror = () => {
      dbPromise = null // let a later call retry instead of caching the failure
      reject(req.error)
    }
  })
  return dbPromise
}

async function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDb()
  return new Promise((resolve, reject) => {
    const t = db.transaction(STORE, mode)
    const req = fn(t.objectStore(STORE))
    // Wait for the commit: a request can succeed and still be rolled back (e.g. quota).
    t.oncomplete = () => resolve(req.result)
    t.onerror = () => reject(t.error ?? req.error)
    t.onabort = () => reject(t.error ?? new Error('Storage write was aborted.'))
  })
}

export const dbGet = <T>(key: string) => tx<T | undefined>('readonly', (s) => s.get(key))

function notifyWrite(key: string) {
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

/** Read-modify-write one key in a single transaction, so concurrent updates can't overwrite each other. */
export async function dbUpdate<T>(key: string, fn: (current: T | undefined) => T): Promise<T> {
  const db = await openDb()
  const next = await new Promise<T>((resolve, reject) => {
    const t = db.transaction(STORE, 'readwrite')
    const store = t.objectStore(STORE)
    const req = store.get(key) as IDBRequest<T | undefined>
    let value: T
    let failure: unknown = null
    req.onsuccess = () => {
      try {
        value = fn(req.result)
        store.put(value, key)
      } catch (e) {
        failure = e
        t.abort()
      }
    }
    t.oncomplete = () => resolve(value)
    t.onabort = () => reject(failure ?? t.error ?? new Error('Storage write was aborted.'))
  })
  notifyWrite(key)
  return next
}

/**
 * Read several keys and write the entries `fn` returns, all in one transaction. Returning null
 * writes nothing. Write listeners are not told about keys listed in `quiet`.
 */
export async function dbTransform(
  keys: string[],
  fn: (current: Record<string, unknown>) => Record<string, unknown> | null,
  quiet: string[] = [],
): Promise<void> {
  const db = await openDb()
  const written = await new Promise<string[]>((resolve, reject) => {
    const t = db.transaction(STORE, 'readwrite')
    const store = t.objectStore(STORE)
    const current: Record<string, unknown> = {}
    let remaining = keys.length
    let changed: string[] = []
    let failure: unknown = null
    for (const key of keys) {
      const req = store.get(key)
      req.onsuccess = () => {
        current[key] = req.result
        if (--remaining > 0) return
        try {
          const entries = fn(current)
          if (!entries) return
          changed = Object.keys(entries)
          changed.forEach((k) => store.put(entries[k], k))
        } catch (e) {
          failure = e
          t.abort()
        }
      }
    }
    t.oncomplete = () => resolve(changed)
    t.onabort = () => reject(failure ?? t.error ?? new Error('Storage write was aborted.'))
  })
  written.filter((k) => !quiet.includes(k)).forEach(notifyWrite)
}

export const DB_KEYS = {
  coopRuns: 'runs:coop',
  soloRuns: 'runs:solo',
  players: 'players',
  portraits: 'portraits',
  cloudSync: 'cloud:sync',
  safetyCopies: 'safety-copies',
} as const

// Ask the browser not to evict stored data under storage pressure.
if (typeof navigator !== 'undefined') void navigator.storage?.persist?.()
