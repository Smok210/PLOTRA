#!/usr/bin/env bash
# Überträgt den aktuellen Git-Stand (HEAD, ohne Geheimnisse) auf den Server und startet die Container neu.
#   SERVER=plotra@<ip> scripts/deploy-app.sh
# Voraussetzung: deploy/server-setup.sh ist gelaufen, /opt/plotra/src/deploy/.env ist auf dem Server ausgefüllt.
set -euo pipefail
: "${SERVER:?SERVER fehlt, z. B. SERVER=plotra@203.0.113.10}"
KEY="${SSH_KEY:-$HOME/.ssh/plotra_deploy_ed25519}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
SSH="ssh -i $KEY -o IdentitiesOnly=yes"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

cd "$ROOT"
if [ -n "$(git status --porcelain)" ]; then echo "Hinweis: nicht committete Änderungen werden NICHT übertragen"; fi
REV="$(git rev-parse --short HEAD)"
git archive HEAD | tar -x -C "$TMP"
echo "$REV" > "$TMP/REVISION"

echo "→ Übertrage $REV nach $SERVER:/opt/plotra/src"
rsync -az --delete --exclude 'deploy/.env' -e "$SSH" "$TMP/" "$SERVER:/opt/plotra/src/"
echo "→ Baue und starte Container"
$SSH "$SERVER" 'cd /opt/plotra/src/deploy && test -f .env || { echo ".env fehlt auf dem Server"; exit 1; }; docker compose up -d --build && docker compose ps'
echo "✓ $REV ausgerollt"
