# @plotra/web – Frontend von PLOTRA

PLOTRA ist ein Werkzeug für die frühe Bebauungsstudie im Browser: Grundstück wählen, Baukörper generieren oder
zeichnen, Kennzahlen, Baurecht und Sonne prüfen, Varianten (Szenarien) vergleichen und teilen.

Dieses Paket ist die Weboberfläche: Svelte 5 (Runes) + Vite 6 + TypeScript. Server-State mit TanStack Svelte Query,
Echtzeit über socket.io-client (`/api-event`), 3D mit three.js, Karte mit Mapbox GL JS v3. Geometrie, Generator und
Parkierung kommen aus dem Workspace-Paket `@plotra/engine`.

## Start

```bash
# im Repo-Root (einmalig)
npm install

# API (Port 8787) und Web (Port 5173) – zwei Terminals
npm run dev -w apps/api
npm run dev -w apps/web
```

- Dev-Server: <http://localhost:5173>, Proxy `/api` → `http://localhost:8787`, `/api-event` (WebSocket) → 8787
  (Ziel per `PLOTRA_API_TARGET` überschreibbar).
- Seed-Login des API: `demo@plotra.local` / Passwort aus `SEED_PASSWORD` (Default siehe `apps/api/src/config.ts`).

## Umgebungsvariablen

Vite liest die Umgebung aus der `.env.local` im Repo-Root (`envDir: '../..'`). Schlüssel und Tokens nie im Code ablegen.

| Variable | Pflicht | Zweck |
|---|---|---|
| `VITE_MAPBOX_TOKEN` | ja | Mapbox-Token für Karte, Geocoding und Vektorkacheln |
| `VITE_API_URL` | nein | Basis-URL des API (Default `/api`) |
| `VITE_EXPORT_GATE` | nein | `plan` (Default: Exporte im Free-Tarif gesperrt) oder `off` |
| `VITE_MAPBOX_TERRAIN_STYLE` | nein | eigener Mapbox-Studio-Stil für die Bodentextur (Vorlage `mapbox/plotra-terrain.style.json` im Repo-Root); leer → eingebauter Stil |
| `VITE_CESIUM_ION_TOKEN` | nein | Google Photorealistic 3D Tiles über Cesium ion (hat Vorrang; funktioniert auch für Projekte mit Rechnungsadresse im EWR). Token in Cesium ion auf die eigenen Domains beschränken |
| `VITE_CESIUM_ION_ASSET_ID` | nein | Cesium-ion-Asset der 3D-Kacheln; Default `2275207` (Google Photorealistic 3D Tiles) |
| `VITE_GOOGLE_MAPS_API_KEY` | nein | Google Photorealistic 3D Tiles direkt über die Map Tiles API (für EWR-Projekte gesperrt, 403); nur ohne Cesium-Token genutzt. Beide leer → Option ausgeblendet |
| `PLOTRA_API_TARGET` | nein | Ziel des Dev-Proxys (Default `http://localhost:8787`) |

## Skripte

| Skript | Zweck |
|---|---|
| `npm run dev` | Vite-Dev-Server |
| `npm run build` | Tokens generieren → `svelte-check` → `vite build` |
| `npm run check` | `svelte-check` (Typen und Svelte-Diagnosen) |
| `npm test` | Vitest |
| `npm run gen:tokens` | `src/styles/tokens.json` → `src/styles/tokens.css` (CSS Custom Properties) |
| `node scripts/i18n-merge.mjs` | Übersetzungen `src/lib/i18n/parts/*.json` → `src/lib/i18n/locales/*.ts` |

## Struktur

```
src/
  App.svelte, routes.ts      Router (eigener History-Router), Guards, Lazy-Loading
  lib/api/                   fetch-Client (Access-Token nur im Speicher, 401 → ein gemeinsamer Refresh + Retry,
                             SSE-Parser für den Agent), typisierte Endpunkte
  lib/stores/                Session-Bootstrap, UI-Zustand, Toasts, persistente Stores
  lib/i18n/                  UI-Sprachen (Englisch als Quelltext, DE/FR/IT/ES/NL/PL/SV)
  lib/workspace/             Szenario-Store (Undo/Redo, Autosave), Statistik, Kontextgebäude/-bäume,
                             Flurstücksauswahl, Geschosspläne, Berichte
  lib/scene/                 SceneView (three.js), Bodentextur, Relief, Dächer, Zeichenwerkzeuge, Fangen,
                             Kartenebenen und Referenzbilder, Sonnenanalyse, Exporter
  lib/export/                DXF und weitere Dateiexporte
  components/                UI-Bausteine (Button, Modal, Slider, Select …), Diagramme, Layout
  pages/                     Login/Signup, Home, Neues Projekt, Einstellungen, Pläne, geteilte Projekte, Rechtliches
  workspace/                 Szenario-Arbeitsbereich: Kopfzeile, Schritt-Panels, Inspector, Werkzeugleiste,
                             Plan-Blatt, Agent, Dialoge
  styles/                    Design-Tokens (tokens.json → tokens.css), globale Styles
```

Gestaltungsregeln für den Arbeitsbereich stehen in `DESIGN.md`, die Produktregeln in `PRODUCT.md`.

## Hinweise

- Konvention für `transformation.rotation`: Grad (wie `@plotra/engine`); Mesh-Koordinaten z-oben, gebäudelokal.
- Ohne `meshDatas` (der Server entfernt sie beim Speichern) werden detaillierte Gebäude im Hintergrund per
  `regenerate-building` neu berechnet; bis dahin sind Statistikwerte als Schätzung markiert.
- Calendly (Book demo), Cookiebot, PostHog und Stripe-Checkout sind nicht eingebunden.
