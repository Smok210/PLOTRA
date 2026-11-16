/**
 * Grundrissfehler aus den Nutzer-Screenshots 16.11.2026 (Leipziger 1 B0 und ein Vierspänner) – Entwurfsregeln, die bisher
 * nicht im Bericht standen (alle Warnung, category design):
 *  - EV-ABSTELL-NUTZBAR: ein Abstellraum (auch als HWR) unter 1,5 m² netto ist kaum begehbar (Bild 1: Abstellraum 1,2 m² neben einem
 *    Schlafen von 18,2 m²). Die harte Mindestfläche der Regeln (B2-MINAREA, 1,0 m²) bleibt. Ableitungskosten dafür wurden
 *    erprobt und verworfen (sie kosteten in der Eck-Matrix drei Pläne bei 96°) – vorerst nur Befund.
 *  - EV-TUER-MOEBEL: ein Türflügel schlägt über eine gestellte Möblierung im Raum, in den er aufgeht (Bett, Schrank,
 *    Küchenzeile, Essplatz, Sofa, Arbeitsplatz) – dieselbe Viertelkreis-Geometrie wie EV-TUER-AUFSCHLAG und die Zeichnung.
 *  - EV-DIELE-TUEREN: eine kleine Diele mit vielen Türen (ab 5 Türen einschließlich Wohnungs- und Schiebetür und weniger als
 *    1,2 m² je Tür) – die Türen liegen dicht gedrängt, auch wenn sich die Aufschläge nicht schneiden (Bild 1: Diele 5,0 m² mit
 *    fünf Türen; Prüfung 16.11.2026: die Schiebetür des Abstellraums zählte nicht, die Diele von 4,7 m² blieb ohne Befund).
 *  - EV-AUFENTHALT-STREIFEN: kein Teil eines Aufenthaltsraums schmaler als STREIFEN_MIN_MM (Bild 2: neben der Diele fester Breite
 *    blieb ein 0,45 m breiter, 5–9 m langer Streifen der Wohnküche bis zum Kern – unmöblierbar). Gemessen wird die Fläche, die
 *    kein Quadrat der Kantenlänge STREIFEN_MIN_MM innerhalb des Raums erreicht (thinPartArea): eine Nische, die sich mit ihrer
 *    Langseite zum Raum öffnet, zählt nicht; ein Schlauch, der nur mit seiner Schmalseite am Raum hängt, zählt ganz. Die
 *    Zonen-Suche des Generators (gen/unit/zones evaluate) verwirft solche Raumteile in den Stufen 0–2 und bestraft sie in Stufe 3.
 *  - EV-DIELE-MAX: Diele und Flur zusammen (im ausgelieferten Plan ein Raum) höchstens 12 m² netto (Nutzervorgabe „keine Dielen
 *    über 12 m²“; Vierspänner mit 4-Zi Z2-4Zi-MITTELZONE-a, Diele 14,6 m²). Die Zonen-Suche bewertet Grundrisse darüber mit
 *    Kosten (gen/unit/zones evaluate, Term dieleMax). Für Muster wurden am 16.11.2026 eine Auswahlregel (Muster darüber fallen
 *    weg, sonst Zonen-Suche) und Ableitungskosten erprobt und verworfen: auf den Goldens stieg die Zahl der Dielen über 12 m²
 *    im Geschoss (70 → 75/76 von 251 Wohnungen, die Geschossauswahl wich auf andere Felder aus), und die Kosten verzogen in
 *    Leipziger 1 B5 die Eckwohnung beim Zurückdrehen. Bleibt eine Diele darüber, steht der Befund hier.
 *  - EV-BAD-FASSADE: ein Bad oder WC mit mindestens 1,5 m Fassade zwischen zwei Aufenthaltsräumen an der Fassade (es nimmt einen
 *    Fassadenplatz, den ein Aufenthaltsraum brauchen könnte; Bild 2, Leipziger 1: 14 Bäder an der Fassade). Nur Hinweis – ein
 *    Tageslichtbad ist zulässig und oft gewollt.
 */
import { swingSector, type SwingSector } from '@/geom';
import type { DetailedUnit, Rect } from '@/model';
import type { CheckFn, RuleOutcome } from './types';
import { fm, fm2, sortedUnits } from './util';

/** Nutzervorgabe: Diele (mit offen angeschlossenem Flur) höchstens so groß (m² netto); auch Entwurfsflag dieleMax des Generators */
export const DIELE_MAX_M2 = 12;
/** kleinste nutzbare Abstellfläche (netto, m²) */
export const ABSTELL_USABLE_MIN_M2 = 1.5;
/** Möbel, über die kein Türflügel schlagen darf (Freiflächen wie dieleFree/turningCircle zählen nicht) */
const FURNITURE = new Set(['bed', 'wardrobe', 'kitchenRun', 'workStrip', 'dining', 'sofa', 'tvWall', 'wbsModule', 'washingMachine']);
/** Abstand zu den Möbelkanten, unter dem ein Flügelpunkt nicht zählt (Rundung, Zeichenstärke; mm) */
const FURNITURE_TOL = 20;
/** Diele: ab so vielen Türen … */
export const DIELE_DOORS_MIN = 5;
/** … und unter so viel Fläche je Tür (m²) gilt sie als überladen */
export const DIELE_M2_PER_DOOR = 1.2;

/** Mindestbreite (Achsmaß, mm) jedes Teils eines Aufenthaltsraums: 1,25 m Achse ≈ 1,15–1,20 m lichte Breite */
export const STREIFEN_MIN_MM = 1250;
/** Streifenfläche (m²), ab der ein Raum als Befund gilt (Rasterrundung, Wandversätze darunter zählen nicht) */
export const STREIFEN_MIN_AREA_M2 = 0.25;
/** Aufenthaltsräume, für die EV-AUFENTHALT-STREIFEN gilt */
export const STREIFEN_TYPES: ReadonlySet<string> = new Set(['WOHNEN', 'WOHNKUECHE', 'ESSEN', 'SCHLAFEN', 'ZIMMER', 'KUECHE']);
const CELL = 125;

/**
 * Fläche (mm²) der Teile einer Rechteckvereinigung, die kein achsparalleles Quadrat der Kantenlänge t innerhalb der Vereinigung
 * erreicht – die „Schläuche“ schmaler als t. Raster 125 mm (das Maß der Raumteilung); eine einzelne Fläche gilt nicht als
 * Schlauch, wenn sie selbst schmaler ist (dafür gilt die Mindestbreite B2-MINWIDTH).
 */
export function thinPartArea(rs: readonly Rect[], t: number = STREIFEN_MIN_MM): number {
  if (rs.length < 2) return 0;
  const x0 = Math.min(...rs.map((r) => r.x0));
  const y0 = Math.min(...rs.map((r) => r.y0));
  const nx = Math.round((Math.max(...rs.map((r) => r.x1)) - x0) / CELL);
  const ny = Math.round((Math.max(...rs.map((r) => r.y1)) - y0) / CELL);
  if (nx <= 0 || ny <= 0 || nx * ny > 40000) return 0;
  const k = Math.max(1, Math.round(t / CELL));
  const inside = new Uint8Array(nx * ny);
  for (const r of rs) {
    const a = Math.round((r.x0 - x0) / CELL), b = Math.round((r.x1 - x0) / CELL);
    const c = Math.round((r.y0 - y0) / CELL), d = Math.round((r.y1 - y0) / CELL);
    for (let j = c; j < d; j++) for (let i = a; i < b; i++) inside[j * nx + i] = 1;
  }
  // Summentabelle der Innenzellen, Differenzfeld der von einem k×k-Quadrat erreichten Zellen
  const W = nx + 1;
  const sum = new Int32Array(W * (ny + 1));
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) sum[(j + 1) * W + i + 1] = inside[j * nx + i]! + sum[j * W + i + 1]! + sum[(j + 1) * W + i]! - sum[j * W + i]!;
  const diff = new Int32Array(W * (ny + 1));
  for (let j = 0; j + k <= ny; j++) for (let i = 0; i + k <= nx; i++) {
    const s = sum[(j + k) * W + i + k]! - sum[j * W + i + k]! - sum[(j + k) * W + i]! + sum[j * W + i]!;
    if (s !== k * k) continue;
    diff[j * W + i]! += 1;
    diff[j * W + i + k]! -= 1;
    diff[(j + k) * W + i]! -= 1;
    diff[(j + k) * W + i + k]! += 1;
  }
  let thin = 0;
  const acc = new Int32Array(W * (ny + 1));
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const v = diff[j * W + i]! + (i ? acc[j * W + i - 1]! : 0) + (j ? acc[(j - 1) * W + i]! : 0) - (i && j ? acc[(j - 1) * W + i - 1]! : 0);
    acc[j * W + i] = v;
    if (inside[j * nx + i] && v <= 0) thin++;
  }
  return thin * CELL * CELL;
}

/** Punkte des Viertelkreises (7 × 7 Stichproben im Inneren) */
function sectorPoints(s: SwingSector): { x: number; y: number }[] {
  const out: { x: number; y: number }[] = [];
  for (let i = 1; i < 8; i++) for (let j = 1; j < 8; j++) {
    const rho = (s.r * i) / 8;
    const th = (j / 8) * (Math.PI / 2);
    out.push({ x: s.hinge.x + rho * (Math.cos(th) * s.n.x + Math.sin(th) * s.o.x), y: s.hinge.y + rho * (Math.cos(th) * s.n.y + Math.sin(th) * s.o.y) });
  }
  return out;
}
const inRect = (p: { x: number; y: number }, r: Rect, t: number) => p.x > r.x0 + t && p.x < r.x1 - t && p.y > r.y0 + t && p.y < r.y1 - t;

/** Türen einer Wohnung, deren Flügel über ein gestelltes Möbel schlägt: [Tür-Id, Raum-Id, Möbelart] */
export function doorFurnitureClashes(u: DetailedUnit, floorWalls: readonly { id: string; a: { x: number; y: number }; b: { x: number; y: number }; thickness: number }[]): [string, string, string][] {
  const walls = new Map([...floorWalls, ...(u.walls ?? [])].map((w) => [w.id, w]));
  const rects = new Map(u.rooms.map((r) => [r.id, r.axisRects]));
  const out: [string, string, string][] = [];
  for (const d of u.doors) {
    const s = swingSector(d, walls.get(d.wallId), rects.get(d.swingInto));
    if (!s) continue;
    const pts = sectorPoints(s);
    for (const pr of u.probes ?? []) {
      if (pr.roomId !== d.swingInto || !pr.pass || !FURNITURE.has(pr.kind)) continue;
      const pl = pr.placements[0];
      if (pl && pts.some((p) => inRect(p, pl, FURNITURE_TOL))) {
        out.push([d.id, pr.roomId, pr.kind]);
        break;
      }
    }
  }
  return out;
}

const evAbstellNutzbar: CheckFn = (ri) => {
  const out: RuleOutcome[] = [];
  for (const u of sortedUnits(ri)) {
    for (const r of u.rooms) {
      if (r.type !== 'ABSTELL') continue;
      const ok = r.areaNet + 1e-9 >= ABSTELL_USABLE_MIN_M2;
      out.push({
        status: ok ? 'pass' : 'fail',
        message_de: ok
          ? `${r.label_de} ${fm2(r.areaNet)} ≥ ${fm2(ABSTELL_USABLE_MIN_M2)}.`
          : `${r.label_de} ${fm2(r.areaNet)} < ${fm2(ABSTELL_USABLE_MIN_M2)}: kaum begehbar – als Einbauschrank/Nische ausbilden oder vergrößern.`,
        elementIds: [u.id, r.id],
        measured: Math.round(r.areaNet * 100) / 100,
        required: ABSTELL_USABLE_MIN_M2,
        unit: 'm2',
        idSuffix: r.id,
      });
    }
  }
  return out;
};

const evTuerMoebel: CheckFn = (ri) => {
  const floorWalls = ri.floor.walls ?? [];
  return sortedUnits(ri).map((u): RuleOutcome => {
    const c = doorFurnitureClashes(u, floorWalls);
    return c.length
      ? { status: 'fail', message_de: `${c.length} Türflügel schlagen über Möbel (${[...new Set(c.map((x) => x[2]))].join(', ')}) – Anschlag wechseln, Tür verschieben oder Möbel umstellen.`, elementIds: [u.id, ...c.map((x) => x[0])], measured: c.length, required: 0, unit: 'count', idSuffix: u.id }
      : { status: 'pass', message_de: 'Kein Türflügel schlägt über Möbel.', elementIds: [u.id], measured: 0, required: 0, unit: 'count', idSuffix: u.id };
  });
};

const evDieleTueren: CheckFn = (ri) => {
  const out: RuleOutcome[] = [];
  for (const u of sortedUnits(ri)) {
    for (const r of u.rooms) {
      if (r.type !== 'DIELE') continue;
      const n = u.doors.filter((d) => d.between.includes(r.id)).length;
      const perDoor = n > 0 ? r.areaNet / n : Infinity;
      const fail = n >= DIELE_DOORS_MIN && perDoor < DIELE_M2_PER_DOOR;
      out.push({
        status: fail ? 'fail' : 'pass',
        message_de: fail
          ? `Diele ${fm2(r.areaNet)} mit ${n} Türen (${fm2(perDoor)} je Tür < ${fm2(DIELE_M2_PER_DOOR)}): Türen dicht gedrängt – Abstellraum als Nische oder Einbauschrank, Diele größer.`
          : `Diele ${fm2(r.areaNet)} mit ${n} Türen.`,
        elementIds: [u.id, r.id],
        measured: Number.isFinite(perDoor) ? Math.round(perDoor * 100) / 100 : 0,
        required: DIELE_M2_PER_DOOR,
        unit: 'm2',
        idSuffix: r.id,
      });
    }
  }
  return out;
};

const evAufenthaltStreifen: CheckFn = (ri) => {
  const out: RuleOutcome[] = [];
  for (const u of sortedUnits(ri)) {
    for (const r of u.rooms) {
      if (!STREIFEN_TYPES.has(r.type) || r.axisRects.length < 2) continue;
      const a = thinPartArea(r.axisRects) / 1e6;
      const fail = a >= STREIFEN_MIN_AREA_M2;
      out.push({
        status: fail ? 'fail' : 'pass',
        message_de: fail
          ? `${r.label_de}: ${fm2(a)} des Raums schmaler als ${fm(STREIFEN_MIN_MM / 1000)} (Schlauch, nicht möblierbar) – der Diele, dem Abstellraum oder Bad zuschlagen.`
          : `${r.label_de}: kein Raumteil schmaler als ${fm(STREIFEN_MIN_MM / 1000)}.`,
        elementIds: [u.id, r.id],
        measured: Math.round(a * 100) / 100,
        required: 0,
        unit: 'm2',
        idSuffix: r.id,
      });
    }
  }
  return out;
};

const evDieleMax: CheckFn = (ri) => sortedUnits(ri).flatMap((u): RuleOutcome[] => {
  const circ = u.rooms.filter((r) => r.type === 'DIELE' || r.type === 'FLUR');
  if (!circ.length) return [];
  const a = circ.reduce((t, r) => t + r.areaNet, 0);
  const fail = a > DIELE_MAX_M2 + 1e-9;
  return [{
    status: fail ? 'fail' : 'pass',
    message_de: fail
      ? `Diele${circ.length > 1 ? ' mit Flur' : ''} ${fm2(a)} > ${fm2(DIELE_MAX_M2)}: Verkehrsfläche zu groß – Nebenräume an die Diele legen oder den Flur kürzen.`
      : `Diele${circ.length > 1 ? ' mit Flur' : ''} ${fm2(a)} ≤ ${fm2(DIELE_MAX_M2)}.`,
    elementIds: [u.id, ...circ.map((r) => r.id)],
    measured: Math.round(a * 100) / 100,
    required: DIELE_MAX_M2,
    unit: 'm2',
    idSuffix: u.id,
  }];
});

/** Bad/WC: ab dieser Fassadenlänge (mm) nimmt es einen Fassadenplatz (EV-BAD-FASSADE) */
export const BAD_FASSADE_MIN_MM = 1500;
const HABITABLE: ReadonlySet<string> = new Set(['WOHNEN', 'WOHNKUECHE', 'ESSEN', 'SCHLAFEN', 'ZIMMER', 'KUECHE']);
/** gemeinsame Kantenlänge zweier Rechteckvereinigungen (mm), Wandabstand bis 300 mm */
function sharedEdge(a: readonly Rect[], b: readonly Rect[]): number {
  let t = 0;
  for (const p of a) for (const q of b) {
    const ox = Math.min(p.x1, q.x1) - Math.max(p.x0, q.x0);
    const oy = Math.min(p.y1, q.y1) - Math.max(p.y0, q.y0);
    if (ox > 0 && (Math.abs(p.y1 - q.y0) <= 300 || Math.abs(q.y1 - p.y0) <= 300)) t += ox;
    else if (oy > 0 && (Math.abs(p.x1 - q.x0) <= 300 || Math.abs(q.x1 - p.x0) <= 300)) t += oy;
  }
  return t;
}

const evBadFassade: CheckFn = (ri) => {
  const out: RuleOutcome[] = [];
  for (const u of sortedUnits(ri)) {
    for (const r of u.rooms) {
      if ((r.type !== 'BAD' && r.type !== 'WC') || r.facadeLength < BAD_FASSADE_MIN_MM) continue;
      // Aufenthaltsräume an der Fassade, die mit dem Bad eine Wand teilen (≥ 0,5 m): zwei davon = das Bad liegt zwischen ihnen
      const flank = u.rooms.filter((o) => HABITABLE.has(o.type) && o.facadeLength > 0 && sharedEdge(r.axisRects, o.axisRects) >= 500);
      const fail = flank.length >= 2;
      out.push({
        status: fail ? 'fail' : 'pass',
        message_de: fail
          ? `${r.label_de} mit ${fm(r.facadeLength / 1000)} Fassade zwischen ${flank.map((o) => o.label_de).join(' und ')}: Fassadenplatz eines Aufenthaltsraums – Bad nach innen an die Diele legen, wenn der Aufenthaltsraum die Fassade braucht.`
          : `${r.label_de} mit ${fm(r.facadeLength / 1000)} Fassade nicht zwischen zwei Aufenthaltsräumen.`,
        elementIds: [u.id, r.id, ...(fail ? flank.map((o) => o.id) : [])],
        measured: Math.round(r.facadeLength) / 1000,
        required: 0,
        unit: 'm',
        idSuffix: r.id,
      });
    }
  }
  return out;
};

export const GRUNDRISS_CHECKS: Readonly<Record<string, CheckFn>> = {
  'EV-DIELE-MAX': evDieleMax,
  'EV-AUFENTHALT-STREIFEN': evAufenthaltStreifen,
  'EV-ABSTELL-NUTZBAR': evAbstellNutzbar,
  'EV-TUER-MOEBEL': evTuerMoebel,
  'EV-DIELE-TUEREN': evDieleTueren,
  'EV-BAD-FASSADE': evBadFassade,
};
