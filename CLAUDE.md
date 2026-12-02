# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

Penny Pincher is a local budget tracker. You import credit card statements, then sort each transaction
by throwing a receipt card into a budget bin. It is a React + zustand app with a small Node file API.
README.md explains the features and the data layout. Read it before you change behavior.

## Commands

- `npm run dev`: Vite with hot reload on port 5190. The same API middleware serves the real `data/` folder.
- `npm start`: rebuilds `dist/` if sources are newer, then serves the UI and API from `server/index.mjs`.
- `npm run check`: typecheck + unit tests. Run it before you finish.
- One test: `npx vitest run tests/rules.test.ts -t "name"`.

## Commits

Commit as you work, one commit per cohesive change, for example a feature, a fix, or a refactor that stands on its own.
Each commit should pass `npm run check`. Don't save everything for one large commit at the end,
and don't mix unrelated changes in one commit. You can commit to the current branch without asking.

## Gotchas

- **Sign of amounts.** Amounts are integer cents (`Cents`). A positive amount is a cost. A negative amount is money in.
  The UI turns a typed `+50` into a negative amount (see `src/lib/money.ts`). Savings bins use the same sign.
- **Transactions are not stored.** They are re-derived from the CSV files in `statements/` on every load and on window focus
  (`src/lib/derive.ts`). `state.json` stores only `meta` (bin assignment and edits), keyed by transaction id.
  The id comes from account + date + amount + description + duplicate count. Changes to id building in
  `src/lib/importer.ts` or to card names lose the assignments for every imported transaction.
- **Every state change goes through `commit()`** in `src/store.ts`, usually from a function in `src/actions.ts`. This keeps undo/redo working.
  Undo does not restore `settings`. UI state (`ui`) is not undoable.
- **State schema.** `AppState.version` is 3. `normalizeState()` in `src/lib/defaults.ts` fills in missing fields of an old or
  hand-edited `state.json`, and `migrateSavings` handles files from before version 3. If you add a field, also add it there.
  If you change the meaning of a field, increase the version and add a migration.
- **Two servers, one API.** `server/api.mjs` is plain ESM. Vite (`vite.config.ts`) and `server/index.mjs` both import it, so it cannot import TypeScript.
  Without the server, `src/lib/backend.ts` stores data in IndexedDB.
- **The visuals are canvas-heavy.** Receipt cards are drawn to a canvas (`src/lib/receiptTexture.ts`). A mesh crumples them
  into balls (`src/lib/crumple.ts`, `src/paper.ts`). The balls stack under gravity in each bin (`src/pile.ts`). Throwing and
  aim assist are in `src/fx.ts`, dragging is in `src/drag.ts`, and sport-mode physics is in `src/sport.ts`.
  A receipt must look the same in the hand, in flight, in a pile and in a bin's list, so a change to one view usually affects the others.
- **Data is real.** `data/` holds the user's real budgets (gitignored). Never use it for experiments.
  Use `PENNY_DATA_DIR=/some/tmp npm run dev` instead.
- **Launcher.** `launcher/tool.json` and `launcher/icon.svg` are the committed launcher config. The Tools launcher only reads
  the gitignored `.tool/` folder, so copy them there to list the app.
- **Design decisions.** `OPEN_QUESTIONS.md` records the decisions the user made about budgets, rollover, suggestions and other behavior.
  Check it before you change any of that behavior.
