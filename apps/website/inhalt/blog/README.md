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
cta: { titel: "…", text: "…", knopf: "…", ziel: app }   # ziel: app | kontakt
faq:                       # optional, 3–5 Fragen → FAQ-Abschnitt + FAQPage-Schema
  - frage: "…"
    antwort: "…"
```

## Bausteine im Text

- `## …` / `### …` – Gliederung (keine `#`-Überschrift, die H1 ist der Titel). Daraus entsteht das Inhaltsverzeichnis.
- `<Begriff id="grz">GRZ</Begriff>` – Glossar-Link (id = translationKey des Begriffs), beim ersten Vorkommen setzen.
- `<Artikel k="translationKey">Ankertext</Artikel>` – Link auf einen anderen Artikel derselben Sprache. Gibt es ihn noch nicht, bleibt der Text ohne Link stehen; `npm run report-content` listet die Stelle.
- `<Grafik alt="…" todo="…" />` – Platzhalter für eine fehlende Grafik; mit `bild="/img/…"` echtes Bild.
- `<Kasten titel="Rechenweg">…</Kasten>` – hervorgehobener Kasten.
- `<Todo>prüfen – was genau</Todo>` / `<Todo>verifizieren – was genau</Todo>` – offene fachliche Prüfung. Nur in Entwicklung und Vorschau sichtbar.
- Tabellen in Markdown-Syntax (GFM).

## Prüfen

```bash
npm run check            # ESLint, Typecheck, Inhaltsprüfung
npm run report-content   # Bericht: Artikel, Wortzahlen, TODOs, Links auf fehlende Artikel
PLOTRA_ENTWUERFE=1 npm run build   # Vorschau-Build mit Entwürfen und sichtbaren TODOs (nicht hochladen)
```
