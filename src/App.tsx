import { useEffect, useState } from 'react'
import { CoopView } from './components/CoopView'
import { ErrorBoundary } from './components/ErrorBoundary'
import { HistoryView } from './components/HistoryView'
import { Onboarding } from './components/Onboarding'
import { SettingsView } from './components/SettingsView'
import { SoloView } from './components/SoloView'
import { usePlayers } from './lib/usePlayers'
import { useDriveSync } from './lib/useDriveSync'
import { useRunStore } from './lib/useRunStore'
import type { CoopRun, SoloRun } from './types'

type Tab = 'coop' | 'solo' | 'history' | 'settings'
const TABS: { id: Tab; label: string }[] = [
  { id: 'coop', label: 'Co-op' },
  { id: 'solo', label: 'Solo Deep' },
  { id: 'history', label: 'History' },
  { id: 'settings', label: 'Settings' },
]

function tabFromHash(): Tab {
  const h = window.location.hash.slice(1)
  return TABS.some((t) => t.id === h) ? (h as Tab) : 'coop'
}

export default function App() {
  const playersStore = usePlayers()
  const coop = useRunStore<CoopRun>('coop')
  const solo = useRunStore<SoloRun>('solo')
  const driveSync = useDriveSync(async () => {
    await Promise.all([playersStore.reload(), coop.reload(), solo.reload()])
  })
  const [tab, setTab] = useState<Tab>(tabFromHash)
  const [onboardingDismissed, setOnboardingDismissed] = useState(false)

  const players = playersStore.players ?? []
  const loading = coop.loading || solo.loading || playersStore.players === null
  const saving = coop.saving || solo.saving
  const error = coop.error ?? solo.error ?? playersStore.error
  const showOnboarding = playersStore.players !== null && playersStore.players.length === 0 && !onboardingDismissed
  const syncLabel =
    driveSync.status === 'syncing'
      ? 'Syncing with Google Drive…'
      : driveSync.status === 'connected'
        ? 'Saved on this device + Google Drive'
        : driveSync.status === 'conflict'
          ? 'Cloud sync needs your choice in Settings'
          : driveSync.status === 'error'
            ? 'Cloud sync needs attention — saved locally'
            : saving
              ? 'Saving…'
              : loading
                ? 'Loading…'
                : 'Saved on this device'

  useEffect(() => {
    const onHash = () => setTab(tabFromHash())
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])

  return (
    <div className="app">
      <header className="hero" style={{ backgroundImage: `url(${import.meta.env.BASE_URL}img/hero.jpg)` }}>
        <div className="hero-inner">
          <img className="logo" src={`${import.meta.env.BASE_URL}img/logo.png`} alt="Streets of Rage 4" />
          <div className="hero-title">
            <h1>Survival Tracker</h1>
            <span className={`sync-pill ${driveSync.status === 'connected' ? 'cloud' : 'local'}`}>
              {syncLabel}
            </span>
          </div>
        </div>
        <nav className="tabs">
          {TABS.map((t) => (
            <a key={t.id} href={`#${t.id}`} className={tab === t.id ? 'active' : ''}>
              {t.label}
            </a>
          ))}
        </nav>
      </header>
      {error && (
        <div className="banner-error">
          {error}{' '}
          <button className="btn ghost small" onClick={() => void Promise.all([playersStore.reload(), coop.reload(), solo.reload()])}>
            Retry
          </button>
        </div>
      )}
      <main>
        <ErrorBoundary key={tab}>
          {tab === 'coop' && <CoopView store={coop} soloRuns={solo.runs} players={players} />}
          {tab === 'solo' && <SoloView store={solo} coopRuns={coop.runs} players={players} />}
          {tab === 'history' && <HistoryView coop={coop} solo={solo} players={players} />}
          {tab === 'settings' && <SettingsView playersStore={playersStore} coop={coop} solo={solo} driveSync={driveSync} />}
        </ErrorBoundary>
      </main>
      {showOnboarding && <Onboarding onSave={playersStore.saveAll} onClose={() => setOnboardingDismissed(true)} />}
    </div>
  )
}
