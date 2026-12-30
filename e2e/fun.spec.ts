import { CHARACTER_IDS, expect, extraRun, players, SEED, test, type Device } from './fixtures'
import type { CoopRun } from '../src/types'

/** A run between Ann (p1) and Bob (p2); `day` orders them. */
const run = (a: string, b: string, scores: [number, number], day: number, level = 10): CoopRun => ({
  id: `${a}|${b}|${day}`,
  loggedAt: `2026-11-${String(day).padStart(2, '0')}T12:00:00`,
  players: [{ playerId: 'p1', char: a, score: scores[0] }, { playerId: 'p2', char: b, score: scores[1] }],
  level,
  time: '00:20:00',
})
const seed = (coop: CoopRun[]) => ({ players, 'runs:coop': coop, 'runs:solo': [] })
/** Every pairing except the given cells, so a roll can only pick one of those. */
const allBut = (...open: string[]): CoopRun[] =>
  CHARACTER_IDS.flatMap((a) => CHARACTER_IDS.map((b) => ({ ...extraRun(`${a}|${b}`, a), players: run(a, b, [5, 6], 1).players })))
    .filter((r) => !open.includes(r.id))

async function log(device: Device, a: string, b: string, scores: [number, number], level = 5) {
  await device.click('+ Log run')
  const form = device.page.getByRole('dialog')
  await form.locator('select').nth(0).selectOption(a)
  await form.locator('select').nth(1).selectOption(b)
  await form.getByLabel('Level reached').fill(String(level))
  await form.getByLabel('Time (').fill('10:00')
  await form.getByLabel('score').nth(0).fill(String(scores[0]))
  await form.getByLabel('score').nth(1).fill(String(scores[1]))
  await device.click('Save run')
  await expect(form).toBeHidden()
}

test('first roll shows new covers, then records and the rival line after both reveals', async ({ device }) => {
  await device.page.addInitScript(() => (Math.random = () => 0.11)) // Cherry + Max
  await device.start(seed([]), 'coop')
  await device.click('Roll')
  const cards = device.page.locator('.scratch-card')
  const records = device.page.locator('.scratch-record')
  await expect(device.page.locator('.scratch-card.new')).toHaveCount(2)
  await expect(records).toHaveText(['', ''])
  await cards.nth(0).locator('canvas').click()
  await expect(records).toHaveText(['First time ever!', ''])
  await expect(device.page.locator('.rival-line')).toHaveCount(0)
  await cards.nth(1).locator('canvas').click()
  await expect(device.page.locator('.rival-line')).toHaveText('Your first run together!')
})

test('new cover needs an unused character; records only count the selected pairing', async ({ device }) => {
  // The only open cells are in Ann's Axel row, which she has only used with Cy.
  const coop = allBut(...CHARACTER_IDS.map((b) => `sor1-axel|${b}`))
  const withCy = extraRun('cy')
  withCy.players[1].playerId = 'p3'
  await device.start(seed(coop), 'coop')
  await device.click('Roll')
  await expect(device.page.locator('.scratch-card').first()).toHaveClass(/\bnew\b|mirror/)
  await device.start(seed([...coop, withCy]), 'settings')
  await device.page.reload()
  await device.open('coop')
  await device.click('Roll')
  const cards = device.page.locator('.scratch-card')
  await expect(cards.first()).not.toHaveClass(/\bnew\b/)
  await cards.nth(0).locator('canvas').click()
  await expect(device.page.locator('.scratch-record').first()).toHaveText('First time in this pairing')
  await cards.nth(1).locator('canvas').click()
  await expect(device.page.locator('.scratch-record').last()).toHaveText('Best 6 · Lvl 3 · 100% wins')
  await expect(device.page.locator('.rival-line')).toContainText('Bob has won the last 420')
})

test('a mirror match gets its own cover on both cards', async ({ device }) => {
  const open = ['sor4-max|sor4-max', 'sor4-max|sor4-axel', 'sor4-axel|sor4-max']
  await device.page.addInitScript(() => (Math.random = () => 0.99)) // last open cell in matrix order
  await device.start(seed(allBut(...open)), 'coop')
  await device.click('Roll')
  await expect(device.page.locator('.scratch-card.mirror')).toHaveCount(2)
  for (const i of [0, 1]) await device.page.locator('.scratch-card canvas').nth(i).click()
  await expect(device.page.locator('.rival-line')).toContainText('Mirror match!')
})

test('celebrates records, a broken streak and a milestone, but not an ordinary run or an edit', async ({ device }) => {
  const chars = CHARACTER_IDS.slice(0, 8)
  const coop = chars.map((b, i) => run('sor4-axel', b, i < 5 ? [900, 100] : [100, 900], i + 1))
  await device.start(seed(coop), 'coop')
  const cheer = device.page.locator('.cheer')

  await log(device, 'sor4-blaze', 'sor4-axel', [50, 60])
  await expect(cheer).toHaveCount(0)

  await log(device, 'sor4-blaze', 'sor4-blaze', [5000, 60], 12)
  await expect(cheer).toContainText('10runs logged!431 to go')
  await expect(cheer).toContainText("Ann ends Bob's run of 4 wins")
  await expect(cheer).toContainText('Level 12, up from 10')
  await expect(cheer).toContainText('New co-op best for Ann!5,000 as SoR4 Blaze')
  await expect(cheer).not.toContainText('best for Bob')
  await device.click('Dismiss celebration')
  await expect(cheer).toHaveCount(0)

  await device.page.locator('.matrix .cell.played button').first().click()
  await device.page.getByLabel('Level reached').fill('39')
  await device.click('Save run')
  await expect(device.page.getByRole('dialog')).toBeHidden()
  await expect(cheer).toHaveCount(0)
})

test('finishing the matrix masters characters and completes the challenge', async ({ device }) => {
  await device.start(seed(allBut('sor3-roo|sor4-axel')), 'coop')
  const mastered = device.page.locator('.matrix th.mastered')
  await expect(mastered).toHaveCount(40)
  await log(device, 'sor3-roo', 'sor4-axel', [1, 2])
  await expect(device.page.locator('.cheer')).toContainText('441Challenge complete!')
  await expect(device.page.locator('.cheer')).toContainText('Ann mastered SoR3 Roo!')
  await expect(device.page.locator('.cheer')).toContainText('Bob mastered SoR4 Axel!')
  await expect(mastered).toHaveCount(42)
})

test('solo: mastering a character is celebrated and framed', async ({ device }) => {
  const first = { ...SEED['runs:solo'][0], character: 'sor1-axel', blitz: 'default' as const, star: 'default' as const }
  await device.start({ players, 'runs:coop': [], 'runs:solo': [first] }, 'solo')
  await device.page.locator('.matrix tr', { has: device.page.locator('[title^="SoR1 Axel"]') }).locator('.cell.open button').click()
  await device.page.getByLabel('Level reached').fill('40')
  await device.page.getByLabel('Time (').fill('1:00:00')
  await device.page.getByLabel('Total score').fill('600000')
  await device.click('Save run')
  const cheer = device.page.locator('.cheer')
  await expect(cheer).toContainText('Ann mastered SoR1 Axel!All 2 solo runs done')
  await expect(cheer).toContainText('New solo best!600,000')
  await expect(device.page.locator('.matrix th.mastered')).toHaveCount(1)
  await device.page.getByRole('tab', { name: 'Achievements' }).click()
  await expect(device.page.locator('.achievements li', { hasText: 'Untouchable' })).toContainText('★ Done')
  await expect(device.page.locator('.achievements li', { hasText: 'Hat-trick' })).toContainText('0 / 3')
})

test('shows a finish estimate and a run from this day, without storing anything', async ({ device }) => {
  await device.page.clock.setFixedTime(new Date('2026-12-01T18:00:00'))
  const coop = Array.from({ length: 9 }, (_, i) => run('sor4-axel', CHARACTER_IDS[i], [9, 8], i + 1, 10 + i))
  const data = seed(coop)
  await device.start(data, 'coop')
  await expect(device.page.locator('.stat-sub').first()).toHaveText('2.1 runs a week lately · done around November 2030')
  const memory = device.page.locator('.on-this-day')
  await expect(memory).toContainText('1 month ago today')
  await expect(memory).toContainText('reached level 10')
  await memory.click()
  await expect(device.page.getByLabel('Level reached')).toHaveValue('10')
  expect(await device.stored()).toEqual(data)
})

for (const [nth, metal] of [[5, 'bronze'], [10, 'silver'], [15, 'gold']] as const) {
  test(`the ${nth}th run with a character gets a ${metal} seal`, async ({ device }) => {
    // Only the end of Ann's Axel row is open; she has used him nth - 1 times.
    const open = CHARACTER_IDS.slice(nth - 1).map((b) => `sor4-axel|${b}`)
    await device.start(seed(allBut(...open)), 'coop')
    await device.click('Roll')
    const cards = device.page.locator('.scratch-card')
    await expect(device.page.locator('.scratch-seal')).toHaveCount(1) // Bob's card is his last run, not a seal
    await expect(cards.nth(0)).toHaveClass(new RegExp(metal))
    await expect(cards.nth(1)).toHaveClass(/rainbow/)
    await cards.nth(0).locator('canvas').click({ position: { x: 34, y: 34 } }) // the seal must not block scratching
    await expect(cards.nth(0)).toHaveClass(/revealed/)
    await expect(device.page.locator('.scratch-count').first()).toHaveText(`${nth - 1}/21 · ${nth}th time!`)
  })
}

test('no seal either side of the 5th run', async ({ device }) => {
  for (const nth of [4, 6]) {
    await device.start(seed(allBut(...CHARACTER_IDS.slice(nth - 1).map((b) => `sor4-axel|${b}`))), 'settings')
    await device.page.reload()
    await device.open('coop')
    await device.click('Roll')
    await expect(device.page.locator('.scratch-count').first()).toHaveText(`${nth - 1}/21 runs`)
    await expect(device.page.locator('.scratch-seal')).toHaveCount(0)
  }
})

test('matrix headers are framed at 5, 10 and 15 runs, and mastered at 21', async ({ device }) => {
  const rows: [string, number, RegExp][] = [
    ['sor4-axel', 4, /^row-head\s*$/],
    ['sor4-blaze', 5, /framed bronze/],
    ['sor4-cherry', 9, /framed bronze/],
    ['sor4-floyd', 10, /framed silver/],
    ['sor4-adam', 14, /framed silver/],
    ['sor4-estel', 15, /framed gold/],
    ['sor4-max', 20, /framed gold/],
    ['sor4-shiva', 21, /mastered/],
  ]
  await device.start(seed(rows.flatMap(([a, n]) => CHARACTER_IDS.slice(0, n).map((b) => run(a, b, [2, 1], 1)))), 'coop')
  const heads = device.page.locator('.matrix tbody th')
  for (const [i, [, n, cls]] of rows.entries()) {
    await expect(heads.nth(i)).toHaveClass(cls)
    await expect(heads.nth(i)).toHaveAttribute('title', new RegExp(`${n}/21 runs`))
  }
  // Bob's columns are counted separately: SoR4 Axel met all 8 of Ann's characters.
  await expect(device.page.locator('.matrix thead th').nth(1)).toHaveClass(/framed bronze/)
  await expect(device.page.locator('.matrix thead th').nth(1)).toHaveAttribute('title', 'Bob: 8/21 runs')
})

test('the highest and lowest cells follow the selected matrix tab', async ({ device }) => {
  const cell = (b: string, level: number, score: number, time: string): CoopRun =>
    ({ ...run('sor4-axel', b, [score, 0], 1, level), time })
  const runs = [
    cell('sor4-axel', 30, 5000, '00:20:00'),
    cell('sor4-blaze', 30, 4000, '00:25:00'), // same level, but lasted longer
    cell('sor4-cherry', 5, 9000, '00:12:00'),
    cell('sor4-floyd', 5, 3000, '00:10:00'), // same level, but shorter
    cell('sor4-adam', 9, 1000, '01:10:00'),
    cell('sor4-estel', 9, 2000, '00:04:00'),
  ]
  const { page } = device
  const marked = async (high: string, low: string) => {
    await expect(page.locator('.cell.highest')).toHaveCount(1)
    await expect(page.locator('.cell.lowest')).toHaveCount(1)
    await expect(page.locator('.cell.highest button')).toHaveAttribute('title', new RegExp(`^${high}\n`))
    await expect(page.locator('.cell.lowest button')).toHaveAttribute('title', new RegExp(`^${low}\n`))
  }
  await device.start(seed(runs), 'coop')
  await marked('Highest level\nSoR4 Axel \\+ SoR4 Blaze', 'Lowest level\nSoR4 Axel \\+ SoR4 Floyd')
  await device.click('Total score')
  await marked('Highest total score\nSoR4 Axel \\+ SoR4 Cherry', 'Lowest total score\nSoR4 Axel \\+ SoR4 Adam')
  await device.click('Time')
  await marked('Longest run\nSoR4 Axel \\+ SoR4 Adam', 'Shortest run\nSoR4 Axel \\+ SoR4 Estel')
  const look = () =>
    page.locator('.cell.highest button').evaluate((el) => getComputedStyle(el).backgroundPosition)
  const before = await look()
  await expect.poll(look).not.toBe(before) // the rainbow really moves
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const still = await look()
  await page.waitForTimeout(200)
  expect(await look()).toBe(still)
  await page.locator('.cell.lowest button').click()
  await expect(page.getByLabel('Level reached')).toHaveValue('9')
})

test('a single run is only marked as the highest', async ({ device }) => {
  await device.start(seed([run('sor4-axel', 'sor4-axel', [2, 1], 1)]), 'coop')
  await expect(device.page.locator('.cell.highest')).toHaveCount(1)
  await expect(device.page.locator('.cell.lowest')).toHaveCount(0)
})
