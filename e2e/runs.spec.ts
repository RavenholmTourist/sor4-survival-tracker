import { CHARACTER_IDS, coop, expect, extraRun, SEED, test } from './fixtures'
import type { CoopRun, MoveVariant, SoloRun } from '../src/types'

test('scratch cards unlock in order, then the rolled run can be logged', async ({ device }) => {
  await device.start(SEED, 'coop')
  await device.click('Roll')
  const cards = device.page.locator('canvas.scratch-cover')
  await cards.nth(1).click({ force: true })
  await expect(device.page.locator('.scratch-card.revealed')).toHaveCount(0)
  await cards.nth(0).click()
  await expect(device.page.locator('.scratch-card.revealed')).toHaveCount(1)
  await expect(device.page.getByRole('button', { name: 'Log this run' })).toHaveCount(0)
  await cards.nth(1).click()
  await device.click('Log this run')
  const form = device.page.getByRole('dialog')
  await form.getByLabel('Level reached').fill('4')
  await form.getByLabel('Time (').fill('1:2')
  await form.getByLabel('score').nth(0).fill('1')
  await form.getByLabel('score').nth(1).fill('2')
  await device.click('Save run')
  await expect(form.locator('.form-error')).toContainText('Time must look like')
  await form.getByLabel('Time (').fill('1:02')
  await device.click('Save run')
  await expect(form).toBeHidden()
  const runs = await device.coopRuns()
  expect(runs).toHaveLength(44)
  expect(runs[43].time).toBe('00:01:02')
})

test('co-op cards count runs per character, and turn rainbow for the last one', async ({ device }) => {
  // Everything is played except SoR1 Axel (Ann) with SoR3 Roo or SoR3 Zan (Bob).
  const runs: CoopRun[] = CHARACTER_IDS.flatMap((a) =>
    CHARACTER_IDS.filter((b) => a !== 'sor1-axel' || !['sor3-roo', 'sor3-zan'].includes(b)).map((b) => {
      const run = extraRun(`${a}|${b}`, a)
      run.players[1].char = b
      return run
    }),
  )
  // The same players the other way round are a different pairing, so this must not count.
  const swapped = extraRun('swapped')
  swapped.players = [{ playerId: 'p2', char: 'sor3-roo', score: 1 }, { playerId: 'p1', char: 'sor1-axel', score: 2 }]
  await device.start({ ...SEED, 'runs:coop': [...runs, swapped] }, 'coop')
  const cards = device.page.locator('.scratch-card')
  const counts = device.page.locator('.scratch-count')

  await device.click('Roll')
  await expect(counts).toHaveText(['19/21 runs', '20/21 · last one!'])
  await expect(cards.nth(0)).not.toHaveClass(/rainbow/)
  await expect(cards.nth(1)).toHaveClass(/rainbow/)
  await cards.nth(0).locator('canvas').click()
  await cards.nth(1).locator('canvas').click()
  await device.click('Log this run')
  const form = device.page.getByRole('dialog')
  await form.getByLabel('Level reached').fill('4')
  await form.getByLabel('Time (').fill('1:02')
  await form.getByLabel('score').nth(0).fill('1')
  await form.getByLabel('score').nth(1).fill('2')
  await device.click('Save run')
  await expect(form).toBeHidden()

  await device.click('Roll')
  await expect(counts).toHaveText(['20/21 · last one!', '20/21 · last one!'])
  await expect(device.page.locator('.scratch-card.rainbow')).toHaveCount(2)
})

for (const { char, max } of [{ char: 'sor1-axel', max: 2 }, { char: 'sor2-axel', max: 4 }]) {
  test(`solo card counts out of ${max} for ${char}`, async ({ device }) => {
    const moves: MoveVariant[] = ['default', 'alternate']
    const runs: SoloRun[] = CHARACTER_IDS.flatMap((character) =>
      moves.flatMap((blitz) =>
        moves
          .filter(() => blitz === 'default' || !character.startsWith('sor1-'))
          .filter((star) => character !== char || blitz !== 'default' || star !== 'alternate')
          .map((star) => ({
            id: `${character}|${blitz}|${star}`, loggedAt: '2026-12-01T10:00:00', playerId: 'p1',
            character, blitz, star, level: 3, time: '00:05:00', score: 5,
          })),
      ),
    )
    await device.start({ ...SEED, 'runs:solo': runs }, 'solo')
    await device.click('Roll')
    await expect(device.page.locator('.scratch-count')).toHaveText([`${max - 1}/${max} · last one!`])
    await expect(device.page.locator('.scratch-card').nth(0)).toHaveClass(/rainbow/)
    await expect(device.page.locator('.scratch-card').nth(1)).not.toHaveClass(/rainbow/)
  })
}

for (const tab of ['coop', 'solo'] as const) {
  test(`a ${tab} roll is cleared when the selected player changes`, async ({ device }) => {
    await device.start(SEED, tab)
    await device.click('Roll')
    await expect(device.page.locator('.scratch-card')).toHaveCount(2)
    await device.page.locator('.player-pick').last().selectOption('p3')
    await expect(device.page.locator('.scratch-card')).toHaveCount(0)
  })
}

test.describe('far from UTC', () => {
  test.use({ contextOptions: { timezoneId: 'Pacific/Kiritimati' } })
  test('new runs are dated in local time', async ({ device }) => {
    await device.start(SEED, 'coop')
    await device.logCoopRun()
    const { loggedAt } = (await device.coopRuns())[43]
    const age = await device.page.evaluate((s) => Math.abs(Date.now() - new Date(s).getTime()), loggedAt)
    expect(age).toBeLessThan(60_000)
  })
})

test.describe('history', () => {
  test('lists, searches, filters and sorts every run', async ({ device }) => {
    await device.start(SEED, 'history')
    const { page } = device
    const rows = page.locator('.history-table tbody tr')
    const levels = async () => (await rows.locator('td:nth-child(3)').allTextContents()).map(Number)
    await expect(rows).toHaveCount(coop.length + SEED['runs:solo'].length)

    await page.getByRole('button', { name: 'Level' }).click()
    expect(await levels()).toEqual([...(await levels())].sort((a, b) => b - a))
    await page.getByRole('button', { name: 'Level' }).click()
    expect(await levels()).toEqual([...(await levels())].sort((a, b) => a - b))
    await expect(page.locator('th[aria-sort=ascending]')).toContainText('Level')

    await device.click('Solo')
    await expect(rows).toHaveCount(SEED['runs:solo'].length)
    await device.click('All')
    await page.getByLabel('Player').selectOption('p2')
    await expect(rows).toHaveCount(coop.length)
    await page.getByLabel('Search runs').fill('BOB sor1 adam')
    const expected = coop.filter((r) => r.players.some((s) => s.char === 'sor1-adam')).length
    expect(expected).toBeGreaterThan(0)
    await expect(rows).toHaveCount(expected)
    await page.getByLabel('Search runs').fill('nobody')
    await expect(rows).toHaveCount(0)
  })

  test('edits only the date, and leaves an untouched date exactly as stored', async ({ device }) => {
    await device.start(SEED, 'history')
    const form = device.page.getByRole('dialog')
    const row = device.page.locator('.history-table tbody tr', { hasText: '24 Jun 2026, 21:51' })
    await row.click()
    await expect(form.getByLabel('Date played')).toHaveValue('2026-06-24T21:51')
    await device.click('Save run')
    await expect(form).toBeHidden()
    expect(await device.stored()).toEqual(SEED)

    await row.click()
    await form.getByLabel('Date played').fill('')
    await device.click('Save run')
    await expect(form.locator('.form-error')).toHaveText('Enter a full date and time.')
    await form.getByLabel('Date played').fill('2026-05-01T09:30')
    await device.click('Save run')
    await expect(form).toBeHidden()
    expect(await device.stored()).toEqual({
      ...SEED,
      'runs:coop': coop.map((r, i) => (i ? r : { ...r, loggedAt: '2026-05-01T09:30:00' })),
    })
    await expect(device.page.locator('.history-table tbody tr').last()).toContainText('1 May 2026, 09:30')
  })

  test('deletes solo runs, and never reassigns a run whose player is missing', async ({ device }) => {
    const [first, ...rest] = SEED['runs:solo']
    await device.start({ ...SEED, 'runs:solo': [{ ...first, playerId: 'gone' }, ...rest] }, 'history')
    await device.click('Solo')
    const rows = device.page.locator('.history-table tbody tr')
    await rows.filter({ hasText: '?' }).click()
    await device.page.getByLabel('Level reached').fill('12')
    await device.click('Save run')
    await expect(device.page.getByRole('dialog')).toBeHidden()
    expect((await device.stored())['runs:solo']![0]).toEqual({ ...first, playerId: 'gone', level: 12 })
    await rows.filter({ hasText: '?' }).click()
    await device.click('Delete')
    await expect(rows).toHaveCount(rest.length)
  })
})

test.describe('on a phone', () => {
  test.use({ contextOptions: { viewport: { width: 360, height: 700 } } })
  test('tabs and history fit the screen width', async ({ device }) => {
    await device.start(SEED, 'history')
    await expect(device.page.locator('.history-table tbody tr').first()).toBeVisible()
    for (const selector of ['html', '.history-scroll']) {
      const overflow = await device.page.locator(selector).evaluate((el) => el.scrollWidth - el.clientWidth)
      expect(overflow, selector).toBeLessThanOrEqual(0)
    }
  })
})
