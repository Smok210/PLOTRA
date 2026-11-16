# Blog und Glossar

Artikel: `inhalt/blog/<de|en>/<slug>.mdx` → `/de/blog/<slug>/`, `/en/blog/<slug>/`
Glossar: `inhalt/glossar/<de|en>/<slug>.mdx` → `/de/glossar/<slug>/`, `/en/glossary/<slug>/`
Der Dateiname ist der Slug (Kleinbuchstaben, Bindestriche, aus dem Haupt-Keyword).

## Frontmatter Artikel

```yaml
title: "…"                 # H1 und <title>, enthält das Haupt-Keyword
description: "…"           # Meta-Description, 140–160 Zeichen
translationKey: volumenstudie-machbarkeitsstudie   # verbindet DE und EN, sprachneutral
primaryKeyword: Volumenstudie
secondaryKeywords: [Machbarkeitsstudie Grundstück, Bebauungsstudie]
cluster: machbarkeit       # grundrisse | baurecht | machbarkeit | vergleiche | daten | fallstudien
funnel: TOFU               # TOFU | MOFU | BOFU
publishedAt: 2026-11-16
updatedAt: 2026-11-16      # sichtbar, getrennt von publishedAt
author: plotra             # Schlüssel aus AUTOREN in inhalt/blog.ts
readingTime: 9             # optional, sonst aus der Wortzahl (200 Wörter/Min.)
pillar: true               # Hauptseite der Gruppe
relatedPosts: [bebauungsplan-grz-gfz]   # translationKeys
draft: false               # true: nur in Entwicklung/Vorschau, immer noindex, nicht in Sitemap und Feed
legal: true                # zeigt den Rechtshinweis (keine Rechtsberatung, Stand = updatedAt)
lead: "…"                  # optional, Satz unter der H1 (sonst description)
image: /img/blog/titel-….svg   # Titelbild 16:9 für Karte, Artikelkopf und Vorschaubild
imageAlt: "…"              # Bildbeschreibung mit Haupt-Keyword, sachlich
cta: { titel: "…", text: "…", knopf: "…", ziel: app }   # ziel: app | kontakt
faq:                       # optional, 3–5 Fragen → FAQ-Abschnitt + FAQPage-Schema
  - frage: "…"
    antwort: "…"
```

## Bausteine im Text

- `## …` / `### …` – Gliederung (keine `#`-Überschrift, die H1 ist der Titel). Daraus entsteht das Inhaltsverzeichnis.
- `<Begriff id="grz">GRZ</Begriff>` – Glossar-Link (id = translationKey des Begriffs), beim ersten Vorkommen setzen.
- `<Artikel k="translationKey">Ankertext</Artikel>` – Link auf einen anderen Artikel derselben Sprache. Gibt es ihn noch nicht, bleibt der Text ohne Link stehen; `npm run report-content` listet die Stelle.
- `<Grafik bild="/img/blog/….svg" breite={1200} hoehe={…} alt="…" unterschrift="…" />` – Zeichnung mit Bildunterschrift. Ohne `bild` (nur `alt`, `todo`) ist es ein Platzhalter, den das Prüfskript als Warnung meldet.
- Zeichnungen entstehen mit `python3 scripts/grafiken.py` (Markenregeln im Kopf der Datei, Beschriftung je Sprache als `-de`/`-en`). Je Artikel erzeugt der Build zusätzlich ein Vorschaubild `/og/blog/<sprache>/<slug>.png`.
- `<Kasten titel="Rechenweg">…</Kasten>` – hervorgehobener Kasten.
- `<Todo>prüfen – was genau</Todo>` / `<Todo>verifizieren – was genau</Todo>` – offene fachliche Prüfung. Nur in Entwicklung und Vorschau sichtbar.
- Tabellen in Markdown-Syntax (GFM).

## Prüfen

```bash
npm run check            # ESLint, Typecheck, Inhaltsprüfung
npm run report-content   # Bericht: Artikel, Wortzahlen, TODOs, Links auf fehlende Artikel
PLOTRA_ENTWUERFE=1 npm run build   # Vorschau-Build mit Entwürfen und sichtbaren TODOs (nicht hochladen)
```

## Themenplan: translationKeys

Die Schlüssel sind sprachneutral und gelten für DE und EN. `<Artikel k="…">` darf auf noch nicht geschriebene Artikel zeigen; der Link wird aktiv, sobald der Artikel erscheint.

| # | translationKey | Sprachen |
|---|---|---|
| 1 | parametric-floor-plan-generator | DE+EN (Hauptseite A) |
| 2 | ai-floor-plan-generator | DE+EN |
| 3 | massing-to-floor-plan | DE+EN |
| 4 | unit-mix-optimization | DE+EN |
| 5 | constraint-based-design | DE+EN |
| 6 | grasshopper-floor-plan | EN |
| 7 | floor-plan-efficiency | DE+EN |
| 8 | parametric-design-architecture | EN |
| 9 | bebauungsplan-grz-gfz | DE (Hauptseite B) |
| 10 | abstandsflaechen-bundeslaender | DE |
| 11 | paragraf-34-baugb | DE |
| 12 | din-18040-2-grundriss | DE |
| 13 | wohnflaeche-bgf | DE |
| 14 | stellplatzsatzung | DE |
| 15 | gebaeudeklassen-mbo | DE |
| 16 | bau-turbo-gebaeudetyp-e | DE |
| 17 | german-building-code | EN |
| 18 | volumenstudie-machbarkeitsstudie | DE+EN (Hauptseite C) |
| 19 | machbarkeitsstudie-kosten | DE+EN |
| 20 | grundstuecksbewertung-projektentwicklung | DE+EN |
| 21 | residualwert | DE+EN |
| 22 | aufstockung-machbarkeit | DE+EN |
| 23 | floor-plan-generator-comparison | DE+EN |
| 24 | plotra-vs-testfit, plotra-vs-forma, plotra-vs-hektar | DE+EN |
| 25 | machbarkeitsstudie-software | DE |
| 26 | geodaten-alkis-lod2 | DE |
| 27 | xplanung | DE |
| 28 | rules-as-code | EN |
| 29 | generative-ai-vs-parametric | DE+EN |
| 30 | fallstudie-innenstadt | DE+EN (draft bis echte Daten) |
