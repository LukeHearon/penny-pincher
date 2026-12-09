# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

Penny Pincher is a local budget tracker. You import credit card statements, then sort each transaction
by throwing a receipt card into a budget bin. It is a React + zustand app with a small Node file API.
README.md explains the features and the data layout. Read it before you change behavior.

## Commands

- `npm run dev`: Vite with hot reload on port 5190. The same API middleware serves the real `data/` folder.
- `npm start`: rebuilds `dist/` if sources are newer, then serves the UI and API from `server/index.mjs`.
- `npm run check`: typecheck + unit tests. Run it before you finish.
- `npm run app` / `npm run app:build`: the desktop app (Tauri, `src-tauri/`). Releases: push a `v*` tag.
- One test: `npx vitest run tests/rules.test.ts -t "name"`.

## Commits

Commit as you work, one commit per cohesive change, for example a feature, a fix, or a refactor that stands on its own.
Each commit should pass `npm run check`. Don't save everything for one large commit at the end,
and don't mix unrelated changes in one commit. You can commit to the current branch without asking.

## Gotchas

- **Sign of amounts.** Amounts are integer cents (`Cents`). A positive amount is a cost. A negative amount is money in.
  The UI turns a typed `+50` into a negative amount (see `src/lib/money.ts`). Savings bins use the same sign.
- **Transactions are not stored.** They are re-derived from the CSV files in `statements/` on every load and on window focus
  (`src/lib/derive.ts`). The state file stores only `meta` (bin assignment and edits), keyed by transaction id.
  The id comes from account + date + amount + description + duplicate count. Changes to id building in
  `src/lib/importer.ts` or to card names lose the assignments for every imported transaction.
- **Every state change goes through `commit()`** in `src/store.ts`, usually from a function in `src/actions.ts`. This keeps undo/redo working.
  Undo does not restore `settings`. UI state (`ui`) is not undoable.
- **State schema.** `AppState.version` is 3. `normalizeState()` in `src/lib/defaults.ts` fills in missing fields of an old or
  hand-edited `state.json`, and `migrateSavings` handles files from before version 3. If you add a field, also add it there.
  If you change the meaning of a field, increase the version and add a migration.
- **Storage is a dumb file store.** All data logic is TypeScript over a `FileStore` (`src/lib/files.ts`, `src/lib/storage.ts`).
  Three transports in `src/lib/backend.ts` just move text files: the Node file API (`server/api.mjs`, plain ESM, imported by
  both Vite and `server/index.mjs`, so it cannot import TypeScript), the desktop app's Rust commands (`src-tauri/src/lib.rs`),
  and IndexedDB when there is no server. Keep the Node and Rust file APIs in step.
- **Each computer has its own state file.** `budgets/<id>/state.<device>.json`, merged item by item with per-item clocks
  (`src/lib/sync.ts`). Saving stamps what changed since the last save or merge (`src/budgets.ts`); the app polls the folder
  and merges other computers' files. A new top-level field of `AppState` must be added to the lists at the top of `sync.ts`,
  or it merges as one whole value. `settings` and `layout` (where the bins stand) are per computer and never merged. A file with a `version` above
  `FORMAT_VERSION` makes the app read-only until it updates.
- **Sync.** Sharing goes only through the sync server: `sync-server/sync.php` (plain PHP for shared hosting) stores
  opaque files with etag checks. `src/lib/vault.ts` (pairing code, AES-GCM, keyed-hash file names), `src/lib/remote.ts`
  (HTTP client) and `src/lib/syncer.ts` (two-way copy between the data folder and the server, with
  `sync-manifest.json`) do the work; `budgets.ts` runs it. Only `budget.json`, state files and statements sync.
  `npm run sync-setup` makes a pairing code; `sync-server/test.sh` tests the PHP in Docker (Colima: `colima start`).
  With `PENNY_DATA_DIR`, the Node server keeps `.penny-local.json` inside that folder, so tests never touch the real config.
- **The visuals are canvas-heavy.** Receipt cards are drawn to a canvas (`src/lib/receiptTexture.ts`). A mesh crumples them
  into balls (`src/lib/crumple.ts`, `src/paper.ts`). Dragging is in `src/drag.ts`, throwing and aim assist in `src/fx.ts`,
  and sport-mode physics in `src/sport.ts`; a ball in the hand or in flight is drawn in 2D on the paper canvas.
- **The bins are real 3D.** `src/scene/renderer.ts` draws every bin (and the trash can) with three.js on one WebGL canvas
  behind the board (`SceneLayer`). Each bin has its own small scene and camera, fitted to its HTML slot (`BinPile`),
  so the HTML box stays the hit target and holds the text, and layout, zoom and CSS transforms move the 3D bin with it.
  The balls in a bin are 3D meshes from the same crumple shape; their physics is in `src/pile.ts`, in the model's units
  (`src/scene/view.ts`). A thrown ball switches from the 2D paper canvas to the 3D pile at a point above the rim
  (`planDrop`). It only redraws when something changed. Change bin sizes or the camera angle in `view.ts`; `tests/view.test.ts`
  checks the fit.
- **The room.** The Sort view is a room (`src/components/Room.tsx`, `src/styles/room.css`): a wall row
  (`--wall-h`) with the chalkboard scoreboard, wall calendar, + Bin sticky note and snap switch, and an
  oak floor behind the board. Textures are drawn once in `src/lib/roomTextures.ts`. The floor is CSS
  behind the transparent WebGL canvas, so the 3D scenes add only the bins' shadows. In sport mode the
  top of `.board-area` is the wall: balls bounce off it (`Sport.tsx`). The texture variables
  (`--wood`, `--paint`, `--plaster`) are set on `.sort-view` (`useRoomTextures`), so things on the wall can use them.
- **Sticky notes and the to-do list.** Notes are `state.notes` (merged per note). On the wall they sit in
  `WallNotes.tsx`, at fractions of the wall's box; `src/noteDrag.ts` peels, moves, crumples and throws them.
  In a bin a note is a pile item with id `note:<id>` and a `tint` (its color), so the 3D pile and the
  flights handle it like a receipt but draw colored paper and move no money (`emitCatch(..., note)`).
  The to-do list is not in the state: it is `budgets/<id>/todo.txt` (`src/lib/todo.ts`), held in the store
  as `todo`, saved by `setTodo` in `budgets.ts`, re-read by `pull()`, and merged line by line by the syncer.
- **Bin layout.** Until a bin is dragged, `Board.tsx` lays bins out by category with CSS zoom (`useFitZoom`). Once
  `state.layout` has positions, it switches to absolute positions under a camera transform (`fitCamera` in `src/lib/layout.ts`).
  Moving a bin jolts its balls (`src/spill.ts` → `shove` in `pile.ts`); balls that fly out are 2D sprites until they drop back in.
- **Data is real.** `data/` holds the user's
  real budgets. Never use it for experiments. Use `PENNY_DATA_DIR=/some/tmp npm run dev` instead. The desktop app keeps its
  settings in `~/Library/Application Support/com.lukehearon.pennypincher/config.json`.
- **Voice.** Two C++ helpers speak the same JSON-lines protocol over stdin/stdout, and `server/voice.mjs` builds
  (on first use, or when the source is newer) and runs the one that owns the chosen model: `voice/penny-cohere.cpp`
  (Cohere Transcribe 2 through a transcribe.cpp checkout that has `voice/transcribe-scoring.patch` applied; preferred)
  and `voice/penny-voice.cpp` (linked against `../whisper.cpp`). Each returns a log probability per phrase plus a free
  transcript; `src/lib/voice.ts` (`decide`) turns that into a bin. `decide` compares a phrase's score with the free
  transcript's score, so the scale of the scores matters: the Cohere helper tempers them (`PENNY_COHERE_TEMP`,
  `PENNY_COHERE_BIAS`, tuned with `npm run voice-eval`). Don't change `decide` for one engine; change the helper. The patch
  is also committed as branch `scoring` in a transcribe.cpp clone; regenerate the patch file after changing the library.
  The microphone always starts off (`openBudget`). Test helpers with synthesized speech
  (`say -o x.wav --data-format=LEI16@16000 "Groceries"`) or with clips from `npm run recorder`, not the real mic.
- **Launcher.** `launcher/tool.json` and `launcher/icon.svg` are the committed launcher config. The Tools launcher only reads
  the gitignored `.tool/` folder, so copy them there to list the app.
