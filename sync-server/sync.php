<?php
// Penny Pincher sync server: a tiny store of encrypted files, one folder ("vault") per pairing code.
// The app encrypts every file before upload and names it with a keyed hash, so this script never
// sees a budget, a file name or the key. It only checks the token and stores opaque files.
//
//   GET  ?list                 {"files":[{"n":name,"e":etag,"s":size}],"used":bytes}
//   GET  ?get=<name>           the file's bytes, with an ETag header (404 if missing)
//   PUT  ?put=<name>           store the body. Header X-Penny-Match: the etag the app last saw,
//                              or "new" when it expects no file. 412 {"e":current} if it changed.
//   POST ?join                 body {"l":label,"i":id,"e":expires,"s":sig,"h":token hash}: uses up an
//                              invite and makes a vault, <label>-<random>, that the token lets in.
// Every other request needs the header X-Penny-Token. Names are 64 hex characters.
//
// Setup: put this file anywhere under public_html, and config.php (made by `npm run invite`) in a
// folder outside public_html. CONFIG below says where; the default is ~/penny-sync/config.php when
// this file is at ~/public_html/<folder>/sync.php.
//
// A vault made from an invite keeps the hash of its token in <vault>/.token; deleting that file locks
// it out, and deleting the folder removes it. Used invites are kept in <data>/.invites/.

const CONFIG = __DIR__ . '/../../penny-sync/config.php';

const MAX_FILE = 25 * 1024 * 1024; // bytes in one file
const MAX_VAULT = 2 * 1024 * 1024 * 1024; // bytes in one vault, old versions included
const MAX_FILES = 20000; // files in one vault
const KEEP_VERSIONS = 20; // old copies kept of each file

// A warning printed before a reply would hide its status code (and say things about the server).
ini_set('display_errors', '0');

header('Access-Control-Allow-Origin: *');
header('Access-Control-Allow-Methods: GET, PUT, POST, OPTIONS');
header('Access-Control-Allow-Headers: X-Penny-Token, X-Penny-Match, Content-Type');
header('Access-Control-Expose-Headers: ETag');
header('Access-Control-Max-Age: 86400');
header('Cache-Control: no-store');
header('X-Content-Type-Options: nosniff');

function fail(int $status, string $message): void {
  http_response_code($status);
  header('Content-Type: application/json');
  echo json_encode(['error' => $message]);
  exit;
}

function reply(array $body): void {
  header('Content-Type: application/json');
  echo json_encode($body);
  exit;
}

if ($_SERVER['REQUEST_METHOD'] === 'OPTIONS') {
  http_response_code(204);
  exit;
}

// --- Settings ---------------------------------------------------------------------------------

if (!is_file(CONFIG)) fail(500, 'Server not set up: no config.php');
$config = require CONFIG;
$root = rtrim($config['data'] ?? dirname(CONFIG) . '/vaults', '/');
if (!is_dir($root) && !mkdir($root, 0700, true) && !is_dir($root)) fail(500, 'Cannot make the data folder');
// In case the data folder ends up under public_html after all: refuse to serve it.
if (!is_file("$root/.htaccess")) @file_put_contents("$root/.htaccess", "Require all denied\nDeny from all\n");

// --- Joining with an invite -------------------------------------------------------------------

if ($_SERVER['REQUEST_METHOD'] === 'POST' && isset($_GET['join'])) {
  $secret = (string) ($config['invite_secret'] ?? '');
  if (strlen($secret) < 32) fail(503, 'This server takes no invites');
  $in = json_decode((string) file_get_contents('php://input', false, null, 0, 4096), true);
  if (!is_array($in)) fail(400, 'Bad request');
  $label = (string) ($in['l'] ?? '');
  $id = (string) ($in['i'] ?? '');
  $expires = $in['e'] ?? null;
  $sig = (string) ($in['s'] ?? '');
  $tokenHash = (string) ($in['h'] ?? '');
  if (!preg_match('/^[a-z0-9-]{1,30}$/', $label) || !preg_match('/^[a-f0-9]{32}$/', $id) || !is_int($expires)
    || !preg_match('/^[a-f0-9]{64}$/', $sig) || !preg_match('/^[a-f0-9]{64}$/', $tokenHash)) fail(400, 'Bad invite');
  if (!hash_equals(hash_hmac('sha256', "$label.$id.$expires", $secret), $sig)) fail(403, 'Invite not accepted');
  if ($expires < time()) fail(410, 'Invite expired');

  $used = "$root/.invites";
  if (!is_dir($used) && !mkdir($used, 0700, true) && !is_dir($used)) fail(500, 'Cannot make the invites folder');
  // Claiming the invite's file is what makes it single-use: only one request can create it.
  $claim = @fopen("$used/$id", 'x');
  if (!$claim) {
    // Used already. The same token asking again (its reply was lost) is fine.
    $was = json_decode((string) @file_get_contents("$used/$id"), true);
    if (is_array($was) && hash_equals((string) ($was['h'] ?? ''), $tokenHash) && is_file("$root/{$was['v']}/.token")) reply(['ok' => true]);
    fail(409, 'Invite already used');
  }
  $folder = null;
  for ($try = 0; $try < 5 && $folder === null; $try++) {
    $name = $label . '-' . bin2hex(random_bytes(3));
    if (@mkdir("$root/$name", 0700)) $folder = $name;
  }
  if ($folder === null || !mkdir("$root/$folder/old", 0700)) { fclose($claim); @unlink("$used/$id"); fail(500, 'Cannot make the vault folder'); }
  file_put_contents("$root/$folder/.token", $tokenHash);
  fwrite($claim, json_encode(['v' => $folder, 'h' => $tokenHash, 'at' => time()]));
  fclose($claim);
  reply(['ok' => true]);
}

// --- Who is asking ----------------------------------------------------------------------------

$token = $_SERVER['HTTP_X_PENNY_TOKEN'] ?? '';
if (strlen($token) < 32) fail(401, 'Missing token');
$hash = hash('sha256', $token);
$vaultName = null;
// Vaults listed in config.php (from before invites), then vaults made from invites.
foreach ($config['vaults'] ?? [] as $known => $name) {
  if (hash_equals((string) $known, $hash)) $vaultName = $name;
}
foreach (glob("$root/*/.token") ?: [] as $file) {
  $known = @file_get_contents($file);
  if ($known !== false && hash_equals(trim($known), $hash)) $vaultName = basename(dirname($file));
}
if ($vaultName === null || !preg_match('/^[a-z0-9-]{1,40}$/', $vaultName)) fail(401, 'Unknown token');

$vault = "$root/$vaultName";
if (!is_dir("$vault/old") && !mkdir("$vault/old", 0700, true) && !is_dir("$vault/old")) fail(500, 'Cannot make the vault folder');

function checkName(string $name): string {
  if (!preg_match('/^[a-f0-9]{64}$/', $name)) fail(400, 'Bad name');
  return $name;
}

function etagOf(string $path): string {
  return substr(hash_file('sha256', $path), 0, 32);
}

// --- Routes -----------------------------------------------------------------------------------

$method = $_SERVER['REQUEST_METHOD'];

if ($method === 'GET' && isset($_GET['list'])) {
  $files = [];
  $used = 0;
  foreach (scandir($vault) as $f) {
    if (!preg_match('/^[a-f0-9]{64}$/', $f)) continue;
    $size = filesize("$vault/$f");
    $used += $size;
    $files[] = ['n' => $f, 'e' => etagOf("$vault/$f"), 's' => $size];
  }
  foreach (scandir("$vault/old") as $f) {
    if ($f[0] !== '.') $used += filesize("$vault/old/$f");
  }
  reply(['files' => $files, 'used' => $used]);
}

if ($method === 'GET' && isset($_GET['get'])) {
  $path = "$vault/" . checkName((string) $_GET['get']);
  if (!is_file($path)) fail(404, 'Not found');
  header('Content-Type: application/octet-stream');
  header('ETag: "' . etagOf($path) . '"');
  header('Content-Length: ' . filesize($path));
  readfile($path);
  exit;
}

if ($method === 'PUT' && isset($_GET['put'])) {
  $name = checkName((string) $_GET['put']);
  $match = $_SERVER['HTTP_X_PENNY_MATCH'] ?? '';
  if ($match === '') fail(400, 'Missing X-Penny-Match');
  $length = (int) ($_SERVER['CONTENT_LENGTH'] ?? 0);
  if ($length > MAX_FILE) fail(413, 'File too large');
  $body = file_get_contents('php://input', false, null, 0, MAX_FILE + 1);
  if ($body === false || strlen($body) === 0) fail(400, 'Empty body');
  if (strlen($body) > MAX_FILE) fail(413, 'File too large');

  // One writer at a time per vault, so the etag check and the write can't interleave.
  $lock = fopen("$vault/.lock", 'c');
  if (!$lock || !flock($lock, LOCK_EX)) fail(500, 'Cannot lock the vault');

  $path = "$vault/$name";
  $current = is_file($path) ? etagOf($path) : null;
  if ($match !== ($current ?? 'new')) {
    http_response_code(412);
    reply(['e' => $current]);
  }

  $count = 0;
  $used = 0;
  foreach (scandir($vault) as $f) {
    if (preg_match('/^[a-f0-9]{64}$/', $f)) { $count++; $used += filesize("$vault/$f"); }
  }
  foreach (scandir("$vault/old") as $f) {
    if ($f[0] !== '.') $used += filesize("$vault/old/$f");
  }
  if ($current === null && $count >= MAX_FILES) fail(507, 'Too many files');
  if ($used + strlen($body) > MAX_VAULT) fail(507, 'Vault full');

  $tmp = "$vault/.$name." . bin2hex(random_bytes(6)) . '.tmp';
  if (file_put_contents($tmp, $body) !== strlen($body)) { @unlink($tmp); fail(500, 'Write failed'); }
  if ($current !== null) {
    // Keep the copy being replaced, and only the newest KEEP_VERSIONS of them.
    @rename($path, "$vault/old/$name." . sprintf('%.0f', microtime(true) * 1000));
    $old = glob("$vault/old/$name.*") ?: [];
    sort($old);
    foreach (array_slice($old, 0, max(0, count($old) - KEEP_VERSIONS)) as $f) @unlink($f);
  }
  if (!rename($tmp, $path)) { @unlink($tmp); fail(500, 'Write failed'); }
  reply(['e' => etagOf($path)]);
}

fail(404, 'Not found');
