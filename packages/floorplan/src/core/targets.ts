/**
 * Zielwerte des Büros für die Netto-Wohnfläche je Wohnungstyp (m², Nutzer 02.11.2026). Darüber ist eine Wohnung
 * eine Sonderlösung (score/deviations UNIT_DEVIATION_M2) und – RFC 017 § 11 – ein Kandidat für eine Loggia im Umriss,
 * die Fläche aus der Wohnung nimmt (WoFlV 25 %).
 */
import type { UnitTypeKey } from '@/model';

export const UNIT_NET_TARGET_M2: Readonly<Partial<Record<UnitTypeKey, number>>> = Object.freeze({
  '1Zi': 45, '2Zi': 65, '3Zi': 85, '4Zi': 105, '5Zi': 125,
});
