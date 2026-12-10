#!/bin/bash
# Runs sync.php in a PHP container (Docker) laid out like a shared host, then the app's sync tests
# against it (tests/sync-server.test.ts). Usage: sync-server/test.sh
set -e
cd "$(dirname "$0")/.."
# Under the home folder: Colima only shares that with containers.
mkdir -p "$HOME/.cache"
home=$(mktemp -d "$HOME/.cache/penny-sync-test.XXXXXX")
mkdir -p "$home/public_html/penny" "$home/penny-sync"
cp sync-server/sync.php "$home/public_html/penny/"
token=test-token-0123456789abcdefghijklmnop
hash=$(printf %s "$token" | shasum -a 256 | cut -d' ' -f1)
secret=test-invite-secret-0123456789abcdefghij
printf "<?php\nreturn ['invite_secret' => '%s', 'vaults' => ['%s' => 'test']];\n" "$secret" "$hash" > "$home/penny-sync/config.php"
port=${PORT:-18765}
id=$(docker run -d --rm -p "$port:8000" -v "$home:/home/site" -w /home/site/public_html php:8.3-cli php -S 0.0.0.0:8000)
trap 'docker stop $id >/dev/null; rm -rf "$home"' EXIT
for i in $(seq 1 50); do curl -s -o /dev/null "http://localhost:$port/penny/sync.php" && break; sleep 0.2; done
PENNY_SYNC_TEST_URL="http://localhost:$port/penny/sync.php" PENNY_SYNC_TEST_TOKEN="$token" PENNY_SYNC_TEST_HOME="$home" PENNY_SYNC_TEST_SECRET="$secret" \
  npx vitest run tests/sync-server.test.ts
