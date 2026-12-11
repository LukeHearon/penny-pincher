# Penny Pincher

[![Latest release](https://img.shields.io/github/v/release/LukeHearon/penny-pincher)](https://github.com/LukeHearon/penny-pincher/releases/latest)

Penny Pincher is a personal budget tracker built around a fast sorting loop. Import credit card
statements, then work through the transactions (a hand of receipt cards along the bottom of the
screen) by throwing each one into a budget bin.

## Install

[![Download for macOS](https://img.shields.io/badge/Download-macOS-000?style=for-the-badge&logo=apple&logoColor=white)](https://github.com/LukeHearon/penny-pincher/releases/latest/download/PennyPincher-macOS.zip) [![Download for Windows](https://img.shields.io/badge/Download-Windows-0078D6?style=for-the-badge&logo=windows&logoColor=white)](https://github.com/LukeHearon/penny-pincher/releases/latest/download/PennyPincher-Windows.exe)

Installed copies update themselves: when a new release is out, a strip under the header offers
**Update and restart** (also in Settings → Updates).

Mac users have to get past macOS's warning the first time they open Penny Pincher. More on that
[below](#macos-woes). On Windows, the installer warns once about an unknown publisher: click
*More info → Run anyway*.

Voice sorting is not in the desktop app yet. To use it, run Penny Pincher from source (see
[docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) and [docs/voice.md](docs/voice.md)).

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
- Rules learned while you sort: hold **Shift** to always suggest a bin for a vendor, or **Option** for a
  statement category. Rules only suggest; you file every receipt yourself.
  Suggestions come from the card's category and from where a vendor went before.
- Split a transaction by typing `30, 50%, rest to rent`.
- Recurring items (rent, a phone bill) that never show up on a card.
- Savings bins with a running balance, and bins that keep their own leftover from month to month.
- Sticky notes and a shared to-do list on the wall.
- Import Chase and Discover CSVs, or map the columns of any other bank's file once.
- Undo and redo for every change.
- Sharing between computers, offline first, with each computer's changes merged item by item.
- Voice sorting ("groceries", "half to rent and half to fun"), recognized on your own computer.


## macOS woes

Penny Pincher is not notarized by Apple, because that needs a paid developer license. It is signed
with its own certificate, so macOS remembers your approval across updates. To open it the first time:

1. Open `PennyPincher-macOS.zip` to unzip it, and drag **Penny Pincher** into `/Applications`.
2. Open Penny Pincher. macOS says "Penny Pincher.app" Not Opened. Click **Done**.

   <img src="docs/images/macos-not-opened.png" width="300" alt="&quot;Penny Pincher.app&quot; Not Opened dialog">

3. Open System Settings → **Privacy & Security** and scroll down to the Security section. It says
   "Penny Pincher.app" was blocked to protect your Mac. Click **Open Anyway**.

   <img src="docs/images/macos-open-anyway.png" width="560" alt="Privacy &amp; Security, with the blocked notice and its Open Anyway button">

4. macOS asks again. Click **Open Anyway**.

   <img src="docs/images/macos-open-anyway-prompt.png" width="300" alt="Open anyway? dialog">

5. Confirm with Touch ID or your password.

   <img src="docs/images/macos-password.png" width="260" alt="Touch ID or password prompt">

You only have to do this once.

The release also has a DMG (`PennyPincher-macOS.dmg`). On recent macOS versions, opening the DMG
needs the same steps first, so you go through them twice.

## Guide

The full guide is inside the app. Press **?** or click **?** at the top right, and it opens next to
the app. It outlines the parts of the screen it describes, and some pages hold the app's own
controls, so you can change a setting while you read about it.

## More

- [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md): running from source, building, releasing, and a code map.
- [docs/sync-server.md](docs/sync-server.md): running a sync server for sharing between computers.
- [docs/voice.md](docs/voice.md): setting up voice recognition.
