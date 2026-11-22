// Abstandsflächen-Regel je Bundesland (Dok. 74 §12): Allgemeinfall (Wohn- und Mischgebiete) aus den Landesbauordnungen
// im Referenzarchiv („RIchtlinien Normen Referenzen/02 Landesbaurecht“, Abruf 13.11.2026). Länder ohne Fassung im Archiv
// rechnen nach der Musterbauordnung und sind als `exact: false` gekennzeichnet.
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
}

const MBO: SetbackLaw = { factor: 0.4, minDepth: 3, law: 'MBO', exact: true };
const BY_NOTE = 'In municipalities with more than 250,000 inhabitants Art. 6 (5a) BayBO can require 1 H next to low buildings – not modelled.';

export const SETBACK_LAW: Partial<Record<LandCode, SetbackLaw>> = {
  BW: { factor: 0.4, minDepth: 2.5, law: 'LBO BW § 5 (7)', exact: true },
  BY: { factor: 0.4, minDepth: 3, law: 'BayBO Art. 6 (5)', exact: true, note: BY_NOTE },
  HH: { factor: 0.4, minDepth: 2.5, law: 'HBauO § 6 (5)', exact: true },
  NI: { factor: 0.4, minDepth: 3, law: 'NBauO § 5 (2)', exact: true },
  NW: { factor: 0.4, minDepth: 3, law: 'BauO NRW § 6 (5)', exact: true },
  SN: { factor: 0.4, minDepth: 3, law: 'SächsBO § 6 (5)', exact: true },
  ST: { factor: 0.4, minDepth: 3, law: 'BauO LSA § 6 (5)', exact: true },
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
