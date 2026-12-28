# CLAUDE.md

Penny Pincher is a local budget tracker (React + zustand, a small Node file API, a Tauri desktop shell).
You import credit card statements, then sort each transaction by throwing a receipt card into a budget bin.
README.md is a short introduction. The user guide is in the app (press **?**): its pages are `src/lib/guidePages.ts`.
Read the guide page before you change a behavior, and update it in the same commit when a user-visible behavior or
shortcut changes. Developer docs are in `docs/` (`DEVELOPMENT.md` has the code map, `sync-server.md`, `voice.md`).

## Visual language (read before any UI change)

Penny Pincher is skeuomorphic, tactile and a little quirky: think of an earlier, more vibrant, less
standardized web, even a Flash game. The Sort view is a room. Things in it are objects you can pick up,
throw, drag and put away, and they react with motion and sound. Every new piece of UI must belong to
that room. Before you add one, look at its neighbours and match them.

- **No generic web UI in the room.** No plain text boxes, pill buttons, dark rounded cards or other
  Tailwind/Material-looking parts. A control is a physical thing: a light switch, an outlet, a calendar,
  a chalkboard, a sticky note, a paper label, a rubber stamp, a kraft tag on a string. Inputs are lines
  on paper, written on in the marker or note font (`--hand-font`, `--note-font`).
- **Real 3D where the room is 3D.** Bins, the wastebasket, the closet and anything that moves between
  them are three.js models drawn through the one shared eye (`src/scene/view.ts`). Never stand in a 2D
  image or SVG for something that is 3D elsewhere: a tote is the same `buildTote` model everywhere.
- **One perspective.** The floor and bins recede to the eye's vanishing point. Things on the wall are
  front-on with upright verticals (`aimFlat`); their depth still recedes to that same point. Light comes
  from the upper left. Check new art against what is already beside it in a screenshot.
- **Interactions are physical.** Prefer drag, throw, pick up and put away over menus and dialogs. A held
  thing follows the pointer, reacts to what it is over, and glides, bounces or settles when let go. The
  same kind of object moves the same way everywhere (dragging a tote from the closet feels like dragging
  a bin on the floor). Add a sound for a new physical action (`lib/sound.ts`).
- **Check it on screen.** Take a screenshot of the change in place (test data, port 5191) before you call
  a visual change done, and compare it with its surroundings.

The other tabs (Ledger, Budget, Rules…) are plainer tools, but keep their existing style there too.

## Commands

- `npm run dev`: Vite on port 5190. `npm run check`: typecheck + tests; run it before each commit.
- The desktop app is the product, and the Tools launcher opens the installed copy. `npm run app` runs it from source;
  `npm start` (the browser version) is only for development. Install a local build: see `docs/DEVELOPMENT.md`. Other scripts are listed in `package.json`.
- One test: `npx vitest run tests/rules.test.ts -t "name"`. Tests run in Node, so UI and canvas code has none.
  Pure logic lives in `src/lib/` and is tested; keep new logic there so it can be.

## Commits

One commit per cohesive change, each passing `npm run check`. You may commit to the current branch without asking.

## Where to look

- `src/lib/`: pure logic. Start with `types.ts` (the data model), then `derive.ts`, `rules.ts`, `budget.ts`.
- `src/store.ts`, `src/actions.ts`, `src/budgets.ts`: state, undoable actions, and per-budget load/save/sync.
- `src/lib/files.ts`, `storage.ts`, `backend.ts`, `server/api.mjs`, `src-tauri/src/lib.rs`: storage.
- `src/lib/sync.ts`, `syncer.ts`, `vault.ts`, `remote.ts`, `sync-server/`: sharing between computers.
- `src/lib/guide.ts`, `guidePages.ts`, `src/components/guide/`: the in-app guide, docked beside the app. A link
  `[text](target)` outlines every element with `data-help-target="target"`; `(@page#heading)` opens a page. A
  `live` block embeds the app's real control (`LiveControls.tsx`). `tests/guide.test.ts` fails on a link to a target,
  page or heading that doesn't exist; a new target outside the header also needs its tab in `TARGET_VIEW`.
- `src/lib/bank.ts`: bank accounts beside cards. Card payments are recognized and paired on every load, not stored: they
  default to the trash, and the user's own assignment wins. Rules with `auto` file new lines, once, in `commitImport`.
- `src/components/`: UI. Visuals: `drag.ts`, `fx.ts`, `paper.ts`, `pile.ts`, `sport.ts`, `scene/` (see below).
  The closet in the wall (`BinCloset` in `Room.tsx`) holds the spare bin and the bins put away (`archived`).
- `src/amazon/`, `src/lib/amazon.ts`: item names for Amazon receipts, read in a separate window of the desktop app. It only writes
  notes on existing receipts; it must never add transactions.
- `voice/`, `src-tauri/src/voice.rs` (the app), `server/voice.mjs` (the browser version), `src/lib/voice.ts`, `src/voice.ts`: voice sorting.
- `launcher/`: the Tools-launcher config (gitignored, kept locally). The launcher reads only the gitignored `.tool/`, so copy it there to list the app.

## Gotchas

- **Sign of amounts.** Amounts are integer cents (`Cents`). Positive is a cost; negative is money in. The UI turns a typed `+50`
  into a negative amount (`src/lib/money.ts`). Savings bins use the same sign.
- **Transactions are not stored.** They are re-derived from the CSVs in `statements/` on every load and window focus.
  The state file keeps only `meta` (bin assignment and edits), keyed by a transaction id built from account + date + amount +
  description + duplicate count. Changing id building in `importer.ts` or renaming cards orphans every assignment.
- **Every state change goes through `commit()`** in `src/store.ts` (usually via `src/actions.ts`), or undo/redo breaks.
  Undo does not restore `settings`. `ui` state is not undoable.
- **State schema.** `normalizeState()` in `src/lib/defaults.ts` fills in missing fields of old or hand-edited files. A new field
  goes there too. Changing a field's meaning needs a version bump and a migration (see `migrateSavings`).
- **Per-computer state files, merged per item** (`budgets/<id>/state.<device>.json`). A new top-level `AppState` field must be
  added to the lists at the top of `sync.ts`, or it merges as one whole value. `settings` and `layout` never merge.
  A file with a `version` above `FORMAT_VERSION` makes the app read-only. The to-do list is `todo.txt`, not state.
- **The file API exists twice** (Node `server/api.mjs`, plain ESM so Vite can import it; Rust in `src-tauri`). Keep them in step.
  IndexedDB is the fallback when there is no server.
- **Data is real.** `data/` holds the user's budgets. Never experiment in it: use `PENNY_DATA_DIR=<tmp> npm run dev`.
  That serves on port 5191 (5190 is refused: the user's open tab on 5190 would silently write into the copy). Stop it when done.
  With that variable the server keeps `.penny-local.json` inside that folder.
- **Canvas and WebGL.** Receipt cards and balls are drawn on a canvas; the bins and trash can are three.js scenes on one canvas
  behind the board, each fitted to its HTML slot (`BinPile`), so the HTML box stays the hit target. Bin sizes and camera live in
  `src/scene/view.ts` (`tests/view.test.ts` checks the fit). Ball physics for a bin is `pile.ts`, in the model's units.
  Drag, throw and sport-mode interactions cannot be unit tested; say so when you change them instead of claiming they work.
- **Bin layout** is CSS zoom until a bin is dragged, then absolute positions under a camera transform (`state.layout`, `lib/layout.ts`).
- **Room textures** are set as CSS variables on `.sort-view` (`useRoomTextures`); the floor is CSS behind the transparent WebGL canvas.
- **Notes.** Sticky notes are `state.notes`. In a bin a note is a pile item with id `note:<id>` and moves no money.
- **Sounds** are synthesized. After changing one, run `npm run sound-levels` and update its `CALIBRATION` value in `lib/sound.ts`.
- **Voice engines.** `decide` in `lib/voice.ts` compares a phrase score with the free transcript's score, so the scale matters.
  Tune score scale in the helper (`PENNY_COHERE_TEMP`/`BIAS`, `npm run voice-eval`), never in `decide` for one engine.
  `voice/transcribe-scoring.patch` must be regenerated after changing the transcribe.cpp library. The microphone must always
  start off. Test with synthesized speech (`say -o x.wav --data-format=LEI16@16000 "Groceries"`), not the real mic.
- **Sync server tests.** `sync-server/test.sh` runs the PHP in Docker (`colima start` first).
- `TODO.md` is gitignored scratch for the user. Don't treat it as a spec unless asked.
