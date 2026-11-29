/**
 * Aufzugspflicht nach Landesrecht – EINE Auswertung für Generator (Kern mit Aufzug), Vorprüfung, Regeln und Kennzahlen.
 * Die meisten Länder: Höhe des Fußbodens im obersten Geschoss mit Aufenthaltsräumen > `law.elevator.requiredAbove` (13 m).
 * Berlin (§ 39 Abs. 4 BauO Bln) und Mecklenburg-Vorpommern (§ 39 Abs. 4 LBauO M-V) zählen oberirdische Geschosse:
 * `law.elevator.requiredAboveStoreys` > 0 ersetzt dann die Höhenregel.
 */
import type { ProfileView } from '@/model';
import { fmtNum } from './format';

type P = Pick<ProfileView, 'tryGet'>;
const mmOf = (m: number): number => Math.round(m * 1000);

/** Geschossregel des Landes (Zahl der Geschosse, über der ein Aufzug Pflicht ist) oder null */
export function liftStoreyRule(P: P): number | null {
  const n = P.tryGet('law.elevator.requiredAboveStoreys');
  return typeof n === 'number' && n > 0 ? n : null;
}

/** Besteht Aufzugspflicht? `storeys` oberirdische Geschosse, `topFFL` FFB des obersten Geschosses (mm). */
export function liftIsRequired(P: P, storeys: number, topFFL: number): boolean {
  const n = liftStoreyRule(P);
  if (n !== null) return storeys > n;
  const above = P.tryGet('law.elevator.requiredAbove');
  return above !== undefined && topFFL > mmOf(above);
}

/** Begründung für Meldungen: „5 Geschosse > 4“ bzw. „FFB oben 15,00 m > 13,00 m“ (Vergleich je nach Ergebnis) */
export function liftRuleText(P: P, storeys: number, topFFL: number): string {
  const n = liftStoreyRule(P);
  const req = liftIsRequired(P, storeys, topFFL);
  if (n !== null) return `${storeys} oberirdische Geschosse ${req ? '>' : '≤'} ${n}`;
  const above = P.tryGet('law.elevator.requiredAbove') ?? 0;
  return `FFB oberstes Geschoss ${fmtNum(topFFL / 1000, 2)} m ${req ? '>' : '≤'} ${fmtNum(above, 2)} m`;
}
