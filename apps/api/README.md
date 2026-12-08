# @plotra/api – Backend von PLOTRA

Express + TypeScript, SQLite (better-sqlite3), socket.io. Stellt die REST-API der Web-App unter dem Präfix `/api` bereit
(Port **8787**), dazu Echtzeit-Events über socket.io. Geometrie-Berechnungen laufen über `@plotra/engine` (`packages/engine`).

## Schnellstart

```bash
# im Repo-Root
npm install
npm run dev -w apps/api      # tsx watch, http://localhost:8787/api
npm test -w apps/api         # vitest + supertest
npm run build -w apps/api    # tsc → apps/api/dist
npm start -w apps/api        # node dist/index.js
npm run seed -w apps/api     # Demo-Daten anlegen (idempotent)
```

Beim ersten Start wird `apps/api/data.sqlite` angelegt und automatisch geseedet:

| | |
|---|---|
| Demo-Login | `demo@plotra.local` / `SEED_PASSWORD` (Default `demo-password-123`) |
| Plan | FREE, 50 Credits/Tag |
| Projekt | „Demo Dresden“, `referencePoint [13.736234, 51.063757]`, `contextBounds [13.732734, 51.061557, 13.739734, 51.065957]`, ein Szenario „Scenario 1“ mit einer Generative Zone (80 × 60 m) |

Bestätigungs- und Reset-Codes werden **nicht gemailt**, sondern auf der Konsole ausgegeben (`[mail] … code for <email>: 123456`).

## Umgebungsvariablen

| Variable | Default | Zweck |
|---|---|---|
| `PORT` | `8787` | HTTP-Port |
| `JWT_SECRET` | Dev-Default (Warnung) | HS256-Schlüssel für Access-Tokens |
| `DB_PATH` | `apps/api/data.sqlite` | SQLite-Datei |
| `FILES_DIR` | `apps/api/data/files` | Renders/Uploads, ausgeliefert unter `/api/files/...` |
| `CORS_ORIGINS` | `http://localhost:5173` | kommagetrennt, mit Credentials |
| `PUBLIC_BASE_URL` | `http://localhost:5173` | Basis für Share-Link-URLs und WMS-Proxy-URLs |
| `SEED_PASSWORD` | `demo-password-123` | Passwort des Demo-Users |
| `SEED_ON_START` | `true` | Seed bei leerer DB |
| `FEATURE_CHARGE_ON_SAVE` | `true` | Feature-Flag `charge-on-save` (zusätzlich Tabelle `feature_flags`) |
| `CONTEXT_DELAY_MS` | `500` | simulierte Dauer der Kontextberechnung nach `POST /project` |
| `RENDER_LIMIT_PER_HOUR` | `20` | danach 429 „The render limit has been reached.“ |
| `COOKIE_SECURE` | `true` nur bei `NODE_ENV=production` | `Secure`-Flag des Refresh-Cookies |
| `REFRESH_TTL_DAYS` | `30` | Laufzeit des Refresh-Cookies |
| `FREE_DAILY_CREDITS` | `50` | Tages-Credits im FREE-Plan |
| `ANTHROPIC_API_KEY` | – | PLOTRA Agent mit Claude; leer → regelbasierter lokaler Assistent |
| `AGENT_MODEL` | `claude-opus-5-5` | Modell des PLOTRA Agent |
| `MAPBOX_TOKEN` / `VITE_MAPBOX_TOKEN` | – | Satelliten-Layer und Kontextgebäude aus Mapbox-Vektorkacheln |
| `TOPOEXPORT_API_KEY` | – | weltweite Kontextbäume über TopoExport (optional) |
| `OFFLINE_LAYERS` | `false` | externe Kartendienste/LoD2 nicht abfragen |

`ANTHROPIC_API_KEY`, `AGENT_MODEL`, `FREE_DAILY_CREDITS`, `VITE_MAPBOX_TOKEN` und `TOPOEXPORT_API_KEY` werden – falls nicht als
Umgebungsvariable gesetzt – aus `.env.local` im Repo-Root gelesen (gitignored, Werte werden nie geloggt).

## Konventionen

- **Fehlerformat** immer `{name, status, message}` (+ ggf. Zusatzfelder wie `code`, `checksum`).
  Sondercodes: 460 `AgreementMissing`, **461 `RequiresPlanUpgrade`**, 462 `EmailNotConfirmed`, 464, 465 `OnboardingRequired`;
  409 `Conflict` bei veralteter `expectedChecksum`; 501 `NotImplemented` für noch nicht verfügbare Funktionen; 503, wenn die Engine fehlt.
- **Header**: Helmet-Satz (CSP `default-src 'self'…`, HSTS 180 Tage, `x-frame-options: SAMEORIGIN`,
  `referrer-policy: no-referrer`, `x-xss-protection: 0`, `expect-ct: max-age=0`), CORS für `http://localhost:5173` mit Credentials.
- **IDs**: 24-hex ObjectIds (Projekte, Szenarien, Renders, Share-Links …), feste Rollen-IDs
  (Viewer `6457939e…1827`, Contributor `645793ff…1828`, Admin `645ba0b7…1840`).

## Authentifizierung

- `POST /auth/login` → `{accessToken}` (JWT HS256, 900 s, Claims `email, ver, uver, sub, jti, iat, exp`) **plus** httpOnly-Refresh-Cookie
  `plotra_refresh` (`Path=/api/auth`, `SameSite=Lax`, 30 Tage). Das `jti` enthält die Session-ID, damit widerrufene Sessions sofort greifen.
- `POST /auth/refresh` rotiert das Cookie; ohne Cookie 401 `No refresh token provided`. Abgelaufene Tokens: 401 `Access token expired`.
- Signup → Code auf Konsole → `PATCH /auth/confirm-email {email, code}` (liefert direkt ein Access-Token + Cookie). Login vor Bestätigung: 462.
- `DELETE /auth/sessions` erhöht `ver` (alle Tokens ungültig); Passwortwechsel/-reset beendet die übrigen Sessions. Passwörter: scrypt, 10–100 Zeichen.
- SSO (`/sso/*`) antwortet 501 mit Hinweis, E-Mail/Passwort zu nutzen.

## Rollen & Rechte

Permission-Strings (`READ:PROJECT`, `UPDATE:PROJECT`, `CREATE:EVALUATION`, `CREATE:SHARE_LINK`, …), `GET /project/permissions/:id` liefert das Array.

| Rolle | Rechte (Kurzfassung) |
|---|---|
| Viewer | lesen, Mitglieder sehen, favorisieren |
| Contributor | + Projekt bearbeiten, Szenarien anlegen/speichern/löschen, Share-Links lesen |
| Admin | + Mitglieder verwalten, Viewer/Contributor zuweisen, Share-Links erstellen/widerrufen |
| Owner (Ersteller, `IS_CREATOR`) | + Projekt löschen, Admins zuweisen |

## Credits & Plan-Gates

- FREE: 50 Credits pro UTC-Tag (Reset beim ersten Zugriff des Tages), max. **1 Projekt** →
  461 `Free plan is limited to 1 project. Upgrade your plan to create more projects.`
- Kosten: Speichern `PATCH /evaluation/:id` **1** (auch `duplicate:true`; Flag `charge-on-save`), Render **3**, Chat-Nachricht **1**
  (auch wenn der Stream mit `error` endet). Compute-Endpunkte und Umbenennen sind kostenlos.
- Zu wenig Credits → 461 `You've reached today's free credit limit. …`. Jede Buchung landet in `credit_ledger` und wird per socket `onCreditsChanged` gemeldet.
- Exporte (Excel/PDF/3dm) für FREE → 461 („Export is a Pro feature …“), für PRO 501.

## Szenarien speichern

`PATCH /evaluation/:id {plotraObjects (≤1000), globalInputs, expectedChecksum?, statistics?, duplicate?}`

1. Prüfung + Schreiben in **einer** Transaktion: `expectedChecksum` ≠ gespeicherte Checksumme → **409** (`checksum` im Body).
2. 1 Credit abbuchen (461 ohne Schreiben, wenn leer).
3. `meshDatas`/`lineDatas` werden entfernt, neue Checksumme = 16 hex (SHA-256 über Objekte + Config).
4. Antwort `{_id, projectId, name, statistics, imgUrl, creator, createdAt, updatedAt, checksum, invalid}`, socket `evaluationUpdated` an den Projektraum.

`statistics` als Array wird gespeichert; als Objekt (Client-Rohform) wird – falls verfügbar – `computeStatistics` der Engine verwendet.
`duplicate:true` legt „<Name> (copy)“ an (`evaluationCreated`). Umbenennen: `PATCH /evaluation {evaluationId, updates:{name}}` – leerer/ungültiger Name → 400.

## Compute (`@plotra/engine`)

`/compute/generate-on-parcel/:evaluationId`, `regenerate-building`, `block-plan-typologies`, `generate-on-block`,
`create-detailed-building`, `street-network`, `section-to-tower`, `optimize-unit-mix` rufen die Engine per **dynamischem Import** auf (die API baut und startet auch ohne Engine).
Fehlt `packages/engine/dist`, antworten sie 503 mit Hinweis; sobald die Engine gebaut ist, wird sie ohne Neustart geladen.
Ausnahmen der Engine werden zu `{plotraObjects: [], messages:[{message}], success:false}`. `generate-on-block` und
`create-detailed-building` nutzen `regenerateBuilding` als Fallback, falls die Engine keine eigene Funktion exportiert.
Legacy-Endpunkte `/compute/create-building` und `/edit-building` → 501.

## Projekte & Kontext

`POST /project {createProject:{contextBounds, property?}}` legt das Projekt mit `contextStatus: "PENDING"` an (Antwort 200) und
erzeugt **asynchron** das erste Szenario (Generative Zone aus `property.geometry` oder 80 × 60 m-Rechteck um die Bounds-Mitte),
setzt `READY` und sendet `contextReady {projectId, contextStatus, evaluationId}`.
`GET /project/:id/context` liefert `{project, evaluations, references, context: {terrain, buildings, trees}}`. Kontextgebäude werden einmalig aus
Mapbox-Vektorkacheln berechnet (in Sachsen durch das amtliche LoD2-Modell von GeoSN ersetzt), Kontextbäume aus kommunalen Baumkatastern,
OpenStreetMap und optional TopoExport. Ohne Mapbox-Token bzw. mit `OFFLINE_LAYERS` bleiben die Listen leer.
`PATCH /project` antwortet mit einem 2-Element-Array `[project, {projectId, updates}]`.

## Render, Chat, Karten, Billing

- **Render** `POST /render/image`: keine KI – das `colorCoded`-PNG aus dem Request wird als Render gespeichert
  (`/api/files/<projectId>/renders/<evalId>/<renderId>/render.png`, Thumbnail identisch), `isPlaceholder: true`, 3 Credits.
- **Chat** `POST /chat/project/:id/messages`: SSE (`text/event-stream`, `data: {...}`), Events `delta | tool | done | error`.
  PLOTRA Agent mit Claude (bei gesetztem `ANTHROPIC_API_KEY`, Tools für Generierung und Bearbeitung), sonst regelbasierter Assistent (DE/EN): beantwortet Kennzahlen-Fragen (Tool `read_statistics`, z. B. „Wie groß ist die BGF?“)
  und benennt Szenarien um (Tool `rename_scenario`; Modus `ask-for-approval` → Approval-Part, dann `/approve` (SSE) oder `/deny`;
  `accept-edits` direkt; `read-only` lehnt ab). Verlauf: `GET /chat/project/:id` → `{projectId, messages:[{_id, role, parts, context, feedback, createdAt}]}`.
- **Karten**: `/mapbox/layer` Katalog amtlicher Kartendienste je Bundesland/bundesweit mit Thema, Gebiet, Lizenz (Dok. 46), Datenprüfung je Projektort, serverseitig
  gerenderte Layer-Bilder je Projekt, `/mapbox/time-zone` offline-Schätzung, `/mapbox/style-preview-image` Platzhalter-PNG,
  `/property-search` → `[]`, `/property-search/parcels` → Flurstücke in Sachsen (GeoSN ALKIS WFS), sonst leere FeatureCollection.
- **Billing**: `/billing/plans` (Free, Pro €25/Monat/500 Credits, Enterprise „Custom“), FREE-Daten für Subscriptions/Billing-Account,
  `upcoming-invoice`/`payment-methods` 404, Checkout/Portal/Tarifwechsel/Lizenzen 501.

## socket.io

Pfad `/api-event`, Handshake `auth: {token: <accessToken>}` (ungültig → `connect_error`). Jeder Socket ist im Raum `user:<id>`;
`joinRoom`/`leaveRoom` mit `{type:"project", id}` (Rechteprüfung, optionaler Ack `{ok}`).

| Event | Raum | Payload |
|---|---|---|
| `onCreditsChanged` | user | `{free, license, licenseMax}` (auch direkt nach dem Connect) |
| `evaluationUpdated` | project | `{projectId, evaluationId, checksum, updatedBy, name?}` |
| `evaluationCreated` | project | `{projectId, evaluationId}` |
| `projectUpdated` | project/user | `{projectId, …}` |
| `contextReady` | user + project | `{projectId, contextStatus:"READY", evaluationId}` |
| `projectMembersUpdated`, `userInvitedToProject`, `projectLayersUpdated` | project/user | `{projectId}` |

## Struktur

```
src/
  index.ts          HTTP-Server + socket.io, Start
  app.ts            Express-App (Helmet, CORS, Router), createContext/closeContext
  db.ts             SQLite-Schema, Rollen, Permissions
  engine.ts         dynamischer Import von @plotra/engine (+ Test-Override)
  socket.ts         socket.io (/api-event)
  seed.ts           Demo-Daten (auch CLI: npm run seed)
  lib/              auth (JWT/scrypt/Sessions), credits, permissions, domain (Serialisierung), validate (zod), png, geo, catalog,
                    Kontext (contextBuilder, contextTrees, lod2), Karten (layerCatalog, layerImages), parcels, pdfPages, agent/
  routes/           auth, user, project, evaluation, compute, share, render, chat, misc (Mapbox, Billing, Layer, Referenzen, API-Keys)
test/api.test.ts    vitest + supertest (Auth, Refresh, 401, 461, Speichern/409/Credits, Duplikat, Umbenennen, Compute, Share-Links, Render, Chat, socket.io)
```

## Bekannte Lücken

- Kein Mailversand (Konsole), kein SSO, kein Stripe, keine KI-Renders, keine Adresssuche, Flurstücke nur für Sachsen;
  Exporte (PDF/Excel/3dm) noch nicht verfügbar. Gelände ist flach (Höhe 0).
- API-Keys werden verwaltet, authentisieren aber (noch) keine Requests (kein MCP-Server).
- Share-Link-Tokens werden im Klartext gespeichert (damit `GET /share-link` die URL erneut liefern kann).

## Grundrisse (`/api/compute/floor-plans`)

Grundriss-Aufträge je Gebäude laufen im Rechen-Pool von `@plotra/floorplan` (vorher `npm run build -w packages/floorplan`).
Nur Tarife PRO/TRIAL (sonst 461 `PLAN_REQUIRED`); Credits werden erst nach erfolgreicher Berechnung gebucht,
Cache-Treffer sind kostenlos. Fortschritt per Socket (`floorPlanProgress`, `floorPlanReady`).

| Variable | Standard | Bedeutung |
|---|---|---|
| `FLOORPLAN_WORKERS` | 0 (= Kerne − 1, max. 8) | Rechenprozesse |
| `FLOORPLAN_COST` | 2 | Credits je Gebäude-Auftrag |
| `FLOORPLAN_SAFETY_MS` | 60000 | Sicherheitsbremse je Teiljob; abgebrochene Läufe werden nicht gecacht |
| `FLOORPLAN_JOBS_PER_HOUR` | 20 | Aufträge je Nutzer und Stunde |
| `FLOORPLAN_JOBS_PER_USER` | 2 | gleichzeitig offene Aufträge je Nutzer |
| `FLOORPLAN_QUEUE_MAX` | 30 | Warteschlange gesamt (danach 429) |

## Rate-Limits (429 + `Retry-After`)

| Variable | Standard | Bereich |
|---|---|---|
| `RATE_LOGIN_PER_15MIN` | 20 | `POST /auth/login` je IP |
| `RATE_SIGNUP_PER_HOUR` | 10 | Registrierung, Passwort-Reset, Bestätigungsmail je IP |
| `RATE_COMPUTE_PER_MINUTE` | 120 | `/compute/*` je Nutzer |
| `RATE_CHAT_PER_MINUTE` | 20 | Agent-Nachrichten je IP |

Die Zähler liegen im Speicher des API-Prozesses (ein Prozess je Server).
