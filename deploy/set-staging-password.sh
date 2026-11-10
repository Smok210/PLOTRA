#!/usr/bin/env bash
# Legt das Passwort des Vorschaltschutzes (Staging) fest: fragt es ab, speichert nur den bcrypt-Hash in .env
# und startet den Web-Container neu, falls er läuft. Auf dem Server ausführen:
#   ssh -t plotra@<server> /opt/plotra/src/deploy/set-staging-password.sh
set -euo pipefail
cd "$(dirname "$0")"
read -r -s -p "Neues Staging-Passwort: " PW; echo
read -r -s -p "Passwort wiederholen:   " PW2; echo
[ "$PW" = "$PW2" ] || { echo "Die Eingaben stimmen nicht überein."; exit 1; }
[ "${#PW}" -ge 10 ] || { echo "Bitte mindestens 10 Zeichen."; exit 1; }
echo "Erzeuge Hash …"
HASH="$(printf '%s\n%s\n' "$PW" "$PW" | docker run --rm -i caddy:2.10-alpine caddy hash-password 2>/dev/null | tail -n 1 | tr -d '\r\n')"
unset PW PW2
case "$HASH" in \$2*) ;; *) echo "Hash konnte nicht erzeugt werden."; exit 1 ;; esac
sed -i "s|^BASIC_AUTH_HASH=.*|BASIC_AUTH_HASH='${HASH}'|" .env
echo "Passwort gesetzt (Benutzer: $(grep '^BASIC_AUTH_USER=' .env | cut -d= -f2))."
if docker compose ps --services --status running 2>/dev/null | grep -q '^web$'; then docker compose up -d web; fi
