// Erzeugt von packages/marke/bauen.mjs aus system.json (roh.dauer, roh.kurve) – nicht von Hand ändern.
// Eine Bewegungsregel für App und Website (DESIGN.md „Bewegung“): Kurven als Zahlenfeld für cubic-bezier, Dauern in ms und s.
export const KURVE_AUS = [0.16, 1, 0.3, 1] as const;
export const KURVE_BEWEGUNG = [0.77, 0, 0.175, 1] as const;
export const DAUER_MS = { druck: 120, bedien: 160, wechsel: 240, flaeche: 400 } as const;
export const DAUER_S = { druck: 0.12, bedien: 0.16, wechsel: 0.24, flaeche: 0.4 } as const;
