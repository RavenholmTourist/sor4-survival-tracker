import { CHARACTERS, GAMES, getCharacter } from '../characters'
import type { CoopRun, SoloRun } from '../types'
import { runPairing, streaks, total, winner, type Side } from './coop'
import { formatNumber, parseTime } from './time'

/** Everything here is worked out from the logged runs; nothing extra is stored. */

const chars = CHARACTERS.length
const sideOf = (r: CoopRun, playerId: string): Side | null =>
  r.players[0].playerId === playerId ? 0 : r.players[1].playerId === playerId ? 1 : null
const byDate = (a: { loggedAt: string }, b: { loggedAt: string }) => a.loggedAt.localeCompare(b.loggedAt)

/** Most solo runs a character can have: SoR1 characters lack the two Alternate Blitz combos. */
export const soloMax = (char: string) => (getCharacter(char).hasAltBlitz ? 4 : 2)

const countDistinct = (pairs: [string, string][]) => {
  const seen = new Map<string, Set<string>>()
  for (const [char, cell] of pairs) seen.set(char, (seen.get(char) ?? new Set()).add(cell))
  return new Map([...seen].map(([char, cells]) => [char, cells.size]))
}
/** Character -> matrix cells filled, for one side of a single pairing's runs. */
export const coopCounts = (pairRuns: CoopRun[], side: Side) =>
  countDistinct(pairRuns.map((r) => [r.players[side].char, r.players[side === 0 ? 1 : 0].char]))
/** Character -> move combos filled, for a single player's runs. */
export const soloCounts = (playerRuns: SoloRun[]) =>
  countDistinct(playerRuns.map((r) => [r.character, `${r.blitz}|${r.star}`]))

export const coopMastered = (counts: Map<string, number>) =>
  new Set([...counts].filter(([, n]) => n >= chars).map(([char]) => char))
export const soloMastered = (counts: Map<string, number>) =>
  new Set([...counts].filter(([char, n]) => n >= soloMax(char)).map(([char]) => char))

/** Run counts with a character that earn a seal on the scratch card and a frame in the matrix. */
export const SEALS = new Map([
  [5, 'bronze'],
  [10, 'silver'],
  [15, 'gold'],
])
/** Class for a character's matrix header: the highest seal passed, or the mastery frame. */
export function frameClass(count: number, max: number): string {
  if (count >= max) return 'mastered'
  const passed = [...SEALS].filter(([n]) => count >= n).pop()
  return passed ? `framed ${passed[1]}` : ''
}
/** Tooltip for the same header, e.g. "Ann: 5/21 runs". */
export const frameTitle = (name: string, count: number, max: number) =>
  count >= max ? `Mastered by ${name} (${max}/${max} runs)` : `${name}: ${count}/${max} runs`

/** The single highest and lowest run for a matrix tab. Equal levels are split by time, then score. */
export function extremes(runs: CoopRun[], mode: 'level' | 'score' | 'time'): { high?: string; low?: string } {
  const rank = (r: CoopRun) => {
    const time = parseTime(r.time) ?? 0
    if (mode === 'score') return [total(r), r.level, time]
    return mode === 'time' ? [time, r.level, total(r)] : [r.level, time, total(r)]
  }
  const sorted = runs
    .map((r) => ({ id: r.id, rank: rank(r) }))
    .sort((a, b) => a.rank[0] - b.rank[0] || a.rank[1] - b.rank[1] || a.rank[2] - b.rank[2])
  return { high: sorted.at(-1)?.id, low: sorted.length > 1 ? sorted[0].id : undefined }
}

// ---- Scratch cards ----

export function recordText(entries: { score: number; level: number; won?: boolean }[]): string | null {
  if (!entries.length) return null
  const best = `Best ${formatNumber(Math.max(...entries.map((e) => e.score)))} · Lvl ${Math.max(...entries.map((e) => e.level))}`
  if (entries[0].won === undefined) return best
  return `${best} · ${Math.round((entries.filter((e) => e.won).length / entries.length) * 100)}% wins`
}

/** One line about the two revealed characters and how the rivalry stands. */
export function rivalLine(pairRuns: CoopRun[], names: [string, string], a: string, b: string): string {
  if (!pairRuns.length) return 'Your first run together!'
  const parts: string[] = []
  const games = [getCharacter(a).game, getCharacter(b).game]
  const wanted = [...games].sort().join()
  const gamesSeen = pairRuns.some((r) => r.players.map((s) => getCharacter(s.char).game).sort().join() === wanted)
  if (a === b) parts.push('Mirror match!')
  if (!gamesSeen) parts.push(games[0] === games[1] ? `First ever all-${games[0]} run` : `First ever ${games[0]} vs ${games[1]}`)
  const { current } = streaks(pairRuns)
  if (current.who !== 'tie' && current.n > 1) parts.push(`${names[current.who]} has won the last ${current.n}`)
  else {
    const wins = ([0, 1] as Side[]).map((s) => pairRuns.filter((r) => winner(r) === s).length)
    const lead: Side = wins[1] > wins[0] ? 1 : 0
    parts.push(wins[0] === wins[1] ? `All square at ${wins[0]} wins each` : `${names[lead]} leads ${wins[lead]}-${wins[lead ? 0 : 1]}`)
  }
  return parts.join(' · ')
}

// ---- Achievements ----

export interface Achievement {
  id: string
  title: string
  detail: string
  value: number
  goal: number
}
export const unlocked = (a: Achievement) => a.value >= a.goal

/** A player's achievements across all their co-op and solo runs. */
export function achievements(playerId: string, coop: CoopRun[], solo: SoloRun[]): Achievement[] {
  const mine = coop.flatMap((r) => {
    const side = sideOf(r, playerId)
    if (side === null) return []
    const me = r.players[side]
    const them = r.players[side === 0 ? 1 : 0]
    return [{ r, side, me, them, won: winner(r) === side }]
  })
  const own = solo.filter((r) => r.playerId === playerId)
  const levels = [...mine.map((m) => m.r.level), ...own.map((r) => r.level)]
  const scores = [...mine.map((m) => m.me.score), ...own.map((r) => r.score)]
  const seconds = [...mine.map((m) => m.r.time), ...own.map((r) => r.time)].map((t) => parseTime(t) ?? 0)
  const used = new Set([...mine.map((m) => m.me.char), ...own.map((r) => r.character)])
  const max = (xs: number[]) => Math.max(0, ...xs)
  const some = (test: (m: (typeof mine)[number]) => boolean) => (mine.some(test) ? 1 : 0)

  let streak = 0
  let bestStreak = 0
  for (const m of [...mine].sort((x, y) => byDate(x.r, y.r))) {
    streak = m.won ? streak + 1 : 0
    bestStreak = Math.max(bestStreak, streak)
  }
  const pairings = new Map<string, { side: Side; runs: CoopRun[] }>()
  for (const { r, side } of mine) {
    const entry = pairings.get(runPairing(r)) ?? { side, runs: [] }
    entry.runs.push(r)
    pairings.set(runPairing(r), entry)
  }
  const mastered = new Set([
    ...soloMastered(soloCounts(own)),
    ...[...pairings.values()].flatMap(({ side, runs }) => [...coopMastered(coopCounts(runs, side))]),
  ])

  const list: [string, string, string, number, number][] = [
    ['runs-1', 'Round 1, fight!', 'Log your first run', levels.length, 1],
    ['runs-50', 'Street regular', 'Log 50 runs', levels.length, 50],
    ['runs-100', 'Centurion', 'Log 100 runs', levels.length, 100],
    ['runs-250', 'City cleaner', 'Log 250 runs', levels.length, 250],
    ['level-20', 'Going deep', 'Reach level 20', max(levels), 20],
    ['level-30', 'Survivor', 'Reach level 30', max(levels), 30],
    ['level-40', 'Untouchable', 'Reach level 40', max(levels), 40],
    ['score-100k', 'Six figures', 'Score 100,000 in one run', max(scores), 100_000],
    ['score-500k', 'High roller', 'Score 500,000 in one run', max(scores), 500_000],
    ['streak-3', 'Hat-trick', 'Win 3 co-op runs in a row', bestStreak, 3],
    ['streak-5', 'On fire', 'Win 5 co-op runs in a row', bestStreak, 5],
    ['streak-10', 'Unstoppable', 'Win 10 co-op runs in a row', bestStreak, 10],
    ['photo', 'Photo finish', 'Win a co-op run by under 1,000', some((m) => m.won && m.me.score - m.them.score < 1000), 1],
    ['blowout', 'No contest', 'Win a co-op run by 50,000 or more', some((m) => m.won && m.me.score - m.them.score >= 50_000), 1],
    ['mirror', 'Better twin', 'Win a mirror match', some((m) => m.won && m.me.char === m.them.char), 1],
    ['hour', 'Marathon', 'Last an hour in one run', some((m) => (parseTime(m.r.time) ?? 0) >= 3600) || (own.some((r) => (parseTime(r.time) ?? 0) >= 3600) ? 1 : 0), 1],
    ['day', 'All day long', 'Play for 24 hours in total', Math.floor(seconds.reduce((x, y) => x + y, 0) / 3600), 24],
    ...[...GAMES].sort().map((g): [string, string, string, number, number] => {
      const roster = CHARACTERS.filter((c) => c.game === g)
      return [`roster-${g}`, `${g} veteran`, `Play every ${g} character`, roster.filter((c) => used.has(c.id)).length, roster.length]
    }),
    ['roster', 'Full roster', `Play all ${chars} characters`, used.size, chars],
    ['master', 'Master', 'Finish every run for one character', mastered.size, 1],
  ]
  return list.map(([id, title, detail, value, goal]) => ({ id, title, detail, value, goal }))
}

// ---- Celebrations ----

export interface Cheer {
  title: string
  detail?: string
  /** Large number shown for run-count milestones. */
  big?: number
}

function milestone(count: number, total: number): Cheer[] {
  if (count === total) return [{ big: count, title: 'Challenge complete!', detail: 'Every single run is done' }]
  return count === 10 || count === 25 || (count > 0 && count % 50 === 0)
    ? [{ big: count, title: 'runs logged!', detail: `${total - count} to go` }]
    : []
}

function newlyUnlocked(who: { id: string; name: string }[], before: [CoopRun[], SoloRun[]], after: [CoopRun[], SoloRun[]]): Cheer[] {
  return who.flatMap(({ id, name }) => {
    const had = new Set(achievements(id, ...before).filter(unlocked).map((a) => a.id))
    return achievements(id, ...after)
      .filter((a) => unlocked(a) && !had.has(a.id))
      .map((a) => ({ title: `Achievement: ${a.title}`, detail: `${name} · ${a.detail}` }))
  })
}

/** What is worth celebrating about a co-op run that has just been logged. */
export function coopCheers(run: CoopRun, coop: CoopRun[], solo: SoloRun[], names: [string, string]): Cheer[] {
  const before = coop.filter((r) => runPairing(r) === runPairing(run))
  const after = [...before, run]
  const cheers = milestone(after.length, chars ** 2)
  for (const s of [0, 1] as Side[]) {
    const { char } = run.players[s]
    if (coopCounts(after, s).get(char) === chars) cheers.push({ title: `${names[s]} mastered ${getCharacter(char).label}!`, detail: `All ${chars} runs done` })
  }
  const was = streaks(before).current
  const now = streaks(after).current
  if (was.who !== 'tie' && was.n >= 3 && now.who !== 'tie' && now.who !== was.who)
    cheers.push({ title: 'Streak broken!', detail: `${names[now.who]} ends ${names[was.who]}'s run of ${was.n} wins` })
  const deepest = Math.max(...before.map((r) => r.level))
  if (before.length && run.level > deepest) cheers.push({ title: 'Deepest run yet!', detail: `Level ${run.level}, up from ${deepest}` })
  for (const { playerId, score, char } of run.players) {
    const scores = coop.flatMap((r) => r.players.filter((p) => p.playerId === playerId).map((p) => p.score))
    const name = names[playerId === run.players[0].playerId ? 0 : 1]
    if (scores.length && score > Math.max(...scores))
      cheers.push({ title: `New co-op best for ${name}!`, detail: `${formatNumber(score)} as ${getCharacter(char).label}` })
  }
  const who = run.players.map((p, i) => ({ id: p.playerId, name: names[i] }))
  return [...cheers, ...newlyUnlocked(who, [coop, solo], [[...coop, run], solo])]
}

/** What is worth celebrating about a solo run that has just been logged. */
export function soloCheers(run: SoloRun, coop: CoopRun[], solo: SoloRun[], name: string): Cheer[] {
  const before = solo.filter((r) => r.playerId === run.playerId)
  const after = [...before, run]
  const cheers = milestone(after.length, CHARACTERS.reduce((n, c) => n + soloMax(c.id), 0))
  const { label } = getCharacter(run.character)
  if (soloCounts(after).get(run.character) === soloMax(run.character))
    cheers.push({ title: `${name} mastered ${label}!`, detail: `All ${soloMax(run.character)} solo runs done` })
  const deepest = Math.max(...before.map((r) => r.level))
  if (before.length && run.level > deepest) cheers.push({ title: 'Deepest solo run yet!', detail: `Level ${run.level}, up from ${deepest}` })
  if (before.length && run.score > Math.max(...before.map((r) => r.score)))
    cheers.push({ title: 'New solo best!', detail: `${formatNumber(run.score)} as ${label}` })
  return [...cheers, ...newlyUnlocked([{ id: run.playerId, name }], [coop, solo], [coop, [...solo, run]])]
}

// ---- Pace and memories ----

const DAY = 86_400_000
const PACE_DAYS = 90

/** Finish estimate from the last 90 days of play; null without enough recent runs. */
export function paceText(runs: { loggedAt: string }[], done: number, total: number, now = new Date()): string | null {
  const dates = runs.map((r) => new Date(r.loggedAt).getTime()).filter((t) => t <= now.getTime())
  const recent = dates.filter((t) => t > now.getTime() - PACE_DAYS * DAY)
  if (done >= total || recent.length < 3) return null
  const days = Math.min(PACE_DAYS, Math.max(7, (now.getTime() - Math.min(...dates)) / DAY))
  const perDay = recent.length / days
  const finish = new Date(now.getTime() + ((total - done) / perDay) * DAY)
  return `${(perDay * 7).toFixed(1)} runs a week lately · done around ${finish.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })}`
}

/** The oldest run played on this date one, three or six months ago, or any number of years ago. */
export function onThisDay<T extends { loggedAt: string; level: number }>(runs: T[], now = new Date()): { run: T; ago: string } | null {
  const matches = runs.flatMap((run) => {
    const d = new Date(run.loggedAt)
    const months = (now.getFullYear() - d.getFullYear()) * 12 + now.getMonth() - d.getMonth()
    if (d.getDate() !== now.getDate() || months <= 0 || !([1, 3, 6].includes(months) || months % 12 === 0)) return []
    const [n, unit] = months % 12 === 0 ? [months / 12, 'year'] : [months, 'month']
    return [{ run, months, ago: `${n} ${unit}${n > 1 ? 's' : ''} ago today` }]
  })
  matches.sort((a, b) => b.months - a.months || b.run.level - a.run.level)
  return matches[0] ?? null
}
