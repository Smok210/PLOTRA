/*
 * Ausschnitte aus echten App-Aufnahmen für die wenigen Stücke ohne gezeichnete Szene (Abstandsflächen, Lärmregel).
 * public/img/app: 1600 × 900, aufgenommen am 28.11.2026 an Variante 1 der Leipziger Straße 1. Die Komponente <Ausschnitt> zeigt genau das Rechteck.
 * Alles andere zeigen die Unterseiten seit 29.11.2026 als Live-Szenen (SzenenBild.tsx, RaumAusschnitte.tsx).
 */
export type Crop = { src: string; w: number; h: number; x: number; y: number; cw: number; ch: number };

/** Abstandsflächen um die U-Form */
export const BLOCK_ABSTAND: Crop = { src: '/img/app/abstand.jpg', w: 1600, h: 900, x: 470, y: 150, cw: 720, ch: 520 };

/* Detaillierter Grundriss aus der App (public/img/app-neu/grundriss-plan.jpg, 1220 × 1340, Westflügel 1. OG) */
export const PLAN_DETAIL: Crop = { src: '/img/app-neu/grundriss-plan.jpg', w: 1220, h: 1340, x: 0, y: 260, cw: 1220, ch: 800 };
