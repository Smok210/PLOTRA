// Gebäudehöhen-Stufen für die Darstellung „Höhen“ (Datenfarben 02.12.2026): Petrol-Verlauf, Stufen nach den Grenzen der
// Gebäudeklassen (MBO § 2: 7 m, 13 m, Hochhaus ab 22 m) plus 30 m. Eine Quelle für Szene (SceneView.tintByHeight) und Legende.
import { PAL } from '../palette.gen';

export interface HeightClass {
  /** obere Grenze in Metern über Gelände (exklusiv), Infinity für die letzte Stufe */
  max: number;
  color: string;
}

export const HEIGHT_CLASSES: readonly HeightClass[] = [
  { max: 7, color: PAL.height1 },
  { max: 13, color: PAL.height2 },
  { max: 22, color: PAL.height3 },
  { max: 30, color: PAL.height4 },
  { max: Infinity, color: PAL.height5 }
];

/** Farbe für eine Abschnittshöhe in Metern über Gelände */
export function heightClassColor(m: number): string {
  return (HEIGHT_CLASSES.find((c) => m < c.max) ?? HEIGHT_CLASSES[HEIGHT_CLASSES.length - 1]).color;
}
