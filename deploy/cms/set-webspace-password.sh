#!/usr/bin/env bash
# Passwort des Webspace (SFTP) für das Veröffentlichen hinterlegen – nur auf dem Server, nie im Repository.
#   ssh -t plotra@<server> /opt/plotra/src/deploy/cms/set-webspace-password.sh
# Fragt das Passwort verdeckt ab (oder liest eine Zeile von stdin) und schreibt es nach /opt/plotra/cms/webspace.pass (600).
set -euo pipefail
DATEI=/opt/plotra/cms/webspace.pass
mkdir -p /opt/plotra/cms
if [ -t 0 ]; then
  IFS= read -r -s -p "Passwort des Webspace-Nutzers: " WERT; echo
  IFS= read -r -s -p "Noch einmal: " WERT2; echo
  [ "$WERT" = "$WERT2" ] || { echo "Die Eingaben stimmen nicht überein."; exit 1; }
else
  IFS= read -r WERT || true
fi
[ -n "$WERT" ] || { echo "Leeres Passwort – nichts geändert."; exit 1; }
umask 077
printf '%s\n' "$WERT" > "$DATEI.tmp" && mv "$DATEI.tmp" "$DATEI"
unset WERT WERT2
echo "Passwort hinterlegt ($DATEI)."
