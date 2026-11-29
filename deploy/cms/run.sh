#!/bin/sh
# Redaktion starten und die Arbeitskopie mit der Git-Ablage abgleichen (alle 60 s):
#   eigene Änderungen an Inhalten und Bildern committen, fremde Änderungen holen (Code, Inhalte), alles hochladen.
set -e
mkdir -p "$HOME"
cd /work/apps/website
npm ci --no-audit --no-fund --loglevel=error
sha256sum package-lock.json | cut -d' ' -f1 > node_modules/.plotra-lock

abgleich() {
  cd /work
  if [ -n "$(git status --porcelain -- apps/website/inhalt apps/website/public)" ]; then
    git add -A -- apps/website/inhalt apps/website/public
    namen=$(git diff --cached --name-only | sed 's#apps/website/##' | head -3 | tr '\n' ' ')
    git commit -q -m "Redaktion: ${namen}" || true
  fi
  git pull -q --rebase --autostash origin "$CMS_BRANCH" || git rebase --abort 2>/dev/null || true
  git push -q origin "HEAD:$CMS_BRANCH" || true
}
( while true; do sleep 60; abgleich 2>&1 | sed 's/^/[abgleich] /'; done ) &

exec npx next dev -H 0.0.0.0 -p 3100
