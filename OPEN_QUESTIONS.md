# Open questions

Decisions I made without your input. Each one says what the app does now.

1. **Card names.** The two example formats import as accounts "Card A" and "Card B". The account
   name is part of each transaction's identity (for deduplication), so it should be settled before
   you import real statements. Which cards are they? (You can type a name in the import dialog.)
2. **Bins and budgets.** I made up 11 bins in 6 categories with placeholder budgets ($1,825/month).
   What are your real categories, bins and amounts? (Budget tab.)
3. **Carry-over scope.** "Carry into next month" moves the whole month's net balance (surplus or
   deficit, including anything carried in) into next month's total, not into individual bins. Do
   you also want per-bin rollover?
4. **Unsorted transactions** don't count toward Spent or Surplus until they're filed; the top bar
   shows them separately ("+12 unsorted"). Should they count as provisional spending instead?
5. **Fixed bins** ("Always fully spent") count the bin's whole budget as spent every month. Real
   transactions filed into a fixed bin are added on top. Should a real transaction replace the
   fixed amount for that month instead?
6. **Card payments** are sent straight to the trash on import (setting in ⚙). Refunds and other
   credits stay in the queue and reduce a bin's spending when filed. Is that right?
7. **History suggestions.** Besides explicit rules, a card suggests the bin where you last put the
   same vendor (ranked above statement-category rules, below vendor rules). Keep it, or should only
   explicit rules suggest?
8. **Clicking a row in an open bin** sends it back to the queue and selects it. Is that the right
   click action, or should it open details, with "back to queue" done by dragging?
9. **Opening month.** The app opens on the current month (as asked), even when the newest data is
   older or the current month is fully sorted. Should it jump to the most recent month that still
   has unsorted cards?
10. **Shortcuts.** Bin keys are configurable (Budget tab). Action keys (Enter, Space, Delete, ← →,
    E, /, [ ], N, ?) are fixed. Do any of those need to be configurable?
11. **Income.** There's no income tracking; a month's budget is the sum of its bin budgets. Do you
    want income and a "left to assign" figure?
12. **Built UI in git.** `dist/` is gitignored, and `npm start` builds it on first run (after
    `npm install`). Would you rather commit `dist/` so the launcher works straight after a clone?
