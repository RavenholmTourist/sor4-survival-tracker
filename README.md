# SoR4 Survival Tracker

A browser app for tracking Streets of Rage 4 Survival mode completion challenges — generalised for up to 4 players and shareable with the community. Successor to the two-player tracker in `RavenholmTourist/git_game`.

- **Co-op**: a 21×21 matrix of every ordered character pairing (441 cells) for a chosen pair of players. Head-to-head win scoreboard, a randomiser that only picks unplayed pairings, scratch-card reveals, and a stats deck.
- **Solo Deep**: a 21×4 matrix of character × Blitz/Star move combos per player (78 valid). SoR1 Axel, Blaze and Adam have no Alternate Blitz, so those cells are blocked.
- **Extras**: records, special covers and 5th/10th/15th-run seals on the scratch cards, celebrations after notable runs, bronze/silver/gold and mastery frames in the matrix, its highest and lowest cells marked, achievements, a finish estimate and "on this day". All worked out from your runs.
- **History**: every run in one searchable, sortable list. Click a run to edit it, including its date.
- **Players**: 1–4 named profiles, each with a colour. Co-op matrices and stats are per ordered pairing; solo progress is per player.

## Data storage

Run and player data is stored in IndexedDB for offline use. **Settings → Google Drive backup** optionally syncs a snapshot of profiles and runs to the signed-in Google account's private app data folder. Connect the same account on each device. Local saves continue if Drive is disconnected or offline; queued changes sync when reconnected.

- If the Drive file does not exist, the current device's data initializes it. If both device and Drive have different existing data, the app asks which copy to keep rather than silently overwriting either.
- Uploaded custom portrait overrides remain local to the device; only player profiles and runs sync.
- **Settings → Backup & restore** still exports/imports all players and runs as a portable JSON file.
- Legacy JSON files from the old two-player tracker (`data/coop-runs.json`, `data/solo-runs.json` in this repo) can be imported with a player-mapping step.
- **Settings → Character portraits** lets you replace any portrait with your own image, stored on-device.

## Google Drive setup

Create a Google Cloud project, enable the Google Drive API, configure an OAuth web client with the local origins used for development (`http://localhost:5173` and `http://localhost:4173`), and add your Google account as a test user. The app requests only the `drive.appdata` scope after the user presses **Connect Google Drive**.

- For local development, put the public OAuth client ID in `.env.local` as `VITE_GOOGLE_CLIENT_ID=...`.
- For GitHub Actions builds, add a repository Actions variable named `VITE_GOOGLE_CLIENT_ID`.
- Google test-mode consent expires after 7 days. Public rollout may need OAuth verification and a verified app domain.

## Development

```bash
npm install
npm run dev      # local dev server
npm run lint
npm run build    # outputs dist/
npm run preview  # serve the build on :4173
npm test         # browser tests (needs Google Chrome installed)
```

The browser tests in `e2e/` use throwaway profiles and a fake Google Drive, so they never touch real data. The deploy only goes ahead if they pass.

Pushing to `main` deploys to GitHub Pages via `.github/workflows/deploy.yml`. Set **Settings → Pages → Source** to "GitHub Actions" once.

`scripts/import_xlsx.py` was a one-off import of the original Google Sheets exports for the legacy app. It needs `openpyxl` and produces the old `thomas`/`craig` run format.

## Credits

Character portraits come from the [Streets of Rage Wiki](https://streetsofrage.fandom.com/wiki/Streets_of_Rage_Wiki). Streets of Rage © SEGA. Streets of Rage 4 © Dotemu, Lizardcube and Guard Crush Games. This is a fan-made, non-commercial tool.
