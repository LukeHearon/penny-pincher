# Penny Pincher

[![Latest release](https://img.shields.io/github/v/release/LukeHearon/penny-pincher)](https://github.com/LukeHearon/penny-pincher/releases/latest)

Penny Pincher is a personal budget tracker built around a fast sorting loop. Import credit card
statements, then work through the transactions (a hand of receipt cards along the bottom of the
screen) by throwing each one into a budget bin.

## Install

[![Download for macOS](https://img.shields.io/badge/Download-macOS-000?style=for-the-badge&logo=apple&logoColor=white)](https://github.com/LukeHearon/penny-pincher/releases/latest/download/PennyPincher-macOS.dmg) [![Download for Windows](https://img.shields.io/badge/Download-Windows-0078D6?style=for-the-badge&logo=windows&logoColor=white)](https://github.com/LukeHearon/penny-pincher/releases/latest/download/PennyPincher-Windows.exe)

Installed copies update themselves: when a new release is out, a strip under the header offers
**Update and restart** (also in Settings → Updates).

Mac users have to get past macOS's warning the first time they open Penny Pincher. More on that
[below](#macos-woes). On Windows, the installer warns once about an unknown publisher: click
*More info → Run anyway*.

Voice sorting is not in the desktop app yet. To use it, run Penny Pincher from source (see
[Running from source](#running-from-source)).

## Overview

A budget has income, cards, and bins grouped into colored categories. Budgets are set per month, and
each month tracks a surplus that you can carry into the next month. Your statements stay as the CSV
files you imported, and transactions are read from them every time the app loads, so the files are
always the record. Sorting happens in a room: the bins are 3D plastic totes on the floor, each
receipt crumples into a paper ball when you pick it up, and it falls into the bin you throw it at.
Two or more computers can share one budget through a small, end-to-end encrypted sync server.

## Features

- Throw a receipt into a bin by dragging, flicking or pressing the bin's key. Aim assist picks the
  bin you're heading for.
- Rules learned while you sort: hold **Shift** to always send a vendor to a bin, or **Option** for a
  statement category. Suggestions come from the card's category and from where a vendor went before.
- Split a transaction by typing `30, 50%, rest to rent`.
- Recurring items (rent, a phone bill) that never show up on a card.
- Savings bins with a running balance, and bins that keep their own leftover from month to month.
- Sticky notes and a shared to-do list on the wall.
- Import Chase and Discover CSVs, or map the columns of any other bank's file once.
- Undo and redo for every change.
- Sharing between computers, offline first, with each computer's changes merged item by item.
- Voice sorting ("groceries", "half to rent and half to fun"), recognized on your own computer.

The full guide is under [Using it](#using-it).

## macOS woes

Penny Pincher is not notarized by Apple, because that needs a paid developer license. It is signed
with its own certificate, so macOS remembers your approval across updates. To open it the first time:

1. Install Penny Pincher in `/Applications` (drag it there from the DMG).
2. Open Penny Pincher. macOS says "Penny Pincher.app" Not Opened.
   - Click **Done**.
3. Open System Settings → Privacy & Security, and scroll down to the Security section. It says
   "Penny Pincher.app" was blocked to protect your Mac.
   - Click **Open Anyway**.
4. macOS asks one last time, in a dialog titled Open "Penny Pincher.app"?
   - Click **Open Anyway**.

You only have to do this once.

## Using it

- **Budgets**: with no budget yet, the app opens a setup guide (name, first month, income, cards,
  bins with recurring items, card categories). Click the budget name at the top left to switch
  budgets or make a new one.
- **The month's money**: income + last month's leftover (if it was rolled over) + extra cash. Money in uses the same path as a cost: start the amount with a plus
  sign (+50 for a gift, a sale, a refund, a savings contribution) in a bin's **+** popup or the
  New transaction dialog. A plain number is a cost. Money in that belongs to no bin goes to
  *Extra cash* in the dialog's bin list.
  Unsorted cards don't count until filed; their total is shown at the bottom right.

- **The room**: sorting happens in a room. The bins stand on an oak floor in front of a painted
  wall. On the wall: a pad of sticky notes, a calendar for the month (click it to browse months, or
  use its ‹ › tabs), the month's numbers on a kitchen chalkboard, the to-do list, a sticky note to
  add a one-month bin, and a light switch for snap to grid. In the other tabs the month picker is in
  the header.
- **Sticky notes**: drag a note off the pad (each one is a different color), stick it anywhere on
  the wall, even over something else, and write a short line on it. Click a note to change what it
  says, drag it to move it, right-click for its color. Pull a note down off the wall and it crumples
  into a ball you can drop or flick into a bin or the trash, where it lies as a colored paper ball
  among the receipts (it holds no money). The bin's list shows it as a note; click it there to stick
  it back on the wall. Notes are part of the budget, so everyone sharing it sees them.
- **To do**: the lined notepad on the wall is a to-do list that everyone sharing the budget edits.
  Click it to add tasks, tick them off, or edit the whole list as text. It is the plain text file
  `todo.txt` in the budget's folder, so a text editor can change it too. It is not part of undo.
- **Receipts**: every transaction is a thermal-printed receipt. Picked up, it crumples into a ball
  (and smooths out again if you drop it back on nothing). The bins are 3D plastic totes
  (and a metal garbage can) seen from above. Balls fall into them under gravity and pile up
  inside, behind the front wall: a key press drops the ball near the middle of the bin, a drag
  drops it where you let go.
- **Throw a card**: drag it onto a bin, or flick it toward one. Aim assist picks the bin you're
  heading for, and the bin lights up before you let go. Keyboard: each bin's key (1–9, 0, - by
  default), or **Enter** for the suggested bin.
- **Learn a rule while throwing**: hold **Shift** to always send this vendor to that bin, or
  **Option** to always send this statement category there. The part of the card that will be
  learned is highlighted while the key is held.
- **Trash**: drag to the garbage can (after the last bin; its lid opens when something is coming) or press **Delete**. Trashed items don't count, and
  can be restored from the can.
- **Skip** with **Space**; select cards with **← →** or by pointing at one (Enter then sorts the card
  under the pointer); **E** edits, **/** splits.
- **Bins**: click one to see its receipts for the month, each folded down to its item line (vendor,
  date, amount). Hover one to unfold the whole receipt; click
  it to send it back to the queue, or drag it to another bin, the trash, or the hand. **Remove all**
  at the bottom sends every receipt back to the queue, except recurring items. The **+** on
  a bin adds a custom transaction there.
- **Stack**: the receipts still to sort sit in a stack at the bottom left, and new cards are dealt
  from it. Drop a card on the stack to put it at the bottom of the queue.
- **Roll over**: the switch at the bottom right sends the month's leftover (or overspend) into
  next month. It is off by default, so a month keeps its leftover. Switch it off again to take the
  money back. It works for any month, also one before the budget's first month.
- **One-month bins**: The **+ Bin** sticky note on the wall adds a bin for the month in view only (a
  wedding, a move). It shows and counts only in that month. Right-click it to delete it.
- **Move bins**: drag a bin (or the trash can) anywhere on the board. From then on each bin
  stays where you put it, and the view zooms to fit them all; drag one past the edge and the view
  pulls back to make room. The **Snap** light switch on the wall puts bins on a grid (turning it on moves every
  bin to the nearest free cell). The balls inside feel the move: shake a full bin and some fly out,
  land on the board, and fly back in once you put the bin down. Right-click a bin → *Arrange bins
  by category* goes back to the automatic layout. Positions are saved in the state file (`layout`)
  and undo like any other change. Each computer keeps its own arrangement; it isn't synced.
- **Bins keep or pool**: each bin's leftover goes to the general surplus, or (*Rolls over*, ⤵) carries
  into the same bin next month when the month is rolled over, so it accumulates.
- **Savings bins** hold money. A + receipt puts money in; a cost is paid out of the savings. The
  bin shows what went in this month against its monthly target (red until the target is reached)
  and, below, its running balance, which carries over every month (useful for tracking a bank
  account). Money put into savings counts as leaving the month's money; costs paid from savings
  don't touch the month.
- **Cards**: point at a receipt in the hand and its neighbours slide aside to show it.
- **Sport mode** (button left of the hand): no aim assist. A card released above the hand (or flicked
  upward) is thrown with your hand's speed and lands wherever physics puts it; a desk fan blows it sideways and
  changes after every throw. A miss bounces and comes back to the hand.
- **Voice**: the mic button by the hand turns it on (it is always off when the app starts). Say a bin's name and the selected card goes
  there; "trash", "skip" and "undo" work too ("skip" and "undo" without the keyword). Split by
  voice: "half to groceries and half to rent", "30 percent to savings and the rest to fun",
  "20 dollars in gas" (what's left stays in the hand). With the keyword on, start a split with
  "split". Hold **`** while you talk (push to talk), or set it to
  listen all the time in Settings → Voice. Listening all the time needs a keyword by default
  ("sort to groceries"), so conversation doesn't sort cards. The keyword can come mid-sentence
  ("okay, sort to rent") or just before a pause ("sort to… rent"). Give bins other names to say in
  the Budget tab (*Voice nicknames*); the app warns when two bins sound alike. When two bins fit
  about equally (say "fun money" with both "Jane fun money" and "John fun money"), it asks
  "which one?": answer within 8 seconds with any word that tells them apart ("John"), or click
  one. Anything else cancels the question and is heard as usual. Recognition is local (see [Voice](#voice)).
- **Recurring items**: things paid every month that never show up on a card (rent by Zelle, a
  phone bill) are items inside a bin: ↻ in the add popup, right-click a bin → *Add recurring item*,
  or **+ ↻ Item** in the Budget tab. A price change applies from the month you edit it in (or to
  that month only); earlier months keep the old amount. A card charge that duplicates one can be
  trashed that month.
- **Suggestions**: the card company's category gives the first guess (map categories on the Rules
  tab). Once a vendor has gone to the same bin, that history takes over, and after the second time
  the app offers to make it a vendor rule.
- **Split a card**: the split button on the selected card (or **/**) takes a comma-separated list:
  `30, 50%, rest to rent`. Numbers are dollars, a percent (or half, a third) is a share of the
  total, and a bin after a part throws it there. Parts without a bin, and whatever the list
  doesn't use up, go back to the hand. *Detailed…* opens the full split dialog.
- **Notes, edits, splits**: right-click any card or row. Double-click a card to edit it.
- **Months**: the app opens on the oldest month that still has unsorted cards. Click the month name
  for the month browser (scroll through time, type a month, or jump to this month), or use `[` and
  `]`, the arrows, or a two-finger sideways swipe over the bins.
- **Undo/redo**: ⌘Z / ⇧⌘Z. Press **?** for all shortcuts.
- **Budget** tab: categories (base color), bins (shade, icon, key, monthly budget, recurring items,
  off-budget), income, cards, and the budget's name and first month. Budget, income and recurring
  edits apply from the selected month onward, or to that month only.
- **Statements** tab: one section per card, a calendar of which months each card's statements
  cover (gaps are marked), unsorted counts per month, and the files grouped by year. Built to stay
  short with years of monthly statements.
- **Rules** tab: every card category and its bin (new categories from any card appear here), every
  other rule, how many transactions each matches, and a tester.
- **Ledger** tab: searchable, sortable table with bulk moves and CSV export.


## Where your data lives

Everything is stored in one data folder. By default that's `data/` inside the project (for
`npm start`) or the app's own folder (for the desktop app). `PENNY_DATA_DIR=/some/path npm start`
uses another folder for one run.

| Path | What |
| --- | --- |
| `budgets/<id>/state.<computer>.json` | One computer's copy of the budget: income, cards, bins, categories, budgets, rules, assignments, notes, splits, recurring items, plus that computer's settings |
| `budgets/<id>/statements/*.csv` | Every imported statement, saved as-is, one file per import |
| `budgets/<id>/statements/.trash/` | Statements you removed in the app |
| `budgets/<id>/backups/<computer>/` | Daily copies of that computer's file: the last 7 days, then one a week for 4 weeks, then one a month for a year |
| `budgets/<id>/todo.txt` | The shared to-do list, one task per line (`- [ ] task`, `- [x] done`) |
| `budgets/<id>/budget.json` | When the budget was made |

Older layouts (`budgets/<id>/state.json`, or `state.json` at the top) are read as they are. The first
save moves the old file into `backups/state-before-sharing.json`. Which budget was open last, and
the data folder itself, are kept per computer, outside the data folder.

The statement files are the source of truth for transactions. Every time the app loads (and
whenever the window regains focus) it re-reads all of them and deduplicates across files, so
overlapping statements don't double count. You can drop CSV files straight into a budget's `statements/` folder,
or edit one (for example to fill in your `Category (me)` column), and the app picks up the change.

Statement files are listed on the **Statements** tab. Removing a file deletes the transactions that no
other file has, with their sorting, edits and splits (the app asks first and says how many), so
importing it again starts them unsorted. Settings (gear icon) → **Export backup** writes everything, statement files included, to one JSON
file, and **Restore…** loads one back.

If the UI is ever opened without the server (for example `dist/` served as static files), it falls
back to storing everything in the browser's IndexedDB.

## Sharing a budget between computers

Budgets are shared through a small sync server: one PHP file on any web host that runs PHP (most
shared hosting does). Every computer keeps its own full copy of the data folder and works from it,
offline too; the app syncs in the background every 30 seconds while its window is visible, a few seconds
after a change, and when the window gets focus. Only the budget files travel: `budget.json`, the state
files, the statements and the to-do list. Backups stay on each computer.

The server never sees a budget. A **pairing code** holds the server's address, a token that lets a
computer in, and a key. The app encrypts each file with that key (AES-GCM) before upload and names it
with a keyed hash of its path, so the server holds only unreadable files with meaningless names. The
key never leaves the computers; the server keeps only a hash of the token. Anyone with the pairing code
can read and change the budget, so send it privately. Settings → Sync → **Add a computer…** shows it.

People join a server with an **invite** from whoever runs it. The invite holds no key: the person's
own computer makes the token and the key, so the server's owner can't read their budget. An invite
works once, for 14 days by default.

### Running a server

1. Upload `sync-server/sync.php` to your site, for example `public_html/penny/sync.php`.
2. `npm run invite -- "Jane Smith" --server https://your.site/penny/sync.php` makes the first invite.
   It also makes an invite secret and writes it into `sync-server/private/config.php` (gitignored).
   Upload that file once to `~/penny-sync/config.php`, outside `public_html`. For another layout,
   change `CONFIG` at the top of `sync.php`. Keep `config.php` private: the secret makes invites.
3. Send the invite to Jane privately. She pastes it into the app's first screen or Settings → Sync.
   Later invites need only `npm run invite -- "Name"`, and nothing new to upload. Your computer keeps
   the secret and a list of the invites it made in `sync-server/private/invites.json`.

The vaults are folders in `~/penny-sync/vaults/`, where no web address reaches them. Each one made
from an invite is named after its label, such as `jane-smith-3f9a1c`. To lock someone out, delete the
`.token` file in their folder; to remove them and their files, delete the folder. The server keeps
the last 20 versions of each file in `<vault>/old/`. Used invites are listed in `vaults/.invites/`.
Vaults from before invites are lines under `vaults` in `config.php` (a token's hash and a folder);
delete a line to lock that code out. `sync-server/test.sh` runs the PHP in a container (Docker) and
tests it.

Each computer writes only its own `state.<computer>.json`, so two computers never write
the same file. The app reads every computer's file and keeps, item by item, the
newest version: one bin, one transaction's bin, one month's budget for one bin, and so on. Edits to
different items always combine; if two people change the same item, the later change wins. Changes
from the other computer appear without a reload. If a statement file is changed on two computers at
once, both versions are kept, the second under a new name. If the to-do list is changed on two
computers at once, the two versions are merged line by line: tasks added or ticked off on either
side are all kept.
Settings like sport mode and voice, and where the bins stand on the board, stay per computer. Details: `src/lib/sync.ts`.

If a computer finds a file written by a newer version of the app, it stops saving and asks to update
(an old version could misread the newer data).


## Statement formats

Two formats are built in. Each card is named by bank and last 4 digits (for example "Chase 4821");
that name is part of each transaction's id, so it stays fixed once you import from it.

- **Chase CSV**: `Transaction Date, Post Date, Description, Category (auto), Category (me), Type, Amount`,
  with purchases as negative numbers.
- **Discover CSV**: `Trans. Date, Post Date, Description, Amount, Category (auto), Category (me)`, with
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

### With the Tools launcher

`launcher/tool.json` declares a `dev` tool that runs `npm start` on port 5190, so the launcher can
serve it at <http://penny-pincher.localhost:7777/>. Run `npm install` in the project folder once
before the first launch.


### Desktop app

The desktop app (`src-tauri/`, built with [Tauri](https://tauri.app)) is the same UI with no Node,
git or terminal needed.

- `npm run app`: run it in development (needs Rust).
- `npm run app:build`: build it for this computer. `APPLE_SIGNING_IDENTITY="Penny Pincher Self-Signed"`
  signs it with the certificate; without it, the app is ad-hoc signed.

### Releasing

1. Bump `version` in `package.json`, commit, then `git tag v1.2.3 && git push --tags`.
2. `.github/workflows/release.yml` builds the Mac and Windows apps, checks the Mac signature and the
   update signatures, and attaches everything to a **draft** GitHub Release.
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
- `src/pile.ts`: the paper-ball pile in each bin (gravity, stacking, sloped walls)
- `src/scene/`: the 3D bins (three.js). `view.ts` holds the bin sizes and the camera, `models.ts`
  builds the totes, the can and the balls, `renderer.ts` draws every bin on one canvas behind the board
- `src/components/`: the UI

## Voice

Voice runs on this computer only. Two speech engines sit behind the same helper protocol; the app uses
the one that owns the model chosen in Settings → Voice → *Model*. *Automatic* prefers Cohere.

**Cohere Transcribe 2** (preferred) runs through [transcribe.cpp](https://github.com/handy-computer/transcribe.cpp).
It hears bin names and rejects conversation better than whisper `small.en`, and it is faster
(about 0.1–0.2 s per utterance against 0.4–0.5 s on an M1, with Metal). Setup (macOS):

```sh
git clone https://github.com/handy-computer/transcribe.cpp ../transcribe.cpp
git -C ../transcribe.cpp apply "$PWD/voice/transcribe-scoring.patch"
```

The patch adds `transcribe_score_phrases`, which scores phrases against the audio. Then put a Cohere
Transcribe 2 GGUF in `../transcribe.cpp/models/` (pre-built ones are under
[`handy-computer` on Hugging Face](https://huggingface.co/handy-computer); the nano `Q8_0` is 528 MB), for example
`models/cohere-transcribe-2.0-nano/cohere-transcribe-2.0-nano-Q8_0.gguf`. The first use builds the library
and the helper `voice/build/penny-cohere` from `voice/penny-cohere.cpp` (a few minutes; it needs cmake and
the Xcode command line tools). Environment: `PENNY_TRANSCRIBE_DIR` (the checkout), `PENNY_COHERE_MODELS`
(folders with GGUFs, `:`-separated). If the Cohere helper can't start, the app falls back to whisper.

**whisper.cpp** is the other engine, found at `../whisper.cpp` next to this folder (or `PENNY_WHISPER_DIR`).
It must be built (`cmake -B build && cmake --build build -j --config Release`) and have a model in `models/`
(`sh models/download-ggml-model.sh small.en`). The first use builds `voice/build/penny-voice` from
`voice/penny-voice.cpp`.

Neither helper depends on the transcript being spelled right. The model hears the clip once, then rates
how likely each bin name (and nickname) is to be what was said, by forcing its decoder through each
name. So "Tithe" can win even when the transcript says "tight". It also makes a free transcript and
rates it the same way. When the transcript is not like any bin name, it stands for "something else",
which is how conversation is rejected. Settings → Voice → *Match by* picks how the two are combined:

- **Both** (default): a transcript that clearly spells a bin name picks it; otherwise the name
  scores decide.
- **Sound of each bin name**: only the name scores.
- **Transcribed text**: transcribe, then pick the closest name (by spelling or sound).

Cohere is much more sure of itself than whisper: a wrong transcript gets a log probability near 0, so
the right bin could not beat it. The Cohere helper therefore divides its log probabilities by 3
(`PENNY_COHERE_TEMP`) and adds 1 to every bin score (`PENNY_COHERE_BIAS`). These were tuned on 45 recorded
clips; on them the app sorts 27 of 29 commands and never sorts conversation or room noise (whisper
`small.en`: 21 of 29, and one wrong bin). To check or retune on your own voice, record clips with
`npm run recorder` (it cues phrases and saves 16 kHz clips and a manifest in `voice/recordings/`, which
git ignores) and run `npm run voice-eval -- voice/recordings/<session>`. It runs the app's real decision
code on each engine's replies and prints a grid of settings.

Whisper gets no text context (the same as `whisper-cli -mc 0`): no earlier text and no prompt.
Priming it with the bin names made it repeat the list back on short clips. Whisper writes sound notes
such as `[typing]`; the app drops anything in `[]` or `()`.

Below the *Sure enough* level the app shows what it heard and does nothing. whisper `small.en` takes
about 0.4–0.5 s per utterance on an M1; `base.en` is faster and less accurate.
