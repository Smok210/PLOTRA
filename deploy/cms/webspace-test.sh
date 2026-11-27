#!/bin/sh
# Verbindung zum Webspace prüfen – nur lesen (pwd, ls), lädt nichts hoch.
#   cd /opt/plotra/src/deploy/cms && docker compose exec -T cms sh /webspace-test.sh [ordner]
set -eu
. /cms/webspace.env
. /sftp-zugang.sh
printf 'pwd\nls -la %s\n' "${1:-.}" | sftp_zum_webspace
