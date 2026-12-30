import { expect, test } from '@playwright/test'
import { createServer, type ViteDevServer } from 'vite'
import type * as Merge from '../src/lib/merge'
import type { CoopRun, Player } from '../src/types'

test.describe.configure({ mode: 'default' }) // share one module server

let server: ViteDevServer
let mergeData: typeof Merge.mergeData

test.beforeAll(async () => {
  // Loads the real module with Vite's import.meta.env; no port is opened.
  server = await createServer({
    configFile: false,
    appType: 'custom',
    logLevel: 'error',
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  mergeData = ((await server.ssrLoadModule('/src/lib/merge.ts')) as typeof Merge).mergeData
})
test.afterAll(() => server.close())

const players: Player[] = ['p1', 'p2', 'p3'].map((id) => ({ id, name: id, color: '#fff' }))
const chars = ['sor4-axel', 'sor4-blaze', 'sor4-max', 'sor1-axel', 'sor2-skate', 'sor3-roo']
const data = (coop: CoopRun[], p = players): Merge.TrackerData => ({ players: p, coop, solo: [] })
const cell = (r: CoopRun) => r.players.map((s) => s.playerId + s.char).join()
const contents = (runs: CoopRun[]) => new Map(runs.map((r) => [r.id, JSON.stringify(r)]))
const sorted = (d: Merge.TrackerData) => [...contents(d.coop)].sort(([a], [b]) => (a < b ? -1 : 1))

let nextId = 0
function makeRun(a: string, b: string, charA: string, charB: string, level: number): CoopRun {
  return {
    id: `r${nextId++}`,
    loggedAt: '2026-01-01T00:00:00',
    players: [
      { playerId: a, char: charA, score: 1 },
      { playerId: b, char: charB, score: 2 },
    ],
    level,
    time: '00:10:00',
  }
}

test('randomised three-way merges never lose or silently override a change', () => {
  let seed = 20261230 // fixed, so a failure is reproducible
  const rnd = (n: number) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return Math.floor((seed / 2 ** 32) * n)
  }
  const run = () => makeRun('p1', rnd(2) ? 'p2' : 'p3', chars[rnd(6)], chars[rnd(6)], 1 + rnd(1e6))
  const oncePerCell = (runs: CoopRun[]) => [...new Map(runs.map((r) => [cell(r), r])).values()]
  const edit = (runs: CoopRun[]) =>
    oncePerCell([
      ...runs.filter(() => rnd(10)).map((r) => (rnd(8) ? r : { ...r, level: 1 + rnd(1e6) })),
      ...Array.from({ length: rnd(4) }, run),
    ])

  let withConflicts = 0
  for (let round = 0; round < 5000; round++) {
    const base = data(oncePerCell(Array.from({ length: rnd(12) }, run)))
    const [local, remote] = [data(edit(base.coop)), data(edit(base.coop))]
    const result = mergeData(base, local, remote)
    const [b, l, r, m] = [base, local, remote, result.merged].map((d) => contents(d.coop))
    const asked = new Set(result.conflicts.flatMap((c) => [...c.local, ...c.remote].map((x) => x.id)))
    const problems: string[] = []
    for (const id of new Set([...b.keys(), ...l.keys(), ...r.keys()])) {
      if (asked.has(id)) continue
      const [localChanged, remoteChanged] = [l.get(id) !== b.get(id), r.get(id) !== b.get(id)]
      if (localChanged && remoteChanged && l.get(id) !== r.get(id)) problems.push(`silent conflict on ${id}`)
      if (m.get(id) !== (localChanged ? l : r).get(id)) problems.push(`wrong version of ${id}`)
    }
    expect(problems, `round ${round}`).toEqual([])
    expect(mergeData(base, base, remote).merged).toEqual(remote)

    if (result.conflicts.length) withConflicts++
    else {
      expect(sorted(mergeData(base, remote, local).merged)).toEqual(sorted(result.merged))
      // Retrying after a failed upload changes nothing.
      expect(sorted(mergeData(base, result.merged, remote).merged)).toEqual(sorted(result.merged))
    }

    const choices: Merge.MergeChoices = {}
    let pending = result.conflicts
    for (let i = 0; pending.length && i < 5; i++) {
      for (const c of pending) choices[c.key] = rnd(2) ? 'local' : 'remote'
      pending = mergeData(base, local, remote, choices).conflicts
    }
    expect(pending, `round ${round} settles`).toEqual([])
  }
  expect(withConflicts).toBeGreaterThan(100)
})

test('players created separately under the same name are matched', () => {
  const local = data([makeRun('a', 'b', chars[0], chars[1], 1)], [
    { id: 'a', name: 'Tom', color: '#1' },
    { id: 'b', name: 'Craig', color: '#2' },
  ])
  const remote = data([makeRun('d', 'c', chars[0], chars[2], 2)], [
    { id: 'c', name: 'craig ', color: '#9' },
    { id: 'd', name: 'tom', color: '#8' },
  ])
  const { merged, conflicts } = mergeData(null, local, remote)
  expect(conflicts).toEqual([])
  expect(merged.players).toEqual(remote.players)
  expect(merged.coop.map((r) => r.players.map((s) => s.playerId))).toEqual([['d', 'c'], ['d', 'c']])
})

test('a player deleted on one device returns if the other logged a run for them', () => {
  const { merged } = mergeData(data([]), data([makeRun('p1', 'p3', chars[0], chars[1], 1)]), data([], players.slice(0, 2)))
  expect(merged.players.map((p) => p.id)).toContain('p3')
})

test('merging to more than four players is refused', () => {
  const more = ['x', 'y'].map((id) => ({ id, name: id, color: '#fff' }))
  expect(mergeData(null, data([]), data([], more)).tooManyPlayers).toBe(true)
})
