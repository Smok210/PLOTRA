# PLOTRA

Monorepo (npm workspaces) der PLOTRA-Webapp: vom Grundstück über Baukörper bis zu Grundrissen und Kennzahlen.

| Paket | Inhalt | Tests |
|---|---|---|
| `packages/engine` | Baukörper-Engine (Randbebauung, Typologien, Abschnitte, Parken, Abstandsflächen, Kennzahlen) | `npm test -w packages/engine` |
| `packages/floorplan` | Grundrissgenerator (Räume, Wände, Türen, Fenster, Prüfung SN/BY) – nur serverseitig | `npm test -w packages/floorplan` |
| `apps/api` | Express + SQLite, Auth (JWT + Refresh-Cookie), Credits, socket.io `/api-event`, Agent (SSE) | `npm test -w apps/api` |
| `apps/web` | Svelte 5 + Vite + Three.js + Mapbox GL | `npm test -w apps/web` |

Schnittstellen zwischen den Paketen: `CONTRACT.md`.

## Start
1. `npm install`
2. `.env.local` im Repo-Root anlegen (`VITE_MAPBOX_TOKEN=…` u. a., siehe `apps/api/README.md` und `apps/web/README.md`; nie committen).
3. `npm run build -w packages/engine` (und `npm run build -w packages/floorplan`)
4. API: `npm run dev -w apps/api` (Port 8787, legt `data.sqlite` mit Demo-Daten an)
5. Web: `npm run dev -w apps/web` (Port 5173, Proxy auf die API)
6. Login: Demo-Konto aus dem Seed der API (siehe `apps/api/README.md`).

## Hinweise
- Der Mapbox-Token landet zwangsläufig im Client-Bundle – im Mapbox-Konto URL-Beschränkungen setzen.
- `@plotra/floorplan` enthält das Kernverfahren und darf nicht in den Browser gelangen.
- Nicht angebunden: SSO, Stripe, E-Mail-Versand, KI-Render (Platzhalter).

## Grundkarte (Mapbox-Studio-Style)
`.env.local` → `VITE_MAPBOX_TERRAIN_STYLE=mapbox://styles/<account>/<style-id>` (eigener Studio-Style, Vorlage `mapbox/plotra-terrain.style.json`, in Studio per *New style → Upload* anlegen). Nach Änderung der Variable den Web-Server neu starten.

## Verwaltung (`/admin`)

Nur für die Adressen in `ADMIN_EMAILS` (kommagetrennt, API). Jeder Eingriff landet im Protokoll.

- **Betrieb:** Übersicht mit Hinweisen (Serverfehler, Dienste, Sicherung, Speicher, Mailversand, offene Anfragen, Nutzer an der Credit-Grenze, laufende Mitteilungen), Nutzer (Tarif, Credits, Sperren, Notiz, Passwort-Mail, CSV, Sitzungen einzeln beenden, Datenexport als JSON für Auskünfte nach Art. 15 DSGVO), Projekte (Varianten, Mitglieder, Freigabelinks, gelöschte wiederherstellen), Anfragen (Demo buchen und Business-Tarif, `contact_requests`, erledigen mit Notiz), Credits (Verbrauch je Tag und Zweck, Buchungen, abgewiesene Buchungen aus `credit_denials`), Renderings (Kosten je Tag, Größe, Anbieter, Galerie), Mitteilungen (Banner für alle oder nur Gratis, Studio-Test oder zahlende Kunden, sofort per Echtzeit), Website (Redaktion, Bilder, Prüfen und veröffentlichen; Stand der Redaktion).
- **System:** Dienste, ausgerollter Stand, Speicher, Anfragen an die API der letzten Stunde (nur im Speicher), Testmail an sich selbst, Sicherungen („Jetzt sichern“), Serverfehler (500er dauerhaft in `server_errors`, Pfade ohne Abfrage, IDs als `:id`; neuer Fehler → Mail an `ADMIN_EMAILS`, höchstens 10 je Tag), Funktionsschalter, Lernen aus Korrekturen, Protokoll (auch als CSV; Exporte setzen ' vor Zellen mit = + - @).
- Lokal mit Redaktion: `PLOTRA_CMS_TARGET=http://localhost:3011` reicht `/keystatic*` an `PLOTRA_CMS=1 next dev` der Website durch (wie Caddy auf dem Server).
