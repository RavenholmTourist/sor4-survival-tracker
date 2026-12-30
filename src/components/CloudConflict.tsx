import { useState } from 'react'
import { getCharacter } from '../characters'
import { formatNumber } from '../lib/time'
import type { MergeChoices, MergeConflict, MergeSide } from '../lib/merge'
import type { DriveConflict, DriveSyncController } from '../lib/useDriveSync'

const SIDES: { side: MergeSide; label: string }[] = [
  { side: 'local', label: 'This device' },
  { side: 'remote', label: 'Google Drive' },
]

function describe(item: MergeConflict, side: MergeSide, nameOf: (id: string) => string): string {
  if (!item[side].length) return 'not there / deleted'
  if (item.kind === 'player') return item[side].map((p) => `${p.name} (${p.color})`).join(', ')
  if (item.kind === 'coop')
    return item[side]
      .map((r) => {
        const sides = r.players.map((s) => `${nameOf(s.playerId)} as ${getCharacter(s.char).label} ${formatNumber(s.score)}`)
        return `${sides.join(' + ')} · Lvl ${r.level} · ${r.time}`
      })
      .join('; ')
  return item[side]
    .map((r) => `${nameOf(r.playerId)} as ${getCharacter(r.character).label} · Lvl ${r.level} · ${r.time} · ${formatNumber(r.score)}`)
    .join('; ')
}

const TITLES = { player: 'Player', coop: 'Co-op run', solo: 'Solo run' }

export function CloudConflict({ conflict, busy, sync }: { conflict: DriveConflict; busy: boolean; sync: DriveSyncController }) {
  const [choices, setChoices] = useState<MergeChoices>({})
  const { local, remote, items, canMerge } = conflict
  const nameOf = (id: string) => [...local.players, ...remote.backup.players].find((p) => p.id === id)?.name ?? '?'
  const unanswered = items.filter((i) => !choices[i.key]).length

  return (
    <div className="cloud-conflict">
      <strong>This device and Google Drive have different data.</strong>
      <p className="muted">
        This device has {local.coop.length} co-op and {local.solo.length} solo runs. Drive has{' '}
        {remote.backup.coop.length} co-op and {remote.backup.solo.length} solo runs.{' '}
        {canMerge
          ? 'Merging keeps the runs from both.'
          : 'They cannot be merged because together they have more than 4 players, so choose one to keep.'}{' '}
        Anything replaced is kept as a safety copy below.
      </p>
      {canMerge && items.length > 0 && (
        <>
          <p>To merge, choose which version to keep where they differ:</p>
          {items.map((item) => (
            <fieldset key={item.key} className="conflict-item" disabled={busy}>
              <legend>{TITLES[item.kind]}</legend>
              {SIDES.map(({ side, label }) => (
                <label key={side}>
                  <input
                    type="radio"
                    name={item.key}
                    checked={choices[item.key] === side}
                    onChange={() => setChoices({ ...choices, [item.key]: side })}
                  />
                  <span>
                    {label}: <span className="muted">{describe(item, side, nameOf)}</span>
                  </span>
                </label>
              ))}
            </fieldset>
          ))}
        </>
      )}
      <div className="form-actions">
        <button className="btn ghost" disabled={busy} onClick={() => void sync.useCloudVersion()}>
          Use only Google Drive
        </button>
        <button className="btn ghost" disabled={busy} onClick={() => void sync.useDeviceVersion()}>
          Use only this device
        </button>
        {canMerge && (
          <button className="btn primary" disabled={busy || unanswered > 0} onClick={() => void sync.mergeVersions(choices)}>
            {unanswered ? `Merge (${unanswered} to choose)` : 'Merge both'}
          </button>
        )}
      </div>
    </div>
  )
}
