#!/usr/bin/env bash
# Deploy the TOA Collabora extension to the NUC. Usage: collabora/deploy.sh [--no-restart]
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"   # .../collabora
HOST="ubuntu-nuc.tailc327bd.ts.net"
REMOTE_DIR="Dev/nextcloud/collabora/extensions/toa/"
CONTAINER="nextcloud-collabora"
URL="https://nextcloud.tailc327bd.ts.net:8443/browser/dist/extensions/toa/manifest.json"
SSH=(ssh -o BatchMode=yes)

RESTART=1
[[ "${1:-}" == "--no-restart" ]] && RESTART=0

echo "== tests"
(cd "$HERE" && node --test tests/)

echo "== rsync"
"${SSH[@]}" "$HOST" "mkdir -p $REMOTE_DIR"
rsync -a --delete -e "ssh -o BatchMode=yes" "$HERE/toa/" "$HOST:$REMOTE_DIR"

if [[ $RESTART -eq 1 ]]; then
  echo "== restart $CONTAINER"
  "${SSH[@]}" "$HOST" "docker restart $CONTAINER" >/dev/null
  echo "== waiting for healthy (max 90 s)"
  ok=0
  for _ in $(seq 1 45); do
    st="$("${SSH[@]}" "$HOST" "docker ps --filter name=^${CONTAINER}\$ --format '{{.Status}}'" || true)"
    if [[ "$st" == *"(healthy)"* ]]; then ok=1; break; fi
    sleep 2
  done
  if [[ $ok -ne 1 ]]; then echo "FAIL: $CONTAINER not healthy within 90 s (last status: ${st:-none})" >&2; exit 1; fi
fi

echo "== curl manifest"
code="$(curl -sS -o /dev/null -w '%{http_code}' "$URL")"
if [[ "$code" != "200" ]]; then echo "FAIL: manifest HTTP $code" >&2; exit 1; fi
echo "OK: manifest 200"
