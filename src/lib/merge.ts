import type { CoopRun, Player, SoloRun, TrackerBackup } from '../types'
import { coopCell, soloCell } from './coop'
import { MAX_PLAYERS } from './usePlayers'

export type TrackerData = Pick<TrackerBackup, 'players' | 'coop' | 'solo'>
export type MergeSide = 'local' | 'remote'
export type MergeChoices = Record<string, MergeSide>

/** One question for the user. An empty side means the record does not exist there. */
export type MergeConflict = { key: string } & (
  | { kind: 'player'; local: Player[]; remote: Player[] }
  | { kind: 'coop'; local: CoopRun[]; remote: CoopRun[] }
  | { kind: 'solo'; local: SoloRun[]; remote: SoloRun[] }
)

export interface MergeResult {
  merged: TrackerData
  /** Conflicts not answered by `choices`; `merged` provisionally holds the local side of these. */
  conflicts: MergeConflict[]
  tooManyPlayers: boolean
}

export const EMPTY_DATA: TrackerData = { players: [], coop: [], solo: [] }

export const isEmptyData = (d: TrackerData) => !d.players.length && !d.coop.length && !d.solo.length

/** Compare by value, ignoring key order. */
function same(a: unknown, b: unknown): boolean {
  const canonical = (v: unknown) =>
    JSON.stringify(v, (_, x: unknown) =>
      x && typeof x === 'object' && !Array.isArray(x)
        ? Object.fromEntries(Object.entries(x).sort(([p], [q]) => (p < q ? -1 : 1)))
        : x,
    )
  return canonical(a) === canonical(b)
}

const byId = <T extends { id: string }>(list: T[]) => new Map(list.map((x) => [x.id, x]))

/** True if replacing `from` with `to` would drop or change any existing record. */
export function losesData(from: TrackerData, to: TrackerData): boolean {
  const lost = <T extends { id: string }>(a: T[], b: T[]) => {
    const next = byId(b)
    return a.some((x) => !same(x, next.get(x.id)))
  }
  return lost(from.players, to.players) || lost(from.coop, to.coop) || lost(from.solo, to.solo)
}

interface ListConflict<T> {
  key: string
  local: T[]
  remote: T[]
}

/** Three-way merge by id: whichever side changed since `base` wins; if both did, it's a conflict. */
function mergeList<T extends { id: string }>(
  kind: string,
  base: T[],
  local: T[],
  remote: T[],
  choices: MergeChoices,
  cellOf?: (x: T) => string,
  sameResult?: (a: T, b: T) => boolean,
): { list: T[]; conflicts: ListConflict<T>[] } {
  const [b, l, r] = [byId(base), byId(local), byId(remote)]
  const out = new Map<string, T>()
  const conflicts: ListConflict<T>[] = []
  const put = (id: string, value: T | undefined) => {
    if (value) out.set(id, value)
    else out.delete(id)
  }
  const ask = (ids: string[], suffix: string) => {
    const key = `${kind}:${suffix}:${[...ids].sort().join('+')}`
    const pick = (from: Map<string, T>) => ids.flatMap((id) => from.get(id) ?? [])
    const choice = choices[key]
    if (choice) ids.forEach((id) => put(id, (choice === 'local' ? l : r).get(id)))
    else conflicts.push({ key, local: pick(l), remote: pick(r) })
  }

  for (const id of new Set([...r.keys(), ...l.keys()])) {
    const [bv, lv, rv] = [b.get(id), l.get(id), r.get(id)]
    if (same(lv, rv) || same(lv, bv)) put(id, rv)
    else if (same(rv, bv)) put(id, lv)
    else {
      put(id, lv)
      ask([id], 'id')
    }
  }

  if (cellOf) {
    const cells = new Map<string, string[]>()
    for (const x of out.values()) cells.set(cellOf(x), [...(cells.get(cellOf(x)) ?? []), x.id])
    for (const [cell, ids] of cells) {
      if (ids.length < 2) continue
      // Duplicates that already sat together on one side are not something this merge caused.
      const together = (from: Map<string, T>) =>
        ids.every((id) => {
          const x = from.get(id)
          return x !== undefined && cellOf(x) === cell
        })
      if (together(l) || together(r)) continue
      const [first, second] = ids.map((id) => out.get(id)!)
      // The same run logged on both devices: keep the Drive one (remote ids come first).
      if (ids.length === 2 && l.has(second.id) && !r.has(second.id) && sameResult?.(first, second)) out.delete(second.id)
      else ask(ids, 'cell')
    }
  }
  return { list: [...out.values()], conflicts }
}

/** Players added separately on both devices under one name are the same person: adopt the Drive id. */
function matchPlayersByName(base: TrackerData, local: TrackerData, remote: TrackerData): TrackerData {
  const norm = (p: Player) => p.name.trim().toLowerCase()
  const [baseIds, localIds, remoteIds] = [base, local, remote].map((d) => new Set(d.players.map((p) => p.id)))
  const replacement = new Map<string, Player>()
  for (const p of local.players) {
    if (remoteIds.has(p.id) || baseIds.has(p.id)) continue
    const match = remote.players.find((q) => !localIds.has(q.id) && !baseIds.has(q.id) && norm(q) === norm(p))
    if (match && ![...replacement.values()].includes(match)) replacement.set(p.id, match)
  }
  if (!replacement.size) return local
  const mapId = (id: string) => replacement.get(id)?.id ?? id
  return {
    players: local.players.map((p) => replacement.get(p.id) ?? p),
    coop: local.coop.map((run) => ({
      ...run,
      players: [
        { ...run.players[0], playerId: mapId(run.players[0].playerId) },
        { ...run.players[1], playerId: mapId(run.players[1].playerId) },
      ],
    })),
    solo: local.solo.map((run) => ({ ...run, playerId: mapId(run.playerId) })),
  }
}

/** Pass `base = null` when the two copies share no known history: nothing is then treated as deleted. */
export function mergeData(
  base: TrackerData | null,
  localIn: TrackerData,
  remote: TrackerData,
  choices: MergeChoices = {},
): MergeResult {
  const from = base ?? EMPTY_DATA
  const local = matchPlayersByName(from, localIn, remote)
  const players = mergeList('player', from.players, local.players, remote.players, choices)
  const coop = mergeList(
    'coop', from.coop, local.coop, remote.coop, choices, coopCell,
    (a, b) => a.level === b.level && a.time === b.time && same(a.players, b.players),
  )
  const solo = mergeList(
    'solo', from.solo, local.solo, remote.solo, choices, soloCell,
    (a, b) => a.level === b.level && a.time === b.time && a.score === b.score,
  )

  // A player deleted on one device may have gained runs on the other: bring them back.
  const known = byId([...from.players, ...remote.players, ...local.players])
  const have = new Set(players.list.map((p) => p.id))
  const used = [...coop.list.flatMap((r) => r.players.map((s) => s.playerId)), ...solo.list.map((r) => r.playerId)]
  for (const id of new Set(used)) {
    const p = known.get(id)
    if (p && !have.has(id)) players.list.push(p)
  }

  return {
    merged: { players: players.list, coop: coop.list, solo: solo.list },
    conflicts: [
      ...players.conflicts.map((c) => ({ kind: 'player' as const, ...c })),
      ...coop.conflicts.map((c) => ({ kind: 'coop' as const, ...c })),
      ...solo.conflicts.map((c) => ({ kind: 'solo' as const, ...c })),
    ],
    tooManyPlayers:
      players.list.length > Math.max(MAX_PLAYERS, local.players.length, remote.players.length),
  }
}
