import { backup, coop, expect, extraRun, players, SEED, solo, test } from './fixtures'

const withLevel = (level: number) => coop.map((r, i) => (i ? r : { ...r, level }))

test('uploads local edits and pulls newer Drive data', async ({ device, drive }) => {
  await device.start(SEED)
  await device.connect()
  expect(drive.file?.coop).toHaveLength(43)
  await device.open('coop')
  await device.logCoopRun()
  await expect.poll(() => drive.file?.coop.length).toBe(44)
  await expect(device.page.locator('.sync-pill')).toHaveText('Saved on this device + Google Drive')
  drive.file = backup(players, coop.slice(0, 40), solo)
  await device.open('settings')
  await device.click('Sync now')
  await expect.poll(async () => (await device.coopRuns()).length).toBe(40)
})

test('a run logged while sync waits on Drive is kept', async ({ device, drive }) => {
  await device.start(SEED)
  await device.connect()
  drive.file = backup(players, [...coop, extraRun('from-other-device')], solo)
  let release = () => {}
  const held = new Promise<void>((r) => (release = r))
  drive.beforeRead = () => held
  await device.click('Sync now')
  await device.open('coop')
  await device.logCoopRun()
  release()
  await expect.poll(() => drive.file?.coop.length).toBe(45)
  await expect.poll(async () => (await device.coopRuns()).length).toBe(45)
})

test('two devices: additions and deletions from both are combined', async ({ newDevice, drive }) => {
  const [a, b] = [await newDevice(), await newDevice()]
  await a.start(SEED)
  await a.connect()
  await b.start({ players: [] })
  await b.page.keyboard.press('Escape') // onboarding
  await b.connect()
  expect(await b.coopRuns()).toHaveLength(43)

  await b.click('Disconnect')
  await b.store({ 'runs:coop': [...coop.slice(1), extraRun('from-b')] })
  await b.page.reload()
  await a.open('coop')
  await a.logCoopRun()
  await expect.poll(() => drive.file?.coop.length).toBe(44)

  await b.connect()
  await a.open('settings')
  await a.click('Sync now')
  await expect.poll(async () => (await a.coopRuns()).some((r) => r.id === 'from-b')).toBe(true)
  const ids = (runs: { id: string }[]) => runs.map((r) => r.id).sort()
  const onA = await a.coopRuns()
  expect(onA).toHaveLength(44)
  expect(onA.some((r) => r.id === coop[0].id)).toBe(false)
  expect(ids(await b.coopRuns())).toEqual(ids(onA))
  expect(ids(drive.file!.coop)).toEqual(ids(onA))
})

test('the same run edited on both sides asks, and the losing version is recoverable', async ({ device, drive }) => {
  await device.start(SEED)
  await device.connect()
  await device.click('Disconnect')
  await device.store({ 'runs:coop': withLevel(77) })
  await device.page.reload()
  drive.file = backup(players, withLevel(88), solo)
  await device.startConnecting()
  await expect(device.page.locator('.conflict-item')).toHaveCount(1)
  await expect(device.page.getByRole('button', { name: 'Merge (1 to choose)' })).toBeDisabled()
  await device.page.getByLabel(/^Google Drive:/).check()
  await device.click('Merge both')
  await device.connected()
  expect((await device.coopRuns())[0].level).toBe(88)
  await device.click('Undo')
  await expect.poll(async () => (await device.coopRuns()).some((r) => r.level === 77)).toBe(true)
})

test.describe('first connect with data on both sides', () => {
  test('merge both', async ({ device, drive }) => {
    drive.file = backup(players, coop.slice(10), [])
    await device.start({ ...SEED, 'runs:coop': coop.slice(0, 20) })
    await device.startConnecting()
    await device.click('Merge both')
    await device.connected()
    expect(await device.coopRuns()).toHaveLength(43)
    expect(drive.file.coop).toHaveLength(43)
    expect(drive.file.solo).toHaveLength(solo.length)
  })
  test('use only Drive', async ({ device, drive }) => {
    drive.file = backup(players, coop.slice(0, 5), [])
    await device.start(SEED)
    await device.startConnecting()
    await device.click('Use only Google Drive')
    await device.connected()
    expect(await device.coopRuns()).toHaveLength(5)
    expect(drive.file.coop).toHaveLength(5)
  })
  test('use only this device keeps a copy of what Drive had', async ({ device, drive }) => {
    drive.file = backup(players, coop.slice(0, 5), [])
    await device.start(SEED)
    await device.startConnecting()
    await device.click('Use only this device')
    await device.connected()
    expect(drive.file.coop).toHaveLength(43)
    await expect(device.page.locator('.safety-copies .player-row')).toContainText('5 co-op')
  })
})

test('an upload made while the user is choosing is not overwritten', async ({ device, drive }) => {
  drive.file = backup(players, coop.slice(0, 5), [])
  await device.start(SEED)
  await device.startConnecting()
  await expect(device.page.getByRole('button', { name: 'Merge both' })).toBeEnabled()
  drive.file = backup(players, [...coop.slice(0, 5), extraRun('late')], [])
  await device.click('Merge both')
  await expect(device.page.locator('.cloud-conflict')).toContainText('Drive has 6 co-op')
  expect(drive.file.coop.some((r) => r.id === 'late')).toBe(true)
  await device.click('Merge both')
  await device.connected()
  expect(drive.file.coop).toHaveLength(44)
})

test('an emptied Drive never empties the device', async ({ device, drive }) => {
  await device.start(SEED)
  await device.connect()
  drive.file = backup([], [], [])
  await device.click('Sync now')
  await device.click('Merge both')
  await device.connected()
  expect(await device.coopRuns()).toHaveLength(43)
  expect(drive.file.coop).toHaveLength(43)
})

test.describe('erasing the device keeps the Drive backup', () => {
  test('while connected, and reconnecting restores it', async ({ device, drive }) => {
    await device.start(SEED)
    await device.connect()
    await device.click('Erase all data')
    await expect.poll(async () => (await device.coopRuns()).length).toBe(0)
    await device.page.keyboard.press('Escape') // onboarding
    await device.connect()
    expect(await device.coopRuns()).toHaveLength(43)
    expect(drive.file?.coop).toHaveLength(43)
  })
  test('during an upload', async ({ device, drive }) => {
    await device.start(SEED)
    await device.connect()
    let release = () => {}
    let started = false
    const held = new Promise<void>((r) => (release = r))
    drive.beforeWrite = () => {
      started = true
      return held
    }
    await device.open('coop')
    await device.logCoopRun()
    await expect.poll(() => started).toBe(true)
    await device.open('settings')
    await device.click('Erase all data')
    await expect.poll(async () => (await device.coopRuns()).length).toBe(0)
    release()
    await expect.poll(() => drive.file?.coop.length).toBe(44)
    await device.page.waitForTimeout(1500) // longer than the sync debounce: nothing more may happen
    expect(drive.file?.coop).toHaveLength(44)
    expect((await device.stored('cloud:sync'))['cloud:sync']).toBeUndefined()
  })
})
