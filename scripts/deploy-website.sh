#!/usr/bin/env bash
# Baut die Website (statischer Export) und lädt apps/website/out per SFTP auf den Webspace.
# Anmeldung nur per SSH-Schlüssel (kein Passwort im Skript).
#
#   WEBSPACE_HOST=…  WEBSPACE_USER=…  WEBSPACE_DIR=…  scripts/deploy-website.sh
#
# WEBSPACE_DIR = Zielordner auf dem Webspace, auf den die Domain plotra.ai zeigt (im Hosting-Panel einstellbar).
set -euo pipefail

: "${WEBSPACE_HOST:?WEBSPACE_HOST fehlt}"
: "${WEBSPACE_USER:?WEBSPACE_USER fehlt}"
: "${WEBSPACE_DIR:?WEBSPACE_DIR fehlt (Zielordner der Domain)}"
KEY="${WEBSPACE_KEY:-$HOME/.ssh/plotra_deploy_ed25519}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$ROOT/apps/website/out"

echo "→ Website bauen"
npm run build --prefix "$ROOT/apps/website" >/dev/null

if grep -rq "E-Mail-Adresse folgt" "$OUT/impressum/"; then
  echo "✗ Impressum unvollständig (E-Mail fehlt in apps/website/inhalt/recht.ts) – Upload abgebrochen" >&2
  exit 1
fi

echo "→ Hochladen nach $WEBSPACE_USER@$WEBSPACE_HOST:$WEBSPACE_DIR"
cd "$OUT"
sftp -i "$KEY" -o IdentitiesOnly=yes -o BatchMode=yes -b - "$WEBSPACE_USER@$WEBSPACE_HOST" <<EOF
-mkdir $WEBSPACE_DIR
cd $WEBSPACE_DIR
put -r .
EOF
echo "✓ fertig"
