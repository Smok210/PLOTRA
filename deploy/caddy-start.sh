#!/bin/sh
# Erzeugt den optionalen Vorschaltschutz und startet Caddy.
set -e
if [ -n "$BASIC_AUTH_HASH" ]; then
  printf 'basic_auth {\n\t%s %s\n}\n' "${BASIC_AUTH_USER:-plotra}" "$BASIC_AUTH_HASH" > /etc/caddy/auth.caddy
else
  echo '# kein Vorschaltschutz' > /etc/caddy/auth.caddy
fi
exec caddy run --config /etc/caddy/Caddyfile --adapter caddyfile
