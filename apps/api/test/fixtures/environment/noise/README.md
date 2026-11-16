Aufgezeichnete Antworten des UBA-Dienstes VeLa/LK, abgefragt am 16.11.2026 um Leipziger Straße, Dresden-Neustadt (nur Koordinaten
gesendet). Quelle: © Umweltbundesamt (UBA), EU-Lärmkartierung 2022, Datenlizenz Deutschland – Namensnennung – Version 2.0
(dl-de/by-2-0).

ArcGIS REST identify (…/rest/services/VeLa/LK/MapServer/identify, Linie 60 m, tolerance 0, f=json) – Hauptweg des Anbieters:

- identify-ballungsraum-linie.json: Ebenen 4210,4220,5210,5220,6210,6220,7210,7220 – alle Klassenflächen entlang der Linie:
  Straße Lden 60–64/65–69/70–74, Lnight 50–54/55–59/60–64; Schiene Lden 60–64/65–69/70–74, Lnight 55–59/60–64
- identify-hauptverkehr-linie.json: Ebenen 4110,4120,5110,5120,6110,6120 – Straße Lden bis 70–74/Lnight bis 60–64, Schiene Lden bis
  70–74/Lnight bis 60–64
- identify-leer.json: Linie ohne Kartierung (results leer)
- identify-fehler.json: Fehlermeldung des Dienstes bei fehlender Geometrie (HTTP 200, error.code 400)

WMS 1.3.0 GetFeatureInfo (info_format application/geo+json) – Ersatzweg:

- ballungsraum-strasse-schiene.json: Ebenen 27,26,20,19,13,12,9,8 – Straße Lden 65–69/Lnight 55–59, Schiene Lden 60–64/Lnight 60–64
- ballungsraum-klassengrenze.json: dieselben Ebenen an einer Klassengrenze – Schiene Lden 65–69 und 70–74, Lnight 55–59/60–64/65–69
- hauptverkehr-strasse-schiene.json: Ebenen 30,29,23,22,16,15 – Straße Lden 65–69/Lnight 55–59, Schiene je zwei Flächen (Klassengrenze): Lden 60–64 und 65–69, Lnight 50–54 und 60–64
- leer.json: Punkt ohne Kartierung (leere FeatureCollection)
