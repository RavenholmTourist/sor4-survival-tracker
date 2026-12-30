import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { expect, test as base, type BrowserContext, type Page } from '@playwright/test'
import type { CoopRun, LegacyCoopRun, LegacySoloRun, Player, SoloRun, TrackerBackup } from '../src/types'

export { expect }

export const legacyCoop = JSON.parse(readFileSync('data/coop-runs.json', 'utf8')) as LegacyCoopRun[]
export const legacySolo = JSON.parse(readFileSync('data/solo-runs.json', 'utf8')) as LegacySoloRun[]

export const CHARACTER_IDS = Object.entries({
  sor4: ['axel', 'blaze', 'cherry', 'floyd', 'adam', 'estel', 'max', 'shiva'],
  sor1: ['axel', 'blaze', 'adam'],
  sor2: ['axel', 'blaze', 'max', 'skate'],
  sor3: ['axel', 'blaze', 'skate', 'zan', 'shiva', 'roo'],
}).flatMap(([game, names]) => names.map((name) => `${game}-${name}`))

export const players: Player[] = [
  { id: 'p1', name: 'Ann', color: '#a970ff' },
  { id: 'p2', name: 'Bob', color: '#3fa9f5' },
  { id: 'p3', name: 'Cy', color: '#8be36b' },
]
export const coop: CoopRun[] = legacyCoop.map((r) => ({
  id: r.id,
  loggedAt: r.loggedAt,
  players: [
    { playerId: 'p1', char: r.thomas, score: r.thomasScore },
    { playerId: 'p2', char: r.craig, score: r.craigScore },
  ],
  level: r.level,
  time: r.time,
}))
export const solo: SoloRun[] = legacySolo.map((r) => ({ ...r, playerId: 'p1' }))

/** SoR1 Axel + SoR1 Axel is not used by the sample data. */
export const extraRun = (id: string, char = 'sor1-axel'): CoopRun => ({
  id,
  loggedAt: '2026-12-01T10:00:00',
  players: [
    { playerId: 'p1', char, score: 5 },
    { playerId: 'p2', char: 'sor1-axel', score: 6 },
  ],
  level: 3,
  time: '00:05:00',
})

export const backup = (p: Player[], c: CoopRun[], s: SoloRun[]): TrackerBackup => ({
  app: 'sor4-survival-tracker',
  version: 2,
  exportedAt: '2026-01-01T00:00:00Z',
  players: p,
  coop: c,
  solo: s,
})

export interface Stored {
  players?: Player[]
  'runs:coop'?: CoopRun[]
  'runs:solo'?: SoloRun[]
  [key: string]: unknown
}
export const SEED = { players, 'runs:coop': coop, 'runs:solo': solo }

/** In-memory stand-in for Google sign-in and the Drive app-data folder. */
export class FakeDrive {
  file: TrackerBackup | null = null
  /** Awaited before serving file content / before storing an upload. */
  beforeRead: () => Promise<void> = async () => {}
  beforeWrite: () => Promise<void> = async () => {}

  private meta() {
    const md5Checksum = createHash('md5').update(JSON.stringify(this.file)).digest('hex')
    return { id: 'file-1', version: md5Checksum, modifiedTime: 'now', md5Checksum }
  }

  async attach(context: BrowserContext) {
    await context.route(/accounts\.google\.com/, (route) =>
      route.fulfill({
        contentType: 'text/javascript',
        body: 'window.google={accounts:{oauth2:{initTokenClient:o=>({requestAccessToken:()=>setTimeout(()=>o.callback({access_token:"t"}),0)})}}}',
      }),
    )
    await context.route(/www\.googleapis\.com/, async (route) => {
      const headers = {
        'access-control-allow-origin': '*',
        'access-control-allow-headers': '*',
        'access-control-allow-methods': '*',
      }
      const json = (body: unknown) => route.fulfill({ headers, contentType: 'application/json', body: JSON.stringify(body) })
      const request = route.request()
      if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers })
      if (request.method() === 'POST') return json(this.meta())
      if (request.method() === 'PATCH') {
        await this.beforeWrite()
        this.file = JSON.parse(request.postData()!) as TrackerBackup
        return json(this.meta())
      }
      if (request.url().includes('alt=media')) {
        const body = this.file
        await this.beforeRead()
        return json(body)
      }
      return json({ files: this.file ? [this.meta()] : [] })
    })
  }
}

/** One simulated device: its own browser storage, optionally sharing a Drive with others. */
export class Device {
  constructor(readonly page: Page) {}

  /** Read or write the app's IndexedDB store directly. */
  private idb(write: Stored | null, keys: string[]): Promise<Stored> {
    return this.page.evaluate(
      ([write, keys]) =>
        new Promise<Record<string, unknown>>((resolve, reject) => {
          const open = indexedDB.open('sor4-survival-tracker', 1)
          open.onupgradeneeded = () => open.result.createObjectStore('kv')
          open.onerror = () => reject(open.error)
          open.onsuccess = () => {
            const tx = open.result.transaction('kv', 'readwrite')
            const store = tx.objectStore('kv')
            const out: Record<string, unknown> = {}
            for (const [k, v] of Object.entries(write ?? {})) store.put(v, k)
            for (const k of keys) {
              const req = store.get(k)
              req.onsuccess = () => (out[k] = req.result)
            }
            tx.oncomplete = () => {
              open.result.close()
              resolve(out)
            }
          }
        }),
      [write, keys] as const,
    )
  }
  stored = (...keys: string[]) => this.idb(null, keys.length ? keys : Object.keys(SEED))
  store = (data: Stored) => this.idb(data, [])
  coopRuns = async () => (await this.stored())['runs:coop'] ?? []

  async open(tab: 'coop' | 'solo' | 'history' | 'settings') {
    await this.page.goto(`#${tab}`)
    await expect(this.page.locator('nav.tabs a.active')).toHaveAttribute('href', `#${tab}`)
  }
  async start(data: Stored, tab: 'coop' | 'solo' | 'history' | 'settings' = 'settings') {
    await this.page.goto('img/logo.png') // same origin, but the app isn't running yet
    await this.store(data)
    await this.open(tab)
  }

  click = (name: string | RegExp) => this.page.getByRole('button', { name, exact: typeof name === 'string' }).click()
  startConnecting = () => this.click('Connect Google Drive')
  connected = () => expect(this.page.locator('.sync-status')).toHaveText('Connected')
  async connect() {
    await this.startConnecting()
    await this.connected()
  }
  async importJson(data: unknown) {
    await this.page.locator('input[accept*=json]').setInputFiles({
      name: 'import.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(data)),
    })
  }
  async uploadPortrait(charId: string) {
    await this.page.locator('.import-map select').first().selectOption(charId)
    await this.page.locator('input[accept="image/*"]').setInputFiles('public/img/icon-192.png')
    await expect(this.page.locator(`.override-list img[src^="blob:"]`).last()).toBeVisible()
  }
  /** Log SoR3 Roo + SoR3 Roo at level 9 from the co-op tab. */
  async logCoopRun() {
    await this.click('+ Log run')
    const form = this.page.getByRole('dialog')
    await form.locator('select').nth(0).selectOption('sor3-roo')
    await form.locator('select').nth(1).selectOption('sor3-roo')
    await form.getByLabel('Level reached').fill('9')
    await form.getByLabel('Time (').fill('10:00')
    await form.getByLabel('score').nth(0).fill('111')
    await form.getByLabel('score').nth(1).fill('222')
    await this.click('Save run')
    await expect(form).toBeHidden()
  }
}

interface Fixtures {
  drive: FakeDrive
  device: Device
  newDevice: () => Promise<Device>
}

export const test = base.extend<Fixtures>({
  // eslint-disable-next-line no-empty-pattern
  drive: async ({}, provide) => provide(new FakeDrive()),
  newDevice: async ({ browser, drive, contextOptions, baseURL }, provide) => {
    const contexts: BrowserContext[] = []
    const errors: string[] = []
    await provide(async () => {
      const context = await browser.newContext({ ...contextOptions, baseURL })
      contexts.push(context)
      await drive.attach(context)
      const page = await context.newPage()
      page.on('dialog', (d) => void d.accept())
      page.on('pageerror', (e) => errors.push(e.message))
      return new Device(page)
    })
    await Promise.all(contexts.map((c) => c.close()))
    if (!test.info().annotations.some((a) => a.type === 'expects-errors')) expect(errors).toEqual([])
  },
  device: async ({ newDevice }, provide) => provide(await newDevice()),
})
