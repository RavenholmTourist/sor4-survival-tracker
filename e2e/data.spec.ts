import { readFileSync } from 'node:fs'
import { backup, coop, expect, extraRun, legacyCoop, legacySolo, players, SEED, test } from './fixtures'

test('opening every tab leaves stored data unchanged', async ({ device }) => {
  await device.start(SEED, 'coop')
  await expect(device.page.locator('.progress-text')).toContainText('43 / 441')
  await device.open('solo')
  await expect(device.page.locator('.progress-text')).toContainText('/ 78')
  await device.open('history')
  await device.open('settings')
  expect(await device.stored()).toEqual(SEED)
})

test('export then restore gives identical data', async ({ device }) => {
  await device.start(SEED)
  const [download] = await Promise.all([device.page.waitForEvent('download'), device.click('Export JSON')])
  const file: unknown = JSON.parse(readFileSync(await download.path(), 'utf8'))
  await device.store({ 'runs:coop': [] })
  await device.importJson(file)
  await device.click('Replace everything')
  await expect(device.page.getByText('Restored 3 players')).toBeVisible()
  expect(await device.stored()).toEqual(SEED)
})

test('legacy import skips cells already logged by hand, and can be undone', async ({ device }) => {
  const byHand = { ...coop[0], id: 'by-hand' }
  await device.start({ players, 'runs:coop': [byHand] })
  await device.importJson(legacyCoop)
  await device.click('Import runs')
  await expect(device.page.getByText('Imported 42 of 43')).toBeVisible()
  expect(await device.coopRuns()).toHaveLength(43)
  await device.click('Undo')
  await expect.poll(async () => (await device.coopRuns()).length).toBe(1)
  await device.click('Undo') // undoing is itself undoable
  await expect.poll(async () => (await device.coopRuns()).length).toBe(43)
})

const badFiles: [string, unknown][] = [
  ['legacy co-op', legacyCoop.map((r, i) => (i ? r : { ...r, thomas: 'sor9-x' }))],
  ['legacy solo', [{ ...legacySolo[0], character: 'sor9-x' }]],
  ['legacy bundle', { coop: [{ id: 'x' }], solo: [] }],
  ['backup', backup(players, [extraRun('x', 'sor9-x')], [])],
]
for (const [name, file] of badFiles) {
  test(`rejects a ${name} file with invalid runs`, async ({ device }) => {
    await device.start(SEED)
    await device.importJson(file)
    await expect(device.page.getByText('Nothing imported')).toBeVisible()
    await expect(device.page.getByRole('dialog')).toHaveCount(0)
    expect(await device.stored()).toEqual(SEED)
  })
}

test('a bad run already in storage cannot blank the app', async ({ device }) => {
  test.info().annotations.push({ type: 'expects-errors' })
  await device.start({ ...SEED, 'runs:solo': [{ ...SEED['runs:solo'][0], character: 'sor9-x' }] }, 'solo')
  await expect(device.page.getByText('This view could not be shown')).toBeVisible()
  await device.open('settings')
  await expect(device.page.getByRole('button', { name: 'Export JSON' })).toBeVisible()
})

test('undo after erase restores runs and custom portraits', async ({ device }) => {
  await device.start(SEED)
  for (const id of ['sor4-axel', 'sor4-blaze', 'sor4-max']) await device.uploadPortrait(id)
  await expect(device.page.locator('.override-list .player-row')).toHaveCount(3)
  await device.click('Erase all data')
  await expect(device.page.locator('.override-list')).toHaveCount(0)
  await expect.poll(async () => (await device.stored('portraits')).portraits).toEqual({})
  expect(await device.coopRuns()).toHaveLength(0)
  await device.page.keyboard.press('Escape') // onboarding
  await device.click('Undo')
  await expect(device.page.locator('.override-list .player-row')).toHaveCount(3)
  expect(await device.stored()).toEqual(SEED)
})

test('safety copies are capped at 10 and can be deleted', async ({ device }) => {
  const old = Array.from({ length: 10 }, (_, i) => ({
    id: `c${i}`,
    takenAt: '2026-01-01T00:00:00Z',
    reason: 'x',
    data: { players, coop: [], solo: [] },
  }))
  await device.start({ ...SEED, 'safety-copies': old })
  await device.importJson(backup(players, [], []))
  await device.click('Replace everything')
  await expect(device.page.locator('.safety-copies .player-row').first()).toContainText('43 co-op')
  await expect(device.page.locator('.safety-copies .player-row')).toHaveCount(10)
  await device.click('Delete safety copies')
  await expect(device.page.locator('.safety-copies')).toHaveCount(0)
})

test('a duplicate player name is reported inside the dialog', async ({ device }) => {
  await device.start(SEED)
  await device.click('+ Add player')
  await device.page.getByPlaceholder('Player name').fill('ann')
  await device.click('Save player')
  await expect(device.page.getByRole('dialog').locator('.form-error')).toHaveText('Another player already has that name.')
})

test('works offline, and an update clears only its own old caches', async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL, serviceWorkers: 'allow' })
  const page = await context.newPage()
  await page.goto('img/logo.png')
  await page.evaluate(() => Promise.all([caches.open('sor4-survival-tracker-v1'), caches.open('some-other-app')]))
  await page.goto('./')
  await expect.poll(() => page.evaluate(() => caches.keys())).not.toContain('sor4-survival-tracker-v1')
  expect(await page.evaluate(() => caches.keys())).toContain('some-other-app')
  await page.reload({ waitUntil: 'networkidle' }) // now served through the worker, filling the cache
  await context.setOffline(true)
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Survival Tracker' })).toBeVisible()
  await context.close()
})
