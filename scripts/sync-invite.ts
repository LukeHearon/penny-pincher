// Makes an invite to your sync server for one person:
//   npm run invite -- "Jane Smith"                    (after the first time)
//   npm run invite -- "Jane Smith" --server https://example.com/penny/sync.php   (the first time)
//   --days 30                                         (how long it works; default 14)
//
// The person pastes the invite into Penny Pincher. Their computer makes its own token and key, and
// sync.php makes them a vault folder named after the label (jane-smith-<random>). You never see the
// key, so you can't read their budget. Each invite works once.
//
// The first run makes an invite secret and puts it in sync-server/private/config.php (gitignored).
// Upload that file once to the folder CONFIG in sync.php names (~/penny-sync/config.php by default).
// After that, invites are made on this computer alone. The secret and the list of invites made are
// kept in sync-server/private/invites.json.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { INVITE_LABEL, formatInvite, signInvite } from '../src/lib/vault';

const usage = 'Usage: npm run invite -- "Name" [--server https://your.site/penny/sync.php] [--days 14]';
const args = process.argv.slice(2).filter((a) => a !== '--');
const option = (name: string) => {
  const i = args.indexOf(`--${name}`);
  if (i < 0) return undefined;
  const v = args[i + 1];
  args.splice(i, 2);
  return v;
};
const server = option('server');
const days = Number(option('days') ?? 14);
const label = (args[0] ?? '')
  .toLowerCase()
  .replace(/[^a-z0-9]+/g, '-')
  .replace(/^-+|-+$/g, '')
  .slice(0, 30);
if (!label || !INVITE_LABEL.test(label) || args.length > 1 || !(days > 0)) {
  console.error(usage);
  process.exit(1);
}

// PENNY_INVITE_DIR: another folder for these files (for trying it out).
const dir = process.env.PENNY_INVITE_DIR ?? path.join(import.meta.dirname, '../sync-server/private');
const stateFile = path.join(dir, 'invites.json');
const configFile = path.join(dir, 'config.php');
fs.mkdirSync(dir, { recursive: true });

interface State {
  server: string;
  secret: string;
  issued: { label: string; id: string; made: string; expires: string }[];
}
let state: State | null = fs.existsSync(stateFile) ? JSON.parse(fs.readFileSync(stateFile, 'utf8')) : null;
let madeSecret = false;
if (!state) {
  if (!server) {
    console.error(`The first invite needs your server's address.\n${usage}`);
    process.exit(1);
  }
  state = { server, secret: crypto.randomBytes(32).toString('hex'), issued: [] };
  madeSecret = true;
}
if (server) state.server = server;
if (!/^https:\/\//.test(state.server)) {
  console.error('The server address must start with https://');
  process.exit(1);
}

// config.php: add the invite secret, keeping any vaults already listed there.
const config = fs.existsSync(configFile) ? fs.readFileSync(configFile, 'utf8') : '';
const secretLine = `  'invite_secret' => '${state.secret}',`;
if (!config.includes(secretLine)) {
  const head = `<?php
// Penny Pincher sync server settings. Upload to the folder that CONFIG in sync.php names, outside
// public_html. Keep it private: the invite secret lets anyone who has it make invites.
return [
  // Where the vaults are kept. Default: a vaults folder next to this file.
  // 'data' => '/home/you/penny-sync/vaults',
${secretLine}
  // Vaults from before invites: the hash of a pairing code's token, and its folder.
  'vaults' => [
  ],
];
`;
  const next = !config
    ? head
    : /'invite_secret' => '[^']*',/.test(config)
      ? config.replace(/ *'invite_secret' => '[^']*',/, secretLine)
      : config.replace(/return \[\n/, `return [\n  // Signs invites (npm run invite). Keep this file private.\n${secretLine}\n`);
  fs.writeFileSync(configFile, next, { mode: 0o600 });
  madeSecret = true;
}

const expires = Math.floor(Date.now() / 1000) + Math.round(days * 86400);
const invite = await signInvite(state.secret, { url: state.server, label, id: crypto.randomBytes(16).toString('hex'), expires });
state.issued.push({ label, id: invite.id, made: new Date().toISOString(), expires: new Date(expires * 1000).toISOString() });
fs.writeFileSync(stateFile, JSON.stringify(state, null, 2) + '\n', { mode: 0o600 });

if (madeSecret) {
  console.log(`New invite secret written to ${path.relative(process.cwd(), configFile)}.`);
  console.log('Upload that file once to ~/penny-sync/config.php on your host (replacing the old one), or the invite will not work.\n');
}
console.log(`Invite for "${label}", good for one person until ${new Date(expires * 1000).toLocaleDateString()}.`);
console.log('They paste it into Penny Pincher: on its first screen, or in Settings → Sync.');
console.log(`Their vault folder on the server will be named ${label}-<six letters>.\n`);
console.log(formatInvite(invite));
console.log('');
