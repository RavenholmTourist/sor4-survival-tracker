import { useMemo, useState } from 'react'
import { getCharacter } from '../characters'
import { runPairing, total } from '../lib/coop'
import { formatNumber, parseTime } from '../lib/time'
import { UNKNOWN_PLAYER } from '../lib/usePlayers'
import type { RunStore } from '../lib/useRunStore'
import type { CoopRun, Player, SoloRun } from '../types'
import { CoopRunForm, coopDraftOf } from './CoopRunForm'
import { Portrait } from './Portrait'
import { SoloRunForm } from './SoloRunForm'
import { SegmentedControl } from './Stats'

type Kind = 'coop' | 'solo'
type SortKey = 'date' | 'level' | 'time' | 'score'
type Source = { kind: 'coop'; run: CoopRun } | { kind: 'solo'; run: SoloRun }

interface Side {
  player: Player
  char: string
  score: number
}

type Entry = Source & {
  sides: Side[]
  moves: string | null
  sort: Record<SortKey, number>
  dateLabel: string
  search: string
}

const PAGE = 100
const COLUMNS: { key: SortKey; label: string }[] = [
  { key: 'level', label: 'Level' },
  { key: 'time', label: 'Time' },
  { key: 'score', label: 'Score' },
]
const cap = (v: string) => (v === 'default' ? 'Default' : 'Alternate')

function toEntry(source: Source, playerOf: (id: string) => Player): Entry {
  const { kind, run } = source
  const sides: Side[] =
    kind === 'coop'
      ? run.players.map((s) => ({ player: playerOf(s.playerId), char: s.char, score: s.score }))
      : [{ player: playerOf(run.playerId), char: run.character, score: run.score }]
  const moves = kind === 'solo' ? `${cap(run.blitz)} Blitz / ${cap(run.star)} Star` : null
  const logged = new Date(run.loggedAt)
  const known = !Number.isNaN(logged.getTime())
  const dateLabel = known ? logged.toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' }) : 'Unknown date'
  return {
    ...source,
    sides,
    moves,
    dateLabel,
    sort: {
      date: known ? logged.getTime() : 0,
      level: run.level,
      time: parseTime(run.time) ?? 0,
      score: kind === 'coop' ? total(run) : run.score,
    },
    search: [
      kind === 'coop' ? 'co-op' : 'solo',
      ...sides.flatMap((s) => [s.player.name, getCharacter(s.char).label]),
      moves ?? '',
      dateLabel,
    ]
      .join(' ')
      .toLowerCase(),
  }
}

export function HistoryView({ coop, solo, players }: { coop: RunStore<CoopRun>; solo: RunStore<SoloRun>; players: Player[] }) {
  const [query, setQuery] = useState('')
  const [kind, setKind] = useState<'all' | Kind>('all')
  const [playerId, setPlayerId] = useState('')
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: 'date', desc: true })
  const [limit, setLimit] = useState(PAGE)
  const [editing, setEditing] = useState<Entry | null>(null)

  const entries = useMemo(() => {
    // Keep the real id for a missing player, so editing a run never reassigns it.
    const playerOf = (id: string) => players.find((p) => p.id === id) ?? { ...UNKNOWN_PLAYER, id }
    return [
      ...coop.runs.map((run) => toEntry({ kind: 'coop', run }, playerOf)),
      ...solo.runs.map((run) => toEntry({ kind: 'solo', run }, playerOf)),
    ]
  }, [coop.runs, solo.runs, players])

  const shown = useMemo(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean)
    return entries
      .filter(
        (e) =>
          (kind === 'all' || e.kind === kind) &&
          (!playerId || e.sides.some((s) => s.player.id === playerId)) &&
          words.every((w) => e.search.includes(w)),
      )
      .sort((a, b) => (sort.desc ? -1 : 1) * (a.sort[sort.key] - b.sort[sort.key]) || b.sort.date - a.sort.date)
  }, [entries, query, kind, playerId, sort])

  const sortHeader = (key: SortKey, label: string) => {
    const active = sort.key === key
    return (
      <th key={key} className={key === 'date' ? '' : 'num'} aria-sort={active ? (sort.desc ? 'descending' : 'ascending') : undefined}>
        <button onClick={() => setSort({ key, desc: active ? !sort.desc : true })}>
          {label}
          {active ? (sort.desc ? ' ↓' : ' ↑') : ''}
        </button>
      </th>
    )
  }

  async function saveTo<T extends { id: string }>(store: RunStore<T>, run: T) {
    await store.mutate((all) => all.map((r) => (r.id === run.id ? run : r)))
  }
  async function removeFrom<T extends { id: string }>(store: RunStore<T>, id: string) {
    await store.mutate((all) => all.filter((r) => r.id !== id))
  }

  return (
    <section className="view">
      <div className="panel">
        <h3>Run history</h3>
        <div className="history-filters">
          <input
            type="search"
            placeholder="Search player, character, game or date"
            aria-label="Search runs"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <SegmentedControl
            value={kind}
            onChange={setKind}
            options={[
              { value: 'all', label: 'All' },
              { value: 'coop', label: 'Co-op' },
              { value: 'solo', label: 'Solo' },
            ]}
          />
          <select className="player-pick" aria-label="Player" value={playerId} onChange={(e) => setPlayerId(e.target.value)}>
            <option value="">All players</option>
            {players.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </div>
        <p className="muted" role="status">
          {entries.length === 0
            ? 'No runs logged yet.'
            : `${shown.length} of ${entries.length} runs. Click a run to edit it or change its date.`}
        </p>
        {shown.length > 0 && (
          <div className="history-scroll">
            <table className="history-table">
              <thead>
                <tr>
                  {sortHeader('date', 'Date')}
                  <th>Run</th>
                  {COLUMNS.map((c) => sortHeader(c.key, c.label))}
                </tr>
              </thead>
              <tbody>
                {shown.slice(0, limit).map((e) => (
                  <tr
                    key={`${e.kind}-${e.run.id}`}
                    tabIndex={0}
                    onClick={() => setEditing(e)}
                    onKeyDown={(ev) => ev.key === 'Enter' && setEditing(e)}
                  >
                    <td>{e.dateLabel}</td>
                    <td>
                      {e.sides.map((s, i) => (
                        <div key={i} className="history-side">
                          <Portrait id={s.char} size={28} />
                          <strong style={{ color: s.player.color }}>{s.player.name}</strong>
                          <span>{getCharacter(s.char).label}</span>
                          <span className="muted">{e.moves ?? formatNumber(s.score)}</span>
                        </div>
                      ))}
                    </td>
                    <td className="num">{e.run.level}</td>
                    <td className="num">{e.run.time}</td>
                    <td className="num">{formatNumber(e.sort.score)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {shown.length > limit && (
          <button className="btn history-more" onClick={() => setLimit(limit + PAGE)}>
            Show more ({shown.length - limit} left)
          </button>
        )}
      </div>

      {editing?.kind === 'coop' && (
        <CoopRunForm
          runs={coop.runs.filter((r) => runPairing(r) === runPairing(editing.run))}
          a={editing.sides[0].player}
          b={editing.sides[1].player}
          initial={coopDraftOf(editing.run)}
          saving={coop.saving}
          onSave={(run) => saveTo(coop, run)}
          onDelete={(id) => removeFrom(coop, id)}
          onClose={() => setEditing(null)}
        />
      )}
      {editing?.kind === 'solo' && (
        <SoloRunForm
          runs={solo.runs.filter((r) => r.playerId === editing.run.playerId)}
          player={editing.sides[0].player}
          initial={editing.run}
          saving={solo.saving}
          onSave={(run) => saveTo(solo, run)}
          onDelete={(id) => removeFrom(solo, id)}
          onClose={() => setEditing(null)}
        />
      )}
    </section>
  )
}
