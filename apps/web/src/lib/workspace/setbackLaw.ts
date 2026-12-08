// Abstandsflächen-Regel je Bundesland (Dok. 74 §12): Allgemeinfall (Wohn- und Mischgebiete) aus den Landesbauordnungen.
// Seit 29.11.2026 alle 16 Länder, gleiche Werte wie die Landesprofile des Generators (state-profiles.json `setback`,
// setbackLaw.test.ts prüft das). MV: feste Tiefen je Gebäudeklasse (§ 6 Abs. 5 LBauO M-V, `depthByGK`).
import type { LandCode } from './siteDefaults';

export interface SetbackLaw {
  factor: number;
  minDepth: number;
  /** Kurzname des Gesetzes */
  law: string;
  /** Wert aus der Landesbauordnung belegt (sonst MBO als Näherung) */
  exact: boolean;
  /** Sonderfall, der hier nicht abgebildet ist (Hinweis) */
  note?: string;
  /** feste Tiefe je Gebäudeklasse statt factor · H (MV § 6 Abs. 5 LBauO M-V); Engine schätzt die Klasse aus der Wandhöhe */
  depthByGK?: { GK3: number; GK4: number; GK5: number };
}

const MBO: SetbackLaw = { factor: 0.4, minDepth: 3, law: 'MBO', exact: true };
const MV_NOTE = 'Section 6 (5) LBauO M-V sets fixed depths by building class (3 m up to class 3, 4 m class 4, 5 m class 5); the class is estimated from the wall height (top floor = wall height − 3 m).';
const BY_NOTE = 'In municipalities with more than 250,000 inhabitants Art. 6 (5a) BayBO can require 1 H next to low buildings – not modelled.';

export const SETBACK_LAW: Partial<Record<LandCode, SetbackLaw>> = {
  BW: { factor: 0.4, minDepth: 2.5, law: 'LBO BW § 5 (7)', exact: true },
  BY: { factor: 0.4, minDepth: 3, law: 'BayBO Art. 6 (5)', exact: true, note: BY_NOTE },
  BE: { factor: 0.4, minDepth: 3, law: 'BauO Bln § 6 (5)', exact: true },
  BB: { factor: 0.4, minDepth: 3, law: 'BbgBO § 6 (5)', exact: true },
  HB: { factor: 0.4, minDepth: 3, law: 'BremLBO § 6 (5)', exact: true },
  HH: { factor: 0.4, minDepth: 2.5, law: 'HBauO § 6 (5)', exact: true },
  HE: { factor: 0.4, minDepth: 2.5, law: 'HBO § 6 (5)', exact: true },
  MV: { factor: 0.4, minDepth: 3, law: 'LBauO M-V § 6 (5)', exact: true, depthByGK: { GK3: 3, GK4: 4, GK5: 5 }, note: MV_NOTE },
  NI: { factor: 0.4, minDepth: 3, law: 'NBauO § 5 (2)', exact: true },
  NW: { factor: 0.4, minDepth: 3, law: 'BauO NRW § 6 (5)', exact: true },
  RP: { factor: 0.4, minDepth: 3, law: 'LBauO § 8 (6)', exact: true },
  SL: { factor: 0.4, minDepth: 3, law: 'LBO SL § 7 (5)', exact: true },
  SN: { factor: 0.4, minDepth: 3, law: 'SächsBO § 6 (5)', exact: true },
  ST: { factor: 0.4, minDepth: 3, law: 'BauO LSA § 6 (5)', exact: true },
  SH: { factor: 0.4, minDepth: 3, law: 'LBO SH § 6 (5)', exact: true },
  TH: { factor: 0.4, minDepth: 3, law: 'ThürBO § 6 (5)', exact: true }
};

/** Regel des Landes; ohne Land oder ohne belegte Fassung die MBO (dann exact: false, wenn ein Land bekannt ist) */
export function setbackLawOf(land: string | null | undefined): SetbackLaw {
  if (!land) return MBO;
  return SETBACK_LAW[land as LandCode] ?? { ...MBO, law: 'MBO § 6 (5)', exact: false };
}

/** Werte entsprechen einer Landesregel (nicht von Hand geändert) → beim Wechsel des Landes dürfen sie nachgeführt werden */
export function isLawDefault(factor: number | undefined, minDepth: number | undefined): boolean {
  return factor === 0.4 && (minDepth === 3 || minDepth === 2.5);
}
