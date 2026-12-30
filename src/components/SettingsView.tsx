import { useEffect, useRef, useState } from 'react'
import { CHARACTERS } from '../characters'
import { buildBackup, downloadJson, isLegacyCoopRun, isLegacySoloRun, parseBackup } from '../lib/backup'
import { coopCell, soloCell } from '../lib/coop'
import { prepareGoogleDriveSignIn } from '../lib/googleDrive'
import { updateLocalData, useSafetyCopies, type SafetyCopy } from '../lib/localData'
import { EMPTY_DATA, type TrackerData } from '../lib/merge'
import { usePortraits } from '../lib/portraits'
import type { DriveSyncController } from '../lib/useDriveSync'
import { MAX_PLAYERS, PLAYER_COLORS, type PlayersStore } from '../lib/usePlayers'
import type { RunStore } from '../lib/useRunStore'
import type { CoopRun, LegacyCoopRun, LegacySoloRun, Player, SoloRun, TrackerBackup } from '../types'
import { CloudConflict } from './CloudConflict'
import { CharacterSelect } from './CharacterSelect'
import { Modal } from './Modal'
import { PlayerFields, type PlayerDraft } from './PlayerFields'
import { Portrait } from './Portrait'

interface Props {
  playersStore: PlayersStore
  coop: RunStore<CoopRun>
  solo: RunStore<SoloRun>
  driveSync: DriveSyncController
}

type PendingImport =
  | { kind: 'backup'; data: TrackerBackup }
  | { kind: 'legacy-bundle'; coop: LegacyCoopRun[]; solo: LegacySoloRun[] }
  | { kind: 'legacy-coop'; runs: LegacyCoopRun[] }
  | { kind: 'legacy-solo'; runs: LegacySoloRun[] }

/** Append incoming runs, skipping known ids and matrix cells that already hold a run. */
function mergeRuns<T extends { id: string }>(existing: T[], incoming: T[], cellOf: (r: T) => string): T[] {
  const ids = new Set(existing.map((r) => r.id))
  const cells = new Set(existing.map(cellOf))
  const merged = [...existing]
  for (const r of incoming) {
    if (ids.has(r.id) || cells.has(cellOf(r))) continue
    ids.add(r.id)
    cells.add(cellOf(r))
    merged.push(r)
  }
  return merged
}

const INVALID_RUNS = 'Nothing imported — this file contains runs with missing fields or unknown characters.'

function PlayerSelect({ players, value, onChange }: { players: Player[]; value: string; onChange: (id: string) => void }) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)}>
      {players.map((p) => (
        <option key={p.id} value={p.id}>
          {p.name}
        </option>
      ))}
    </select>
  )
}

export function SettingsView({ playersStore, coop, solo, driveSync }: Props) {
  const { players, save, remove } = playersStore
  const { copies, clear: clearCopies } = useSafetyCopies()
  const { overrides, setOverride, removeOverride } = usePortraits()
  const [editing, setEditing] = useState<PlayerDraft & { id?: string } | null>(null)
  const [overrideChar, setOverrideChar] = useState('')
  const [playerError, setPlayerError] = useState<string | null>(null)
  const [status, setStatus] = useState<string | null>(null)
  const [googleReady, setGoogleReady] = useState(false)
  const [googleLoadError, setGoogleLoadError] = useState<string | null>(null)
  const [pending, setPending] = useState<PendingImport | null>(null)
  const [mapA, setMapA] = useState('')
  const [mapB, setMapB] = useState('')
  const [mapSolo, setMapSolo] = useState('')
  const fileInput = useRef<HTMLInputElement>(null)
  const portraitInput = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!driveSync.configured) {
      setGoogleReady(false)
      return
    }
    let active = true
    setGoogleReady(false)
    setGoogleLoadError(null)
    void prepareGoogleDriveSignIn()
      .then(() => {
        if (active) setGoogleReady(true)
      })
      .catch((e) => {
        if (active) setGoogleLoadError((e as Error).message)
      })
    return () => {
      active = false
    }
  }, [driveSync.configured])

  const list = players ?? []
  const coopRuns = coop.runs
  const soloRuns = solo.runs

  const refsOf = (id: string) =>
    coopRuns.filter((r) => r.players.some((s) => s.playerId === id)).length +
    soloRuns.filter((r) => r.playerId === id).length

  function exportData() {
    downloadJson(buildBackup(list, coopRuns, soloRuns), `sor4-tracker-backup-${new Date().toISOString().slice(0, 10)}.json`)
  }

  async function importFile(file: File) {
    setStatus(null)
    try {
      const parsed = JSON.parse(await file.text())
      const backup = parseBackup(parsed)
      if (backup) {
        setPending({ kind: 'backup', data: backup })
      } else if (parsed && !Array.isArray(parsed) && Array.isArray(parsed.coop)) {
        // Old app's "Export JSON" shape: {coop: [...], solo: [...]}
        const legacySolo: unknown[] = Array.isArray(parsed.solo) ? parsed.solo : []
        if (!parsed.coop.every(isLegacyCoopRun) || !legacySolo.every(isLegacySoloRun)) return setStatus(INVALID_RUNS)
        setMapA(list[0]?.id ?? '')
        setMapB(list[1]?.id ?? list[0]?.id ?? '')
        setMapSolo(list[0]?.id ?? '')
        setPending({
          kind: 'legacy-bundle',
          coop: parsed.coop as LegacyCoopRun[],
          solo: legacySolo as LegacySoloRun[],
        })
      } else if (Array.isArray(parsed) && parsed.length && parsed[0]?.thomas !== undefined) {
        if (!parsed.every(isLegacyCoopRun)) return setStatus(INVALID_RUNS)
        setMapA(list[0]?.id ?? '')
        setMapB(list[1]?.id ?? list[0]?.id ?? '')
        setPending({ kind: 'legacy-coop', runs: parsed as LegacyCoopRun[] })
      } else if (Array.isArray(parsed) && parsed.length && parsed[0]?.character !== undefined) {
        if (!parsed.every(isLegacySoloRun)) return setStatus(INVALID_RUNS)
        setMapA(list[0]?.id ?? '')
        setPending({ kind: 'legacy-solo', runs: parsed as LegacySoloRun[] })
      } else if (parsed?.app === 'sor4-survival-tracker') {
        setStatus(INVALID_RUNS)
      } else {
        setStatus('Unrecognised file — expected a tracker backup or legacy runs JSON.')
      }
    } catch {
      setStatus('Could not read that file — is it valid JSON?')
    }
  }

  const reloadAll = () => Promise.all([playersStore.reload(), coop.reload(), solo.reload()])

  /** Add mapped legacy runs to the stored ones; returns a summary for the status line. */
  async function importLegacy(coopIn: LegacyCoopRun[], soloIn: LegacySoloRun[], soloPlayer: string) {
    const coopMapped: CoopRun[] = coopIn.map((r) => ({
      id: r.id,
      loggedAt: r.loggedAt,
      players: [
        { playerId: mapA, char: r.thomas, score: r.thomasScore },
        { playerId: mapB, char: r.craig, score: r.craigScore },
      ],
      level: r.level,
      time: r.time,
    }))
    const soloMapped: SoloRun[] = soloIn.map((r) => ({ ...r, playerId: soloPlayer }))
    let added = 0
    await updateLocalData(
      (cur) => {
        const next: TrackerData = {
          players: cur.players,
          coop: mergeRuns(cur.coop, coopMapped, coopCell),
          solo: mergeRuns(cur.solo, soloMapped, soloCell),
        }
        added = next.coop.length + next.solo.length - cur.coop.length - cur.solo.length
        return added ? next : null
      },
      { reason: 'importing legacy runs' },
    )
    const all = coopMapped.length + soloMapped.length
    return `Imported ${added} of ${all} legacy runs (${all - added} already logged).`
  }

  async function confirmImport() {
    if (!pending) return
    try {
      if (pending.kind === 'backup') {
        const { players: p, coop: c, solo: s } = pending.data
        await updateLocalData(() => ({ players: p, coop: c, solo: s }), { reason: 'restoring a backup file' })
        setStatus(`Restored ${p.length} players, ${c.length} co-op runs, ${s.length} solo runs.`)
      } else if (pending.kind === 'legacy-solo') {
        setStatus(await importLegacy([], pending.runs, mapA))
      } else {
        const coopIn = pending.kind === 'legacy-bundle' ? pending.coop : pending.runs
        if (coopIn.length && mapA === mapB) return setStatus('Pick two different players for the co-op mapping.')
        setStatus(await importLegacy(coopIn, pending.kind === 'legacy-bundle' ? pending.solo : [], mapSolo))
      }
      await reloadAll()
      setPending(null)
    } catch (e) {
      setPending(null) // the status line sits behind the dialog
      setStatus((e as Error).message)
    }
  }

  async function eraseAll() {
    if (
      !confirm(
        'Erase ALL players and runs stored on this device? Any Google Drive backup is kept, and Drive will be disconnected. A safety copy stays on this device so you can undo this.',
      )
    )
      return
    try {
      // Must come first: otherwise the erase would sync to Drive and wipe the backup too.
      await driveSync.forget()
      await updateLocalData(() => EMPTY_DATA, { reason: 'erasing all data', withPortraits: true })
      await Promise.all(Object.keys(overrides).map((id) => removeOverride(id)))
      await reloadAll()
      setStatus('All data on this device erased. Use Undo below to bring it back.')
    } catch (e) {
      setStatus((e as Error).message)
    }
  }

  async function restoreCopy(copy: SafetyCopy) {
    const cloudNote = driveSync.status === 'connected' ? ' Google Drive will be updated to match.' : ''
    if (!confirm(`Go back to the data from before ${copy.reason}? This replaces the current players and runs.${cloudNote}`)) return
    try {
      await updateLocalData(() => copy.data, { reason: 'undoing' })
      for (const [id, blob] of Object.entries(copy.portraits ?? {})) await setOverride(id, blob)
      await reloadAll()
      setStatus(`Restored ${copy.data.players.length} players, ${copy.data.coop.length} co-op runs, ${copy.data.solo.length} solo runs.`)
    } catch (e) {
      setStatus((e as Error).message)
    }
  }

  function closeEditor() {
    setEditing(null)
    setPlayerError(null)
  }

  async function savePlayer() {
    if (!editing?.name.trim()) return
    const dupe = list.some((p) => p.name.trim().toLowerCase() === editing.name.trim().toLowerCase() && p.id !== editing.id)
    if (dupe) return setPlayerError('Another player already has that name.')
    try {
      await save({ id: editing.id ?? crypto.randomUUID(), name: editing.name.trim(), color: editing.color })
      closeEditor()
    } catch (e) {
      setPlayerError((e as Error).message)
    }
  }

  return (
    <section className="view settings">
      <div className="panel">
        <h3>Players</h3>
        <p className="muted">Up to {MAX_PLAYERS} players. Runs are tracked per player and per co-op pairing.</p>
        <div className="player-rows">
          {list.map((p) => {
            const refs = refsOf(p.id)
            return (
              <div key={p.id} className="player-row">
                <span className="player-dot" style={{ background: p.color }} />
                <span className="grow">{p.name}</span>
                {refs > 0 && <span className="muted">{refs} run{refs === 1 ? '' : 's'}</span>}
                <button className="btn ghost small" onClick={() => setEditing({ id: p.id, name: p.name, color: p.color })}>
                  Edit
                </button>
                <button
                  className="btn danger small"
                  disabled={refs > 0}
                  title={refs > 0 ? `Used by ${refs} runs — delete them first` : 'Delete player'}
                  onClick={() => void remove(p.id)}
                >
                  Delete
                </button>
              </div>
            )
          })}
        </div>
        {list.length < MAX_PLAYERS && (
          <button className="btn" onClick={() => setEditing({ name: '', color: PLAYER_COLORS[list.length % PLAYER_COLORS.length] })}>
            + Add player
          </button>
        )}
      </div>

      <div className="panel">
        <h3>Character portraits</h3>
        <p className="muted">
          Replace a character's portrait with your own image — stored on this device. Missing images show a
          coloured letter tile automatically.
        </p>
        <div className="import-map">
          <CharacterSelect value={overrideChar} onChange={setOverrideChar} />
          <input
            ref={portraitInput}
            type="file"
            accept="image/*"
            hidden
            onChange={async (e) => {
              const f = e.target.files?.[0]
              if (f && overrideChar) await setOverride(overrideChar, f)
              e.target.value = ''
            }}
          />
          <button className="btn" disabled={!overrideChar} onClick={() => portraitInput.current?.click()}>
            Upload image
          </button>
        </div>
        {Object.keys(overrides).length > 0 && (
          <div className="override-list">
            {Object.keys(overrides).map((id) => (
              <div key={id} className="player-row">
                <Portrait id={id} size={28} />
                <span className="grow">{CHARACTERS.find((c) => c.id === id)?.label}</span>
                <button className="btn ghost small" onClick={() => void removeOverride(id)}>
                  Remove
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="panel">
        <h3>Google Drive backup</h3>
        <p className="muted">
          Connect the same Google account on each device to sync player profiles and runs. The app keeps its local
          offline copy too. Custom portrait uploads stay on this device and are not included in cloud backup.
        </p>
        <div className="cloud-sync-actions">
          <span className={`sync-status ${driveSync.status}`}>
            {driveSync.status === 'unconfigured'
              ? 'Not configured'
              : driveSync.status === 'disconnected'
                ? googleReady
                  ? 'Local only'
                  : 'Preparing Google sign-in…'
                : driveSync.status === 'connecting'
                  ? 'Connecting…'
                  : driveSync.status === 'syncing'
                    ? 'Syncing…'
                    : driveSync.status === 'connected'
                      ? 'Connected'
                      : driveSync.status === 'conflict'
                        ? 'Choose which save to keep'
                        : 'Sync needs attention'}
          </span>
          <span className="spacer" />
          {driveSync.status === 'connected' ? (
            <>
              <button className="btn ghost small" onClick={() => void driveSync.syncNow()}>
                Sync now
              </button>
              <button className="btn ghost small" onClick={driveSync.disconnect}>
                Disconnect
              </button>
            </>
          ) : (
            <button
              className="btn primary"
              disabled={!driveSync.configured || !googleReady || driveSync.status === 'connecting' || driveSync.status === 'syncing'}
              onClick={() => void driveSync.connect()}
            >
              {!googleReady && driveSync.configured
                ? 'Preparing…'
                : driveSync.status === 'error'
                  ? 'Reconnect Google Drive'
                  : 'Connect Google Drive'}
            </button>
          )}
        </div>
        {!driveSync.configured && (
          <p className="form-warning">
            This build needs a Google OAuth client ID before Drive can be connected.
          </p>
        )}
        {googleLoadError && <p className="form-error">{googleLoadError}</p>}
        {driveSync.lastSyncedAt && (
          <p className="muted">
            Last cloud save: {new Date(driveSync.lastSyncedAt).toLocaleString()}
          </p>
        )}
        {driveSync.error && <p className="form-error">{driveSync.error}</p>}
        {driveSync.conflict && (
          <CloudConflict conflict={driveSync.conflict} busy={driveSync.status === 'syncing' || driveSync.status === 'connecting'} sync={driveSync} />
        )}
      </div>

      <div className="panel">
        <h3>Backup &amp; restore</h3>
        <p className="muted">
          All data lives in this browser's storage. Export regularly — clearing browser data erases everything.
          Legacy files from the old two-player tracker can be imported too.
        </p>
        <div className="form-actions" style={{ marginTop: 0 }}>
          <button className="btn" onClick={exportData}>
            Export JSON
          </button>
          <button className="btn" onClick={() => fileInput.current?.click()}>
            Import JSON
          </button>
          <input
            ref={fileInput}
            type="file"
            accept="application/json,.json"
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0]
              if (f) void importFile(f)
              e.target.value = ''
            }}
          />
          <span className="spacer" />
          <button className="btn danger" onClick={() => void eraseAll()}>
            Erase all data
          </button>
        </div>
        {status && <p className="muted">{status}</p>}
        {copies.length > 0 && (
          <div className="safety-copies">
            <h4>Safety copies</h4>
            <p className="muted">Saved on this device automatically before your data is replaced. The newest 10 are kept.</p>
            {copies.map((c, i) => (
              <div key={c.id} className="player-row">
                <span className="grow">
                  Before {c.reason}
                  <span className="muted">
                    {' '}
                    · {new Date(c.takenAt).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })} ·{' '}
                    {c.data.coop.length} co-op, {c.data.solo.length} solo
                  </span>
                </span>
                <button className="btn ghost small" onClick={() => void restoreCopy(c)}>
                  {i === 0 ? 'Undo' : 'Restore'}
                </button>
              </div>
            ))}
            <button
              className="btn ghost small"
              onClick={() => {
                if (confirm('Delete all safety copies from this device? This cannot be undone.')) void clearCopies()
              }}
            >
              Delete safety copies
            </button>
          </div>
        )}
      </div>

      <p className="credits muted">
        Character art from the{' '}
        <a href="https://streetsofrage.fandom.com/wiki/Streets_of_Rage_Wiki" target="_blank" rel="noreferrer">
          Streets of Rage Wiki
        </a>
        . Streets of Rage © SEGA. Streets of Rage 4 © Dotemu, Lizardcube, Guard Crush Games. Fan-made, non-commercial.
      </p>

      {editing && (
        <Modal title={editing.id ? 'Edit player' : 'Add player'} onClose={closeEditor}>
          <PlayerFields
            value={editing}
            onChange={(v) => {
              setPlayerError(null)
              setEditing({ ...editing, ...v })
            }}
            autoFocus
          />
          {playerError && <p className="form-error">{playerError}</p>}
          <div className="form-actions">
            <span className="spacer" />
            <button className="btn ghost" onClick={closeEditor}>
              Cancel
            </button>
            <button className="btn primary" disabled={!editing.name.trim()} onClick={() => void savePlayer()}>
              Save player
            </button>
          </div>
        </Modal>
      )}

      {pending?.kind === 'backup' && (
        <Modal title="Restore backup" onClose={() => setPending(null)}>
          <p className="muted">
            This backup contains {pending.data.players.length} players, {pending.data.coop.length} co-op runs and{' '}
            {pending.data.solo.length} solo runs (exported{' '}
            {new Date(pending.data.exportedAt).toLocaleDateString('en-GB')}).
          </p>
          <p className="form-warning">Restoring replaces ALL current players and runs.</p>
          <div className="form-actions">
            <span className="spacer" />
            <button className="btn ghost" onClick={() => setPending(null)}>
              Cancel
            </button>
            <button className="btn danger" onClick={() => void confirmImport()}>
              Replace everything
            </button>
          </div>
        </Modal>
      )}

      {pending?.kind === 'legacy-bundle' && (
        <Modal title="Import legacy backup" onClose={() => setPending(null)}>
          <p className="muted">
            This file is from the old two-player tracker ({pending.coop.length} co-op, {pending.solo.length} solo
            runs). Map its players:
          </p>
          <div className="import-map">
            <label>
              Thomas (rows)
              <PlayerSelect players={list} value={mapA} onChange={setMapA} />
            </label>
            <label>
              Craig (columns)
              <PlayerSelect players={list} value={mapB} onChange={setMapB} />
            </label>
            <label>
              Solo runs
              <PlayerSelect players={list} value={mapSolo} onChange={setMapSolo} />
            </label>
          </div>
          <div className="form-actions">
            <span className="spacer" />
            <button className="btn ghost" onClick={() => setPending(null)}>
              Cancel
            </button>
            <button
              className="btn primary"
              disabled={!mapA || !mapSolo || (!!pending.coop.length && mapA === mapB)}
              onClick={() => void confirmImport()}
            >
              Import runs
            </button>
          </div>
        </Modal>
      )}

      {pending?.kind === 'legacy-coop' && (
        <Modal title="Import legacy co-op runs" onClose={() => setPending(null)}>
          <p className="muted">
            This file is from the old two-player tracker ({pending.runs.length} runs). Map its players:
          </p>
          <div className="import-map">
            <label>
              Thomas (rows)
              <PlayerSelect players={list} value={mapA} onChange={setMapA} />
            </label>
            <label>
              Craig (columns)
              <PlayerSelect players={list} value={mapB} onChange={setMapB} />
            </label>
          </div>
          <div className="form-actions">
            <span className="spacer" />
            <button className="btn ghost" onClick={() => setPending(null)}>
              Cancel
            </button>
            <button className="btn primary" disabled={!mapA || !mapB || mapA === mapB} onClick={() => void confirmImport()}>
              Import runs
            </button>
          </div>
        </Modal>
      )}

      {pending?.kind === 'legacy-solo' && (
        <Modal title="Import legacy solo runs" onClose={() => setPending(null)}>
          <p className="muted">
            This file is from the old two-player tracker ({pending.runs.length} runs). Assign them to:
          </p>
          <div className="import-map">
            <label>
              Player
              <PlayerSelect players={list} value={mapA} onChange={setMapA} />
            </label>
          </div>
          <div className="form-actions">
            <span className="spacer" />
            <button className="btn ghost" onClick={() => setPending(null)}>
              Cancel
            </button>
            <button className="btn primary" disabled={!mapA} onClick={() => void confirmImport()}>
              Import runs
            </button>
          </div>
        </Modal>
      )}
    </section>
  )
}
