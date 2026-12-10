# Sync server

Penny Pincher shares a budget between computers through a small sync server: one PHP file on any web
host that runs PHP (most shared hosting does). The in-app guide (*Sharing between computers*) covers
joining a server and what is shared. This page is for whoever runs the server.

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

## Running a server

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
