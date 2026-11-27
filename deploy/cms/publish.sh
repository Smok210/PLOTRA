#!/bin/sh
# Website veröffentlichen (Nutzer 27.11.2026): läuft im Redaktionsdienst, ausgelöst über /keystatic-veroeffentlichen.
# 1. Redaktionsstand committen und mit der Ablage abgleichen  2. Inhalte prüfen  3. statisch bauen  4. Impressum prüfen
# 5. per SFTP auf den Webspace laden (eigener Schlüssel des Servers)  6. veröffentlichten Stand als Git-Tag merken.
# Zugang aus /opt/plotra/cms/webspace.env (WEBSPACE_HOST, WEBSPACE_USER, WEBSPACE_DIR) und /opt/plotra/cms/webspace_ed25519.
set -eu
LOG=/tmp/veroeffentlichen.log
LOCK=/tmp/veroeffentlichen.lock
if ! mkdir "$LOCK" 2>/dev/null; then echo "Läuft bereits" >&2; exit 2; fi
trap 'rmdir "$LOCK"' EXIT
exec >"$LOG" 2>&1
schritt() { printf '\n== %s ==\n' "$1"; }
[ -f /cms/webspace.env ] && . /cms/webspace.env
KEY=/cms/webspace_ed25519
for v in WEBSPACE_HOST WEBSPACE_USER WEBSPACE_DIR; do
  eval "x=\${$v:-}"
  [ -n "$x" ] || { echo "FEHLT: $v in /opt/plotra/cms/webspace.env"; echo "ERGEBNIS: nicht eingerichtet"; exit 3; }
done
[ -f "$KEY" ] || { echo "FEHLT: Schlüssel /opt/plotra/cms/webspace_ed25519"; echo "ERGEBNIS: nicht eingerichtet"; exit 3; }

schritt "Stand sichern"
cd /work
if [ -n "$(git status --porcelain -- apps/website/inhalt apps/website/public)" ]; then
  git add -A -- apps/website/inhalt apps/website/public
  git commit -q -m "Redaktion: vor dem Veröffentlichen"
fi
git pull -q --rebase --autostash origin "$CMS_BRANCH"
git push -q origin "HEAD:$CMS_BRANCH"
STAND=$(git rev-parse --short HEAD)
echo "Stand $STAND: $(git log -1 --format=%s)"

schritt "Inhalte prüfen"
cd /work/apps/website
env -u PLOTRA_CMS npm run --silent check-content

schritt "Bauen"
env -u PLOTRA_CMS NODE_ENV=production npm run --silent build
if grep -rq "E-Mail-Adresse folgt" out/impressum/ 2>/dev/null; then
  echo "Impressum unvollständig (E-Mail fehlt in inhalt/recht.ts)"; echo "ERGEBNIS: abgebrochen"; exit 4
fi
echo "$(find out -type f | wc -l) Dateien"

schritt "Hochladen nach $WEBSPACE_USER@$WEBSPACE_HOST:$WEBSPACE_DIR"
cd out
sftp -i "$KEY" -o IdentitiesOnly=yes -o BatchMode=yes -o StrictHostKeyChecking=accept-new -o UserKnownHostsFile=/cms/known_hosts -b - "$WEBSPACE_USER@$WEBSPACE_HOST" <<SFTP
-mkdir $WEBSPACE_DIR
cd $WEBSPACE_DIR
put -r .
SFTP

schritt "Merken"
cd /work
TAG="website-$(date -u +%Y%m%d-%H%M)"
git tag "$TAG" && git push -q origin "$TAG" || true
echo "Tag $TAG"
echo "ERGEBNIS: veröffentlicht ($STAND)"
