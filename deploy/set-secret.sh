#!/usr/bin/env bash
# Setzt einen geheimen Wert in deploy/.env (eine Zeile von stdin) und startet die API neu.
#   print -r -- "$WERT" | ssh plotra@<server> /opt/plotra/src/deploy/set-secret.sh SMTP_PASS
set -euo pipefail
cd "$(dirname "$0")"
NAME="${1:?Name fehlt, z. B. SMTP_PASS}"
case "$NAME" in SMTP_PASS|ANTHROPIC_API_KEY|GEMINI_API_KEY|MAPBOX_TOKEN|TOPOEXPORT_API_KEY|JWT_SECRET|ZENSUS_DB_USER|ZENSUS_DB_PASSWORD|TURNSTILE_SECRET_KEY|FAL_KEY) ;; *) echo "nicht erlaubt: $NAME"; exit 1 ;; esac
IFS= read -r VALUE || true
[ -n "$VALUE" ] || { echo "leerer Wert"; exit 1; }
case "$VALUE" in *"'"*) echo "einfaches Anführungszeichen im Wert nicht unterstützt"; exit 1 ;; esac
TMP="$(mktemp)"; trap 'rm -f "$TMP"' EXIT
grep -v "^${NAME}=" .env > "$TMP" || true
printf "%s='%s'\n" "$NAME" "$VALUE" >> "$TMP"
cat "$TMP" > .env
unset VALUE
echo "$NAME gesetzt."
docker compose up -d api >/dev/null 2>&1 && echo "API neu gestartet."
