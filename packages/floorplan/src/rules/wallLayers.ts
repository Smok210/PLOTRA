/**
 * Aufbau der Außenwand (Dok. 82, Nutzer 24.11.2026): 50 cm = 25 cm tragende Schale (so stark wie Treppenhaus- und
 * Trennwände, ihre Achsen treffen sich in Knoten) + 25 cm Dämm- und Fassadenebene, deren Außenkante der Umriss ist.
 * 50 statt der zuerst gewünschten 40 cm: der Generator rechnet im 12,5-cm-Raster ab der Innenfläche; 0,40 lag zwischen zwei
 * Rasterstufen (Raumkanten und Trennwände 5 cm versetzt, Pläne fielen weg). Bei 0,50 liegen Innenfläche (4 × 12,5) und
 * Schalenachse (0,375 = 3 × 12,5) im Raster.
 *
 * Der Generator rechnet innen mit der ganzen Außenwand (Umriss → Innenfläche = OUTER_WALL_M); beim Ausliefern
 * (host/shell.ts) wird daraus die tragende Schale auf ihrer Achse plus das Dämmband.
 */
/** Umriss → Innenfläche der Außenwand (m) */
export const OUTER_WALL_M = 0.5;
/** Dämm- und Fassadenebene (m) */
export const SKIN_M = 0.25;
/** tragende Schale der Außenwand (m) */
export const SHELL_M = OUTER_WALL_M - SKIN_M;
/** Umriss → Achse der tragenden Schale (m) */
export const SHELL_AXIS_M = SKIN_M + SHELL_M / 2;
