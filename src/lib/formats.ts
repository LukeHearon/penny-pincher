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
    name: 'Chase CSV (Transaction Date · Type · Amount)',
    builtin: true,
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
    name: 'Discover CSV (Trans. Date · Amount)',
    builtin: true,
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

/**
 * Statement categories seen from card companies so far. Setup and the Rules page offer these for
 * mapping before they ever show up; any other category that appears in a statement is listed too.
 */
export const KNOWN_CATEGORIES = [
  'Groceries',
  'Supermarkets',
  'Food & Drink',
  'Restaurants',
  'Gas',
  'Gasoline',
  'Automotive',
  'Bills & Utilities',
  'Home',
  'Shopping',
  'Merchandise',
  'Services',
  'Health & Wellness',
  'Personal',
  'Entertainment',
  'Travel',
  'Travel/ Entertainment',
  'Gifts & Donations',
  'Education',
  'Fees & Adjustments',
  'Payments and Credits',
];

/** Words in a bin name that suggest it fits a statement category (for first-guess mappings). */
export const CATEGORY_HINTS: Record<string, string[]> = {
  Groceries: ['grocer', 'supermarket', 'food'],
  Supermarkets: ['grocer', 'supermarket', 'food'],
  'Food & Drink': ['dining', 'restaurant', 'eating', 'coffee', 'fun', 'food'],
  Restaurants: ['dining', 'restaurant', 'eating', 'coffee', 'fun'],
  Gas: ['gas', 'fuel', 'transport'],
  Gasoline: ['gas', 'fuel', 'transport'],
  Automotive: ['car', 'auto', 'vehicle', 'sundry', 'misc'],
  'Bills & Utilities': ['utilit', 'bill'],
  Home: ['home', 'household', 'sundry', 'misc'],
  Shopping: ['shopping', 'sundry', 'misc'],
  Merchandise: ['shopping', 'sundry', 'misc'],
  Services: ['services', 'sundry', 'misc'],
  'Health & Wellness': ['health', 'medical', 'sundry'],
  Personal: ['personal', 'sundry', 'misc'],
  Entertainment: ['entertain', 'fun'],
  Travel: ['travel', 'trip', 'vacation', 'fun'],
  'Travel/ Entertainment': ['travel', 'entertain', 'fun'],
  'Gifts & Donations': ['giving', 'gift', 'donat', 'generos'],
  Education: ['education', 'school', 'sundry'],
  'Fees & Adjustments': ['fee', 'sundry', 'misc'],
};

/** First guess at the bin for a statement category: the first bin whose name has a hint word. */
export function guessCategoryBin(category: string, bins: { id: string; name: string }[]): string | null {
  if (/payment/i.test(category)) return 'trash';
  const hints = CATEGORY_HINTS[category] ?? [category.toLowerCase().split(/[^a-z]+/)[0]].filter(Boolean);
  for (const h of hints) {
    const b = bins.find((x) => x.name.toLowerCase().includes(h));
    if (b) return b.id;
  }
  return null;
}
