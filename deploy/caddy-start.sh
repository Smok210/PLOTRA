#!/bin/sh
# Erzeugt den optionalen Vorschaltschutz und startet Caddy.
set -e
if [ -n "$BASIC_AUTH_HASH" ]; then
  printf 'basic_auth {\n\t%s %s\n}\n' "${BASIC_AUTH_USER:-plotra}" "$BASIC_AUTH_HASH" > /etc/caddy/auth.caddy
else
  echo '# kein Vorschaltschutz' > /etc/caddy/auth.caddy
fi
# Redaktion der Website: eigenes Passwort (CMS_AUTH_HASH) oder das des Vorschaltschutzes; ohne beides nicht erreichbar
CMS_HASH="${CMS_AUTH_HASH:-$BASIC_AUTH_HASH}"
if [ -n "$CMS_HASH" ]; then
  printf 'basic_auth {\n\t%s %s\n}\n' "${CMS_AUTH_USER:-${BASIC_AUTH_USER:-plotra}}" "$CMS_HASH" > /etc/caddy/cms.caddy
else
  echo 'respond 404' > /etc/caddy/cms.caddy
fi
exec caddy run --config /etc/caddy/Caddyfile --adapter caddyfile
