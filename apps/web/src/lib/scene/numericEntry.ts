// Zahleneingabe der Bearbeitungswerkzeuge (wie im CAD): beim Verschieben einen Abstand in m, beim Drehen einen Winkel
// in Grad eintippen, Enter bestätigt. Dazu die Messlänge des Messwerkzeugs. Reine Logik, ohne Szene/DOM.
import type { Point2 } from '../types';

/**
 * Taste in den Eingabepuffer übernehmen: Ziffern, ein Dezimaltrenner (Komma oder Punkt), ein Minus am Anfang,
 * Rücktaste löscht das letzte Zeichen. Rückgabe: neuer Puffer, oder null, wenn die Taste nicht zur Eingabe gehört.
 */
export function typedKey(buf: string, key: string): string | null {
  if (key === 'Backspace') return buf.slice(0, -1);
  if (/^[0-9]$/.test(key)) return buf + key;
  if (key === ',' || key === '.') return /[.,]/.test(buf) ? buf : (buf === '' || buf === '-' ? buf + '0' : buf) + ',';
  if (key === '-') return buf === '' ? '-' : null;
  return null;
}

/** Zahl aus der Eingabe lesen: „12,5“, „12.5“, „-3“, mit oder ohne Einheit (m bzw. °); null = keine gültige Zahl */
function parseNumber(s: string, unit: RegExp): number | null {
  const t = s.trim().replace(unit, '').trim().replace(',', '.');
  if (!/^-?(\d+\.?\d*|\.\d+)$/.test(t)) return null;
  const v = Number(t);
  return Number.isFinite(v) ? v : null;
}

/** Abstand in m (negativ = entgegen der gezeigten Richtung); 0 und ungültige Eingaben → null */
export function parseLength(s: string): number | null {
  const v = parseNumber(s, /\s*m$/i);
  return v === null || v === 0 ? null : v;
}

/** Winkel in Grad (positiv = gegen den Uhrzeigersinn im Lageplan); ungültige Eingaben → null */
export function parseAngle(s: string): number | null {
  return parseNumber(s, /\s*°$/);
}

/** Winkel auf (-180, 180] bringen (Anzeige des Drehwinkels) */
export function normalizeDeg(deg: number): number {
  let d = deg % 360;
  if (d <= -180) d += 360;
  if (d > 180) d -= 360;
  return d === 0 ? 0 : d; // kein „-0“
}

/** Zielpunkt beim Verschieben: vom Basispunkt um `dist` m in Richtung des Mauszeigers; null ohne Richtung */
export function moveTarget(base: Point2, toward: Point2, dist: number): Point2 | null {
  const dx = toward.x - base.x;
  const dy = toward.y - base.y;
  const l = Math.hypot(dx, dy);
  if (l < 1e-6) return null;
  return { x: base.x + (dx / l) * dist, y: base.y + (dy / l) * dist };
}

/** Länge einer Messstrecke in m, auf zwei Nachkommastellen gerundet */
export function measureLength(a: Point2, b: Point2): number {
  return Math.round(Math.hypot(b.x - a.x, b.y - a.y) * 100) / 100;
}
