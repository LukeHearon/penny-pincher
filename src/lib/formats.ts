import type { ImportFormat } from './types';

/**
 * Built-in statement formats. To support a new export permanently, add an entry here
 * (or use "New format" in the Import dialog, which saves it to your data instead).
 *
 * - `match`: headers that must all appear for the format to be auto-detected.
 * - `columns`: which header feeds which field. A list means "first one present wins".
 * - `sign`: 'spend-negative' if purchases are negative numbers, 'spend-positive' if purchases are positive.
 */
export const BUILTIN_FORMATS: ImportFormat[] = [
  {
    id: 'builtin-card-a',
    name: 'Card A (Transaction Date · Type · Amount)',
    builtin: true,
    account: 'Card A',
    match: ['Transaction Date', 'Post Date', 'Description', 'Type', 'Amount'],
    columns: {
      date: 'Transaction Date',
      postDate: 'Post Date',
      description: 'Description',
      category: ['Category (auto)', 'Category'],
      myCategory: ['Category (me)', 'My Category'],
      type: 'Type',
      amount: 'Amount',
      memo: 'Memo',
    },
    sign: 'spend-negative',
    dateFormat: 'auto',
  },
  {
    id: 'builtin-card-b',
    name: 'Card B (Trans. Date · Amount)',
    builtin: true,
    account: 'Card B',
    match: ['Trans. Date', 'Post Date', 'Description', 'Amount'],
    columns: {
      date: 'Trans. Date',
      postDate: 'Post Date',
      description: 'Description',
      category: ['Category (auto)', 'Category'],
      myCategory: ['Category (me)', 'My Category'],
      amount: 'Amount',
    },
    sign: 'spend-positive',
    dateFormat: 'auto',
  },
];
