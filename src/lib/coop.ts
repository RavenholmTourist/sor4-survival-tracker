import { getCharacter } from '../characters'
import type { CoopRun, SoloRun } from '../types'

/** 0 = row player (slot A), 1 = column player (slot B). */
export type Side = 0 | 1
export type Winner = Side | 'tie'

export const pairKey = (a: string, b: string) => `${a}|${b}`
export const pairingKey = (aId: string, bId: string) => `${aId}|${bId}`
export const runPairing = (r: CoopRun) => pairingKey(r.players[0].playerId, r.players[1].playerId)
/** Identify the matrix cell a run occupies, across all pairings/players. */
export const coopCell = (r: CoopRun) => `${runPairing(r)}|${pairKey(r.players[0].char, r.players[1].char)}`
export const soloCell = (r: SoloRun) => `${r.playerId}|${r.character}|${r.blitz}|${r.star}`
export const total = (r: CoopRun) => r.players[0].score + r.players[1].score
export const winner = (r: CoopRun): Winner =>
  r.players[0].score > r.players[1].score ? 0 : r.players[1].score > r.players[0].score ? 1 : 'tie'
export const pairLabel = (a: string, b: string) => `${getCharacter(a).label} + ${getCharacter(b).label}`
export const initial = (name: string) => (name.trim()[0] ?? '?').toUpperCase()

/** Longest win streak per side, and the current one, in date order. */
export function streaks(runs: CoopRun[]) {
  const ordered = [...runs].sort((a, b) => a.loggedAt.localeCompare(b.loggedAt))
  const longest: [number, number] = [0, 0]
  let cur: { who: Winner; n: number } = { who: 'tie', n: 0 }
  for (const r of ordered) {
    const w = winner(r)
    cur = w === cur.who ? { who: w, n: cur.n + 1 } : { who: w, n: 1 }
    if (w !== 'tie') longest[w] = Math.max(longest[w], cur.n)
  }
  return { longest, current: cur }
}
