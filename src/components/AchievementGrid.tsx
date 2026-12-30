import { achievements, unlocked } from '../lib/fun'
import { formatNumber } from '../lib/time'
import type { CoopRun, Player, SoloRun } from '../types'

export function AchievementGrid({ players, coop, solo }: { players: Player[]; coop: CoopRun[]; solo: SoloRun[] }) {
  const lists = players.map((p) => achievements(p.id, coop, solo))
  return (
    <>
      <p className="deck-note">
        {players.map((p, i) => (
          <span key={p.id}>
            {i > 0 && ' · '}
            <span style={{ color: p.color }}>{p.name}</span> {lists[i].filter(unlocked).length}/{lists[i].length}
          </span>
        ))}{' '}
        unlocked, across all co-op and solo runs.
      </p>
      <ul className="achievements">
        {lists[0].map((a, k) => (
          <li key={a.id} className={lists.some((l) => unlocked(l[k])) ? 'unlocked' : ''}>
            <strong>{a.title}</strong>
            <span className="muted">{a.detail}</span>
            {players.map((p, i) => {
              const { value, goal } = lists[i][k]
              return (
                <span key={p.id} className="achievement-player">
                  <span style={{ color: p.color }}>{p.name}</span>
                  <span>{value >= goal ? '★ Done' : goal === 1 ? 'Not yet' : `${formatNumber(value)} / ${formatNumber(goal)}`}</span>
                </span>
              )
            })}
          </li>
        ))}
      </ul>
    </>
  )
}
