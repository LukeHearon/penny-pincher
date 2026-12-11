/** The keyboard shortcuts, as the guide lists them: [keys, what they do]. Bin keys are listed separately, from the budget. */
export const SHORTCUTS: [string, string][] = [
  ['1 … 0, -', 'Throw the selected card into that bin (keys are set per bin)'],
  ['Enter', 'Throw into the suggested bin'],
  ['⇧ + bin key / ⇧ Enter', '…and always suggest that bin for this vendor'],
  ['⌥ + bin key / ⌥ Enter', '…and always suggest that bin for this statement category'],
  ['Delete', 'Trash the selected card'],
  ['Space', 'Skip (send to the back of the queue)'],
  ['← →', 'Select card'],
  ['E  ·  /', 'Edit  ·  split the selected card (30, 50%, rest to rent)'],
  ['[  ]', 'Previous / next month (or swipe sideways on the bins)'],
  ['N', 'New transaction'],
  ['⌘O', 'Import statements'],
  ['⌘Z  ·  ⇧⌘Z', 'Undo · redo'],
  ['`  (hold)', 'Voice: say a bin name (turn voice on with the mic button)'],
  ['?', 'Open or close this guide'],
  ['Esc', 'Back to the Sort tab; in the guide, close it'],
];
