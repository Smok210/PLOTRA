# PLOTRA – Website

Next.js (App Router) mit statischer Ausgabe. Gestaltung nach `../MOCKUP_PROMPT.md`, entwickelt aus den Entwürfen in `../mockups`.

## Befehle

```bash
npm install     # einmalig
npm run dev     # Entwicklung auf http://localhost:3000
npm run build   # statische Seiten nach ./out
```

Der Ordner `out` enthält reines HTML, CSS und JS und lässt sich auf jedem Webspace ablegen.

## Redaktion (CMS)

Blog und Glossar lassen sich in einem Redaktionssystem (Keystatic) bearbeiten statt direkt in den MDX-Dateien:

```bash
npm run cms     # Redaktion auf http://localhost:3000/keystatic
```

- Formulare für alle Kopfdaten (Titel, Beschreibung, Keywords, Gruppe, Datum, FAQ, Aufruf …) und ein Texteditor mit den
  Bausteinen `Kasten`, `Grafik`, `Tabelle mit Zahlenspalten`, Glossar-Link, Artikel-Link und offene Prüfung.
- Gespeichert wird direkt in `inhalt/blog/<sprache>/` bzw. `inhalt/glossar/<sprache>/` – danach wie gewohnt prüfen, committen
  und hochladen (`npm run check`, `scripts/deploy-website.sh`).
- Keystatic formatiert eine Datei beim Speichern neu (YAML-Schreibweise, Listen, Tabellenspalten). Die Seite bleibt gleich;
  rechtsbündige Tabellenspalten stehen deshalb am Baustein `<Tabelle rechts="3,4">`, nicht nur an der Markdown-Markierung.
- Der statische Export enthält die Redaktion nicht: ihre Routen heißen `*.cms.tsx` und zählen nur mit `PLOTRA_CMS=1`.
- Felder und Bausteine stehen in `keystatic.config.tsx`.

### Online auf Staging

Die Redaktion läuft auch auf dem Staging-Server: **https://staging.plotra.ai/keystatic** (Anmeldung mit dem Staging-Passwort
bzw. `CMS_AUTH_USER`/`CMS_AUTH_HASH` in `deploy/.env`). Aufbau in der App unter `deploy/cms/`:

- Arbeitskopie `/opt/plotra/website` (Zweig `website/redesign-lovable`, nur `apps/website`) aus der Git-Ablage
  `/opt/plotra/git/plotra.git` auf dem Server.
- Alle 60 s: Änderungen an `inhalt/` und `public/` werden als „Redaktion: …“ committet und in die Ablage geschoben; neuer Code
  aus der Ablage wird geholt (bei neuen Abhängigkeiten den Dienst neu starten: `cd /opt/plotra/src/deploy/cms && docker compose restart`).
- Lokal abgleichen: Remote `staging` (`plotra@62.83.94.78:/opt/plotra/git/plotra.git`). **Vor eigenem Push immer erst holen:**
  `git fetch staging && git merge staging/website/redesign-lovable`, dann `git push staging website/redesign-lovable`.
- **Veröffentlichen direkt vom Server:** https://staging.plotra.ai/keystatic-veroeffentlichen (auch über Verwaltung → Website
  in der App). Ein Lauf sichert den Redaktionsstand in Git, prüft die Inhalte, baut die Website, prüft das Impressum, lädt
  per SFTP auf den Webspace und setzt einen Tag `website-JJJJMMTT-HHMM` (Skript: `deploy/cms/publish.sh` der App).
  Zugang auf dem Server in `/opt/plotra/cms/`: `webspace.env` (`WEBSPACE_HOST`, `WEBSPACE_USER`, `WEBSPACE_DIR`) und der eigene
  Schlüssel `webspace_ed25519` (öffentlicher Teil `webspace_ed25519.pub` muss beim Webspace hinterlegt sein).
  Die Seite zeigt vorher die Inhaltsprüfung (`scripts/pruefe-inhalte.mjs --json`) mit Links in die Einträge; bei Fehlern
  ist der Knopf gesperrt, weil der Lauf sonst abbricht.
- **Bilder:** https://staging.plotra.ai/keystatic-veroeffentlichen/bilder – hochladen nach `public/img/blog/` (Namen werden
  vereinheitlicht, SVG ohne Skripte, höchstens 5 MB), Pfad kopieren, zeigt wo ein Bild verwendet wird; nur unbenutzte lassen
  sich löschen; Rasterbilder breiter als 2400 px werden beim Hochladen verkleinert. Beide Werkzeuge sind unten in Keystatics
  Seitenleiste verlinkt.
- **Vorschau:** Knopf „Preview“ im Editor bzw. `/keystatic-vorschau/<de|en>/<blog|glossar>/<slug>` – Artikel und Begriffe mit
  Kopf, Fuß und Stil der Website, auch Entwürfe und noch nicht veröffentlichte Änderungen. Links auf andere Artikel bleiben in
  der Vorschau, alle übrigen öffnen live. Caddy reicht dafür `/img/*` und `/brand/*` an die Redaktion durch (hinter Passwort).
- Von Hand weiter möglich: holen, `npm run check`, `scripts/deploy-website.sh`.

## Aufbau

- `app/` – Seiten. `page.tsx` ist die Startseite, `produkt/*`, `loesungen/[slug]`, `preise`.
- `komponenten/` – Bausteine: Kopf- und Fußzeile, Piktogramme (`Ic`), Schritt-Bühne (`Story`), Abschluss (`Einladung`), Bausteine der Produktseiten.
- `inhalt/seiten.ts` – Seitenbaum und Ziele der Knöpfe. Die Adressen stehen nur hier: `WEBSITE_URL` (plotra.ai), `APP_URL` und `ANMELDEN_URL` (app.plotra.ai).
- `inhalt/loesungen.ts` – Texte der drei Lösungsseiten.
- `app/globals.css` – alle Stile, Farben als Variablen am Anfang.
- `illustrationen/`, `public/img/` – Zeichnungen. Sie werden mit `../mockups/_gen/plan.py` erzeugt.

## Noch offen

- „Anmelden“ führt auf die Startadresse der App; falls die Anmeldung einen eigenen Pfad hat, `ANMELDEN_URL` anpassen.
- Inhalte für Ressourcen, Unternehmen, Impressum, Datenschutz, AGB (derzeit Platzhalterseiten).
- Umfang der Tarife ist ein Entwurf.
- Sprachwahl DE/EN ist nur angelegt, es gibt keine englische Fassung.
