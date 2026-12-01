# Landesdienste (Eignungsprofil Stufe 4)

Antworten der Denkmal-, Bergbau- und Störfalldienste, live aufgenommen am 19.11.2026 (Skript im Arbeitsverzeichnis, nicht im
Repository). `urls.json` ordnet jeder abgefragten URL die Antwortdatei zu (Dateiname = Inhaltsprüfsumme, gleiche Antworten nur
einmal); `cases.json` nennt Ort und erwartetes Ergebnis je Fall. DenkXweb-Antworten (Hessen) sind gekürzt: ohne Geometrie,
ohne Zeitstempel, Begründungstext auf 120 Zeichen. Die Tests (`test/stateSources.test.ts`) fragen keine Live-Dienste ab.
