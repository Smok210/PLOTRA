// Problem-Abschnitt: links die These, rechts ein Balken – fertiggestellte Wohnungen gegen das Ziel, der Rest fehlt.
// 206.600 fertiggestellte Wohnungen 2025, niedrigster Stand seit 2012 (Destatis, PM 174 vom 22.05.2026); Ziel 400.000 je Jahr (Koalitionsvertrag 2021).
// Die Quellen stehen im Impressum (src/seiten.mjs, Abschnitt „Quellen“), nicht mehr unter dem Diagramm.
export const pv = {
  de: {
    h: ['Deutschland baut zu wenig.', 'Der Bau-Turbo hilft nur, wenn Grundstücke schneller geprüft werden.'],
    chart: { label: 'Wohnungen je Jahr', done: [206600, 'fertig 2025'], goal: [400000, 'Ziel'], gap: 'fehlen' },
    sum: 'PLOTRA zeigt in Minuten, was auf einem Grundstück geht.',
  },
  en: {
    h: ['Germany is not building enough.', 'The “Bau-Turbo” only helps if plots are assessed faster.'],
    chart: { label: 'Homes per year', done: [206600, 'completed 2025'], goal: [400000, 'target'], gap: 'missing' },
    sum: 'PLOTRA shows in minutes what a plot can take.',
  },
};
