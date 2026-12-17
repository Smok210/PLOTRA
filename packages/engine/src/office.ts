/**
 * Büro (Dok. 121 §7.2/§7.3, Stufe N2): Bürogeschosse als Zonenplan auf dem Ausbauraster – Fassadenzonen (Arbeitsplätze),
 * Mittelzone (Besprechung, Teeküche, Kopie, WC), Flure, Kern – und Teilung in Mieteinheiten ≤ 400 m² (MBO: Nutzungseinheit ohne
 * notwendigen Flur). Hier die reine Querschnitts- und Längsteilung; die Geometrie (Strips, Kerne) liegt in floorplan.ts.
 */
import { useOf } from './uses.js';

export type OfficeForm = '2B' | '3B' | 'OS';
export type OfficeZoneKind = 'Work' | 'Middle' | 'Corridor';

export interface OfficeSpec {
  use: string;
  /** Ausbauraster (m) */
  grid: number;
  /** größte Mieteinheit (m², MBO Nutzungseinheit ohne notwendigen Flur) */
  unitMax: number;
  /** Arbeitsplätze zählen (Büro); Gemeinbedarf nutzt nur das Schema für das Raumprogramm (N6) */
  workplaces: boolean;
  /** Handel/Gastronomie: immer offene Flächen (Zonen wie Open Space), keine Zellen und Flure */
  open?: boolean;
  /** Büro: Open Space als Vorgabe (Nutzer 17.12.2026) – gerade Abschnitte mit Open-Space-Zonen, geknickte behalten die Flurstruktur
   *  (Eckkerne neben der Ecke, durchlaufende Flure) und werden als Open Space ausgebaut */
  openDefault?: boolean;
}

/** Fläche je Arbeitsplatz in der Arbeitszone je Büroform (m²): Zellen 10,5, Kombi 7,5 (Zweierzellen, ASR 8 + 6 m²), Open Space 9,5 – zusammen mit Flur und
 *  Mittelzone ≈ 12 m² NUF je Arbeitsplatz (Dok. 121 §2.3, Leitgröße des Profils) */
// Skelettbau (14.12.2026): Kerne nach dem Rettungsweg im Raster, Kombi mit Fassadenzone 4,05 m und Kombizone (Teamtische zählen anteilig)
export const OFFICE_M2_PER_WORKPLACE: Record<OfficeForm, number> = { '2B': 10, '3B': 6.8, OS: 9.2 };

/** Einheit der Flurstücke zwischen Vieleck-Ring und Zentralkern (building.ts centralCoreMeshes): Vorraum ohne Wände und Türen */
export const CORE_LOBBY_UNIT = 900;

/** Grenze Rettungsweg (m) */
export const OFFICE_ROUTE_MAX = 35;

export function officeSpec(use: string | null | undefined): OfficeSpec | null {
  const p = useOf(use);
  if (!p) return null;
  // Büro: Open Space als Vorgabe (Nutzer 17.12.2026 „Alle Büros“) – gerade Abschnitte ab 9 m lichter Tiefe mit Zonen wie Open Space (Fassadenzonen bis 7,50 m,
  // Mittelzone mit Kern, Teeküche, WC); Zellen nur über den Ausbau je Mieteinheit (officeFitOut 'cells')
  if (p.family === 'buero') return { use: p.id, grid: 1.35, unitMax: 400, workplaces: true, openDefault: true };
  // Gemeinbedarf (Kita, Schule, Verwaltung): gleiches Zonenschema als Grundlage für das Raumprogramm (Dok. 121 §8.4, N6),
  // ein Nutzer je Geschossabschnitt, keine Arbeitsplätze
  if (p.id === 'civic') return { use: p.id, grid: 1.35, unitMax: Number.POSITIVE_INFINITY, workplaces: false };
  // Handel und Gastronomie (unabhängige Prüfung 15.12.2026): dieselbe Struktur aus Kern, Flur und Stützenraster trägt Verkaufsraum bzw.
  // Gastraum (officeRooms.tradeFitOut), keine Arbeitsplätze
  if (p.id === 'retail' || p.id === 'gastro') return { use: p.id, grid: 1.35, unitMax: Number.POSITIVE_INFINITY, workplaces: false, open: true };
  return null;
}

/** Büroform aus der lichten Tiefe des Abschnitts (§2.3: Zweibund ≈ 12–14 m, Kombi/Dreibund 14–18 m, Open Space 15–20 m) */
export function officeForm(innerDepth: number): OfficeForm {
  if (innerDepth <= 13.9) return '2B';
  if (innerDepth <= 17.9) return '3B';
  return 'OS';
}

/** Zonen quer zur Achse (y0 < y1, von y0 nach y1) */
export function officeZones(y0: number, y1: number, einbund = 0, open = false, coreMid = false): { form: OfficeForm; zones: { y0: number; y1: number; kind: OfficeZoneKind }[] } {
  const D = y1 - y0;
  // Handel/Gastronomie: offene Flächen wie Open Space, ab 9 m Tiefe
  const form = open && !einbund && D >= 9 ? 'OS' : officeForm(D);
  const z = (a: number, b: number, kind: OfficeZoneKind) => ({ y0: a, y1: b, kind });
  // Einbund am Zentralkern (Hochhaus K8, Dok. 121): Büros zur Fassade, Flur 1,80 m an der Kernseite (einbund > 0: Kern bei y1)
  if (einbund) {
    const c = 1.8;
    return { form: '2B', zones: einbund > 0 ? [z(y0, y1 - c, 'Work'), z(y1 - c, y1, 'Corridor')] : [z(y0, y0 + c, 'Corridor'), z(y0 + c, y1, 'Work')] };
  }
  if (form === '2B' || D < 9) {
    // Zweibund: Zellen beidseitig, Flur 1,80 m mittig
    const c = 1.8;
    const m = (y0 + y1) / 2;
    return { form: '2B', zones: [z(y0, m - c / 2, 'Work'), z(m - c / 2, m + c / 2, 'Corridor'), z(m + c / 2, y1, 'Work')] };
  }
  if (form === '3B') {
    // Kombi/Dreibund (Skelettbau, Dok. 121): Fassadenzone 3–4 Achsen (4,05–5,40 m, Kombizelle 2,70 × 4,05 ≈ 11 m²), Gänge 1,35 m,
    // Mittelzone dazwischen mindestens 3 Achsen breit – dort stehen Kerne, Besprechung, Teeküche, Kopie (vorher 5,40 m Fassadenzone
    // und eine Mittelzone von 2–3 m, in die kein Kern passte)
    // Gänge 1,35 m (ASR A2.3: 1,20 m bis 200 Personen), damit die Mittelzone einer 16,2-m-Platte ≥ 4,80 m für den Durchgangskern
    // (officeCore.ts) bleibt
    const c = 1.35;
    const g = 1.35;
    const fz = Math.min(4 * g, Math.max(3 * g, Math.floor((D - 2 * c - 3 * g) / 2 / g + 1e-6) * g));
    return {
      form,
      zones: [z(y0, y0 + fz, 'Work'), z(y0 + fz, y0 + fz + c, 'Corridor'), z(y0 + fz + c, y1 - fz - c, 'Middle'), z(y1 - fz - c, y1 - fz, 'Corridor'), z(y1 - fz, y1, 'Work')],
    };
  }
  // Open Space: Fassadenzonen bis 7,50 m Tiefe, Mittelzone für Besprechung, Teeküche, WC. Die Mittelzone ist mindestens 4 Achsen
  // (5,40 m) breit, damit der Kern ganz innen liegt und die Fassade ringsum durchgehend verglast bleibt (Nutzer 16.12.2026: „Variante
  // mit Kern in der Mitte“); vorher 3 m – der Kern rückte als Bucht an die Fassade
  const g = 1.35;
  // nur wenn die Fassadenzonen dabei ≥ 4 Achsen tief bleiben (flache Läden ab 9 m behalten die schmale Mittelzone)
  // `coreMid` (Trapez-Bürohaus nach Referenz 16.12.2026): ab 10 Achsen lichter Tiefe (13,50 m) Mittelzone weiter 4 Achsen mit dem Kern
  // (unter 4,40 m passt kein Kern), Fassadenzonen den Rest (3–4 Achsen); Läden behalten die schmale Mittelzone
  const fz = (D - 4 * g) / 2 >= 4 * g - 1e-6 || (coreMid && (D - 4 * g) / 2 >= 3 * g - 1e-6) ? Math.min(7.5, (D - 4 * g) / 2) : Math.min(7.5, (D - 3) / 2);
  return { form, zones: [z(y0, y0 + fz, 'Work'), z(y0 + fz, y1 - fz, 'Middle'), z(y1 - fz, y1, 'Work')] };
}

/**
 * Längsteilung einer Strecke (zwischen zwei Kernen bzw. Kern und Giebel) in Mieteinheiten ≤ `unitMax` m²: gleich große Einheiten,
 * Grenzen auf dem Ausbauraster (die letzte nimmt den Rest).
 */
export function officeUnits(len: number, depth: number, spec: OfficeSpec): number[] {
  if (len <= 0) return [];
  for (let n = Math.max(1, Math.ceil((len * depth) / spec.unitMax - 1e-9)); n < 200; n++) {
    if (n === 1) return [len];
    const w = Math.max(spec.grid, Math.floor(len / n / spec.grid) * spec.grid);
    const out: number[] = [];
    let left = len;
    for (let i = 0; i < n - 1 && left > w + 1e-6; i++) {
      out.push(w);
      left -= w;
    }
    out.push(left);
    // Rasterrundung: die letzte Einheit darf die Grenze nicht überschreiten, sonst eine Einheit mehr
    if (left * depth <= spec.unitMax + 1e-6) return out;
  }
  return [len];
}

/**
 * Programm-NUF je Geschoss aus dem Zonenplan (Arbeits- und Mittelzonen, ohne Flure): die Fläche, in die das Raumprogramm Räume legen
 * kann (Dok. 121 N6). null, wenn das Gebäude keinen Zonenplan hat.
 */
export function zoneNufByFloor(meshDatas: readonly { properties: { type?: string; unitTypeName?: string | null; officeForm?: string; floorIndex?: number; netInternalArea?: number; cornerKnot?: boolean } }[] | undefined): Map<number, number> | null {
  const out = new Map<number, number>();
  for (const m of meshDatas ?? []) {
    const p = m.properties;
    if (p.type !== 'room' || !p.officeForm || (p.unitTypeName !== 'Work' && p.unitTypeName !== 'Middle')) continue;
    // Knickraum am Eckkern (Dok. 125 §18.9): dunkler Nebenraum statt Flurplatz – zählt für Baukörperwahl und Stapelung wie der Flur nicht
    if (p.cornerKnot) continue;
    out.set(p.floorIndex ?? 0, (out.get(p.floorIndex ?? 0) ?? 0) + (p.netInternalArea ?? 0));
  }
  return out.size ? out : null;
}
