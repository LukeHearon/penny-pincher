// Makes a pairing code for a sync server, and the config.php line that lets it in.
//   npm run sync-setup -- https://example.com/penny/sync.php [vault-name]
// Writes sync-server/private/config.php (gitignored; adds to it if it's there) and prints the code.
// The server keeps only a hash of the token, so config.php holds no secret.
import fs from 'node:fs';
import path from 'node:path';
import { formatPairing, newPairing, sha256Hex } from '../src/lib/vault';

const [url, vaultName = 'household'] = process.argv.slice(2).filter((a) => a !== '--');
if (!url || !/^https:\/\//.test(url) || !/^[a-z0-9-]{1,40}$/.test(vaultName)) {
  console.error('Usage: npm run sync-setup -- https://your.site/penny/sync.php [vault-name: a-z, 0-9, -]');
  process.exit(1);
}

const pairing = newPairing(url);
const hash = await sha256Hex(pairing.token);
const file = path.join(import.meta.dirname, '../sync-server/private/config.php');
fs.mkdirSync(path.dirname(file), { recursive: true });
const line = `    '${hash}' => '${vaultName}',`;
const head = `<?php
// Penny Pincher sync server settings. Upload to the folder that CONFIG in sync.php names,
// outside public_html. Each line under vaults lets one pairing code in: the hash of its token
// and the folder its files go in. Remove a line to lock that code out.
return [
  // Where the vaults are kept. Default: a vaults folder next to this file.
  // 'data' => '/home/you/penny-sync/vaults',
  'vaults' => [
`;
const text = fs.existsSync(file) ? fs.readFileSync(file, 'utf8').replace(/(\n\s*'vaults' => \[\n)/, `$1${line}\n`) : `${head}${line}\n  ],\n];\n`;
fs.writeFileSync(file, text);

console.log(`Wrote ${path.relative(process.cwd(), file)} (vault "${vaultName}").`);
console.log('Upload it next to sync.php as described in README.md, then paste this pairing code into');
console.log('Penny Pincher → Settings → Sync on each computer. Anyone with it can read and change the budget:');
console.log(`\n${formatPairing(pairing)}\n`);
