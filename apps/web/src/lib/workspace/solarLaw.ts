// Solarpflicht je Bundesland (Dok. 129 §5.6): gleiche Werte wie die Landesprofile des Generators (state-profiles.json `solar`,
// solarLaw.test.ts prüft das). Gelesen aus den Gesetzestexten (Recherche 17.12.2026; HE, MV, ST, TH nicht vollständig belegt).
// Je Nutzung eine Regel: verbindlich („yes“) oder Soll-Vorschrift („should“, rechnet nicht). PV-ready (RP, SL für Wohngebäude)
// ist keine Belegungspflicht und steht nur als Hinweis da (`residential`).
import type { LandCode } from './siteDefaults';

export type SolarDutyKind = 'yes' | 'pv-ready' | 'should' | 'none';

export interface SolarScope {
  use: 'residential' | 'non-residential';
  kind: 'yes' | 'should';
  /** gilt für Bauanträge (BE, SL: Baubeginn) ab */
  since: string;
  /** Anteil der Bezugsfläche; null = geeignete Fläche belegen, ohne Quote (SH) */
  share: number | null;
  /** Bezugsfläche: Bruttodachfläche, zur Solarnutzung geeignete Dachfläche oder Nettodachfläche (nach Abzügen) */
  basis: 'gross' | 'suitable' | 'net';
  /** Dachfläche, unter der keine Pflicht besteht (m²) */
  minRoofArea?: number;
}

/** Eignung einer Dachfläche nach Landesrecht (sonst: kein Norddach ab 20°, Feld ≥ 6 m²) */
export interface SolarSuitability {
  /** kleinste zusammenhängende Fläche (m²) */
  minField: number;
  /** kleinste Fläche bei Neigung über 10° (RP) */
  minFieldSteep?: number;
  /** größte Neigung (BW: 60°) */
  maxTilt?: number;
}

export interface SolarLaw {
  /** was für neue Wohngebäude gilt (Überschrift) */
  residential: SolarDutyKind;
  scopes: SolarScope[];
  suitable?: SolarSuitability;
  /** Kurzname des Gesetzes */
  law: string;
  url?: string;
  note?: string;
  /** im Gesetzestext belegt */
  exact: boolean;
}

/** angewandte Pflicht für die Rechnung (solar.ts) */
export interface SolarDuty {
  suitable: SolarSuitability;
  law: string;
  /** geltende verbindliche Regel für ein Wohn- bzw. Nichtwohngebäude (null = keine Pflicht für diese Nutzung) */
  scopeFor: (residential: boolean) => SolarScope | null;
}

const both = (since: string, share: number | null, basis: SolarScope['basis'], minRoofArea?: number, nonSince = since): SolarScope[] => [
  { use: 'residential', kind: 'yes', since, share, basis, ...(minRoofArea ? { minRoofArea } : {}) },
  { use: 'non-residential', kind: 'yes', since: nonSince, share, basis, ...(minRoofArea ? { minRoofArea } : {}) }
];

export const SOLAR_LAW: Record<LandCode, SolarLaw> = {
  BW: { residential: 'yes', scopes: both('2022-05-01', 0.6, 'suitable', 20, '2022-01-01'), suitable: { minField: 20, maxTilt: 60 }, law: '§ 23 KlimaG BW, PVPf-VO', url: 'https://www.landesrecht-bw.de/perma?a=PVInstPfV_BW', exact: true, note: '60 % of the suitable roof areas (≥ 20 m², up to 20° any orientation, 20–60° east to west via south).' },
  BY: {
    residential: 'should',
    scopes: [
      { use: 'residential', kind: 'should', since: '2025-01-01', share: 1 / 3, basis: 'suitable', minRoofArea: 50 },
      { use: 'non-residential', kind: 'yes', since: '2023-03-01', share: 1 / 3, basis: 'suitable', minRoofArea: 50 }
    ],
    law: 'BayBO Art. 44a',
    url: 'https://www.gesetze-bayern.de/Content/Document/BayBO-44a',
    exact: true,
    note: 'Residential buildings: should provision (one third of the suitable roof area); non-residential buildings: obligation.'
  },
  BE: { residential: 'yes', scopes: both('2023-01-01', 0.3, 'gross'), law: 'SolarG Bln § 3', url: 'https://gesetze.berlin.de/perma?a=SolarG_BE', exact: true },
  BB: { residential: 'none', scopes: [], law: 'BbgBO § 32a (repealed 2026)', url: 'https://bravors.brandenburg.de/gesetze/bbgbo_2016', exact: true },
  HB: { residential: 'yes', scopes: both('2025-07-02', 0.5, 'gross', 50), law: 'BremSolarG § 2', exact: true },
  HH: { residential: 'yes', scopes: both('2023-01-01', 0.3, 'gross', 50), law: '§ 16 HmbKliSchG', url: 'https://www.landesrecht-hamburg.de/bsha/document/jlr-NNLHH0000656BNN00000000050', exact: true, note: 'From 2027 flat roofs up to 10° must also be green on 70 % (solar green roof).' },
  HE: { residential: 'none', scopes: [], law: 'HEG', exact: false, note: 'Only car parks and state buildings; not fully checked in the law text.' },
  MV: { residential: 'none', scopes: [], law: 'LBauO M-V', exact: false },
  NI: { residential: 'yes', scopes: both('2025-01-01', 0.5, 'gross', 50), law: '§ 32a NBauO', url: 'https://voris.wolterskluwer-online.de/browse/document/f056c189-2143-307d-9a85-eb5d10b7fa52', exact: true },
  NW: { residential: 'yes', scopes: both('2025-01-01', 0.3, 'gross', undefined, '2024-01-01'), law: '§ 42a BauO NRW, SAN-VO', url: 'https://recht.nrw.de/lrgv/gesetz/01092026-landesbauordnung-2018-bauo-nrw-2018/', exact: true },
  RP: {
    residential: 'pv-ready',
    scopes: [{ use: 'non-residential', kind: 'yes', since: '2023-01-01', share: 0.6, basis: 'suitable' }],
    suitable: { minField: 20, minFieldSteep: 10 },
    law: 'LSolarG RP §§ 4, 4a',
    url: 'https://landesrecht.rlp.de/bsrp/document/jlr-NNLRP00005C9B',
    exact: true,
    note: 'Commercial and public new buildings: 60 % of the suitable area.'
  },
  SL: {
    residential: 'pv-ready',
    scopes: [{ use: 'non-residential', kind: 'yes', since: '2025-09-02', share: 0.6, basis: 'net', minRoofArea: 100 }],
    law: '§§ 12a–12c LBO SL',
    url: 'https://recht.saarland.de/bssl/document/jlr-NNLSL00009DF9NN00000000054',
    exact: true,
    note: 'Commercial and public new buildings: 60 % of the net roof area.'
  },
  SN: { residential: 'none', scopes: [], law: 'SächsBO', url: 'https://www.revosax.sachsen.de/vorschrift/1779-SaechsBO', exact: true },
  ST: { residential: 'none', scopes: [], law: 'BauO LSA', exact: false },
  SH: { residential: 'yes', scopes: both('2026-03-29', null, 'suitable', undefined, '2025-03-29'), law: '§ 26 EWKG', url: 'https://www.gesetze-rechtsprechung.sh.juris.de/perma?j=EWKSG_SH_!_26', exact: true, note: 'No minimum share set: the suitable roof area must carry a solar system.' },
  TH: { residential: 'none', scopes: [], law: 'ThürBO', exact: false }
};

const NONE: SolarLaw = { residential: 'none', scopes: [], law: '', exact: false };
const DEFAULT_SUITABLE: SolarSuitability = { minField: 6 };

export function solarLawOf(land: string | null | undefined): SolarLaw {
  return (land && SOLAR_LAW[land as LandCode]) || NONE;
}

/** Pflicht für die Rechnung; null, wenn im Land keine verbindliche Regel gilt */
export function solarDutyOf(land: string | null | undefined, today = new Date()): SolarDuty | null {
  const l = solarLawOf(land);
  const now = today.toISOString().slice(0, 10);
  const scopes = l.scopes.filter((s) => s.kind === 'yes' && s.since <= now);
  if (!scopes.length) return null;
  const res = scopes.find((s) => s.use === 'residential') ?? null;
  const non = scopes.find((s) => s.use === 'non-residential') ?? null;
  return { suitable: l.suitable ?? DEFAULT_SUITABLE, law: l.law, scopeFor: (residential) => (residential ? res : non) };
}
