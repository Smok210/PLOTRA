// Problem-Abschnitt: links die These, rechts ein Raster ohne Farbe (8.12.): 400 Felder = Ziel, 1 Feld = 1.000 Wohnungen,
// gefüllt die fertiggestellten, leer die fehlenden. Vorher Balken Petrol gegen Rot; Rot heißt in der App „Fehler“.
// 206.600 fertiggestellte Wohnungen 2025, niedrigster Stand seit 2012 (Destatis, PM 174 vom 22.05.2026); Ziel 400.000 je Jahr (Koalitionsvertrag 2021).
// Die Quellen stehen im Impressum (src/seiten.mjs, Abschnitt „Quellen“), nicht mehr unter dem Diagramm.
export const pv = {
  de: {
    h: ['Deutschland baut zu wenig.', 'PLOTRA prüft Varianten, Machbarkeit und Genehmigungsfähigkeit im Tempo des Bau-Turbos.'],
    chart: { label: 'Wohnungen je Jahr', unit: '1 Feld = 1.000 Wohnungen', done: [206600, 'fertig 2025'], goal: [400000, 'Ziel'], gap: 'fehlen' },
    sum: 'PLOTRA zeigt in Minuten, was auf einem Grundstück möglich ist.',
  },
  en: {
    h: ['Germany is not building enough.', 'PLOTRA checks options, feasibility and approvability at the pace of the “Bau-Turbo”.'],
    chart: { label: 'Homes per year', unit: '1 square = 1,000 homes', done: [206600, 'completed 2025'], goal: [400000, 'target'], gap: 'missing' },
    sum: 'PLOTRA shows in minutes what is possible on a plot.',
  },
};
