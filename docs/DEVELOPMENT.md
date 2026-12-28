# Development

How to run, build and release Penny Pincher. The user guide is inside the app (press **?**); its pages
are `src/lib/guidePages.ts`.

## Running from source

Requires Node.js 18 or newer.

1. Install dependencies (once, and again after pulling changes that touch `package.json`):

   ```bash
   npm install
   ```

2. Start the app:

   ```bash
   npm start
   ```

3. Open <http://localhost:5190/>.

`npm start` builds the UI into `dist/` the first time it runs (and again whenever the sources are
newer than the build), then serves the UI and the data API from one Node process. It reads the port
from `PORT` (default `5190`) and only listens on localhost.

```bash
PORT=6000 npm start
```

### Desktop app

The desktop app (`src-tauri/`, built with [Tauri](https://tauri.app)) is the same UI with no Node,
git or terminal needed.

- `npm run app`: run it in development (needs Rust).
- `npm run app:build`: build it for this computer. `APPLE_SIGNING_IDENTITY="Penny Pincher Self-Signed"`
  signs it with the certificate; without it, the app is ad-hoc signed.

To install a build on this Mac without a release (quit the app first):

```bash
sh voice/bundle.sh
APPLE_SIGNING_IDENTITY="Penny Pincher Self-Signed" npx tauri build --bundles app --config '{"bundle":{"createUpdaterArtifacts":false}}'
ditto "src-tauri/target/release/bundle/macos/Penny Pincher.app" "/Applications/Penny Pincher.app"
```

### Releasing

1. From `main` with a clean tree, run `scripts/release.sh 1.2.3 [notes.md]`. It runs `npm run check`, bumps the
   version (`package.json`, `package-lock.json`, `src-tauri/Cargo.toml`), tags, pushes, and creates the **draft**
   GitHub Release. With a notes file, the draft carries those notes.
2. `.github/workflows/release.yml` builds the Mac and Windows apps, checks the Mac signature and the
   update signatures, and attaches everything to that draft.
3. When the jobs pass, publish it: `gh release edit v1.2.3 --draft=false`. Installed copies see only
   published releases.

To rebuild an existing tag, run the workflow from the Actions tab with that tag.

Two kinds of signing are involved:

- **Updates** are signed with `~/.tauri/penny-pincher.key` (no password), stored in the
  `TAURI_SIGNING_PRIVATE_KEY` repository secret. The app installs only updates signed with that key, and
  the updater needs the repository's releases to be public.
- **The Mac app** is signed with a self-signed certificate made by `scripts/macos-signing-cert.sh`. It
  doesn't satisfy Gatekeeper, but it gives the app a fixed identity, so macOS keeps the user's approvals
  across updates. The script puts the certificate in `~/.penny-pincher-signing/` (back it up: a new
  certificate makes every Mac ask again once) and prints the three `MACOS_*` secrets.

## Data folder

`npm start` and `npm run dev` keep data in `data/` inside the project; the desktop app uses its own
folder. `PENNY_DATA_DIR=/some/path npm start` uses another folder for one run (and keeps
`.penny-local.json` in it). Use that for experiments: `data/` holds real budgets. With
`PENNY_DATA_DIR` the server listens on port 5191 by default and refuses 5190 (`serverPort` in
`server/api.mjs`), and the app shows a "Test data" banner. Port 5190 is the real app's: a browser tab
left open there would otherwise write into the test folder without any sign of it. The guide page
*Where your data lives* describes the files. Older layouts (`budgets/<id>/state.json`, or
`state.json` at the top) are read as they are; the first save moves the old file into
`backups/state-before-sharing.json`. Without a server (for example `dist/` served as static files),
the app falls back to IndexedDB.

## Development

```bash
npm run dev        # Vite dev server with hot reload (same API, same data/ folder), port 5190
```

```bash
npm run check      # typecheck + unit tests
```

Code map:

- `server/`: the Node server (`index.mjs`) and the file API it shares with the Vite dev server (`api.mjs`)
- `src/lib/`: pure logic (CSV parsing, formats, dedupe, vendor normalization, rules, budgets, colors), unit tested in `tests/`
- `src/store.ts`, `src/actions.ts`, `src/derived.ts`: state, undoable actions, derived data
- `src/fx.ts`, `src/drag.ts`: throwing, aim assist, card flights, dragging
- `src/lib/crumple.ts`, `src/lib/receiptTexture.ts`, `src/paper.ts`: the receipt drawn on a canvas,
  folded by a mesh into a crumpled ball; one canvas layer for everything dragged or thrown
- `src/pile.ts`: the paper-ball pile in each bin (gravity, stacking, sloped walls, a carried bin's
  inertia), in fixed steps; `src/spill.ts`: balls that fly out of a moving bin and come back
- `src/ballSound.ts`, `paperHit` in `src/lib/sound.ts`: every paper-ball collision sound goes through `paperHit`
- `src/scene/`: the 3D bins (three.js). `view.ts` holds the bin sizes and the camera, `models.ts`
  builds the totes, the can, the closet and the balls, `renderer.ts` draws every bin on one canvas behind the board.
  The closet in the wall (`BinCloset` in `Room.tsx`) is drawn front-on with `aimFlat`; a tote taken out of it
  is `CarriedTote.tsx`
- `src/amazon/`, `src/lib/amazon.ts`: naming Amazon receipts (desktop app only). `window.ts` drives a second window that
  shows Amazon's site, `reader.js` runs inside that page and only reads, and `lib/amazon.ts` matches charges to receipts.
  `lib/amazonAccounts.ts` lists the named accounts (`amazon` in this computer's `config.json`); each has its own webview
  profile, except `default`, which shares the main window's storage: never clear that one whole, only Amazon's cookies.
  The Amazon window has no Tauri capability, so Amazon's pages can't call the app's commands. Keep it that way, and never
  pass budget data into that window.
- `src/components/`: the UI
- `src/lib/guide.ts`, `src/lib/guidePages.ts`, `src/components/guide/`: the in-app guide. A guide link
  outlines every element with a matching `data-help-target`; `tests/guide.test.ts` checks the links.

## Statement formats in code

Besides mapping a new format in the app, you can append an entry to `src/lib/formats.ts`:

```ts
{
  id: 'builtin-my-bank',
  name: 'My Bank',
  builtin: true,
  account: 'My Bank',
  match: ['Date', 'Payee', 'Withdrawal', 'Deposit'], // headers that identify the file
  columns: { date: 'Date', description: 'Payee', debit: 'Withdrawal', credit: 'Deposit' },
  sign: 'spend-positive',
  dateFormat: 'auto',
}
```

Related: [docs/sync-server.md](sync-server.md) (running a sync server) and [docs/voice.md](voice.md)
(speech engine setup).
