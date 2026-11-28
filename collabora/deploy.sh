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

# Version = short HEAD (+ timestamp if collabora/ is dirty). Files live in v<ver>/ because Collabora
# serves extension files with a year-long cache; the permanent loader reads version.json (no-store).
VER="$(git -C "$HERE" rev-parse --short HEAD)"
if [[ -n "$(git -C "$HERE" status --porcelain -- "$HERE")" ]]; then VER="$VER-$(date +%s)"; fi
echo "== version $VER"

echo "== rsync"
RSH="ssh -o BatchMode=yes"
"${SSH[@]}" "$HOST" "mkdir -p ${REMOTE_DIR}v$VER"
rsync -a --delete -e "$RSH" --exclude=/index.html --exclude=/manifest.json --exclude=/version.json \
  "$HERE/toa/" "$HOST:${REMOTE_DIR}v$VER/"
# Root files (no --delete here, so v*/ dirs are untouched).
TMPV="$(mktemp -d)"; printf '{"v":"%s"}\n' "$VER" > "$TMPV/version.json"
rsync -a -e "$RSH" "$HERE/toa/index.html" "$HERE/toa/manifest.json" "$HERE/toa/icon.png" "$TMPV/version.json" "$HOST:$REMOTE_DIR"
rm -rf "$TMPV"
# Prune: keep the 3 newest v*/ dirs.
"${SSH[@]}" "$HOST" "cd $REMOTE_DIR && ls -dt v*/ 2>/dev/null | tail -n +4 | xargs -r rm -rf --"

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

BASE="${URL%manifest.json}"
for p in index.html version.json "v$VER/panel.html" "v$VER/js/panel.js" "v$VER/dialogs/confirm.html"; do
  code="$(curl -sS -o /dev/null -w '%{http_code}' "$BASE$p" 2>/dev/null || true)"   # tolerate curl 92 (see below)
  echo "$code  $p"
  [[ "$code" == "200" ]] || { echo "FAIL: $p HTTP $code" >&2; exit 1; }
done
# Collabora resets the HTTP/2 stream on tiny files (curl exit 92) even with a complete body, so
# accept a non-zero curl exit as long as the body parses as JSON with the deployed version.
vbody="$(curl -sS "$BASE""version.json" 2>/dev/null || true)"
echo "version.json: $vbody"
if ! printf '%s' "$vbody" | python3 -c 'import sys,json; sys.exit(0 if json.load(sys.stdin).get("v")==sys.argv[1] else 1)' "$VER" 2>/dev/null; then
  echo "FAIL: version.json does not report v=$VER" >&2; exit 1
fi
curl -sSI --max-time 10 "$BASE""version.json" 2>/dev/null | grep -i '^cache-control' || true
echo "OK: deployed v$VER"
