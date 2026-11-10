# Testgrundstücke (RFC 026, A2)

Zugeschnittene, offene Geodaten je Testgrundstück als `bundle.json` (SiteBundle, absolute UTM-Koordinaten) und Bodenbilder.
Erzeugt mit `node services/geo/build-site.mjs <id>` aus `databases/geo/<id>/` (nicht im Repo, Bezug `databases/geo/QUELLE.md`).

| id | Ort | Lage | Daten | Lizenz / Namensnennung |
|---|---|---|---|---|
| `dresden-848` | Dresden, Leipziger Straße 1, Gemarkung Neustadt 848/a, 849, 849/a (3.560 m²) | § 34 (kein B-Plan), HQ200 | ALKIS, LoD2, DGM1, DOP20 | © GeoSN, dl-de/by-2-0 |
| `pirna-1675` | Pirna, Ecke Dr.-Otto-Nuschke-/Rudolf-Breitscheid-Straße, Flurstück 1675 (969 m²) | § 34 (ANNAHME, kein B-Plan gefunden) | ALKIS, LoD2, DGM1, DOP20 | © GeoSN, dl-de/by-2-0 |
| `muenchen-freiham` | München, Freiham Nord WA 14 West, B-Plan 2068 (≈ 3.243 m², Grenze nachgezeichnet) | § 30 B-Plan | LoD2, DGM1, DOP20, Parzellarkarte | © Bayerische Vermessungsverwaltung, CC BY 4.0 |

Prüfsummen der Rohdaten: `bundle.json` → `sources[].sha256`.
