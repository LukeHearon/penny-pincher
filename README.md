# Penny Pincher

A personal budget tracker built around a fast sorting loop. Import credit card statements, then work
through the queue of transactions (a hand of cards along the bottom of the screen) by throwing each
card into a budget bin. Bins are grouped into colored categories, budgets are set per month, and
each month tracks a surplus that you can carry into the next month.

## Run it locally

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

### With the launcher

`launcher/tool.json` declares a `dev` tool that runs `npm start` on port 5190, so the launcher can
serve it at <http://penny-pincher.localhost:7777/>. Run `npm install` in the project folder once
before the first launch.

## Where your data lives

Everything is stored in `data/` inside the project folder (gitignored):

| Path | What |
| --- | --- |
| `data/statements/*.csv` | Every imported statement, saved as-is, one file per import |
| `data/state.json` | Bins, categories, budgets, rules, assignments, notes, splits, recurring items, settings |
| `data/statements/.trash/` | Statements you removed in the app |
| `data/backups/` | One copy of `state.json` per day (the last 30 are kept) |

The statement files are the source of truth for transactions. Every time the app loads (and
whenever the window regains focus) it re-reads all of them and deduplicates across files, so
overlapping statements don't double count. You can drop CSV files straight into `data/statements/`,
or edit one (for example to fill in your `Category (me)` column), and the app picks up the change.

Use a different folder with `PENNY_DATA_DIR=/some/path npm start`.

Settings (gear icon) → **Export backup** writes everything, statement files included, to one JSON
file, and **Restore…** loads one back.

If the UI is ever opened without the server (for example `dist/` served as static files), it falls
back to storing everything in the browser's IndexedDB.

## Using it

- **Throw a card**: drag it onto a bin, or flick it toward one. Aim assist picks the bin you're
  heading for, and the bin lights up before you let go. Keyboard: each bin's key (1–9, 0, - by
  default), or **Enter** for the suggested bin.
- **Learn a rule while throwing**: hold **Shift** to always send this vendor to that bin, or
  **Option** to always send this statement category there. The part of the card that will be
  learned is highlighted while the key is held.
- **Trash**: drag to the gray can (top right) or press **Delete**. Trashed items don't count, and
  can be restored from the can.
- **Skip** with **Space**; select cards with **← →**; **E** edits, **/** splits.
- **Bins**: click one to see its transactions for the month. Click a row to send it back to the
  queue, or drag it to another bin, the trash, or the hand. The **+** on a bin adds a custom
  transaction there (↻ makes it repeat monthly).
- **Fixed bins**: right-click a bin → *Always fully spent* for things like rent that are paid every
  month and never show up on a card. Each month can still be skipped or edited.
- **Notes, edits, splits**: right-click any card or row. Double-click a card to edit it.
- **Months**: `[` and `]`, the arrows by the month name, or a two-finger sideways swipe over the bins.
- **Surplus**: the top bar shows budget − spent for the month. **Carry into …** applies that
  surplus (or deficit) to the next month as a credit. You can turn it off again at any time.
- **Undo/redo**: ⌘Z / ⇧⌘Z. Press **?** for all shortcuts.
- **Budget** tab: categories (base color), bins (shade, icon, key, monthly budget, fixed, off-budget),
  and recurring transactions. Budget edits apply from the selected month onward, or to that month
  only.
- **Rules** tab: every rule, how many transactions it matches, and a tester.
- **Ledger** tab: searchable, sortable table with bulk moves and CSV export.

## Statement formats

Two formats are built in, matching the example statements:

- **Card A**: `Transaction Date, Post Date, Description, Category (auto), Category (me), Type, Amount`,
  with purchases as negative numbers.
- **Card B**: `Trans. Date, Post Date, Description, Amount, Category (auto), Category (me)`, with
  purchases as positive numbers.

Files can be comma-, tab- or semicolon-separated (pasting rows from a spreadsheet works too). A
`Category (me)` value, when present, takes priority over the statement's own category.

**Add a format from the app**: import the file and pick *New format…* in the Format menu. Map the
columns (date, description, amount or debit/credit, categories, type), choose how purchases are
signed, and import. The format is saved, and files with the same headers are recognized from then on.

**Add a format in code**: append an entry to `src/lib/formats.ts`:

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

### Deduplication

Each imported row gets an id built from its account, date, amount, description and how many
identical rows came before it in the same file. The same purchase in two overlapping statements
therefore counts once, while two genuinely identical purchases on the same day both count. The
account label is part of the id, so use the same label every time you import a given card.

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
- `src/components/`: the UI
