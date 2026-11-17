/*
 * Ausschnitte aus echten App-Aufnahmen (public/img/app 1600 × 850 ohne Kopfzeile, public/img/ui 1600 × 900 mit Kopfzeile).
 * Ein Ausschnitt nennt das Rechteck in Bildpunkten der Quelle; die Komponente <Ausschnitt> zeigt genau dieses Rechteck.
 * Die Arbeitsfläche beginnt rechts neben dem Seitenpanel der App bei x = 334; bei ui-Bildern endet die Kopfzeile bei y = 54.
 */
export type Crop = { src: string; w: number; h: number; x: number; y: number; cw: number; ch: number };

/** Arbeitsfläche ohne Seitenpanel und Kopfzeile, Seitenverhältnis 1266 : 846. */
export const flaeche = (name: string): Crop => ({ src: `/img/app/${name}.jpg`, w: 1600, h: 850, x: 334, y: 4, cw: 1266, ch: 846 });
export const flaecheUi = (name: string): Crop => ({ src: `/img/ui/${name}.jpg`, w: 1600, h: 900, x: 334, y: 54, cw: 1266, ch: 846 });

/** Ausschnitte für Details */
export const BLOCK_ABSTAND: Crop = { src: '/img/app/kennzahlen.jpg', w: 1600, h: 850, x: 480, y: 140, cw: 840, ch: 600 };
export const BLOCK_GENERATOR: Crop = { src: '/img/app/generator.jpg', w: 1600, h: 850, x: 420, y: 130, cw: 840, ch: 600 };
export const TYPEN_KACHELN: Crop = { src: '/img/app/typen.jpg', w: 1600, h: 850, x: 26, y: 140, cw: 290, ch: 295 };
export const TYPEN_PLAN: Crop = { src: '/img/app/typen.jpg', w: 1600, h: 850, x: 360, y: 30, cw: 1220, ch: 640 };
export const BLATT_GRUNDRISS: Crop = { src: '/img/ui/blaetter.jpg', w: 1600, h: 900, x: 560, y: 325, cw: 940, ch: 575 };
export const SONNE: Crop = { src: '/img/app/sonne.jpg', w: 1600, h: 850, x: 640, y: 60, cw: 900, ch: 660 };
export const PLAN_DETAIL: Crop = { src: '/img/app/grundriss-detail.jpg', w: 920, h: 740, x: 0, y: 0, cw: 920, ch: 600 };

/* Enge Ausschnitte aus dem Grundriss-Detail (public/img/app/grundriss-detail.jpg, 920 × 740) */
const DETAIL = { src: '/img/app/grundriss-detail.jpg', w: 920, h: 740 };
export const RAUM_WOHNKUECHE: Crop = { ...DETAIL, x: 290, y: 22, cw: 250, ch: 196 };
export const RAUM_BAD_SCHLAFEN: Crop = { ...DETAIL, x: 516, y: 4, cw: 210, ch: 196 };
export const RAUM_TREPPE: Crop = { ...DETAIL, x: 552, y: 192, cw: 200, ch: 196 };
export const RAUM_ZIMMER: Crop = { ...DETAIL, x: 318, y: 328, cw: 172, ch: 224 };
