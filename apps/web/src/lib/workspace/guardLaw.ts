// Absturzsicherung an Fenstern und Fenstertüren je Bundesland (Dok. 94 §4): Mindesthöhe der Fensterbrüstung und der Umwehrung,
// abhängig von der Absturzhöhe. Werte und Fundstellen wie die Landesprofile des Generators (@plotra/floorplan state-profiles.json,
// `railings`; guardLaw.test.ts prüft alle Länder). Bayern nennt keine Höhen im Gesetz; das Profil übernimmt die sächsischen Werte.
//
// Die Fassade nutzt das so: Liegt die Brüstung einer Öffnung unter der geforderten Höhe, bekommt sie eine Absturzsicherung bis zu
// dieser Höhe – ein Geländer bzw. eine Glasbrüstung oder (Format mit Kämpfer) einen Querriegel mit Festverglasung darunter.
// Fenster mit Brüstung messen gegen die Fensterbrüstung, bodentiefe Öffnungen gegen die Umwehrung.

import type { GuardHeights } from '../scene/facade3d';
import type { LandCode } from './siteDefaults';

export interface GuardLaw extends GuardHeights {
  /** Fundstelle */
  law: string;
}

const STD = { minFall: 1.0, threshold: 12, sill: [0.8, 0.9] as [number, number], railing: [0.9, 1.1] as [number, number] };

export const GUARD_LAW: Readonly<Record<LandCode | 'MBO', GuardLaw>> = {
  MBO: { ...STD, law: 'MBO § 38 Abs. 1, 3-4' },
  BW: { minFall: 1.0, threshold: 12, sill: [0.9, 0.9], railing: [0.9, 0.9], law: 'LBO BW § 16 Abs. 4, 6, 8' },
  BY: { ...STD, minFall: 0.5, law: 'BayBO Art. 36 Abs. 1-2 (Höhen wie SächsBO)' },
  BE: { ...STD, law: 'BauO Bln § 38 Abs. 1, 3-5' },
  BB: { ...STD, law: 'BbgBO § 38 Abs. 1, 3-4' },
  HB: { ...STD, law: 'BremLBO § 38 Abs. 1, 3-4' },
  HH: { ...STD, law: 'HBauO § 38 Abs. 1, 3-4' },
  HE: { ...STD, law: 'HBO § 41 Abs. 1, 3-4' },
  MV: { ...STD, law: 'LBauO M-V § 38 Abs. 1, 3-4' },
  NI: { ...STD, law: 'DVO-NBauO § 4 Abs. 1-4' },
  NW: { ...STD, law: 'BauO NRW § 38 Abs. 1, 3-4' },
  RP: { ...STD, law: 'LBauO § 38 Abs. 1, 3-4' },
  SL: { ...STD, law: 'LBO SL § 38 Abs. 1, 3-5' },
  SH: { ...STD, law: 'LBO SH § 38 Abs. 1, 3-4' },
  SN: { ...STD, law: 'SächsBO § 38 Abs. 1-4' },
  ST: { ...STD, law: 'BauO LSA § 37 Abs. 1, 3-4' },
  TH: { ...STD, law: 'ThürBO § 41 Abs. 1, 3' },
};

/** Regel des Landes; ohne (bekanntes) Land die Musterbauordnung */
export function guardLawOf(land: string | null | undefined): GuardLaw {
  return (land && GUARD_LAW[land as LandCode]) || GUARD_LAW.MBO;
}
