// Problem-Abschnitt: links die These, rechts zwei Gruppen Zahlen – was der Bau-Turbo ändert und was im Baurecht gleich bleibt.
// 206.600 fertiggestellte Wohnungen 2025, niedrigster Stand seit 2012 (Destatis, PM 174 vom 22.05.2026); früheres Ziel 400.000 je Jahr (Koalitionsvertrag 2021).
// Bau-Turbo: Gesetz zur Beschleunigung des Wohnungsbaus, in Kraft seit 30.10.2025; § 246e BauGB befristet bis 31.12.2030; Zustimmung der Gemeinde
// nach § 36a BauGB gilt als erteilt, wenn sie nicht binnen drei Monaten verweigert wird. 16 Landesbauordnungen; 10.775 Gemeinden (Destatis, 31.12.2023).
export const pv = {
  de: {
    h: ['Der Bau-Turbo ist da.', 'Was Sie bauen dürfen, steht trotzdem überall anders.'],
    groups: [
      { label: 'Bau-Turbo', note: 'seit 30.10.2025', bars: [[206600, 'fertig 2025'], [400000, 'Ziel je Jahr']] },
      { label: 'Baurecht', note: 'bleibt, wie es ist', facts: [
        [16, 'Landesbauordnungen'],
        [10775, 'Gemeinden mit eigenen Satzungen'],
        [1, 'Kombination für Ihr Flurstück'],
      ] },
    ],
    sum: 'PLOTRA prüft in Minuten nach genau dieser Kombination.',
    src: 'Quellen: Statistisches Bundesamt, Mai 2026 und Gemeindeverzeichnis 31.12.2023 · BauGB § 246e',
  },
  en: {
    h: ['Germany’s “Bau-Turbo” is in force.', 'What you may build still depends on where.'],
    groups: [
      { label: 'Bau-Turbo', note: 'since 30 Oct 2025', bars: [[206600, 'completed 2025'], [400000, 'target per year']] },
      { label: 'Building law', note: 'stays as it is', facts: [
        [16, 'state building codes'],
        [10775, 'municipalities with their own bylaws'],
        [1, 'combination for your plot'],
      ] },
    ],
    sum: 'PLOTRA checks against exactly this combination, in minutes.',
    src: 'Sources: Federal Statistical Office, May 2026 and municipal register 31 Dec 2023 · BauGB § 246e',
  },
};
