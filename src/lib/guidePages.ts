import type { Part } from './guide';

// The guide's pages, in the order the nav shows them. Markup is described at the top of guide.ts.
// A link target names a data-help-target in the UI; tests/guide.test.ts checks that each one exists.
// Keep this current: when a user-visible behavior or shortcut changes, change its page here too.

export const GUIDE: Part[] = [
  {
    id: 'start',
    title: 'Getting started',
    pages: [
      {
        id: 'overview',
        title: 'What Penny Pincher is',
        blocks: [
          {
            kind: 'p',
            text: 'Penny Pincher is a budget tracker built around one fast loop. You import your card and bank statements, and each transaction becomes a paper receipt in your hand. You sort the receipts by throwing each one into a budget bin.',
          },
          {
            kind: 'p',
            text: 'This guide stays open next to the app. Hover a dotted term to outline that part of the screen. Click a shaded term to open another page. Some pages hold working controls, marked _Live_. They are the app’s own controls, so a change there is the same as a change in the app.',
          },
          { kind: 'h', id: 'pieces', text: 'The pieces' },
          {
            kind: 'ul',
            items: [
              '**Budget**: income, cards, and bins grouped into colored categories. You can keep more than one budget and switch with the [budget name](budget-switcher) at the top left.',
              '**Month**: every budget is planned per month. Each month has its own money, and its leftover can [roll over](@rollover) into the next month.',
              '**Bins**: where money goes, such as groceries or rent. Each bin has a monthly budget. See [Bins, budgets and categories](@budget-tab).',
              '**Receipts**: one per transaction. The ones still to sort are in [your hand](hand) at the bottom.',
              '**Statements**: the CSV files you imported. Transactions are read from them every time the app loads, so the files are always the record. See [Importing statements](@import).',
            ],
          },
        ],
      },
      {
        id: 'first-budget',
        title: 'Your first budget',
        target: 'budget-switcher',
        blocks: [
          {
            kind: 'p',
            text: 'With no budget yet, the app opens a setup guide. It asks for a name, the first month, your income, your cards, your bins with their recurring items, and how your card company’s categories map to your bins. You can change all of it later.',
          },
          {
            kind: 'p',
            text: 'To switch budgets or start a new one, click the [budget name](budget-switcher) at the top left. The [dot](save-status) next to it shows whether your changes are saved.',
          },
          { kind: 'h', id: 'next', text: 'Then' },
          {
            kind: 'ol',
            items: [
              '[Import](import) a statement, or try the sample statements. See [Importing statements](@import).',
              'Sort the receipts in [your hand](hand). See [Throwing a receipt](@throwing).',
              'Look at the month on the [chalkboard](scoreboard). See [The month’s money](@months).',
            ],
          },
        ],
      },
      {
        id: 'import',
        title: 'Importing statements',
        target: 'import',
        blocks: [
          {
            kind: 'p',
            text: 'Download a CSV statement from your card company’s or bank’s website. Then click [Import](import) (or press `⌘O`), or drop the files anywhere on the window. You can also paste rows copied from a spreadsheet.',
          },
          {
            kind: 'p',
            text: 'The app recognizes Chase, Discover and Capital One card files, and Capital One bank account files. For any other bank, you map the file’s columns once, and the app recognizes files with the same headers from then on. See [Statement formats](@formats).',
          },
          {
            kind: 'p',
            text: 'Each file belongs to a card or a bank account, named by bank and last 4 digits, for example “Chase 4821”. The name is part of each transaction’s identity, so it cannot change after you import from it. Add them on the [Statements tab](tab-statements) or while importing. To import straight into one card, use the [Import… button](card-import) beside it. See [Cards](@cards).',
          },
          {
            kind: 'note',
            text: 'Statements that overlap do not count twice. The same purchase in two files is one transaction. See [Duplicates](@formats#dedupe).',
          },
          { kind: 'h', id: 'payments', text: 'Card payments' },
          {
            kind: 'p',
            text: 'Paying a card is not spending: the purchases on the card already are. So the app puts card payments in the [trash](trash) by itself, both the line on the card’s statement and the line on the bank’s. A bank line counts as a card payment only if it names the bank of a card you have added. A payment to any other card is a normal transaction, because the app does not have its purchases.',
          },
          {
            kind: 'p',
            text: 'Each one gets a note that names the other side, for example “Payment to Chase 4821”. If one is not a card payment, take it out of the trash and sort it: it stays where you put it. To sort all payments yourself, turn this off in Settings. The [Statements tab](tab-statements) lists payments that are [on one statement but missing from the other](payments-check).',
          },
          { kind: 'h', id: 'bank', text: 'Other bank transactions' },
          {
            kind: 'p',
            text: 'Everything else on a bank statement becomes a receipt. Some of it is already in your budget, and the app then suggests the trash and says why:',
          },
          {
            kind: 'ul',
            items: [
              'A paycheck, when the budget has regular income: the income already counts it.',
              'A payment with the same amount as a [recurring item](@recurring) in that month.',
              'Something with the same amount that you added by hand within a week.',
            ],
          },
        ],
      },
      {
        id: 'amazon',
        title: 'Naming Amazon receipts',
        target: 'amazon',
        blocks: [
          {
            kind: 'p',
            text: 'Amazon charges your card once per shipment, so one order can become several receipts that all say “AMAZON MKTPL”. The desktop app can look up what each one was for. Click **Name Amazon receipts…** in the [Import](import) window, or [the same button](amazon) on the [Statements tab](tab-statements), choose how far back to go, and sign in to Amazon in the window that opens if it asks. It scrolls back through your Amazon charges by itself, and tells you if Amazon’s list stopped before your oldest receipt.',
          },
          {
            kind: 'p',
            text: 'The app finds the order behind each receipt by its amount and date, and works out which items that charge paid for. It writes them on the receipt as a note, for example “Gel Hand Soap Refill”. If the charge paid for several items, the note lists each one with its price before tax. The receipt shows the first two lines; hover over it to read the rest. When more than one set of items fits, it asks you to pick. You can undo all of it with `⌘Z`.',
          },
          {
            kind: 'p',
            text: 'It only writes notes on receipts you already imported. It never adds a transaction, and it leaves receipts alone that already have a note. Receipts from another Amazon account are skipped: run it again with that account.',
          },
          {
            kind: 'p',
            text: 'If you use more than one Amazon account, click **Add…** beside **Amazon account** and give each one a name. Each account keeps its own sign-in on this computer, so you can switch without signing out. Amazon can still ask for the password again. **Forget…** signs an account out here and removes it from the list. Separate sign-ins need macOS 14 or later.',
          },
          {
            kind: 'note',
            text: 'You sign in on Amazon’s own page. Penny Pincher does not read or save your password, and it only reads your charges and orders. If Amazon changes its pages, this can stop working until the app is updated.',
          },
        ],
      },
    ],
  },
  {
    id: 'sorting',
    title: 'Sorting',
    pages: [
      {
        id: 'room',
        title: 'The room',
        view: 'sort',
        blocks: [
          {
            kind: 'p',
            text: 'Sorting happens in a room on the [Sort tab](tab-sort). The [bins](bin) stand on an oak floor in front of a painted wall. Each bin is a 3D plastic tote, seen from above, and the [wastebasket](trash), a round steel-mesh office bin, stands after the last one.',
          },
          {
            kind: 'p',
            text: 'Each [bin](bin) has a label: what is left of its budget this month (for example “$280 left of $400”), and its key. A bin that is over its budget shows how much it is over in red.',
          },
          {
            kind: 'p',
            text: 'A [pad of blank sticky notes](note-pad) lies on the floor in the top right corner, under the wall. See [Notes and the to-do list](@notes).',
          },
          { kind: 'h', id: 'wall', text: 'On the wall' },
          {
            kind: 'ul',
            items: [
              'A [calendar](calendar) for the month in view. Click it to browse months. See [Months](@months#browse).',
              'A [chalkboard](scoreboard) with the month’s numbers. See [The month’s money](@months).',
              'A slip taped to the chalkboard with the [Unsorted](unsorted) total: what is still in your hand this month. It does not count until you file it.',
              'A [to-do list](todo), and the sticky notes you stick up. See [Notes and the to-do list](@notes).',
              'A [closet](new-bin) with a spare grey bin on top of the bins you put away. Drag the spare out for a bin in this month only (see [One-month bins](@budget-tab#one-month)), or drag a bin in to put it away (see [Putting bins away](@arranging#closet)).',
              'A [light switch](snap) for snap to grid, and an outlet whose RESET button puts the bins back in rows. See [Moving bins](@arranging).',
              'A [sign](voice-sign) with what to say, when voice is on. See [Voice sorting](@voice).',
            ],
          },
          { kind: 'h', id: 'floor', text: 'At the bottom' },
          {
            kind: 'ul',
            items: [
              '[Your hand](hand): the receipts to sort. Point at one and its neighbours slide aside to show it.',
              'The [stack](deck): the receipts not yet dealt into your hand.',
              '[Sport mode](sport) and the [microphone](mic). See [Sport mode](@sport) and [Voice sorting](@voice).',
              '[Roll over](rollover): sends this month’s leftover into next month. See [Rolling over](@rollover).',
            ],
          },
        ],
      },
      {
        id: 'throwing',
        title: 'Throwing a receipt',
        view: 'sort',
        target: 'hand',
        blocks: [
          {
            kind: 'p',
            text: 'Every transaction is a thermal-printed receipt. When you pick one up, it crumples into a paper ball. Drop it on nothing and it smooths out again.',
          },
          { kind: 'h', id: 'ways', text: 'Three ways to throw' },
          {
            kind: 'ul',
            items: [
              '**Drag** the receipt onto a [bin](bin). The ball falls in where you let go.',
              '**Flick** it toward a bin. Aim assist picks the bin you are heading for, and the bin lights up before you let go.',
              '**Press** the bin’s key, shown as a key in the bin’s top right corner. The ball drops near the middle of the bin. `Enter` throws into the suggested bin.',
            ],
          },
          { kind: 'live', control: 'bin-keys' },
          { kind: 'h', id: 'other', text: 'Trash, skip and select' },
          {
            kind: 'ul',
            items: [
              '**Trash**: drag to the [wastebasket](trash), or press `Delete`. You can see the trashed receipts through its mesh. Trashed items do not count. Click the wastebasket to see them and restore one.',
              '**Skip**: press `Space` to send the selected receipt to the back of the queue. Or drop it on the [stack](deck) to put it at the bottom.',
              '**Select**: press `←` `→`, or point at a receipt. `Enter` then sorts the receipt under the pointer.',
              '**Accept all**: when several receipts have a suggestion, [Accept](accept-all) files them all into their suggested bins at once.',
            ],
          },
          {
            kind: 'note',
            text: 'Receipts are filed into the month of their date. The app opens on the month you last viewed. The first time, it opens on the oldest month that still has unsorted receipts.',
          },
        ],
      },
      {
        id: 'suggestions',
        title: 'Suggestions and rules',
        view: 'sort',
        blocks: [
          {
            kind: 'p',
            text: 'The app suggests a bin for each receipt. The first guess comes from the card company’s category, mapped to one of your bins on the [Rules tab](tab-rules). Once a vendor has gone to the same bin, that history takes over. After the second time, the app offers to make it a vendor rule.',
          },
          {
            kind: 'note',
            text: 'A suggestion only highlights a bin. You file each receipt yourself, except for [rules that sort for you](@suggestions#auto): throw it, press `Enter` to accept the suggestion, or use [Accept all](accept-all).',
          },
          { kind: 'h', id: 'learn', text: 'Teach a rule while you throw' },
          {
            kind: 'ul',
            items: [
              'Hold `Shift` while you throw to always suggest that bin for this vendor.',
              'Hold `Option` while you throw to always suggest that bin for this statement category.',
            ],
          },
          {
            kind: 'p',
            text: 'While you hold the key, the part of the receipt that will be learned is highlighted. This works with drags, flicks and bin keys. To see and change every rule, see [The Rules tab](@rules).',
          },
          { kind: 'h', id: 'auto', text: 'Rules that sort for you' },
          {
            kind: 'p',
            text: 'For bills that always go to one bin, a rule can file the receipt when you import it. Turn on **Sort for me** beside a vendor or description rule on the [Rules tab](tab-rules). Give the rule an amount if the vendor gets other payments too: a rule for $1,600 to your landlord files the rent, and any other amount waits in your hand.',
          },
          {
            kind: 'p',
            text: 'When a vendor goes to the same bin twice with the same amount, the app offers to make this rule for you. Refunds, deposits, and payments that a [recurring item](@recurring) already counts are never sorted by a rule. Receipts you already have do not move.',
          },
        ],
      },
      {
        id: 'splitting',
        title: 'Splitting a transaction',
        view: 'sort',
        target: 'card-split',
        blocks: [
          {
            kind: 'p',
            text: 'One purchase can belong to several bins. Click the [split button](card-split) on the selected receipt, or press `/`, and type a comma-separated list:',
          },
          {
            kind: 'ul',
            items: [
              '`30, 50%, rest to rent`',
              'A number is dollars. A percent, or a word like half or a third, is a share of the total.',
              'A bin name after a part throws that part into the bin.',
              'Parts without a bin, and whatever the list does not use up, go back to your hand.',
            ],
          },
          {
            kind: 'p',
            text: '_Detailed…_ opens the full split dialog, where you set each part’s amount, bin and note.',
          },
          {
            kind: 'p',
            text: 'When the receipt’s note lists items with prices, a shiny [gold coin](card-split-items) appears beside the split button. One click makes one receipt per item, each with its own name as its note. Type the note yourself, for example `soap 5, soldering iron 9.99` (cents and `$` are optional), or let the app fill it in for [Amazon receipts](@amazon). Tax, shipping and discounts are shared out by price, so the parts add up to the total. Any other split keeps the whole receipt’s note on every part, unless you give a part its own.',
          },
        ],
      },
      {
        id: 'editing',
        title: 'Editing and adding',
        blocks: [
          {
            kind: 'ul',
            items: [
              '**Edit**: double-click a receipt, or press `E`. You can change the description, amount and date. The statement file does not change. **View in statement** opens the statement file it came from, with its row highlighted.',
              '**Write a note**: click the [space under the total](card-note) on the selected receipt and write. Press `Enter` or click away to keep it, `Shift+Enter` for a new line, `Esc` to leave it as it was. You can still drag the receipt from there.',
              '**Splits, more**: right-click any receipt or row.',
              '**Add a transaction**: the **+** on a [bin](bin), or the **+** at the top right of its open list of transactions, adds one there. [+](new-txn) in the header, or `N`, adds one anywhere.',
              '**Money in**: start the amount with a plus sign, for example `+50` for a gift, a sale or a refund. A plain number is a cost. Money in that belongs to no bin goes to _Extra cash_.',
              '**Undo and redo**: `⌘Z` and `⇧⌘Z`. Every change to the budget can be undone, also one made from this guide. Settings, such as sport mode, are not part of undo.',
            ],
          },
        ],
      },
      {
        id: 'bin-contents',
        title: 'Looking inside a bin',
        view: 'sort',
        target: 'bin',
        blocks: [
          {
            kind: 'p',
            text: 'Click a [bin](bin) to see its receipts for the month. Each is folded down to one line: vendor, date and amount. Hover one to unfold the whole receipt.',
          },
          {
            kind: 'ul',
            items: [
              'Click a receipt to send it back to your hand.',
              'Drag it to another bin, the trash, or your hand.',
              '**Remove all** sends every receipt back to your hand, except recurring items.',
            ],
          },
          {
            kind: 'p',
            text: 'Receipts lie in each bin as a pile of paper balls, behind the front wall. A full bin looks full.',
          },
        ],
      },
      {
        id: 'arranging',
        title: 'Moving bins',
        view: 'sort',
        target: 'board',
        blocks: [
          {
            kind: 'p',
            text: 'Drag a [bin](bin), or the [wastebasket](trash), anywhere on the floor. From then on each bin stays where you put it, and the view zooms to fit them all. The view holds still while you drag, and zooms to fit them all again when you let go, so you can spread bins as far apart as you like, a screen’s width at a time. A bin dropped low, over your hand, lands on the floor just above it.',
          },
          {
            kind: 'p',
            text: 'The [light switch](snap) puts bins on a grid. Turning it on moves every bin to the nearest free cell. The light switch is up when snap is on. Press RESET on the outlet low on the wall beside it to put every bin back in its category row (its light is red while any bin has been moved). So does right-click on a bin → _Arrange bins by category_.',
          },
          { kind: 'live', control: 'snap' },
          {
            kind: 'p',
            text: 'The balls inside feel the move. Shake a full bin and some fly out, land on the floor, and fly back in when you put the bin down.',
          },
          { kind: 'h', id: 'closet', text: 'Putting bins away' },
          {
            kind: 'p',
            text: 'Drag a [bin](bin) up into the [closet](new-bin) in the wall to put it away (or right-click it → _Put away in the closet_). It leaves the floor in every month and stands in the closet’s stack, in its color. Its receipts stay in it, but they no longer count: not in its month’s spending, not in the plan, and not in what rolls over. Its rules stop filing into it.',
          },
          {
            kind: 'p',
            text: 'Click the closet for its tag: the spare bin, then each bin put away, with how many receipts it holds. Drag one off the tag onto the floor to take it out where you drop it, or click it to put it back beside its category. Its receipts count again. Putting bins away is shared with your other computers.',
          },
          {
            kind: 'p',
            text: 'To empty a bin instead, click it and press **Remove all**: its receipts go back to your hand.',
          },
          {
            kind: 'note',
            text: 'Each computer keeps its own arrangement. It is not shared with other computers.',
          },
        ],
      },
      {
        id: 'sport',
        title: 'Sport mode',
        view: 'sort',
        target: 'sport',
        blocks: [
          {
            kind: 'p',
            text: 'Sport mode turns off aim assist. A receipt you release above your hand, or flick upward, is thrown at your hand’s speed. It lands wherever physics puts it. A desk fan blows it sideways and changes after every throw. A miss bounces and comes back to your hand. Sticky notes in your hand are thrown the same way.',
          },
          { kind: 'live', control: 'sport' },
          { kind: 'note', text: 'While it is on, the button shows your streak and how many throws went in.' },
        ],
      },
      {
        id: 'voice',
        title: 'Voice sorting',
        view: 'sort',
        target: 'mic',
        blocks: [
          {
            kind: 'p',
            text: 'Say a bin’s name and the selected receipt goes there. Speech is recognized on this computer only; audio never leaves it. The [microphone button](mic) turns voice on. It is always off when the app starts.',
          },
          { kind: 'h', id: 'say', text: 'What to say' },
          {
            kind: 'ul',
            items: [
              'A bin name: “groceries”. Also “trash”, “skip” and “undo”.',
              'A split: “half to groceries and half to rent”, “30 percent to savings and the rest to fun”, “20 dollars in gas”. What is left stays in your hand.',
              'Hold the **`** key while you talk (push to talk), or set voice to listen all the time.',
              'Listening all the time needs a keyword by default (“sort to groceries”), so conversation does not sort receipts. The keyword can come mid-sentence (“okay, sort to rent”) or just before a pause (“sort to… rent”). With the keyword on, start a split with “split”.',
            ],
          },
          { kind: 'h', id: 'which', text: 'When two bins sound alike' },
          {
            kind: 'p',
            text: 'Give a bin other names to say in the _Voice nicknames_ column on the [Budget tab](tab-budget). The app warns when two bins sound alike. When two bins fit about equally, it asks “which one?”. Answer within 8 seconds with any word that tells them apart, or click one. Anything else cancels the question.',
          },
          { kind: 'h', id: 'settings', text: 'Settings' },
          { kind: 'live', control: 'voice-settings' },
          {
            kind: 'note',
            text: 'Voice needs a speech model. Download it once with the button above (528 MB). It works on Macs with Apple silicon. The first time you turn voice on, macOS asks whether Penny Pincher may use the microphone.',
          },
        ],
      },
      {
        id: 'notes',
        title: 'Notes and the to-do list',
        view: 'sort',
        blocks: [
          { kind: 'h', id: 'sticky', text: 'Sticky notes' },
          {
            kind: 'p',
            text: 'A [pad of blank notes](note-pad) lies on the floor in the top right corner. Pull its top sheet: it peels up off the pad, and when you pull far enough it comes away in your hand. Let go before that and it flaps back down. Stick the sheet anywhere on the wall, even over something else. The note is made when you let go, with nothing written on it. Each sheet is a different color.',
          },
          {
            kind: 'ul',
            items: [
              'Click a note on the wall to write on it. Press Enter or click away to keep it. A note with nothing written on it is kept too, so you can leave one blank. Drag a note to move it. Right-click it for its color.',
              'A note is paper, like a receipt. Drag a note, or a sheet off the pad, into your hand: it joins the fan of cards at its left end. It is dealt, raised when you point at it, picked up, dragged and thrown like a receipt. While a note is raised, the keys do not sort a receipt.',
              'A note stays flat over the wall and over your hand. Anywhere else it crumples into a ball. Drop it on a bin or the trash, or flick it toward one, like a receipt. It holds no money.',
              'A bin’s list shows a note as a note. Click it there to stick it back on the wall.',
            ],
          },
          { kind: 'h', id: 'todo', text: 'To-do list' },
          {
            kind: 'p',
            text: 'The lined [notepad](todo) is a to-do list. Click it to add tasks, tick them off, or edit the whole list as text. Changes save as you type; you do not need to press Enter. Click the notepad again to close the list. It is the plain text file `todo.txt` in the budget’s folder, so a text editor can change it too. It is not part of undo.',
          },
          {
            kind: 'note',
            text: 'Notes and the to-do list are part of the budget, so everyone who shares it sees them.',
          },
        ],
      },
    ],
  },
  {
    id: 'money',
    title: 'Money and months',
    pages: [
      {
        id: 'months',
        title: 'The month’s money',
        target: 'scoreboard',
        blocks: [
          {
            kind: 'p',
            text: 'Each month’s money is its income, plus last month’s leftover if it was rolled over, plus extra cash. The [chalkboard](scoreboard) on the wall shows what is available, what is spent and what is remaining (for example “$600 remaining of $4,000”).',
          },
          {
            kind: 'ul',
            items: [
              '**Income** is planned on the [Budget tab](tab-budget). See [Income](@income).',
              '**Rollover** is last month’s leftover or overspend, if you sent it. See [Rolling over](@rollover).',
              '**Extra cash** is money in that belongs to no bin: a gift, a sale, cash back. Add it with [+](new-txn) and pick _Extra cash_ in the bin list. The chalkboard then shows it; click it there to see it.',
            ],
          },
          {
            kind: 'p',
            text: 'Receipts in your hand do not count until you file them. Their total is on the [Unsorted](unsorted) slip taped to the chalkboard.',
          },
          { kind: 'h', id: 'browse', text: 'Changing month' },
          {
            kind: 'p',
            text: 'Click the [calendar](calendar) on the wall (or the [month name](month-picker) on other tabs) for the month browser. Scroll through time, type a month, or jump to this month. You can also press `[` and `]`, use the calendar’s ‹ › tabs, or swipe sideways with two fingers over the bins.',
          },
          { kind: 'live', control: 'month' },
        ],
      },
      {
        id: 'rollover',
        title: 'Rolling over',
        target: 'rollover',
        blocks: [
          {
            kind: 'p',
            text: 'The [Roll over](rollover) switch sends the month’s leftover, or overspend, into next month. It is off by default, so a month keeps its leftover. Switch it off again to take the money back. It works for any month, also one before the budget’s first month.',
          },
          { kind: 'live', control: 'rollover' },
          { kind: 'h', id: 'bins', text: 'Bins that keep their leftover' },
          {
            kind: 'p',
            text: 'Normally a bin’s leftover goes to the general surplus. A bin set to _Rolls over_ (⤵ on the [Budget tab](tab-budget)) carries its leftover into the same bin next month instead, when the month is rolled over. So it accumulates.',
          },
        ],
      },
      {
        id: 'savings',
        title: 'Savings bins',
        blocks: [
          {
            kind: 'p',
            text: 'A savings bin holds money instead of spending it. A + receipt puts money in; a cost is paid out of the savings. Turn a bin into a savings bin on the [Budget tab](tab-budget).',
          },
          {
            kind: 'ul',
            items: [
              'The bin shows what went in this month against its monthly target. It is red until the target is reached.',
              'Below that is its running balance, which carries over every month. This is useful for tracking a bank account.',
              'A bank transfer turns around by itself: money that leaves your bank for an investment company or another of your accounts raises the savings. Any other bank payment you drop there is a bill paid from savings. If the app gets it wrong, edit the amount: type `+` in front for money in, or leave it out for a cost.',
              'Money put into savings counts as leaving the month’s money. Costs paid from savings do not touch the month.',
            ],
          },
        ],
      },
      {
        id: 'recurring',
        title: 'Recurring items',
        blocks: [
          {
            kind: 'p',
            text: 'Some things are paid every month but never show up on a statement you import, such as rent paid from a bank account you do not import. Add them as recurring items inside a bin. Each month gets its own copy, filed automatically.',
          },
          {
            kind: 'ul',
            items: [
              'Add one with ↻ in a bin’s **+** popup, with right-click on a bin → _Add recurring item_, or with the ↻ button on a bin’s row on the [Budget tab](tab-budget).',
              'A price change applies from the month you edit it in, or to that month only. Earlier months keep the old amount.',
              'If a card charge or bank payment duplicates a recurring item in some month, trash one of them for that month. If it does every month, delete the recurring item.',
            ],
          },
        ],
      },
    ],
  },
  {
    id: 'tabs',
    title: 'Setting up',
    pages: [
      {
        id: 'budget-tab',
        title: 'Bins, budgets and categories',
        view: 'budget',
        target: 'tab-budget',
        blocks: [
          {
            kind: 'p',
            text: 'The [Budget tab](tab-budget) holds the plan for the month in view. Bins are grouped into categories. A category’s color is the base color, and each bin is a shade of it.',
          },
          { kind: 'h', id: 'scope', text: 'This month or from now on' },
          {
            kind: 'p',
            text: 'Budget, income and recurring edits apply from the selected month onward, or to that month only. Earlier months always keep their amounts.',
          },
          { kind: 'live', control: 'budget-scope' },
          { kind: 'h', id: 'bins', text: 'A bin’s settings' },
          {
            kind: 'ul',
            items: [
              '**Icon, name, shade**: how the bin looks. Double-click the shade for the automatic one.',
              '**Hotkey**: the key that throws the selected receipt into this bin. Click it, then press a key.',
              '**Budget**: the monthly amount. The [table](budget-table) also shows what is spent and left this month.',
              '**↻**: add a recurring item. See [Recurring items](@recurring).',
              '**⤵ Rolls over**: the bin keeps its leftover. See [Rolling over](@rollover#bins).',
              '**Savings**: the bin holds money. See [Savings bins](@savings).',
              '**Off budget**: the bin is tracked but does not count toward the budget, for example reimbursable work expenses.',
              '**Voice nicknames**: other ways to say the bin. See [Voice sorting](@voice#which).',
            ],
          },
          { kind: 'h', id: 'order', text: 'Changing the order' },
          {
            kind: 'p',
            text: 'Drag a bin by its color bar to move it up or down, or into another category. Drag a category by the ⠿ grip before its color. While you drag a category, every category folds to its name, so the list is short. The rows move as you drag to show where the drop lands. Press `Escape` to cancel. Each move is one step to undo.',
          },
          {
            kind: 'p',
            text: 'With the keyboard: click the color bar or the grip (or move to it with `Tab`), then press `↑` or `↓`. A bin at the top or bottom of its category moves into the next category.',
          },
          {
            kind: 'p',
            text: 'The [line under the table](budget-foot) compares what you planned with your income, and shows how much is not given to any bin yet.',
          },
          { kind: 'h', id: 'one-month', text: 'One-month bins' },
          {
            kind: 'p',
            text: 'The [closet](new-bin) in the wall adds a bin for the month in view only, for a wedding or a move. Drag the spare grey bin out of it onto the floor and write its name on the label: it stands where you dropped it (or in the nearest free spot). Or click the closet and pick _New bin…_ on its tag. The bin shows and counts only in that month. Right-click it to delete it.',
          },
          { kind: 'h', id: 'this-budget', text: 'This budget' },
          { kind: 'live', control: 'budget-settings' },
        ],
      },
      {
        id: 'income',
        title: 'Income',
        view: 'budget',
        target: 'income',
        blocks: [
          {
            kind: 'p',
            text: 'Income is planned per month, like budgets. A change applies from the month in view onward, or to that month only. Set an end month for income that stops.',
          },
          { kind: 'live', control: 'income' },
          {
            kind: 'note',
            text: 'Money that comes in once, such as a gift, is extra cash, not income. See [The month’s money](@months).',
          },
        ],
      },
      {
        id: 'cards',
        title: 'Cards and bank accounts',
        view: 'statements',
        target: 'cards',
        blocks: [
          {
            kind: 'p',
            text: 'Each card or bank account is named by bank and last 4 digits. The name is part of each imported transaction’s identity, so it cannot change after you import from it. One with imported statements cannot be removed.',
          },
          {
            kind: 'p',
            text: 'A card’s layout tells the importer which statement format the card exports, so files are matched to the right card. If the file or its name has the last 4 digits, those decide. A card’s [Import… button](card-import) imports files to that card, whatever their layout.',
          },
          { kind: 'live', control: 'cards' },
        ],
      },
      {
        id: 'rules',
        title: 'The Rules tab',
        view: 'rules',
        target: 'tab-rules',
        blocks: [
          {
            kind: 'p',
            text: 'Rules decide which bin the app suggests. You file each receipt yourself, unless the rule has [Sort for me](@suggestions#auto) on. They are checked in this order: vendor and description rules, then the statement’s type, then your filing history, then card categories.',
          },
          {
            kind: 'ul',
            items: [
              '[Card categories](category-map): every category your cards use, and its bin. New categories from any card appear here.',
              '[Other rules](rule-list): vendor, description and type rules, each for any amount or one exact amount, with how many transactions each one matches.',
              '[The tester](rule-tester): type a statement description to see which rule catches it.',
            ],
          },
          {
            kind: 'p',
            text: 'You can also make rules while sorting. See [Suggestions and rules](@suggestions).',
          },
        ],
      },
      {
        id: 'statements-tab',
        title: 'The Statements tab',
        view: 'statements',
        target: 'tab-statements',
        blocks: [
          {
            kind: 'p',
            text: 'The [Statements tab](tab-statements) has one section per card, with its files grouped by year. Click a year to open it, and click a file to see its transactions. To jump to one transaction’s row, use **View in statement** in its edit window. Your [cards](cards) are listed below the files, each with an [Import… button](card-import).',
          },
          {
            kind: 'p',
            text: 'Removing a file deletes the transactions that no other file has, with their sorting, edits and splits. The app asks first and says how many. Importing the file again brings them back unsorted.',
          },
        ],
      },
      {
        id: 'calendar-tab',
        title: 'The Calendar tab',
        view: 'calendar',
        target: 'tab-calendar',
        blocks: [
          {
            kind: 'p',
            text: 'The [Calendar tab](tab-calendar) shows, for each card, which months its statements cover. Each [box](calendar-grid) is one month. The [key](calendar-legend) at the top says what the boxes mean:',
          },
          {
            kind: 'ul',
            items: [
              'A plain box: a statement covers that month.',
              'A dashed red box with **?**: no statement covers that month, so its purchases are missing. Import that month’s statement.',
              'An orange number: receipts from that month still to sort.',
              '**×2**: two files cover that month. Overlapping files do not count twice.',
            ],
          },
          {
            kind: 'p',
            text: 'Click a month to list the files that cover it, or to sort that month.',
          },
        ],
      },
      {
        id: 'ledger',
        title: 'The Ledger tab',
        view: 'ledger',
        target: 'tab-ledger',
        blocks: [
          {
            kind: 'p',
            text: 'The [Ledger tab](tab-ledger) is a table of every transaction, for this month or all months. Search it, sort it by any column, and filter it by bin.',
          },
          {
            kind: 'ul',
            items: [
              'Select several rows to move them to another bin at once.',
              '[Export](ledger-export) saves the rows you see as a CSV file.',
            ],
          },
        ],
      },
    ],
  },
  {
    id: 'data',
    title: 'Your data',
    pages: [
      {
        id: 'data-folder',
        title: 'Where your data lives',
        blocks: [
          {
            kind: 'p',
            text: 'Everything is stored in one data folder on this computer. Each budget is a folder in it:',
          },
          { kind: 'live', control: 'data-folder' },
          {
            kind: 'ul',
            items: [
              '`statements/`: every imported statement, saved as it was, one file per import. Removed ones go to `statements/.trash/`.',
              '`state.<computer>.json`: one computer’s copy of the budget: income, cards, bins, categories, budgets, rules, assignments, notes, splits, recurring items, plus that computer’s settings.',
              '`todo.txt`: the shared to-do list, one task per line (`- [ ] task`, `- [x] done`).',
              '`backups/<computer>/`: daily copies of that computer’s file and of the to-do list. See [Backups](@backups).',
              '`budget.json`: when the budget was made.',
            ],
          },
          { kind: 'h', id: 'record', text: 'Statements are the record' },
          {
            kind: 'p',
            text: 'Transactions are not stored. Every time the app loads, and whenever its window gets focus, it reads all the statement files again. So you can drop CSV files straight into `statements/`, or edit one (for example to fill in your `Category (me)` column), and the app picks up the change.',
          },
          {
            kind: 'note',
            text: 'If the app runs in a browser with no server, it keeps everything in the browser’s storage instead.',
          },
        ],
      },
      {
        id: 'formats',
        title: 'Statement formats',
        blocks: [
          { kind: 'p', text: 'Four formats are built in:' },
          {
            kind: 'ul',
            items: [
              '**Chase CSV**: Transaction Date, Post Date, Description, Category, Type, Amount. Purchases are negative.',
              '**Discover CSV**: Trans. Date, Post Date, Description, Amount, Category. Purchases are positive.',
              '**Capital One card CSV**: Transaction Date, Posted Date, Card No., Description, Category, Debit, Credit.',
              '**Capital One bank account CSV**: Account Number, Transaction Description, Transaction Date, Transaction Type, Transaction Amount, Balance. The type says Debit or Credit.',
            ],
          },
          {
            kind: 'p',
            text: 'Files can be separated by commas, tabs or semicolons. A `Category (me)` column, when there is one, takes priority over the statement’s own category.',
          },
          { kind: 'h', id: 'new', text: 'Another bank' },
          {
            kind: 'p',
            text: 'Import the file and pick _New format…_ in the Format menu. Map the columns (date, description, amount or debit and credit, categories, type), choose how purchases are signed and whether it is a card or a bank account, and import. The format is saved, and is listed on the [Statements tab](tab-statements).',
          },
          { kind: 'h', id: 'dedupe', text: 'Duplicates' },
          {
            kind: 'p',
            text: 'Each row gets an identity from its card, date, amount, description, and how many identical rows came before it in the same file. So the same purchase in two overlapping statements counts once, while two real identical purchases on the same day both count.',
          },
        ],
      },
      {
        id: 'sharing',
        title: 'Sharing between computers',
        blocks: [
          {
            kind: 'p',
            text: 'Two or more computers can share one budget through a small sync server. Every computer keeps its own full copy and works from it, also offline. The app syncs in the background every 30 seconds while its window is visible, a few seconds after a change, and when the window gets focus.',
          },
          { kind: 'live', control: 'sync' },
          { kind: 'h', id: 'private', text: 'The server cannot read your budget' },
          {
            kind: 'p',
            text: 'A **pairing code** holds the server’s address, a token that lets a computer in, and a key. The app encrypts each file with that key before it uploads it. The key never leaves your computers. Anyone with the pairing code can read and change the budget, so send it privately. _Add a computer…_ above shows it.',
          },
          {
            kind: 'p',
            text: 'You join a server with an **invite** from whoever runs it. An invite holds no key: your own computer makes the token and the key. An invite works once, for 14 days by default. To run a server yourself, see `docs/sync-server.md` in the source.',
          },
          { kind: 'h', id: 'merge', text: 'When two people change things' },
          {
            kind: 'ul',
            items: [
              'Changes are combined item by item: one bin, one transaction’s bin, one month’s budget for one bin. Changes to different items always combine. If two people change the same item, the later change wins.',
              'If a statement file changes on two computers at once, both versions are kept, the second under a new name.',
              'If the to-do list changes on two computers at once, the two are merged line by line.',
              'Settings, such as sport mode and voice, and where the bins stand, stay on each computer.',
              'If another computer saved with a newer version of the app, this one stops saving and asks you to update.',
            ],
          },
        ],
      },
      {
        id: 'backups',
        title: 'Backups',
        target: 'settings',
        blocks: [
          {
            kind: 'p',
            text: 'Each computer keeps daily copies of its file in the budget’s `backups` folder: the last 7 days, then one a week for 4 weeks, then one a month for a year. The to-do list is copied the same way (`todo-<day>.txt`), before the first change of each day, whether you made the change or it came from another computer.',
          },
          {
            kind: 'p',
            text: '**Export backup** writes everything, statement files included, to one file. **Restore…** loads one back and replaces your bins, budgets, rules and assignments.',
          },
          { kind: 'live', control: 'backup' },
        ],
      },
      {
        id: 'updates',
        title: 'Updates',
        blocks: [
          {
            kind: 'p',
            text: 'The desktop app updates itself. When a new release is out, a strip under the header offers **Update and restart**.',
          },
          { kind: 'live', control: 'updates' },
        ],
      },
    ],
  },
  {
    id: 'reference',
    title: 'Reference',
    pages: [
      {
        id: 'shortcuts',
        title: 'Keyboard shortcuts',
        target: 'guide-button',
        blocks: [
          { kind: 'live', control: 'shortcuts' },
          { kind: 'h', id: 'bins', text: 'Your bins' },
          { kind: 'live', control: 'bin-keys' },
          { kind: 'note', text: 'Change a bin’s key in the Hotkey column on the [Budget tab](tab-budget).' },
        ],
      },
      {
        id: 'settings',
        title: 'Settings',
        target: 'settings',
        blocks: [
          {
            kind: 'p',
            text: 'These are the same settings as in [Backup & settings](settings). They belong to this computer and are not shared.',
          },
          { kind: 'live', control: 'behavior' },
        ],
      },
    ],
  },
];
