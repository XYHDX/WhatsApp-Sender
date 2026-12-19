#!/bin/sh
set -eu
cd "$(dirname "$0")"
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
if ! node -e 'const [a,b]=process.versions.node.split(".").map(Number); if(a<22||(a===22&&b<12))process.exit(1)' 2>/dev/null; then
  echo "Install Node.js 22.12 or later from https://nodejs.org and reopen this launcher."
  echo "ثبّت الإصدار 22.12 أو أحدث من Node.js ثم شغّل هذا الملف مجدداً."
  exit 1
fi
for folder in . companion; do
  if [ ! -e "$folder/node_modules/.package-lock.json" ] || [ "$folder/package-lock.json" -nt "$folder/node_modules/.package-lock.json" ]; then
    npm --prefix "$folder" ci --ignore-scripts --omit=optional --no-audit --no-fund
  fi
done
node build.js
exec node companion/server.js "$@"
