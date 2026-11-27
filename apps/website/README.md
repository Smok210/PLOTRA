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
- Felder und Bausteine stehen in `keystatic.config.tsx`. Bearbeiten im Browser ohne lokale Installation: `storage` dort auf
  GitHub umstellen, sobald das Repository auf GitHub liegt.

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
