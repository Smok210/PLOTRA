/*
 * Ausschnitte aus echten App-Aufnahmen. public/img/app: neue Oberfläche, 1600 × 900 mit Kopfzeile (bis y = 48), Seitenpanel
 * (bis x = 288) und Statusleiste (ab y = 872); aufgenommen am 28.11.2026 an Variante 1 der Leipziger Straße 1 (U-Form mit
 * Hochpunkt, 100 Wohnungen). Ausnahme: grundstueck.jpg und laerm.jpg (Grundstück ohne Baukörper, 1600 × 850, alte Oberfläche).
 * public/img/ui: 1600 × 900, Kopfzeile bis y = 54, Panel bis x = 334. Die Komponente <Ausschnitt> zeigt genau das Rechteck.
 */
export type Crop = { src: string; w: number; h: number; x: number; y: number; cw: number; ch: number };

/** Arbeitsfläche ohne Seitenpanel, Kopf- und Statuszeile, Seitenverhältnis 1312 : 824. */
export const flaeche = (name: string): Crop => ({ src: `/img/app/${name}.jpg`, w: 1600, h: 900, x: 288, y: 48, cw: 1312, ch: 824 });
/** Aufnahmen der alten Oberfläche (1600 × 850, Panel bis x = 334), nur noch für das Grundstück ohne Baukörper. */
export const flaecheAlt = (name: string): Crop => ({ src: `/img/app/${name}.jpg`, w: 1600, h: 850, x: 334, y: 4, cw: 1266, ch: 846 });
export const flaecheUi = (name: string): Crop => ({ src: `/img/ui/${name}.jpg`, w: 1600, h: 900, x: 334, y: 54, cw: 1266, ch: 846 });

/** Ausschnitte für Details */
export const BLOCK_ABSTAND: Crop = { src: '/img/app/abstand.jpg', w: 1600, h: 900, x: 470, y: 150, cw: 720, ch: 520 };
export const BLOCK_GENERATOR: Crop = { src: '/img/app/generator.jpg', w: 1600, h: 900, x: 520, y: 210, cw: 600, ch: 430 };
/** Panel „Wohnungsteilung“ im Schritt Grundrisse: 24 Wohnungen im 1. OG nach Zimmerzahl */
export const TYPEN_KACHELN: Crop = { src: '/img/app/grundrisse.jpg', w: 1600, h: 900, x: 0, y: 300, cw: 288, ch: 250 };
/** Geschoss der U-Form mit Wohnungsumrissen nach Zimmerzahl */
export const TYPEN_PLAN: Crop = { src: '/img/app/grundrisse.jpg', w: 1600, h: 900, x: 440, y: 175, cw: 1000, ch: 560 };
export const BLATT_GRUNDRISS: Crop = { src: '/img/app-neu/blatt-grundriss.jpg', w: 1400, h: 990, x: 0, y: 0, cw: 1400, ch: 990 };
export const SONNE: Crop = { src: '/img/app/sonne.jpg', w: 1600, h: 900, x: 560, y: 150, cw: 900, ch: 620 };

/* Detaillierter Grundriss aus der App (public/img/app-neu/grundriss-plan.jpg, 1220 × 1340, Westflügel 1. OG) */
const DETAIL = { src: '/img/app-neu/grundriss-plan.jpg', w: 1220, h: 1340 };
export const PLAN_DETAIL: Crop = { ...DETAIL, x: 0, y: 260, cw: 1220, ch: 800 };
export const RAUM_WOHNKUECHE: Crop = { ...DETAIL, x: 110, y: 10, cw: 410, ch: 420 };
export const RAUM_BAD_SCHLAFEN: Crop = { ...DETAIL, x: 670, y: 80, cw: 440, ch: 410 };
export const RAUM_TREPPE: Crop = { ...DETAIL, x: 660, y: 500, cw: 450, ch: 410 };
export const RAUM_ZIMMER: Crop = { ...DETAIL, x: 110, y: 440, cw: 440, ch: 560 };
