import { cleanText } from './text';

/**
 * Payment processors / aggregators that prefix the real merchant name:
 * "SQ *DAILY GRIND", "TST* PIZZA PLACE", "FSP*THE CORNER CELLAR", "PAYPAL *STEAM".
 */
const PROCESSORS = new Set([
  'SQ', 'SQU', 'TST', 'FSP', 'SP', 'PP', 'PAYPAL', 'PY', 'IN', 'BT', 'CKO', 'DD', 'EB', 'WPY', 'SMK',
  'GOOGLE', 'GGL', 'POS', 'PAR', 'CLOVER', 'CLV', 'TOAST', 'SPO', 'SUMUP', 'ZETTLE', 'IZ', 'PMT', 'APLPAY',
  'CHECKCARD', 'PURCHASE', 'DEBIT', 'ACH', 'RECURRING',
]);

const STATES = new Set(
  ('AL AK AZ AR CA CO CT DE FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND ' +
    'OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY DC PR').split(' '),
);

/**
 * Reduce a statement description to a stable vendor key, so different visits to
 * the same merchant look alike:
 *   "FRESHMART #118 SPRINGFIELD IL"          -> "FRESHMART"
 *   "SQ *MAPLE'S MAIN ST CAF"        -> "MAPLE'S MAIN ST CAF"
 *   "BIGBOX 00012345678 SPRINGFIELD IL"   -> "BIGBOX"
 *   "LYFT *RIDE FRI 9PM 5550104477 CA" -> "LYFT"
 */
export function vendorKey(description: string): string {
  let s = cleanText(description).toUpperCase();
  // Bank accounts: "WITHDRAWAL FROM X" and "DEPOSIT FROM X" are about X, and your own memo can stand in
  // front. Transfers between your own accounts ("... XXXXXXX1234") keep their direction.
  s = s.replace(/^.* - (?=((PREAUTHORIZED )?(WITHDRAWAL|DEPOSIT) (FROM|TO)|CHECK DEPOSIT|ZELLE MONEY) ?)/, '');
  if (!/X{4,}\d+$/.test(s)) s = s.replace(/^(PREAUTHORIZED )?(WITHDRAWAL|DEPOSIT) FROM /, '');
  if (!s) return '';

  // Processor prefixes and "MERCHANT*REFERENCE" patterns.
  const star = s.indexOf('*');
  if (star > 0) {
    const left = s.slice(0, star).trim();
    const right = s.slice(star + 1).trim();
    if (right && (PROCESSORS.has(left) || left.length <= 2)) s = right;
    else if (left) s = left;
  }

  // Store numbers: everything from "#123" onward.
  s = s.replace(/\s*#\s*\d.*$/, '');

  // Cut at the first later token that contains a digit (store ids, phone numbers, ref codes).
  const tokens = s.split(' ').filter(Boolean);
  const cut = tokens.findIndex((t, i) => i > 0 && /\d/.test(t));
  let kept = cut === -1 ? tokens : tokens.slice(0, cut);

  // Trailing state code ("... SPRINGFIELD IL").
  if (kept.length >= 3 && STATES.has(kept[kept.length - 1])) kept = kept.slice(0, -1);

  s = kept.join(' ');
  s = s.replace(/^[^A-Z0-9]+|[^A-Z0-9)']+$/g, '').trim();
  return s || cleanText(description).toUpperCase();
}
