# Website (statisch)

Seit 7.12.2026 ist das die Website auf plotra.ai. `npm run build` (in apps/website) erzeugt `out/`.

- `src/content.mjs`, `src/extra.mjs`: Startseite, Unterseiten, Preise (Texte im Code)
- `src/produkt.mjs`: Produktseiten, `../inhalt/themen.ts`: Themenseiten
- Blog, Glossar, Impressum-Angaben: im Redaktionssystem (Keystatic, /keystatic) → `../inhalt/blog`, `../inhalt/glossar`, `../inhalt/recht.json`
- `src/inhalt.mjs` liest diese Inhalte und rendert MDX, `src/seiten.mjs` sind die Vorlagen, `assets/css/seiten.css` ihr Stil
- Veröffentlichen in Keystatic baut mit `npm run build` und lädt `out/` auf den Webspace. Alte Adressen leitet `out/.htaccess` weiter.
- Die alte Next.js-Seite baut noch mit `npm run build:next` (Keystatic-Vorschau nutzt sie).
