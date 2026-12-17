// Gepflegte Sätze für Solar Stufe 3 (Dok. 129 §5.4–5.5), mit Stand. Quellen gelesen am 17.12.2026:
//   EEG 2023 Vergütung, anzulegende Werte, Mieterstromzuschlag: Bundesnetzagentur „EEG-Förderung“ (gültig 1.8.–31.12.2026),
//   §§ 21, 48a, 51 EEG; § 42a/42b EnWG; KfW 270 (Konditionen ab 10.12.2026); BEG-Infoblatt 11/2026 (PV nicht förderfähig);
//   Strompreis BDEW Strompreisanalyse 10/2026; Kosten Verbraucherzentrale (Angebote 2025–08/2026) und Fraunhofer ISE 2024.
// Beträge stehen nur für bundesweite Programme; Landes- und Kommunalprogramme nur als Verweis (Dok. 129 §3).

export interface Band {
  /** bis einschließlich kWp */
  upTo: number;
  ct: number;
}

export const SOLAR_TARIFFS = {
  /** Stand der Tabelle (angezeigt) */
  stand: '17.12.2026',
  /** Gültigkeit der EEG-Sätze */
  valid: '1.8.–31.12.2026 (EEG 2023)',
  /** Einspeisevergütung Gebäude, Teileinspeisung (ct/kWh), anteilig je Größenklasse; nur bis 100 kWp */
  partial: [
    { upTo: 10, ct: 7.7 },
    { upTo: 40, ct: 6.66 },
    { upTo: 100, ct: 5.44 }
  ] as Band[],
  /** Volleinspeisung (ct/kWh) */
  full: [
    { upTo: 10, ct: 12.22 },
    { upTo: 40, ct: 10.24 },
    { upTo: 100, ct: 10.24 }
  ] as Band[],
  /** über 100 kWp: Direktvermarktung, anzulegender Wert Volleinspeisung (ct/kWh) bis 1 MW */
  directFull: [
    { upTo: 10, ct: 12.62 },
    { upTo: 40, ct: 10.64 },
    { upTo: 100, ct: 10.64 },
    { upTo: 400, ct: 8.85 },
    { upTo: 1000, ct: 7.63 }
  ] as Band[],
  /** anzulegender Wert Teileinspeisung über 100 kWp (ct/kWh) */
  directPartial: [
    { upTo: 10, ct: 8.1 },
    { upTo: 40, ct: 7.06 },
    { upTo: 1000, ct: 5.84 }
  ] as Band[],
  /** Kosten der Direktvermarktung (ct/kWh, Annahme) */
  directCostCt: 0.4,
  /** Pflicht zur Direktvermarktung ab (kWp) */
  directFrom: 100,
  /** Mieterstromzuschlag (ct/kWh), höchstens 1 MW */
  tenantPremium: [
    { upTo: 10, ct: 2.51 },
    { upTo: 40, ct: 2.33 },
    { upTo: 1000, ct: 1.57 }
  ] as Band[],
  tenantMaxKwp: 1000,
  /** Haushaltsstrompreis 2026 (ct/kWh, BDEW) */
  householdCt: 37.3,
  /** Mieterstrompreis höchstens 90 % des Grundversorgungstarifs (§ 42a Abs. 4 EnWG) */
  tenantPriceShare: 0.9,
  /** Anteil des Solarstroms, den die Bewohner direkt nutzen (Annahme Dok. 129) */
  tenantSelfShare: 0.3,
  /** Investition netto (€/kWp) nach Größe, linear dazwischen */
  cost: [
    { kwp: 10, eur: 1410 },
    { kwp: 30, eur: 1010 },
    { kwp: 100, eur: 950 },
    { kwp: 500, eur: 850 }
  ],
  /** Betriebskosten je Jahr (Anteil der Investition: Wartung, Versicherung, Zähler) */
  operatingShare: 0.015,
  /** Betrachtungszeitraum (Jahre), Kalkulationszins und Leistungsabnahme je Jahr für Stromgestehungskosten und Rendite
      (Fraunhofer ISE, Stromgestehungskosten 2024: 25 Jahre, 0,5 %/a) */
  years: 25,
  rate: 0.04,
  degradation: 0.005,
  /** CO₂ je kWh Netzstrom (kg; UBA, Strommix 2024: 363 g/kWh) */
  co2KgPerKwh: 0.363,
  /** EEG 2027 (Bundestag 10.12.2026, Bundesrat ausstehend): Hinweis, solange es nicht in Kraft ist */
  next: 'From 2027 the EEG 2027 is expected to apply (passed by the Bundestag on 10.12.2026, Bundesrat pending): fixed tariff only below 20 kW (7.0 ct/kWh in 2027), feed-in from 20–100 kW capped at 50 %, contracts for difference from 100 kW.',
  programs: [
    { name: 'EEG', note: 'Feed-in tariff up to 100 kWp, market premium above (direct marketing); no payment at negative prices.', url: 'https://www.bundesnetzagentur.de/DE/Fachthemen/ElektrizitaetundGas/ErneuerbareEnergien/EEG_Foerderung/start.html' },
    { name: 'Mieterstrom', note: 'Tenant electricity premium on electricity used in the building (up to 1 MW, at least 40 % residential).', url: 'https://www.gesetze-im-internet.de/eeg_2014/__21.html' },
    { name: '§ 42b EnWG', note: 'Shared building supply: occupants use the solar power without a supplier obligation, no premium.', url: 'https://www.gesetze-im-internet.de/enwg_2005/__42b.html' },
    { name: 'KfW 270', note: 'Loan up to 100 % of the costs, no grant.', url: 'https://www.kfw.de/inlandsfoerderung/Unternehmen/Energie-Umwelt/F%C3%B6rderprodukte/Erneuerbare-Energien-Standard-(270)/' },
    { name: 'BEG', note: 'Does not fund PV systems (only solar heat or roof-integrated PV).', url: 'https://www.kfw.de/PDF/Download-Center/F%C3%B6rderprogramme-(Inlandsf%C3%B6rderung)/PDF-Dokumente/6000004863_Infoblatt_BEG_F%C3%B6rderf%C3%A4hige_Ma%C3%9Fnahmen.pdf' },
    { name: 'Förderdatenbank', note: 'State and municipal programmes: see the funding database.', url: 'https://www.foerderdatenbank.de/' }
  ]
} as const;

/** Satz einer Anlage mit `kwp` aus Größenklassen, anteilig (wie § 48 Abs. 2 EEG: je Klasse der Leistungsanteil) */
export function blendedCt(bands: readonly Band[], kwp: number): number {
  if (kwp <= 0) return bands[0]?.ct ?? 0;
  let lo = 0;
  let sum = 0;
  for (const b of bands) {
    const part = Math.max(0, Math.min(kwp, b.upTo) - lo);
    sum += part * b.ct;
    lo = b.upTo;
    if (kwp <= b.upTo) break;
  }
  // über der letzten Klasse: letzter Satz
  if (kwp > lo) sum += (kwp - lo) * bands[bands.length - 1]!.ct;
  return sum / kwp;
}

/** Investition je kWp nach Anlagengröße (linear zwischen den Stützwerten) */
export function costPerKwp(kwp: number): number {
  const c = SOLAR_TARIFFS.cost;
  if (kwp <= c[0]!.kwp) return c[0]!.eur;
  for (let i = 1; i < c.length; i++) {
    if (kwp <= c[i]!.kwp) {
      const a = c[i - 1]!, b = c[i]!;
      return Math.round(a.eur + ((b.eur - a.eur) * (kwp - a.kwp)) / (b.kwp - a.kwp));
    }
  }
  return c[c.length - 1]!.eur;
}
