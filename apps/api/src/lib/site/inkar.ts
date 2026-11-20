// Kreiswerte aus INKAR (Indikatoren und Karten zur Raum- und Stadtentwicklung, BBSR) für den Markt-Block des Eignungsprofils
// (Dok. 60 §4.6, Entscheidung D: Kennzahlen ohne Note). Auszug aus der INKAR-Gesamtdatei 2025 (Gebietsstand 31.12.2023) in
// inkarKreise.json, erzeugt mit apps/api/scripts/inkar-extract.mjs (jährlich neu ziehen). Geprüft 20.11.2026:
// - Angebotsmieten (m_mietpr): Wiedervermietung im Bestand ohne Neubau, nettokalt, 40–100 m², mittlere Ausstattung/Lage (IDN
//   ImmoDaten, BBSR-Wohnungsmarktbeobachtung); INKAR veröffentlicht sie auf ganze Euro gerundet. Erstvermietungsmieten enthält
//   INKAR nicht.
// - Neubauwohnungen je 1.000 Einwohner (q_fert_wo_bev), Bevölkerungsentwicklung 5 Jahre in % (e5_bev), prognostizierte
//   Bevölkerungsentwicklung 2022–2040 in % (e_bev2240_rop45, BBSR-Raumordnungsprognose 2045), monatliches verfügbares
//   Haushaltseinkommen je Einwohner in € (d_Hausshaltseinkommen, VGR der Länder).
// Lizenz: BBSR-Daten stehen, sofern nicht anders gekennzeichnet, unter der Datenlizenz Deutschland – Namensnennung 2.0
// (bbsr.bund.de → Nutzungshinweise); Quellenvermerk „© BBSR Bonn 2025“ mit Verweis auf www.inkar.de, Änderung benannt („Auszug“).
import data from './inkarKreise.json' with { type: 'json' };
import type { MarketFigureId, MarketSource, MarketUnit } from './suitabilityTypes.js';

export type InkarFigureId = Extract<MarketFigureId, 'offer_rent' | 'completions' | 'pop_change' | 'pop_forecast' | 'income'>;

interface InkarFile {
  source: string;
  attribution: string;
  license: string;
  url: string;
  territory: string;
  extracted: string;
  indicators: { id: InkarFigureId; kuerzel: string; name: string; unit: string; year: number | null }[];
  germany: (number | [number, number] | null)[];
  kreise: Record<string, { n: string; v: (number | [number, number] | null)[] }>;
}
const FILE = data as unknown as InkarFile;

export const INKAR_SOURCE: MarketSource = {
  id: 'inkar',
  // Kurzname auf dem Berichtsblatt (bis zum Komma): „BBSR INKAR 2025“
  name: `BBSR ${FILE.source.replace(/,.*$/, '')}, Kreiswerte (Gebietsstand ${FILE.territory})`,
  attribution: FILE.attribution,
  license: FILE.license,
  url: FILE.url,
};

/** Einheit im Datenvertrag; INKAR liefert Prozent, der Vertrag Anteile (0,0151 = 1,51 %) */
const UNIT: Record<InkarFigureId, MarketUnit> = { offer_rent: 'eur_sqm', completions: 'per_1000', pop_change: 'change', pop_forecast: 'change', income: 'eur_month' };
export const INKAR_FIGURES: readonly InkarFigureId[] = FILE.indicators.map((d) => d.id);

export interface InkarValue {
  id: InkarFigureId;
  unit: MarketUnit;
  value: number | null;
  germany: number | null;
  /** Jahrgang (bei der Prognose: Veröffentlichung) */
  year: number | null;
  /** Zeitraum, wo die Kennzahl einen hat („2018–2023“, „2022–2040“) */
  period?: string;
}

const scale = (id: InkarFigureId, v: number) => (UNIT[id] === 'change' ? Math.round(v * 100) / 10_000 : v);

function unpack(i: number, raw: number | [number, number] | null | undefined): { value: number | null; year: number | null } {
  const ind = FILE.indicators[i]!;
  if (raw === null || raw === undefined) return { value: null, year: null };
  return Array.isArray(raw) ? { value: scale(ind.id, raw[0]), year: raw[1] } : { value: scale(ind.id, raw), year: ind.year };
}

function periodOf(id: InkarFigureId, year: number | null): string | undefined {
  if (id === 'pop_change' && year) return `${year - 5}–${year}`;
  if (id === 'pop_forecast') return '2022–2040';
  return undefined;
}

/** Kreis nach Kreisschlüssel (5 Stellen); null, wenn INKAR ihn nicht führt */
export function inkarDistrict(key: string): { key: string; name: string; values: InkarValue[] } | null {
  const k = FILE.kreise[key];
  if (!k) return null;
  return {
    key,
    name: k.n,
    values: FILE.indicators.map((d, i) => {
      const own = unpack(i, k.v[i]);
      const de = unpack(i, FILE.germany[i]);
      const period = periodOf(d.id, own.year);
      return { id: d.id, unit: UNIT[d.id], value: own.value, germany: de.value, year: own.year, ...(period ? { period } : {}) };
    }),
  };
}
