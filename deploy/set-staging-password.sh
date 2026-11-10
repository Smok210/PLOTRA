#!/usr/bin/env bash
# Legt das Passwort des Vorschaltschutzes (Staging) fest: fragt es ab, speichert nur den bcrypt-Hash in .env
# und startet den Web-Container neu. Auf dem Server ausführen:
#   ssh -t plotra@<server> /opt/plotra/src/deploy/set-staging-password.sh
set -euo pipefail
cd "$(dirname "$0")"
HASH="$(docker run --rm -it caddy:2.10-alpine caddy hash-password | tr -d '\r\n')"
[ -n "$HASH" ] || { echo "kein Hash erzeugt"; exit 1; }
sed -i "s|^BASIC_AUTH_HASH=.*|BASIC_AUTH_HASH='${HASH}'|" .env
echo "Passwort gesetzt (Benutzer: $(grep '^BASIC_AUTH_USER=' .env | cut -d= -f2))."
if docker compose ps --services --status running 2>/dev/null | grep -q '^web$'; then docker compose up -d web; fi
