// Fassade aus dem Grundriss (3D, Darstellungsoption „Fassade“): Fenster, Fenstertüren, Wohnungs- und Hauseingänge, Balkone, Loggien
// und Laubengänge des wirksamen Grundrisses je Hausabschnitt (effectivePlans: berechnet oder bearbeitet) als Bauteile an den
// Baukörper, Geschoss für Geschoss.
//
// Ansatz (Dok. 76): der Baukörper der Engine bleibt als Rohbau stehen. Davor sitzt eine Wandschicht (Dämmung und Bekleidung,
// Stärke = Laibungstiefe), die an jeder Öffnung ausgespart ist – die Fenster liegen damit wirklich in der Wand, mit Laibung und
// Schatten, ohne Boolesche Operationen. Vorher lag das Glas 4 mm vor der Wand und verschwand aus der Entfernung im Tiefenpuffer.
// Jede Öffnung wird auf die tatsächliche Fläche des Volumens gelegt (auch bei schiefen Ecken); die Bauteile kommen aus dem
// Fenstersymbol ihrer Gruppe (facadeDesign.ts). Flachdächer bekommen Attika, Abdeckblech und Dachfläche.
//
// Quelle je Abschnitt:
//  - Bauteilmodell (`variant.model`, Dok. 53), wenn lesbar und nicht im rechtwinkligen Rahmen einer schiefen Ecke – enthält auch
//    die Bearbeitungen des Grundriss-Editors;
//  - sonst die Listen der Variante (`windows`, `doors`, `units[].freisitze`), die der Server schon gebäudelokal liefert.
// Kerne (Hauseingang, Treppenhausfenster), Laubengänge und Umriss kommen immer aus der Variante.
//
// Geschosse wie die Engine (floorplan.ts): Geschoss f beginnt bei zOffset + (f = 0 ? 0 : EG-Höhe + (f − 1) · Regelhöhe); Geschosse
// mit Funktion „commercial“ (fehlt die Angabe: das EG) bekommen statt des Wohngrundrisses eine Schaufensterzone.
//
// Ausgabe: Dreiecke je Material in den lokalen Three-Koordinaten der Gebäudegruppe (x, z, −y) – SceneView baut daraus die Meshes.

import type { Block, MeshData } from '../types';
import { fpModelToBuilding, fpWallPoint, parseFpModel, type FpModelWall, type FpVariant, type PtM } from '../workspace/floorPlanDto';
import { loggiaMeanDepth, loggiaQuad } from '@plotra/planedit/planBalcony';

import { openingAxes, ruleActionAt, ruleHash, type FacadeRule, type RuleAction } from './facadeRules';
import { BALCONY, LOW_SILL, WALL_REF, cornerMatFor, facadeGridOption, finishParts, formatTransom, groupKey, isLoud, isOutlineShape, partMat, partOutline, partsFor, resolveDesign, resolveParts, sideOf, wallFor, type FacadeNoise, type Front, type OpeningKind, type GuardAt, type PartBox, type ResolvedDesign, type SymPart, type Side, type TrimKind, type WindowFormat, type Zone } from './facadeDesign';
import { orderOf } from './facadeOrders';

/** Öffnung in der Außenwandfläche: a–b auf der Außenkante, n = Normale nach außen (gebäudelokal) */
export interface FacadeOpening {
  kind: 'window' | 'french' | 'glassDoor' | 'door';
  a: PtM;
  b: PtM;
  n: PtM;
  sill: number;
  height: number;
  /** Raum hinter der Öffnung (Belichtungsprüfung, Dok. 76 §21): `Teil:Raum` im Bauteilmodell, sonst `w<Index>` des Fensters */
  room?: string;
  /** Raumtyp dahinter (WOHNEN, KUECHE …), wenn bekannt – das Fensterformat (Dok. 94) wirkt nur an Aufenthaltsräumen ohne Küche */
  roomType?: string;
  /** Öffnung zum Laubengang (bleibt beim Fensterformat wie im Grundriss) */
  gallery?: boolean;
  /** Fensterband aus mehreren Fenstern (ribbonOpenings) */
  ribbon?: boolean;
  /** geschlossene Paneele im Fensterband (von, bis ab Anfang der Öffnung, m): die Lücken zwischen den früheren Fenstern */
  panels?: [number, number][];
}

/** Raumtypen, deren Fenster das Fensterformat (Dok. 94 §4) annehmen: Aufenthaltsräume ohne Arbeitsfläche unter dem Fenster */
const FORMAT_ROOMS: ReadonlySet<string> = new Set(['WOHNEN', 'ESSEN', 'SCHLAFEN', 'ZIMMER', 'GASTZIMMER', 'SCHALTZIMMER']);
/**
 * Nimmt das Fenster das Fensterformat an? Nur Fenster mit üblicher Brüstung (0,6 bis 1,05 m), nicht zum Laubengang; ist der Raum
 * bekannt, nur Aufenthaltsräume ohne Küche. Bäder (hohe Brüstung) und Küchen bleiben wie im Grundriss.
 */
export const takesFormat = (o: Pick<FacadeOpening, 'kind' | 'sill' | 'roomType' | 'gallery'>): boolean =>
  o.kind === 'window' && !o.gallery && o.sill >= 0.6 && o.sill <= 1.05 && (!o.roomType || FORMAT_ROOMS.has(o.roomType));
/** Balkon (kragt aus) bzw. Loggia (in den Baukörper eingeschnitten): Kante an der Fassade a–b, Tiefe nach außen bzw. innen */
export interface FacadeFreisitz {
  /** `bay`: Erker – verglaster Vorbau vor der Wand (Fassadenregel, Dok. 94 F-Erker) */
  /** `winterGarden`: verglaster Freiraum vor der Wand (Wintergartenschicht) */
  kind: 'balcony' | 'loggia' | 'bay' | 'winterGarden';
  /** Balkon: Rückkante an der Wand; Loggia: offene Vorderkante in der Fassadenebene */
  a: PtM;
  b: PtM;
  n: PtM;
  depth: number;
  /** schräge Loggia: Boden des Einschnitts (gebäudelokal); fehlt = Rechteck aus a, b und Tiefe */
  floor?: PtM[];
  /** Teil-Loggia: Loggia offen nach vorn in die Auskragung (ohne Brüstung in der Fassadenebene), Auskragung mit Seitengeländern ab
   * der Fassadenebene (die Wandschicht ist dort ausgeschnitten) */
  open?: boolean;
}
/** Hauseingang am Treppenhaus (EG) und Treppenhausfenster darüber */
export interface FacadeCoreFace { a: PtM; b: PtM; n: PtM }
export interface FacadeLayout {
  outline: PtM[];
  openings: FacadeOpening[];
  freisitze: FacadeFreisitz[];
  cores: FacadeCoreFace[];
  /**
   * Laubengänge: `inside` = der Gang liegt im Volumen des Baukörpers (Engine: Galerie im Streifen) – dann wird er wie eine lange
   * Loggia gezeigt (dunkle Rückfläche, Deckenstirn, Geländer in der Fassadenebene); sonst als auskragende Platte mit Geländer
   */
  galleries: { ring: PtM[]; rails: [PtM, PtM][]; inside: boolean }[];
  /** Fassadenkanten des Umrisses mit Öffnungen (für die Schaufensterzone eines gewerblichen EG) */
  facadeEdges: { a: PtM; b: PtM; n: PtM }[];
  source: 'model' | 'variant';
  /**
   * Anschlüsse der Innenwände an die Fassade (Mitte und halbe Wandstärke, gebäudelokal): ein Fenster darf beim Ordnen der Fassade
   * (composeOpenings) nicht über sie hinauswachsen. Fehlt bei der Proxy-Fassade – dann wird nicht geordnet.
   */
  stops?: { p: PtM; half: number }[];
}

const sub = (p: PtM, q: PtM): PtM => ({ x: p.x - q.x, y: p.y - q.y });
const add = (p: PtM, q: PtM, s = 1): PtM => ({ x: p.x + q.x * s, y: p.y + q.y * s });
const len = (p: PtM): number => Math.hypot(p.x, p.y);
const unit = (p: PtM): PtM => {
  const l = len(p) || 1;
  return { x: p.x / l, y: p.y / l };
};
const dot = (p: PtM, q: PtM): number => p.x * q.x + p.y * q.y;
const mid = (p: PtM, q: PtM): PtM => ({ x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 });

/** Einheitsnormale der Strecke a–b, zur Seite von `dir` gewendet */
function perpTowards(a: PtM, b: PtM, dir: PtM): PtM {
  const u = unit(sub(b, a));
  const n = { x: -u.y, y: u.x };
  return dot(n, dir) >= 0 ? n : { x: -n.x, y: -n.y };
}

function inRing(q: PtM, r: readonly PtM[]): boolean {
  let inside = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const a = r[i]!, c = r[j]!;
    if (a.y > q.y !== c.y > q.y && q.x < ((c.x - a.x) * (q.y - a.y)) / (c.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}
function segDist(p: PtM, a: PtM, b: PtM): number {
  const d = sub(b, a);
  const t = Math.max(0, Math.min(1, dot(sub(p, a), d) / (dot(d, d) || 1)));
  return len(sub(p, add(a, d, t)));
}
const ringDist = (p: PtM, r: readonly PtM[]): number => r.reduce((m, a, i) => Math.min(m, segDist(p, a, r[(i + 1) % r.length]!)), Infinity);

/** Normale der Strecke a–b nach außen (Probe gegen den Umriss); null, wenn beide Seiten gleich liegen */
function outwardNormal(a: PtM, b: PtM, outline: readonly PtM[], probe = 0.35): PtM | null {
  const u = unit(sub(b, a));
  const nl = { x: -u.y, y: u.x };
  const m = mid(a, b);
  const l = inRing(add(m, nl, probe), outline), r = inRing(add(m, nl, -probe), outline);
  if (l === r) return null;
  return l ? { x: -nl.x, y: -nl.y } : nl;
}

const FACADE_WALL_DTO: ReadonlySet<string> = new Set(['outer', 'gallery']);

/** Öffnungen, Freisitze, Kerne und Laubengänge einer Variante gebäudelokal */
export function facadeLayout(v: FpVariant): FacadeLayout {
  const outline = v.outline ?? [];
  const parts = parseFpModel(v);
  const useModel = !!parts && !parts.some((p) => p.skew?.rectified);
  const openings: FacadeOpening[] = [];
  const freisitze: FacadeFreisitz[] = [];
  /** Wände zwischen Wohnung und Laubengang (Außenkante) */
  const galleryWalls: [PtM, PtM][] = [];
  /** Anschlüsse der Innenwände an die Fassade */
  const stops: { p: PtM; half: number }[] = [];

  if (useModel) {
    for (const [pi, md] of parts!.entries()) {
      const B = (p: [number, number]): PtM => fpModelToBuilding(md.frame, p);
      const walls = new Map(md.walls.map((w) => [w.id, w]));
      const isFacade = (w: FpModelWall | undefined): w is FpModelWall => !!w && w.thickness > 0 && (w.kind === 'aussen' || w.facade === 'galerie');
      const roomType = new Map(md.rooms.map((r) => [r.id, r.type]));
      /** Seite der Wand nach außen (+1 = links der Achse a→b): zum Laubengang, sonst die Seite ohne Raum, sonst Probe am Umriss */
      const sideOf = (w: FpModelWall, t: number): 1 | -1 | 0 => {
        const gl = roomType.get(w.roomLeft ?? '') === 'GALLERY', gr = roomType.get(w.roomRight ?? '') === 'GALLERY';
        if (gl !== gr) return gl ? 1 : -1;
        if (w.roomLeft === undefined && w.roomRight !== undefined) return 1;
        if (w.roomRight === undefined && w.roomLeft !== undefined) return -1;
        const pl = B(fpWallPoint(w, t, w.thickness / 2 + 0.35)), pr = B(fpWallPoint(w, t, -w.thickness / 2 - 0.35));
        const l = inRing(pl, outline), r = inRing(pr, outline);
        return l === r ? 0 : l ? -1 : 1;
      };
      const face = (w: FpModelWall, t: number, width: number): { a: PtM; b: PtM; n: PtM } | null => {
        const s = sideOf(w, t);
        if (!s) return null;
        const off = (s * w.thickness) / 2;
        const a = B(fpWallPoint(w, t - width / 2, off)), b = B(fpWallPoint(w, t + width / 2, off));
        // senkrecht zur Wand im Gebäude: bei schiefwinkligem Rahmen (schiefe Ecken) ist die umgerechnete Querrichtung nicht senkrecht
        // – die Bauteile würden sonst als Parallelogramme verdreht auf der Wand stehen
        const n = perpTowards(a, b, sub(B(fpWallPoint(w, t, off + s)), B(fpWallPoint(w, t, off))));
        return { a, b, n };
      };
      for (const w of md.walls) {
        if (w.thickness <= 0 || w.kind === 'aussen' || w.facade === 'galerie') continue;
        for (const e of [w.a, w.b]) {
          const q = B(e);
          if (ringDist(q, outline) < w.thickness / 2 + 0.6) stops.push({ p: q, half: w.thickness / 2 });
        }
      }
      for (const w of md.walls) {
        if (w.facade !== 'galerie' || w.thickness <= 0) continue;
        const L = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]);
        const fc = face(w, L / 2, L);
        if (fc) galleryWalls.push([fc.a, fc.b]);
      }
      // in die Wohnung eingezogene Loggien (planBalcony.ts): die Fenstertür dahinter liegt an der Rückwand, nicht in der Fassade
      const recessed = (wallId: string, t: number): boolean => md.balconies.some((bc) => bc.recess && bc.kind === 'loggia' && bc.facadeWallId === wallId && Math.abs(bc.t - t) <= bc.width / 2);
      for (const f of md.windows) {
        const w = walls.get(f.wallId);
        if (!isFacade(w) || recessed(f.wallId, f.t)) continue;
        const fc = face(w, f.t, f.width);
        const inner = sideOf(w, f.t) === 1 ? w.roomRight : w.roomLeft;
        const rt = inner ? roomType.get(inner) : undefined;
        if (fc) openings.push({ kind: f.frenchDoor ? 'french' : 'window', ...fc, sill: f.frenchDoor ? 0 : f.sill, height: f.height, ...(inner ? { room: `${pi}:${inner}` } : {}), ...(rt ? { roomType: rt } : {}), ...(w.facade === 'galerie' ? { gallery: true } : {}) });
      }
      for (const d of md.doors) {
        const w = walls.get(d.wallId);
        if (!isFacade(w) || (d.kind !== 'freisitz' && d.kind !== 'wohnungseingang') || recessed(d.wallId, d.t)) continue;
        const fc = face(w, d.t, d.width);
        if (fc) openings.push({ kind: d.kind === 'freisitz' ? 'glassDoor' : 'door', ...fc, sill: 0, height: d.height > 1.8 ? d.height : 2.2 });
      }
      for (const bc of md.balconies) {
        const w = bc.facadeWallId ? walls.get(bc.facadeWallId) : undefined;
        if (!w || bc.width < 0.3 || bc.depth < 0.3) continue;
        if (bc.recess && bc.kind === 'loggia') {
          // offene Vorderkante in der Außenebene der Fassadenwand, Tiefe nach innen
          const fc = face(w, bc.t, bc.width);
          if (fc) {
            // Teil-Loggia (Nutzer 13.12.2026): davor kragt eine Platte wie ein Balkon aus, das Geländer läuft um sie herum
            const pr = Math.max(0, bc.project ?? 0);
            // schräge Loggia (Nutzer 13.12.2026): Boden aus dem Umriss des Einschnitts, Tiefe im Mittel
            const sk = bc.skew && bc.skew.some((x) => Math.abs(x) > 1e-4);
            const floor = sk ? (() => { const sd = sideOf(w, bc.t) || 1, face0 = (sd * w.thickness) / 2; return loggiaQuad(bc).map(([t, d]) => B(fpWallPoint(w, t, face0 - sd * d))); })() : undefined;
            freisitze.push({ kind: 'loggia', a: fc.a, b: fc.b, n: fc.n, depth: sk ? loggiaMeanDepth(bc) : bc.depth, ...(pr > 0.05 ? { open: true } : {}), ...(floor ? { floor } : {}) });
            if (pr > 0.05) freisitze.push({ kind: 'balcony', a: fc.a, b: fc.b, n: fc.n, depth: pr, open: true });
          }
          continue;
        }
        // Rückkante (offset quer zur Wandachse); die Tiefe zeigt in Richtung des Versatzes, sonst nach außen
        const s = Math.abs(bc.offset) > 1e-3 ? Math.sign(bc.offset) : sideOf(w, bc.t) || 1;
        const back0 = B(fpWallPoint(w, bc.t - bc.width / 2, bc.offset)), back1 = B(fpWallPoint(w, bc.t + bc.width / 2, bc.offset));
        const n = perpTowards(back0, back1, sub(B(fpWallPoint(w, bc.t, bc.offset + s)), B(fpWallPoint(w, bc.t, bc.offset))));
        freisitze.push(bc.kind === 'balcony' ? { kind: 'balcony', a: back0, b: back1, n, depth: bc.depth } : { kind: 'loggia', a: add(back0, n, bc.depth), b: add(back1, n, bc.depth), n, depth: bc.depth });
      }
    }
  } else {
    // Listen der Variante: Öffnungen liegen auf der Wandachse; Stärke und Außenseite von der passenden Außenwand
    const facadeWalls = v.walls.filter((w) => FACADE_WALL_DTO.has(w.kind) && w.thicknessM > 0);
    for (const w of v.walls) if (w.kind === 'gallery') galleryWalls.push([w.a, w.b]);
    for (const w of v.walls) {
      if (FACADE_WALL_DTO.has(w.kind) || !(w.thicknessM > 0)) continue;
      for (const q of [w.a, w.b]) if (ringDist(q, outline) < w.thicknessM / 2 + 0.6) stops.push({ p: q, half: w.thicknessM / 2 });
    }
    const wallOf = (a: PtM, b: PtM) => {
      const u = unit(sub(b, a)), m = mid(a, b);
      let best: { th: number; d: number } | null = null;
      for (const w of facadeWalls) {
        const wu = unit(sub(w.b, w.a));
        if (Math.abs(dot(u, wu)) < 0.995) continue;
        const d = segDist(m, w.a, w.b);
        if (d < 0.05 && (!best || d < best.d)) best = { th: w.thicknessM, d };
      }
      return best;
    };
    const face = (a: PtM, b: PtM) => {
      const w = wallOf(a, b);
      if (!w) return null;
      const n = outwardNormal(a, b, outline, w.th / 2 + 0.3);
      if (!n) return null;
      return { a: add(a, n, w.th / 2), b: add(b, n, w.th / 2), n };
    };
    // Raumtyp hinter dem Fenster: Raum, in dem ein Punkt 0,5 m hinter der Wandachse liegt
    const rooms = v.units.flatMap((u) => u.rooms ?? []);
    const roomTypeAt = (q: PtM): string | undefined => rooms.find((r) => r.polygon.length >= 3 && inRing(q, r.polygon))?.type;
    v.windows.forEach((f, wi) => {
      const fc = face(f.a, f.b);
      if (!fc) return;
      const rt = roomTypeAt(add(mid(f.a, f.b), fc.n, -0.5));
      openings.push({ kind: f.frenchDoor ? 'french' : 'window', ...fc, sill: f.frenchDoor ? 0 : f.sillM, height: f.heightM, room: `w${wi}`, ...(rt ? { roomType: rt } : {}) });
    });
    for (const d of v.doors) {
      if (d.kind === 'interior') continue;
      const fc = face(d.a, d.b);
      if (fc) openings.push({ kind: d.kind === 'freisitz' ? 'glassDoor' : 'door', ...fc, sill: 0, height: d.kind === 'freisitz' ? 2.2 : 2.1 });
    }
    for (const u of v.units) {
      for (const f of u.freisitze ?? []) {
        const r = f.polygon;
        if (r.length !== 4) continue;
        const c = r.reduce((s, p) => ({ x: s.x + p.x / 4, y: s.y + p.y / 4 }), { x: 0, y: 0 });
        // Kante am Umriss: beim Balkon die Rückkante, bei der Loggia die offene Vorderkante
        let k = 0, best = Infinity;
        for (let i = 0; i < 4; i++) {
          const d = ringDist(mid(r[i]!, r[(i + 1) % 4]!), outline);
          if (d < best) { best = d; k = i; }
        }
        const a = r[k]!, b = r[(k + 1) % 4]!;
        const em = mid(a, b);
        const depth = len(sub(r[(k + 2) % 4]!, b));
        const toC = unit(sub(c, em));
        if (f.kind === 'balcony') freisitze.push({ kind: 'balcony', a, b, n: toC, depth });
        else freisitze.push({ kind: 'loggia', a, b, n: { x: -toC.x, y: -toC.y }, depth });
      }
    }
  }

  // Kerne: Kante von Podest bzw. Treppe am Umriss → Hauseingang (EG) und Treppenhausfenster (OG)
  const cores: FacadeCoreFace[] = [];
  for (const c of v.cores ?? []) {
    let best: { a: PtM; b: PtM; d: number; rank: number } | null = null;
    for (const [rank, ring] of [[0, c.landing], [1, c.stair]] as const) {
      if (!ring || ring.length < 3) continue;
      for (let i = 0; i < ring.length; i++) {
        const a = ring[i]!, b = ring[(i + 1) % ring.length]!;
        if (len(sub(b, a)) < 1.2) continue;
        const d = ringDist(mid(a, b), outline);
        if (d > 0.6) continue;
        if (!best || rank < best.rank || (rank === best.rank && d < best.d)) best = { a, b, d, rank };
      }
    }
    if (!best) continue;
    const n = outwardNormal(best.a, best.b, outline, best.d + 0.35);
    if (!n) continue;
    // auf die Außenkante schieben
    const push = Math.max(0, ringDist(mid(best.a, best.b), outline));
    cores.push({ a: add(best.a, n, push), b: add(best.b, n, push), n });
  }

  // Laubengänge: Geländer an den Kanten, die nicht an den Wohnungen liegen (ohne bekannte Galeriewand: nicht am Umriss)
  const galleries: FacadeLayout['galleries'] = [];
  for (const c of v.circulation ?? []) {
    if (c.kind !== 'GALLERY' || c.polygon.length < 3) continue;
    const ring = c.polygon;
    const rails: [PtM, PtM][] = [];
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i]!, b = ring[(i + 1) % ring.length]!;
      if (len(sub(b, a)) < 0.3) continue;
      const m = mid(a, b);
      const atUnits = galleryWalls.length ? galleryWalls.some(([p, q]) => segDist(m, p, q) < 0.5) : ringDist(m, outline) <= 0.3;
      if (!atUnits) rails.push([a, b]);
    }
    const c0 = ring.reduce((q, p) => ({ x: q.x + p.x / ring.length, y: q.y + p.y / ring.length }), { x: 0, y: 0 });
    galleries.push({ ring, rails, inside: inRing(c0, outline) });
  }

  // Fassadenkanten des Umrisses: Kanten, an denen Öffnungen liegen (Brandwände und Abschnittsfugen bleiben geschlossen)
  const facadeEdges: FacadeLayout['facadeEdges'] = [];
  for (let i = 0; i < outline.length; i++) {
    const a = outline[i]!, b = outline[(i + 1) % outline.length]!;
    if (len(sub(b, a)) < 2) continue;
    const u = unit(sub(b, a));
    const hit = openings.some((o) => Math.abs(dot(unit(sub(o.b, o.a)), u)) > 0.99 && segDist(mid(o.a, o.b), a, b) < 0.6);
    if (!hit) continue;
    const n = outwardNormal(a, b, outline);
    if (n) facadeEdges.push({ a, b, n });
  }

  return { outline, openings, freisitze, cores, galleries, facadeEdges, stops, source: useModel ? 'model' : 'variant' };
}

// ---------------- Geometrie ----------------

/** Dreiecke je Material-ID (facadeDesign.FACADE_MATS), lokale Three-Koordinaten (x, z, −y) */
export type FacadeMeshes = Record<string, number[]>;
export const emptyMeshes = (): FacadeMeshes => ({});
const bucket = (m: FacadeMeshes, k: string): number[] => (m[k] ??= []);

type V3 = [number, number, number];
const v3 = (p: PtM, z: number): V3 => [p.x, z, -p.y];

/** Körper zwischen zwei gleich langen Ringen (unten, oben); Dreiecke nach außen gewendet. Deckflächen als Fächer (konvexe Ringe). */
function solid(out: number[], bot: readonly V3[], top: readonly V3[]) {
  const all = [...bot, ...top];
  const c: V3 = [0, 1, 2].map((k) => all.reduce((s, p) => s + p[k]!, 0) / all.length) as V3;
  const tri = (a: V3, b: V3, d: V3) => {
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], w = [d[0] - a[0], d[1] - a[1], d[2] - a[2]];
    const nx = u[1]! * w[2]! - u[2]! * w[1]!, ny = u[2]! * w[0]! - u[0]! * w[2]!, nz = u[0]! * w[1]! - u[1]! * w[0]!;
    if (nx * nx + ny * ny + nz * nz < 1e-14) return;
    const fx = (a[0] + b[0] + d[0]) / 3 - c[0], fy = (a[1] + b[1] + d[1]) / 3 - c[1], fz = (a[2] + b[2] + d[2]) / 3 - c[2];
    if (nx * fx + ny * fy + nz * fz >= 0) out.push(...a, ...b, ...d);
    else out.push(...a, ...d, ...b);
  };
  const n = bot.length;
  for (let i = 1; i + 1 < n; i++) {
    tri(bot[0]!, bot[i]!, bot[i + 1]!);
    tri(top[0]!, top[i]!, top[i + 1]!);
  }
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    tri(bot[i]!, bot[j]!, top[j]!);
    tri(bot[i]!, top[j]!, top[i]!);
  }
}

/** Prisma über einem konvexen Grundriss-Ring von z0 bis z1 */
function prism(out: number[], ring: readonly PtM[], z0: number, z1: number) {
  if (z1 - z0 < 1e-4 || ring.length < 3) return;
  solid(out, ring.map((p) => v3(p, z0)), ring.map((p) => v3(p, z1)));
}

/** Quader an der Fassade: längs a + u·[s0, s1], quer n·[o0, o1], Höhe [z0, z1]; oben optional andere Tiefe (schräg) */
function fbox(out: number[], a: PtM, u: PtM, n: PtM, s0: number, s1: number, o0: number, o1: number, z0: number, z1: number, t0 = o0, t1 = o1) {
  if (s1 - s0 < 1e-4 || z1 - z0 < 1e-4) return;
  const p0 = add(a, u, s0), p1 = add(a, u, s1);
  const lo = Math.min(o0, o1), hi = Math.max(o0, o1), tlo = Math.min(t0, t1), thi = Math.max(t0, t1);
  solid(
    out,
    [v3(add(p0, n, lo), z0), v3(add(p1, n, lo), z0), v3(add(p1, n, hi), z0), v3(add(p0, n, hi), z0)],
    [v3(add(p0, n, tlo), z1), v3(add(p1, n, tlo), z1), v3(add(p1, n, thi), z1), v3(add(p0, n, thi), z1)],
  );
}

const RAIL_H = 1.0;

/**
 * Runde Formen in der Wandebene (Frontansicht): Ellipse im Rahmen [x0, x1] × [z0, z1], von Tiefe o0 bis o1. `round` = Scheibe,
 * `ring` = Ring der Stärke `ring`, `roundHole` = Rechteck mit elliptischem Ausschnitt (mit Laibung).
 */
function roundPart(out: number[], a: PtM, u: PtM, n: PtM, zBase: number, b: PartBox) {
  const cx = (b.x0 + b.x1) / 2, cz = (b.z0 + b.z1) / 2, rx = (b.x1 - b.x0) / 2, rz = (b.z1 - b.z0) / 2;
  const o0 = Math.min(b.y0, b.y1), o1 = Math.max(b.y0, b.y1);
  if (rx < 0.02 || rz < 0.02 || o1 - o0 < 1e-4) return;
  const P = (x: number, z: number, o: number): V3 => v3(add(add(a, u, x), n, o), zBase + z);
  // Winkel: gleichmäßig, dazu die vier Ecken des Rechtecks (für den Ausschnitt)
  const N = 32;
  const corner = Math.atan2(rz, rx);
  const angles = [...new Set([...Array.from({ length: N }, (_, i) => (i * 2 * Math.PI) / N), corner, Math.PI - corner, Math.PI + corner, 2 * Math.PI - corner].map((t) => Math.round(t * 1e6) / 1e6))].sort((p, q) => p - q);
  const ell = (t: number, k = 1): [number, number] => [cx + Math.cos(t) * rx * k, cz + Math.sin(t) * rz * k];
  const kIn = b.part.shape === 'ring' ? Math.max(0, 1 - (b.part.ring ?? 0.06) / Math.min(rx, rz)) : 0;
  /** Punkt auf dem Rechteck in Richtung des Winkels (Ellipsenparameter) */
  const rect = (t: number): [number, number] => {
    const c = Math.cos(t), sn = Math.sin(t);
    const k = 1 / Math.max(Math.abs(c), Math.abs(sn) , 1e-9);
    // Strahl vom Mittelpunkt im normierten Quadrat, zurück in den Rahmen
    return [cx + c * k * rx, cz + sn * k * rz];
  };
  // beide Drehrichtungen: die Flächen sind von vorn und aus der Laibung sichtbar, eine Seite fällt jeweils weg (Rückseiten-Culling)
  const quad = (p0: V3, p1: V3, p2: V3, p3: V3) => out.push(...p0, ...p1, ...p2, ...p0, ...p2, ...p3, ...p0, ...p2, ...p1, ...p0, ...p3, ...p2);
  for (let i = 0; i < angles.length; i++) {
    const t0 = angles[i]!, t1 = angles[(i + 1) % angles.length]! + (i + 1 === angles.length ? 2 * Math.PI : 0);
    const [ax, az] = ell(t0), [bx, bz] = ell(t1);
    if (b.part.shape === 'roundHole') {
      const [rx0, rz0] = rect(t0), [rx1, rz1] = rect(t1);
      // Vorderfläche (außen), Rückfläche, Laibung des Ausschnitts
      quad(P(ax, az, o1), P(rx0, rz0, o1), P(rx1, rz1, o1), P(bx, bz, o1));
      quad(P(ax, az, o0), P(bx, bz, o0), P(rx1, rz1, o0), P(rx0, rz0, o0));
      quad(P(ax, az, o0), P(ax, az, o1), P(bx, bz, o1), P(bx, bz, o0));
      continue;
    }
    const [ix0, iz0] = ell(t0, kIn), [ix1, iz1] = ell(t1, kIn);
    quad(P(ix0, iz0, o1), P(ax, az, o1), P(bx, bz, o1), P(ix1, iz1, o1));
    quad(P(ix0, iz0, o0), P(ix1, iz1, o0), P(bx, bz, o0), P(ax, az, o0));
    quad(P(ax, az, o0), P(bx, bz, o0), P(bx, bz, o1), P(ax, az, o1));
    if (kIn > 0) quad(P(ix0, iz0, o0), P(ix0, iz0, o1), P(ix1, iz1, o1), P(ix1, iz1, o0));
  }
}

/**
 * Bauteil mit Vieleck-Umriss in der Wandebene (Bogen, Bogenausschnitt, freier Umriss; Dok. 76 §17): Vorder- und Rückfläche aus
 * dem Umriss, dazu die Mantelflächen. Die Tiefe ist über die Höhe gleich (keine Schräge).
 */
function outlinePart(out: number[], a: PtM, u: PtM, n: PtM, zBase: number, b: PartBox) {
  const ring = partOutline(b);
  const o0 = Math.min(b.y0, b.y1), o1 = Math.max(b.y0, b.y1);
  if (!ring || o1 - o0 < 1e-4) return;
  const P = (x: number, z: number, o: number): V3 => v3(add(add(a, u, x), n, o), zBase + z);
  // beide Drehrichtungen wie bei den runden Formen: die Flächen sind von vorn und aus der Laibung sichtbar
  const tri = (p0: V3, p1: V3, p2: V3) => out.push(...p0, ...p1, ...p2, ...p0, ...p2, ...p1);
  for (const [p, q, r] of earclip(ring.map(([x, z]) => ({ x, y: z })))) {
    tri(P(p.x, p.y, o1), P(q.x, q.y, o1), P(r.x, r.y, o1));
    tri(P(p.x, p.y, o0), P(q.x, q.y, o0), P(r.x, r.y, o0));
  }
  for (let i = 0; i < ring.length; i++) {
    const [x0, z0] = ring[i]!, [x1, z1] = ring[(i + 1) % ring.length]!;
    tri(P(x0, z0, o0), P(x1, z1, o0), P(x1, z1, o1));
    tri(P(x0, z0, o0), P(x1, z1, o1), P(x0, z0, o1));
  }
}
/** Bauteil eines Symbols in sein Material legen: Quader, runde Form oder Vieleck-Umriss */
function emitPart(tri: number[], a: PtM, u: PtM, n: PtM, zBase: number, bx: PartBox) {
  if (isOutlineShape(bx.part.shape)) outlinePart(tri, a, u, n, zBase, bx);
  else if (bx.part.shape) roundPart(tri, a, u, n, zBase, bx);
  else fbox(tri, a, u, n, bx.x0, bx.x1, bx.y0, bx.y1, zBase + bx.z0, zBase + bx.z1, bx.yt0, bx.yt1);
}

/** Geländer längs a–b: Glas mit Handlauf, Stäbe mit Ober- und Untergurt oder geschlossene Brüstung im Wandmaterial */
/**
 * Erker (Dok. 94 F-Erker): verglaster Vorbau BAY_DEPTH vor der Wandschicht, je Geschoss Brüstung 0,5 m und Abdeckung 0,35 m in
 * einem von der Wand abgesetzten Material, dazwischen Glas vorn und an den Seiten mit Eckpfosten und Mittelpfosten. Übereinander
 * liegende Erker schließen aneinander an (Brüstung des oberen auf der Abdeckung des unteren) und lesen sich als durchgehender Vorbau.
 */
function bay(m: FacadeMeshes, fz: FacadeFreisitz, fl: FacadeFloor, T: number, d: ResolvedDesign, wall: string) {
  const L = len(sub(fz.b, fz.a));
  if (L < 0.8) return;
  const u = unit(sub(fz.b, fz.a));
  const F = T + fz.depth;
  const R = (s0: number, s1: number, t0: number, t1: number): PtM[] => [add(add(fz.a, u, s0), fz.n, t0), add(add(fz.a, u, s1), fz.n, t0), add(add(fz.a, u, s1), fz.n, t1), add(add(fz.a, u, s0), fz.n, t1)];
  const clad = d.corner ?? cornerMatFor(wall);
  const frame = d.frame ?? 'frame';
  const zb = fl.z + 0.5, zt = fl.z + fl.h - 0.35, P = 0.08;
  const bucketOf = (k: string) => (m[k] ??= []);
  prism(bucketOf(clad), R(0, L, T, F), fl.z, zb);
  prism(bucketOf(clad), R(0, L, T, F), zt, fl.z + fl.h);
  prism(bucketOf(frame), R(0, P, F - P, F), zb, zt);
  prism(bucketOf(frame), R(L - P, L, F - P, F), zb, zt);
  prism(bucketOf(frame), R(L / 2 - 0.03, L / 2 + 0.03, F - 0.06, F - 0.01), zb, zt);
  prism(bucketOf('glass'), R(P, L - P, F - 0.045, F - 0.025), zb, zt);
  prism(bucketOf('glass'), R(0.005, 0.025, T, F - P), zb, zt);
  prism(bucketOf('glass'), R(L - 0.025, L - 0.005, T, F - P), zb, zt);
}

/**
 * Wintergarten (Dok. 94 F-WG): Platte wie ein Balkon, davor und seitlich raumhohe Verglasung mit Pfosten im Abstand um 1,2 m,
 * Brüstung als Glas (die Absturzsicherung übernimmt die Verglasung), oben ein schmaler Rahmen unter der nächsten Platte.
 */
function winterGarden(m: FacadeMeshes, fz: FacadeFreisitz, fl: FacadeFloor, T: number, d: ResolvedDesign) {
  const L = len(sub(fz.b, fz.a));
  if (L < 1) return;
  const u = unit(sub(fz.b, fz.a));
  const F = T + fz.depth;
  const R = (s0: number, s1: number, t0: number, t1: number): PtM[] => [add(add(fz.a, u, s0), fz.n, t0), add(add(fz.a, u, s1), fz.n, t0), add(add(fz.a, u, s1), fz.n, t1), add(add(fz.a, u, s0), fz.n, t1)];
  const frame = d.frame ?? 'frame';
  const b = (k: string) => (m[k] ??= []);
  const z0 = fl.z + 0.02, z1 = fl.z + fl.h - 0.22, P = 0.06;
  prism(b('slab'), R(0, L, 0, F), fl.z - 0.2, fl.z + 0.02);
  prism(b('glass'), R(P, L - P, F - 0.03, F - 0.015), z0, z1);
  prism(b('glass'), R(0.005, 0.02, T, F - P), z0, z1);
  prism(b('glass'), R(L - 0.02, L - 0.005, T, F - P), z0, z1);
  const k = Math.max(1, Math.round(L / 1.2));
  for (let i = 0; i <= k; i++) {
    const s = Math.min(L - P, Math.max(0, (L * i) / k - P / 2));
    prism(b(frame), R(s, s + P, F - P, F), z0, z1);
  }
  prism(b(frame), R(0, L, F - P, F), z1, z1 + 0.06);
  prism(b(frame), R(0, L, F - P, F), z0, z0 + 0.06);
}

function railing(m: FacadeMeshes, a: PtM, b: PtM, inward: PtM, z: number, d: Pick<ResolvedDesign, 'railing' | 'wall'> = { railing: 'glass', wall: 'slab' }) {
  const L = len(sub(b, a));
  if (L < 0.1) return;
  const u = unit(sub(b, a));
  if (d.railing === 'solid') {
    fbox(bucket(m, d.wall), a, u, inward, 0, L, 0, 0.1, z, z + RAIL_H - 0.03);
    fbox(bucket(m, 'sill'), a, u, inward, -0.01, L + 0.01, -0.015, 0.115, z + RAIL_H - 0.03, z + RAIL_H);
    return;
  }
  fbox(bucket(m, 'rail'), a, u, inward, 0, L, 0.015, 0.065, z + RAIL_H - 0.04, z + RAIL_H);
  if (d.railing === 'bars') {
    const rail = bucket(m, 'rail');
    fbox(rail, a, u, inward, 0, L, 0.025, 0.055, z + 0.06, z + 0.09);
    const k = Math.min(400, Math.max(1, Math.round(L / 0.125)));
    for (let i = 0; i <= k; i++) {
      const s = Math.min(L - 0.016, Math.max(0, (i * L) / k - 0.008));
      fbox(rail, a, u, inward, s, s + 0.016, 0.032, 0.048, z + 0.09, z + RAIL_H - 0.04);
    }
    return;
  }
  fbox(bucket(m, 'railGlass'), a, u, inward, 0, L, 0.03, 0.045, z + 0.06, z + RAIL_H - 0.04);
}

/** Lage [von, bis] einer Öffnung längs der Kante a→b, null wenn nicht auf derselben Fassadenlinie */
function spanOn(o: { a: PtM; b: PtM }, a: PtM, b: PtM): [number, number] | null {
  const u = unit(sub(b, a));
  if (Math.abs(dot(unit(sub(o.b, o.a)), u)) < 0.99) return null;
  const nrm = { x: -u.y, y: u.x };
  if (Math.abs(dot(sub(mid(o.a, o.b), a), nrm)) > 0.3) return null;
  const s0 = dot(sub(o.a, a), u), s1 = dot(sub(o.b, a), u);
  return [Math.min(s0, s1), Math.max(s0, s1)];
}
const overlaps = (p: [number, number], q: [number, number], gap: number): boolean => p[1] + gap > q[0] && p[0] - gap < q[1];

/** Breite des Hauseingangs bzw. des Treppenhausfensters auf der Kernkante */
const coreOpening = (c: FacadeCoreFace, ground: boolean): [number, number] | null => {
  const L = len(sub(c.b, c.a));
  const w = ground ? Math.min(1.4, L - 0.4) : Math.min(1.2, L - 0.6);
  return w < 0.5 ? null : [L / 2 - w / 2, L / 2 + w / 2];
};

export interface FacadeFloor { z: number; h: number; commercial: boolean }

/** Geschosse eines Abschnitts wie die Engine (floorplan.ts: z0, Funktion; fehlt sie, ist das EG gewerblich) */
export function blockFloors(bl: Pick<Block, 'numberOfFloors' | 'firstFloorHeight' | 'floorHeight' | 'zOffset' | 'floorFunctionIds'>): FacadeFloor[] {
  const out: FacadeFloor[] = [];
  const zOff = bl.zOffset ?? 0;
  for (let f = 0; f < bl.numberOfFloors; f++) {
    const z = zOff + (f === 0 ? 0 : bl.firstFloorHeight + (f - 1) * bl.floorHeight);
    const h = f === 0 ? bl.firstFloorHeight : bl.floorHeight;
    const fn = bl.floorFunctionIds?.[f] ?? (f === 0 ? 'commercial' : 'apartments');
    out.push({ z, h, commercial: fn === 'commercial' });
  }
  return out;
}

// ---- Öffnungen je Geschoss ----

/** Öffnung eines Geschosses in der Wand: a = linke untere Ecke (von außen gesehen), u nach rechts, n nach außen */
export interface Placed {
  kind: OpeningKind | 'loggia';
  a: PtM;
  u: PtM;
  n: PtM;
  L: number;
  z0: number;
  z1: number;
  guard: boolean;
  sill: boolean;
  /** Raum hinter der Öffnung (FacadeOpening.room) */
  room?: string;
  /** Loggia einer Teil-Loggia: keine Brüstung in der Fassadenebene (FacadeFreisitz.open) */
  open?: boolean;
  /** schräge Loggia: Boden des Einschnitts (FacadeFreisitz.floor) */
  floor?: PtM[];
  /** Index in `layout.openings` (Fassadenregeln) */
  src?: number;
  /** geschlossene Paneele im Fensterband (FacadeOpening.panels) */
  panels?: [number, number][];
  /** Absturzsicherung als Kämpfer mit Festverglasung statt Geländer (Fensterformat, Dok. 94 §4) */
  transom?: boolean;
}

function place(kind: Placed['kind'], a: PtM, b: PtM, n: PtM, z0: number, z1: number, guard = false, sill = false): Placed | null {
  const L = len(sub(b, a));
  if (L < 0.2 || z1 - z0 < 0.2) return null;
  let u = unit(sub(b, a)), p = a;
  // von außen gesehen läuft u nach rechts
  if (u.x * n.y - u.y * n.x > 0) {
    u = { x: -u.x, y: -u.y };
    p = b;
  }
  return { kind, a: p, u, n, L, z0, z1, guard, sill };
}

/** Stützenraster des Gewerbe-EG (Dok. 96): Achsmaß und Feld, am Gebäude verankert wie die Engine-Teilung (AXIS_GRID_M) */
export const SHOP_AXIS_M = 7.5;
const SHOP_FIELD_M = SHOP_AXIS_M / 2;
/**
 * Schaufensterfelder einer Fassadenkante im Raster des Gebäudes (Dok. 96 Stufe 2): Grenzen auf den Feldlinien (Vielfache von
 * 3,75 m ab dem Gebäudeursprung, längs der Kante gemessen); auf den Achsen (7,50 m) ein Pfeiler vor der Stütze (je 0,30 m), auf
 * den Feldlinien dazwischen ein Pfosten (je 0,08 m). Felder unter 1,2 m an den Enden gehen im Nachbarfeld auf.
 */
export function shopBays(a: PtM, u: PtM, L: number): { s0: number; s1: number }[] {
  const off = dot(a, u);
  const mod = (x: number, m: number) => ((x % m) + m) % m;
  const lines: number[] = [];
  for (let s = mod(-off, SHOP_FIELD_M); s < L - 1e-6; s += SHOP_FIELD_M) if (s > 1e-6) lines.push(s);
  let cuts = [0, ...lines, L];
  // zu kleine Endfelder zusammenlegen
  if (cuts.length > 2 && cuts[1]! - cuts[0]! < 1.2) cuts.splice(1, 1);
  if (cuts.length > 2 && cuts[cuts.length - 1]! - cuts[cuts.length - 2]! < 1.2) cuts.splice(cuts.length - 2, 1);
  const isAxis = (s: number) => { const m = mod(s + off, SHOP_AXIS_M); return Math.min(m, SHOP_AXIS_M - m) < 0.05; };
  const half = (s: number, end: boolean) => (end ? 0.3 : isAxis(s) ? 0.3 : 0.08);
  const out: { s0: number; s1: number }[] = [];
  for (let i = 0; i + 1 < cuts.length; i++) {
    const c0 = cuts[i]!, c1 = cuts[i + 1]!;
    out.push({ s0: c0 + half(c0, i === 0), s1: c1 - half(c1, i + 1 === cuts.length - 1) });
  }
  return out;
}

/** Öffnungen eines Geschosses: Grundriss (Wohnen), Schaufenster (Gewerbe), Hauseingang und Treppenhausfenster, Loggien */
function floorOpenings(layout: FacadeLayout, fl: FacadeFloor, ground: boolean, pre: { guarded: boolean[]; fronted: boolean[]; coreFree: boolean[]; blockedOnGround: boolean[] }, frontAt?: FacadeContext['frontAt'], formatOf: WindowFormat | ((o: FacadeOpening) => WindowFormat) = 'plan', baseLarge = false): Placed[] {
  const out: (Placed | null)[] = [];
  const top = fl.z + fl.h - 0.12;
  if (fl.commercial) {
    for (const e of layout.facadeEdges) {
      const L = len(sub(e.b, e.a));
      const u = unit(sub(e.b, e.a));
      const bays = shopBays(e.a, u, L);
      const busy = (ground ? layout.cores : [])
        .filter((c) => Math.abs(dot(unit(sub(c.b, c.a)), u)) > 0.99 && segDist(mid(c.a, c.b), e.a, e.b) < 0.3)
        .map((c) => {
          const s0 = dot(sub(c.a, e.a), u), s1 = dot(sub(c.b, e.a), u);
          return [Math.min(s0, s1) - 0.3, Math.max(s0, s1) + 0.3] as const;
        });
      // Erdgeschoss nach Nutzung (Dok. 76 §21): Schaufenster zur Straße; zum Hof Fenster, wenn die Lage bekannt ist
      const court = frontAt?.(mid(e.a, e.b), e.n) === 'court';
      for (const bay of bays) {
        const s0 = bay.s0, s1 = bay.s1;
        if (s1 - s0 < 0.8 || busy.some(([b0, b1]) => s1 > b0 && s0 < b1)) continue;
        if (court) {
          const c = (s0 + s1) / 2, w = Math.min(1.51, s1 - s0);
          out.push(place('window', add(e.a, u, c - w / 2), add(e.a, u, c + w / 2), e.n, fl.z + 0.9, Math.min(top, fl.z + 0.9 + 1.5), false, true));
          continue;
        }
        out.push(place('shop', add(e.a, u, s0), add(e.a, u, s1), e.n, fl.z + 0.25, Math.min(top, fl.z + 0.25 + Math.max(1.8, fl.h - 1.0)), false, true));
      }
    }
  } else {
    layout.openings.forEach((o, k) => {
      if (ground && pre.blockedOnGround[k]) return;
      const z0 = fl.z + Math.max(0, o.sill);
      const z1 = Math.min(top, z0 + Math.max(0.3, o.height));
      // Fensterformat (Dok. 94 §4): neue Brüstung, Sturz bleibt („ein Horizont“). Ob eine Absturzsicherung nötig ist und wie hoch,
      // entscheidet composeFacade aus der Absturzhöhe und dem Landesrecht.
      let pl: Placed | null;
      const format = typeof formatOf === 'function' ? formatOf(o) : formatOf;
      if (ground && baseLarge && takesFormat(o)) {
        // Sockelzone (Dok. 94 P6): Erdgeschoss großzügig verglast, Brüstung 0,3 m, Sturz knapp unter der Decke
        pl = place('window', o.a, o.b, o.n, fl.z + 0.3, Math.max(z1, fl.z + fl.h - 0.3), pre.guarded[k]!, true);
      } else if (format !== 'plan' && takesFormat(o)) {
        const floor = format === 'floor' || format === 'floorTransom';
        const nz0 = floor ? fl.z : fl.z + LOW_SILL;
        pl = place(floor ? 'french' : 'window', o.a, o.b, o.n, nz0, Math.max(z1, nz0 + 0.6), !pre.fronted[k], !floor);
        if (pl) pl.transom = formatTransom(format);
      } else {
        pl = place(o.kind, o.a, o.b, o.n, z0, z1, pre.guarded[k]!, o.sill > 0.05);
        if (pl && format === 'floorTransom' && o.kind === 'french') pl.transom = true;
      }
      if (pl && o.room) pl.room = o.room;
      if (pl && o.panels) pl.panels = o.panels;
      if (pl) pl.src = k;
      out.push(pl);
    });
    for (const f of layout.freisitze) {
      if (f.kind !== 'loggia') continue;
      const pl = place('loggia', f.a, f.b, f.n, fl.z + (ground ? 0 : 0.02), fl.z + fl.h - 0.28);
      if (pl && f.open) pl.open = true;
      if (pl && f.floor) pl.floor = f.floor;
      out.push(pl);
    }
    for (const g of layout.galleries) {
      if (!g.inside) continue;
      for (const [a, b] of g.rails) {
        const n = outwardNormal(a, b, layout.outline);
        if (!n || ringDist(mid(a, b), layout.outline) > 0.3) continue;
        out.push(place('loggia', a, b, n, fl.z + (ground ? 0 : 0.02), fl.z + fl.h - 0.28));
      }
    }
  }
  layout.cores.forEach((c, k) => {
    if (!ground && !pre.coreFree[k]) return;
    const L = len(sub(c.b, c.a));
    const u = unit(sub(c.b, c.a));
    const mm = L / 2;
    if (ground) {
      const w = Math.min(1.4, L - 0.4);
      if (w < 0.5) return;
      const h = Math.min(2.5, fl.h - 0.5);
      out.push(place('entrance', add(c.a, u, mm - w / 2), add(c.a, u, mm + w / 2), c.n, fl.z, fl.z + h));
      // Seitenteil aus Glas
      if (L > 2.6) out.push(place('stair', add(c.a, u, mm + w / 2 + 0.12), add(c.a, u, Math.min(L - 0.3, mm + w / 2 + 0.7)), c.n, fl.z + 0.1, fl.z + h, false, false));
      return;
    }
    const w = Math.min(1.2, L - 0.6);
    if (w < 0.5) return;
    out.push(place('stair', add(c.a, u, mm - w / 2), add(c.a, u, mm + w / 2), c.n, fl.z + 1.0, fl.z + 1.0 + Math.min(1.5, fl.h - 1.3), false, true));
  });
  return out.filter((p): p is Placed => !!p);
}

/**
 * Fassade ordnen (Dok. 94 §7 Schritt 3), nur in der Ansicht, der Grundriss bleibt: je Fassadenlinie (gleiche Richtung und Flucht)
 * rücken die Fenster der Aufenthaltsräume auf die nächste Feldmitte (höchstens 0,5 m weit) und bekommen die nächstgrößere Breite der
 * Formatfamilie – nie schmaler als im Grundriss. Jede Änderung hält Abstand zu Innenwänden (`stops`), zu den übrigen Öffnungen
 * (0,4 m) und zu den Enden der Linie (0,5 m); passt sie nicht, bleibt das Fenster, wie es war. Das Feldraster liegt symmetrisch auf
 * der Linie, wie im Grundrissgenerator (fieldCentres).
 */
export function composeOpenings(layout: FacadeLayout, widths: readonly number[], field: number): FacadeLayout {
  if (!layout.stops) return layout;
  const stops = layout.stops;
  const fam = [...widths].sort((x, y) => x - y);
  const keyOf = (n: PtM, p: PtM) => {
    const nl = unit(n);
    const ang = ((Math.round((Math.atan2(nl.y, nl.x) * 180) / Math.PI / 2) * 2) % 360 + 360) % 360;
    return `${ang}@${Math.round(dot(p, nl) / 0.5)}`;
  };
  const lines = new Map<string, number[]>();
  layout.openings.forEach((o, k) => {
    const key = keyOf(o.n, mid(o.a, o.b));
    (lines.get(key) ?? lines.set(key, []).get(key)!).push(k);
  });
  const out = layout.openings.slice();
  for (const idx of lines.values()) {
    const o0 = layout.openings[idx[0]!]!;
    const n = unit(o0.n);
    const u = { x: n.y, y: -n.x };
    const off = dot(mid(o0.a, o0.b), n);
    // Ausdehnung der Linie: Fassadenkanten derselben Richtung und Flucht
    const edges = layout.facadeEdges.filter((e) => Math.abs(dot(unit(e.n), n)) > 0.99 && dot(unit(e.n), n) > 0 && Math.abs(dot(mid(e.a, e.b), n) - off) < 0.8);
    if (!edges.length) continue;
    const ss = edges.flatMap((e) => [dot(e.a, u), dot(e.b, u)]);
    const lo = Math.min(...ss), hi = Math.max(...ss);
    const nf = Math.floor((hi - lo) / field + 1e-6);
    const centres = nf >= 1 ? Array.from({ length: nf }, (_, i) => lo + ((hi - lo) - nf * field) / 2 + (i + 0.5) * field) : [];
    const wallStops = stops.filter((st) => Math.abs(dot(st.p, n) - off) < 0.8).map((st) => ({ s: dot(st.p, u), half: st.half }));
    const span = (k: number) => {
      const o = out[k]!;
      const s0 = dot(o.a, u), s1 = dot(o.b, u);
      return [Math.min(s0, s1), Math.max(s0, s1)] as const;
    };
    const order = [...idx].sort((x, y) => span(x)[0] - span(y)[0]);
    for (const k of order) {
      const o = out[k]!;
      if (!takesFormat(o)) continue;
      const [s0, s1] = span(k);
      const c = (s0 + s1) / 2, w = s1 - s0;
      const wFam = fam.find((f) => f >= w - 0.02);
      const cField = centres.length ? centres.reduce((m, x) => (Math.abs(x - c) < Math.abs(m - c) ? x : m), centres[0]!) : c;
      const ok = (cc: number, ww: number) => {
        const a = cc - ww / 2, b = cc + ww / 2;
        if (a < lo + 0.5 || b > hi - 0.5) return false;
        // die Innenwände, zwischen denen das Fenster liegt, bleiben seine Grenzen
        for (const st of wallStops) {
          const inOld = st.s > s0 - 1e-3 && st.s < s1 + 1e-3;
          if (inOld) return false;
          const side = st.s < c ? -1 : 1;
          if (side < 0 && st.s + st.half + 0.12 > a) return false;
          if (side > 0 && st.s - st.half - 0.12 < b) return false;
        }
        for (const j of idx) {
          if (j === k) continue;
          const [t0, t1] = span(j);
          if (t1 + 0.4 > a && t0 - 0.4 < b) return false;
        }
        return true;
      };
      const tries: [number, number][] = [];
      if (wFam !== undefined) tries.push([cField, wFam], [c, wFam]);
      tries.push([cField, w]);
      const hit = tries.find(([cc, ww]) => Math.abs(cc - c) <= 0.5 + 1e-6 && (Math.abs(cc - c) > 1e-3 || Math.abs(ww - w) > 1e-3) && ok(cc, ww));
      if (!hit) continue;
      const [cc, ww] = hit;
      const base = add(o.a, u, -dot(o.a, u));
      // Punkte auf der Linie aus Lage s: Grundpunkt (s = 0) plus s · u; a vor b wie im Original
      const pa = add(base, u, cc - ww / 2), pb = add(base, u, cc + ww / 2);
      out[k] = dot(o.a, u) <= dot(o.b, u) ? { ...o, a: pa, b: pb } : { ...o, a: pb, b: pa };
    }
  }
  return { ...layout, openings: out };
}

/**
 * Fensterbänder (Dok. 94 F-Band): je Fassadenlinie benachbarte Fenster mit üblicher Brüstung, gleicher Brüstungs- und Sturzhöhe
 * (±5 cm) und höchstens 2,6 m Abstand zu einem Band verbinden, höchstens 9 m lang. Das Band läuft über Innenwände hinweg (dort
 * steht ein Pfosten); Fenstertüren, Türen und Laubengangfenster unterbrechen es.
 */
export function ribbonOpenings(layout: FacadeLayout, use: (o: FacadeOpening) => boolean = () => true): FacadeLayout {
  // 2,6 m: Fenster im Feld 3,75 m (1,51 m breit) liegen gut 2,2 m auseinander
  const MAX = 9, GAP = 2.6;
  const ok = (o: FacadeOpening) => o.kind === 'window' && !o.gallery && o.sill >= 0.6 && o.sill <= 1.05 && use(o);
  const keyOf = (o: FacadeOpening) => {
    const nl = unit(o.n);
    const ang = ((Math.round((Math.atan2(nl.y, nl.x) * 180) / Math.PI / 2) * 2) % 360 + 360) % 360;
    return `${ang}@${Math.round(dot(mid(o.a, o.b), nl) / 0.5)}`;
  };
  const lines = new Map<string, number[]>();
  layout.openings.forEach((o, k) => {
    const key = keyOf(o);
    (lines.get(key) ?? lines.set(key, []).get(key)!).push(k);
  });
  const drop = new Set<number>();
  const out = layout.openings.slice();
  for (const idx of lines.values()) {
    const o0 = layout.openings[idx[0]!]!;
    const n = unit(o0.n);
    const u = { x: n.y, y: -n.x };
    const span = (k: number) => {
      const o = layout.openings[k]!;
      const s0 = dot(o.a, u), s1 = dot(o.b, u);
      return [Math.min(s0, s1), Math.max(s0, s1)] as const;
    };
    const sorted = [...idx].sort((x, y) => span(x)[0] - span(y)[0]);
    let run: number[] = [];
    const flush = () => {
      if (run.length >= 2) {
        const first = layout.openings[run[0]!]!;
        const [s0] = span(run[0]!), [, s1] = span(run[run.length - 1]!);
        const base = add(first.a, u, -dot(first.a, u));
        const pa = add(base, u, s0), pb = add(base, u, s1);
        // Paneele: die Lücken zwischen den früheren Fenstern (von außen gesehen links → rechts wie die Symbole)
        const L = s1 - s0, along = dot(first.a, u) <= dot(first.b, u);
        const gaps: [number, number][] = [];
        for (let q = 0; q + 1 < run.length; q++) gaps.push([span(run[q]!)[1] - s0, span(run[q + 1]!)[0] - s0]);
        const panels = gaps.filter(([g0, g1]) => g1 - g0 > 0.25).map(([g0, g1]): [number, number] => (along ? [g0, g1] : [L - g1, L - g0]));
        out[run[0]!] = { ...first, ...(along ? { a: pa, b: pb } : { a: pb, b: pa }), ribbon: true, ...(panels.length ? { panels } : {}) };
        for (const k of run.slice(1)) drop.add(k);
      }
      run = [];
    };
    for (const k of sorted) {
      const o = layout.openings[k]!;
      if (!ok(o)) {
        flush();
        continue;
      }
      if (run.length) {
        const p = layout.openings[run[run.length - 1]!]!;
        const gap = span(k)[0] - span(run[run.length - 1]!)[1];
        const same = Math.abs(p.sill - o.sill) <= 0.05 && Math.abs(p.sill + p.height - (o.sill + o.height)) <= 0.05;
        if (!same || gap > GAP || gap < 0 || span(k)[1] - span(run[0]!)[0] > MAX) flush();
      }
      run.push(k);
    }
    flush();
  }
  // verbundene Fenster fallen weg; alles, was an den Indizes hängt (prepare, Regelachsen), wird aus dem neuen Layout berechnet
  return { ...layout, openings: out.filter((_, k) => !drop.has(k)) };
}

/** Linien und Grenzen einer Fassade: je Öffnung Richtung u, Lage s0/s1, Linienenden und Anschlüsse der Innenwände */
function lineInfo(layout: FacadeLayout) {
  const keyOf = (o: { n: PtM; a: PtM; b: PtM }) => {
    const nl = unit(o.n);
    const ang = ((Math.round((Math.atan2(nl.y, nl.x) * 180) / Math.PI / 2) * 2) % 360 + 360) % 360;
    return `${ang}@${Math.round(dot(mid(o.a, o.b), nl) / 0.5)}`;
  };
  const lines = new Map<string, number[]>();
  layout.openings.forEach((o, k) => {
    const key = keyOf(o);
    (lines.get(key) ?? lines.set(key, []).get(key)!).push(k);
  });
  return [...lines.values()].map((idx) => {
    const o0 = layout.openings[idx[0]!]!;
    const n = unit(o0.n);
    const u = { x: n.y, y: -n.x };
    const off = dot(mid(o0.a, o0.b), n);
    const edges = layout.facadeEdges.filter((e) => dot(unit(e.n), n) > 0.99 && Math.abs(dot(mid(e.a, e.b), n) - off) < 0.8);
    const ss = edges.flatMap((e) => [dot(e.a, u), dot(e.b, u)]);
    const span = (o: FacadeOpening) => {
      const s0 = dot(o.a, u), s1 = dot(o.b, u);
      return [Math.min(s0, s1), Math.max(s0, s1)] as const;
    };
    const stops = (layout.stops ?? []).filter((st) => Math.abs(dot(st.p, n) - off) < 0.8).map((st) => ({ s: dot(st.p, u), half: st.half }));
    // Ecke am Linienende: eine Fassadenkante quer dazu, die dort anschließt
    const cornerAt = (s: number) => layout.facadeEdges.some((e) => Math.abs(dot(unit(e.n), n)) < 0.3 && [e.a, e.b].some((p) => Math.abs(dot(p, u) - s) < 0.6 && Math.abs(dot(p, n) - off) < 0.8));
    return { idx, n, u, off, lo: ss.length ? Math.min(...ss) : -Infinity, hi: ss.length ? Math.max(...ss) : Infinity, span, stops, cornerAt };
  });
}

/** Öffnung auf der Linie neu legen (Lage s0 … s1), Richtung a → b wie im Original */
function respan(o: FacadeOpening, u: PtM, s0: number, s1: number): FacadeOpening {
  const base = add(o.a, u, -dot(o.a, u));
  const pa = add(base, u, s0), pb = add(base, u, s1);
  return dot(o.a, u) <= dot(o.b, u) ? { ...o, a: pa, b: pb } : { ...o, a: pb, b: pa };
}

/** frei für die Öffnung k im Bereich a … b: keine Innenwand dazwischen (gegenüber der alten Lage), Abstand zu den übrigen Öffnungen */
function freeFor(layout: FacadeLayout, li: ReturnType<typeof lineInfo>[number], k: number, a: number, b: number, others: readonly FacadeOpening[], edge = 0.5): boolean {
  const [s0, s1] = li.span(layout.openings[k]!);
  if (a < li.lo + edge - 1e-6 || b > li.hi - edge + 1e-6) return false;
  for (const st of li.stops) {
    if (st.s > s0 - 1e-3 && st.s < s1 + 1e-3) return false;
    const c = (s0 + s1) / 2;
    if (st.s < c && st.s + st.half + 0.12 > a) return false;
    if (st.s > c && st.s - st.half - 0.12 < b) return false;
  }
  for (const j of li.idx) {
    if (j === k) continue;
    const [t0, t1] = li.span(others[j]!);
    if (t1 + 0.4 > a && t0 - 0.4 < b) return false;
  }
  return true;
}

/**
 * Versatz je Geschoss (Krøyers Plads, Dok. 94 §6 „Hochformat im Versatz“): die Fenster der Aufenthaltsräume rücken um `shift`
 * seitlich, wo Innenwände, Nachbaröffnungen und Linienenden es zulassen; sonst bleiben sie. Indizes bleiben (gleiche Zahl).
 */
export function staggerOpenings(layout: FacadeLayout, shift: number, use: (o: FacadeOpening) => boolean = () => true): FacadeLayout {
  if (!layout.stops || !shift) return layout;
  const out = layout.openings.slice();
  for (const li of lineInfo(layout)) {
    for (const k of li.idx) {
      const o = layout.openings[k]!;
      if (!takesFormat(o) || !use(o)) continue;
      const [s0, s1] = li.span(o);
      if (freeFor(layout, li, k, s0 + shift, s1 + shift, out)) out[k] = respan(o, li.u, s0 + shift, s1 + shift);
    }
  }
  return { ...layout, openings: out };
}

/**
 * Eckfenster (F-Eck): liegt ein Fenster eines Aufenthaltsraums höchstens 1,6 m vor einer freien Gebäudeecke, wächst es bis an die
 * Ecke (ohne Innenwand dazwischen). Treffen sich an der Ecke zwei solche Fenster, liest sich das als Fenster um die Ecke.
 */
export function cornerOpenings(layout: FacadeLayout, use: (o: FacadeOpening) => boolean = () => true): FacadeLayout {
  if (!layout.stops) return layout;
  const out = layout.openings.slice();
  for (const li of lineInfo(layout)) {
    if (!Number.isFinite(li.lo)) continue;
    for (const k of li.idx) {
      const o = layout.openings[k]!;
      if (!takesFormat(o) || !use(o)) continue;
      const [s0, s1] = li.span(o);
      if (s0 - li.lo < 1.6 && li.cornerAt(li.lo) && freeFor(layout, li, k, li.lo, s1, out, 0)) out[k] = respan(o, li.u, li.lo, s1);
      else if (li.hi - s1 < 1.6 && li.cornerAt(li.hi) && freeFor(layout, li, k, s0, li.hi, out, 0)) out[k] = respan(o, li.u, s0, li.hi);
    }
  }
  return { ...layout, openings: out };
}

/** Vorab je Abschnitt: Absturzsicherungen, Kollisionen von Kern und Grundriss */
function prepare(layout: FacadeLayout) {
  // bodentiefe Fenster mit Balkon davor brauchen keine eigene Absturzsicherung
  const onBalcony = (o: FacadeOpening) =>
    layout.freisitze.some((f) => {
      const u = unit(sub(f.b, f.a));
      if (Math.abs(dot(unit(sub(o.b, o.a)), u)) < 0.99) return false;
      const c = mid(o.a, o.b);
      const s = dot(sub(c, f.a), u);
      const off = f.kind === 'balcony' ? Math.abs(dot(sub(c, f.a), f.n)) : Math.abs(dot(sub(c, add(f.a, f.n, -f.depth)), f.n));
      return s > -0.1 && s < len(sub(f.b, f.a)) + 0.1 && off < 0.4;
    });
  const fronted = layout.openings.map((o) => onBalcony(o));
  const guarded = layout.openings.map((o, k) => o.kind === 'french' && !fronted[k]);
  // Kern und Grundriss teilen sich eine Fassadenlinie: im EG weichen Wohnungsöffnungen dem Hauseingang, in den OG entfällt das
  // Treppenhausfenster, wenn dort schon eine Öffnung des Grundrisses liegt (keine überlappenden Rahmen)
  const clash = (c: FacadeCoreFace, o: FacadeOpening, ground: boolean): boolean => {
    const span = spanOn(o, c.a, c.b), own = coreOpening(c, ground);
    return !!span && !!own && overlaps(span, own, 0.25);
  };
  const coreFree = layout.cores.map((c) => !layout.openings.some((o) => clash(c, o, false)));
  const blockedOnGround = layout.openings.map((o) => layout.cores.some((c) => clash(c, o, true)));
  return { guarded, fronted, coreFree, blockedOnGround };
}

// ---- Fassadenregeln (facadeRules.ts, Dok. 85 §3) ----

/** Öffnungsarten, auf die Regeln wirken (Wohnen); Schaufenster, Eingänge, Treppenhaus- und Wohnungstüren bleiben */
const RULE_KINDS: ReadonlySet<string> = new Set(['window', 'french', 'glassDoor']);
/** Tiefe eines Balkons aus einer Regel (m) */
export const RULE_BALCONY_DEPTH = 1.5;
/** Auskragung eines Erkers (m): kleine Vorbauten bis etwa 1,5 m dürfen vor die Baugrenze; 0,6 m liest sich als Erker, nicht als Anbau */
export const BAY_DEPTH = 0.6;
/** Patchwork: zwei weitere Töne je Wandmaterial (dieselbe Materialfamilie) */
const PATCH_TONES: Readonly<Record<string, readonly string[]>> = {
  brick_red: ['brick_dark', 'brick_light'], brick_light: ['brick_red', 'brick_dark'], brick_dark: ['brick_red', 'brick_light'],
  plaster_white: ['plaster_warm', 'plaster_sage'], plaster_warm: ['plaster_white', 'plaster_sage'], plaster_sage: ['plaster_white', 'plaster_warm'],
  timber: ['timber_grey', 'timber_grey'], timber_grey: ['timber', 'timber'], concrete: ['stone', 'metal_light'], stone: ['concrete', 'plaster_warm'],
  metal_light: ['metal_dark', 'concrete'], metal_dark: ['metal_light', 'brick_dark'],
};
/** Tiefe der Wintergartenschicht (m): nutzbarer Freiraum, wie ein Balkon */
export const WINTER_GARDEN_DEPTH = 1.6;

/** Balkone des Grundrisses vor einer Öffnung (gleiche Richtung, Spanne überlappt, Rückkante an der Wand) */
function balconiesAt(layout: FacadeLayout, o: { a: PtM; b: PtM; n: PtM }): number[] {
  const out: number[] = [];
  const c = mid(o.a, o.b);
  layout.freisitze.forEach((f, k) => {
    if (f.kind !== 'balcony' || dot(f.n, o.n) < 0.99) return;
    const u = unit(sub(f.b, f.a));
    const s = dot(sub(c, f.a), u);
    if (s > -0.1 && s < len(sub(f.b, f.a)) + 0.1 && Math.abs(dot(sub(c, f.a), f.n)) < 0.4) out.push(k);
  });
  return out;
}

/**
 * Regeln auf die Öffnungen eines Geschosses anwenden: `none` lässt die Öffnung (und einen Balkon davor) weg, `window` macht ein
 * Fenster mit Brüstung daraus (ohne Balkon), `french` eine bodentiefe Fenstertür, `balcony` eine Fenstertür mit Balkon davor (der
 * Balkon des Grundrisses bleibt, sonst ein neuer, so breit wie die Achse erlaubt), `loggia` einen Einschnitt über die Achse.
 * Ergebnis: Öffnungen und Balkone dieses Geschosses.
 */
export function applyFacadeRules(
  placed: readonly Placed[],
  layout: FacadeLayout,
  axes: readonly { line: string; axis: number; axes: number; gap: number }[],
  rules: readonly FacadeRule[] | ((p: Placed) => readonly FacadeRule[]),
  row: number,
  rows: number,
  fl: FacadeFloor,
  ground: boolean
): { placed: Placed[]; freisitze: FacadeFreisitz[] } {
  const out: Placed[] = [];
  const drop = new Set<number>();
  const extra: FacadeFreisitz[] = [];
  const top = fl.z + fl.h - 0.12;
  for (const p of placed) {
    const k = p.src;
    const ax = k === undefined ? undefined : axes[k];
    const rs = typeof rules === 'function' ? rules(p) : rules;
    const act: RuleAction | null = ax && RULE_KINDS.has(p.kind) ? ruleActionAt(rs, { axis: ax.axis, axes: ax.axes, row, rows, line: ax.line }) : null;
    if (!act || k === undefined || !ax) {
      out.push(p);
      continue;
    }
    const o = layout.openings[k]!;
    const front = balconiesAt(layout, o);
    const c = add(p.a, p.u, p.L / 2);
    const span = (w: number): [PtM, PtM] => [add(c, p.u, -w / 2), add(c, p.u, w / 2)];
    switch (act) {
      case 'none':
        front.forEach((i) => drop.add(i));
        break;
      case 'window': {
        front.forEach((i) => drop.add(i));
        const z0 = fl.z + 0.9;
        out.push({ ...p, kind: 'window', z0, z1: Math.max(z0 + 0.6, Math.min(top, p.z1)), sill: true, guard: false });
        break;
      }
      case 'french':
        out.push({ ...p, kind: 'french', z0: fl.z, z1: Math.max(p.z1, Math.min(top, fl.z + 2.25)), sill: false, guard: !ground && !front.length });
        break;
      case 'balcony': {
        out.push({ ...p, kind: 'french', z0: fl.z, z1: Math.max(p.z1, Math.min(top, fl.z + 2.25)), sill: false, guard: false });
        if (!front.length) {
          const w = Math.max(p.L, Math.min(Math.max(p.L + 1.0, 2.2), Math.min(3.2, ax.gap - 0.3)));
          const [a, b] = span(w);
          extra.push({ kind: 'balcony', a, b, n: p.n, depth: RULE_BALCONY_DEPTH });
        }
        break;
      }
      case 'winterGarden': {
        // Wintergarten (Lacaton & Vassal): verglaster Freiraum vor der Wand, dahinter raumhoch; nicht im EG
        if (ground) {
          out.push(p);
          break;
        }
        front.forEach((i) => drop.add(i));
        const w = Math.max(p.L, Math.min(Math.max(p.L + 1.4, 2.6), Math.min(4.0, ax.gap - 0.2)));
        const [a, b] = span(w);
        extra.push({ kind: 'winterGarden', a, b, n: p.n, depth: WINTER_GARDEN_DEPTH });
        out.push({ ...p, kind: 'french', z0: fl.z, z1: Math.max(p.z1, Math.min(top, fl.z + 2.25)), sill: false, guard: false });
        break;
      }
      case 'bay': {
        // Erker: nicht im EG (Gehweg, Eingänge); Öffnung dahinter raumhoch, davor der verglaste Vorbau
        if (ground) {
          out.push(p);
          break;
        }
        front.forEach((i) => drop.add(i));
        const w = Math.max(Math.min(p.L + 0.8, 3.2), Math.min(Math.max(p.L + 0.8, 1.8), ax.gap - 0.6));
        if (w < p.L + 0.3) {
          out.push(p);
          break;
        }
        const [a, b] = span(w);
        extra.push({ kind: 'bay', a, b, n: p.n, depth: BAY_DEPTH });
        const wi = w - 0.3;
        const [ia] = span(wi);
        out.push({ ...p, kind: 'french', a: ia, L: wi, z0: fl.z, z1: Math.max(p.z1, fl.z + fl.h - 0.4), sill: false, guard: false });
        break;
      }
      case 'loggia': {
        front.forEach((i) => drop.add(i));
        const w = Math.max(p.L, Math.min(2.4, ax.gap - 0.4));
        const [a] = span(w);
        out.push({ ...p, kind: 'loggia', a, L: w, z0: fl.z + (ground ? 0 : 0.02), z1: fl.z + fl.h - 0.28, guard: false, sill: false });
        break;
      }
    }
  }
  return { placed: out, freisitze: [...layout.freisitze.filter((_, i) => !drop.has(i)), ...extra] };
}

// ---- Dachgeschoss: Gauben und Dachflächenfenster (attic.ts) ----

/** Höhe der Dachfläche über der Traufe an der Grundrissstelle p (höchstes nach oben gewandtes Dreieck); null = außerhalb */
function roofZ(tris: readonly number[], p: PtM): number | null {
  let best: number | null = null;
  for (let i = 0; i + 8 < tris.length; i += 9) {
    const ax = tris[i]!, ay = tris[i + 1]!, bx = tris[i + 3]!, by = tris[i + 4]!, cx = tris[i + 6]!, cy = tris[i + 7]!;
    const d = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    if (d <= 1e-9) continue;
    const l1 = ((bx - p.x) * (cy - p.y) - (by - p.y) * (cx - p.x)) / d;
    const l2 = ((cx - p.x) * (ay - p.y) - (cy - p.y) * (ax - p.x)) / d;
    const l3 = 1 - l1 - l2;
    if (l1 < -1e-7 || l2 < -1e-7 || l3 < -1e-7) continue;
    const z = l1 * tris[i + 2]! + l2 * tris[i + 5]! + l3 * tris[i + 8]!;
    if (best === null || z > best) best = z;
  }
  return best;
}

/** Gaube: Oberkante über der Traufe (m), Fenster von Brüstung bis Sturz über dem Dachgeschossboden */
const DORMER_TOP = 2.5, DORMER_HEAD = 2.2, DORMER_SILL = 0.9;

/**
 * Gauben bzw. Dachflächenfenster auf den geneigten Dachflächen über einer Fläche des Volumens (Traufseite: Dach steigt von der
 * Wand nach innen an). Je Achse `s` (Mitte längs der Fläche, Breite `w` des Fensters darunter): Gaube = Kasten mit Flachdach,
 * der aus der Dachfläche wächst, vorne Fenster; Dachflächenfenster = Rahmen und Glas bündig auf der Dachfläche. Achsen, an denen
 * das Dach zu flach oder zu niedrig ist oder die Dachfläche wechselt (Walm, Kehle), bleiben frei. Gibt die Zahl der Fenster zurück.
 */
export function atticWindows(m: FacadeMeshes, f: VolFace, top: number, tris: readonly number[], win: 'dormer' | 'skylight', axes: readonly { s: number; w: number }[], wallMat: string, frameMat = 'frame'): number {
  const inward = { x: -f.n.x, y: -f.n.y };
  const at = (s: number, d: number): PtM => add(add(f.a, f.u, s), inward, d);
  const z = (s: number, d: number) => roofZ(tris, at(s, d));
  /** kleinstes d (Schritt 5 cm, bis 12 m), ab dem die Dachfläche an der Stelle s mindestens h hoch liegt */
  const reach = (s: number, h: number, from = 0.05): number | null => {
    for (let d = from; d <= 12; d += 0.05) {
      const v = z(s, d);
      if (v === null) return null;
      if (v >= h) return d;
    }
    return null;
  };
  let count = 0;
  let last = -Infinity;
  for (const ax of [...axes].sort((p, q) => p.s - q.s)) {
    // Traufseite an dieser Achse: an der Wand niedrig, nach innen steigend
    const ze = z(ax.s, 0.15), zi = z(ax.s, 2.0);
    if (ze === null || zi === null || ze > 0.5 || zi - ze < 0.8) continue;
    if (win === 'dormer') {
      const W = Math.min(2.0, Math.max(1.1, ax.w + 0.4));
      if (ax.s - W / 2 < 0.3 || ax.s + W / 2 > f.L - 0.3 || ax.s - W / 2 < last + 0.5) continue;
      const d0 = reach(ax.s, 0.35, 0.5);
      const d1 = d0 === null ? null : reach(ax.s, DORMER_TOP + 0.05, d0);
      if (d0 === null || d1 === null || d1 - d0 > 8) continue;
      const zf = z(ax.s, d0)!;
      // beide Seiten der Gaube auf derselben Dachfläche (kein Walm, keine Kehle in der Nähe)
      const ok = [-W / 2 - 0.2, W / 2 + 0.2].every((ds) => {
        const a = z(ax.s + ds, d0), b = z(ax.s + ds, d1);
        return a !== null && b !== null && Math.abs(a - zf) < 0.15 && b >= DORMER_TOP - 0.1;
      });
      if (!ok) continue;
      const s0 = ax.s - W / 2, s1 = ax.s + W / 2;
      const zb = top + zf - 0.1, zt = top + DORMER_TOP;
      // Körper (Außenwand der Gaube), unten in der Dachfläche verborgen; Abdeckung mit Überstand
      fbox(bucket(m, wallMat), f.a, f.u, f.n, s0, s1, -d1, -d0, zb, zt);
      fbox(bucket(m, 'metal_dark'), f.a, f.u, f.n, s0 - 0.12, s1 + 0.12, -d1, -d0 + 0.15, zt, zt + 0.12);
      // Fenster: Rahmen und Glas vor der Front
      const ws0 = s0 + 0.15, ws1 = s1 - 0.15, wz0 = top + Math.max(zf + 0.15, DORMER_SILL), wz1 = top + DORMER_HEAD;
      if (wz1 - wz0 >= 0.5) {
        const fr = bucket(m, frameMat), o0 = -d0 - 0.01, o1 = -d0 + 0.06, q = 0.06;
        fbox(fr, f.a, f.u, f.n, ws0, ws0 + q, o0, o1, wz0, wz1);
        fbox(fr, f.a, f.u, f.n, ws1 - q, ws1, o0, o1, wz0, wz1);
        fbox(fr, f.a, f.u, f.n, ws0, ws1, o0, o1, wz1 - q, wz1);
        fbox(fr, f.a, f.u, f.n, ws0, ws1, o0, o1, wz0, wz0 + q);
        fbox(bucket(m, 'glass'), f.a, f.u, f.n, ws0 + q, ws1 - q, o0, -d0 + 0.03, wz0 + q, wz1 - q);
        fbox(bucket(m, 'sill'), f.a, f.u, f.n, ws0 - 0.03, ws1 + 0.03, o0, -d0 + 0.1, wz0 - 0.04, wz0);
      }
      last = s1;
      count++;
    } else {
      const W = Math.min(1.34, Math.max(0.78, ax.w));
      if (ax.s - W / 2 < 0.3 || ax.s + W / 2 > f.L - 0.3 || ax.s - W / 2 < last + 0.4) continue;
      // Unterkante bei 0,9 m, Oberkante bei 2,0 m Dachhöhe, höchstens 1,4 m im Grundriss
      const dA = reach(ax.s, DORMER_SILL, 0.3);
      if (dA === null) continue;
      const dB0 = reach(ax.s, 2.0, dA);
      const dB = Math.min(dB0 ?? dA + 1.4, dA + 1.4);
      if (dB - dA < 0.4) continue;
      const corners = [[ax.s - W / 2, dA], [ax.s + W / 2, dA], [ax.s + W / 2, dB], [ax.s - W / 2, dB]] as const;
      const zs = corners.map(([s, d]) => z(s, d));
      if (zs.some((v) => v === null)) continue;
      // eben: gegenüberliegende Ecken gleich hoch (sonst liegt das Fenster über einem Grat)
      if (Math.abs(zs[0]! - zs[1]!) > 0.05 || Math.abs(zs[2]! - zs[3]!) > 0.05) continue;
      const ring = (ds: number, dd: number, lift: number): V3[] =>
        corners.map(([s, d], k) => {
          const sk = s + (k === 0 || k === 3 ? -ds : ds), dk = d + (k < 2 ? -dd : dd);
          return v3(at(sk, dk), top + (z(sk, dk) ?? zs[k]!) + lift);
        });
      solid(bucket(m, frameMat), ring(0.06, 0.06, 0.02), ring(0.06, 0.06, 0.1));
      solid(bucket(m, 'glass'), ring(-0.02, -0.02, 0.1), ring(-0.02, -0.02, 0.12));
      last = ax.s + W / 2;
      count++;
    }
  }
  return count;
}

// ---- Flächen des Volumens ----

/** Außenfläche eines Abschnitts im Grundriss: a→b, n nach außen */
export interface VolFace { a: PtM; b: PtM; u: PtM; n: PtM; L: number }
interface Vol { edges: readonly [PtM, PtM][]; faces: VolFace[]; z0: number; z1: number }

/** Punkt im Grundriss eines Kantenhaufens (gerade/ungerade, braucht keinen geordneten Ring) */
function inEdges(q: PtM, edges: readonly [PtM, PtM][]): boolean {
  let inside = false;
  for (const [a, c] of edges) if (a.y > q.y !== c.y > q.y && q.x < ((c.x - a.x) * (q.y - a.y)) / (c.y - a.y) + a.x) inside = !inside;
  return inside;
}

export function facesOf(edges: readonly [PtM, PtM][]): VolFace[] {
  const out: VolFace[] = [];
  for (const [a, b] of edges) {
    const L = len(sub(b, a));
    if (L < 0.02) continue;
    const u = unit(sub(b, a));
    const nl = { x: -u.y, y: u.x };
    const m = mid(a, b);
    const probe = Math.min(0.05, L / 4);
    const l = inEdges(add(m, nl, probe), edges), r = inEdges(add(m, nl, -probe), edges);
    if (l === r) continue;
    out.push({ a, b, u, n: l ? { x: -nl.x, y: -nl.y } : nl, L });
  }
  return mergeCollinear(out);
}

/**
 * Kollineare, aneinanderstoßende Flächen eines Volumens zu einer zusammenfassen. Der Umriss aus dem Volumen-Mesh kann eine
 * gerade Außenkante in zwei Kanten teilen (Eckmodul, Nutzer 26.11.): jede Hälfte hielt ihr Ende für eine Gebäudeecke, die
 * Wandschicht bekam dort einen Versatz und zwei senkrechte Eckkanten im Abstand der doppelten Schichtstärke.
 */
function mergeCollinear(faces: VolFace[]): VolFace[] {
  const out = [...faces];
  for (let merged = true; merged; ) {
    merged = false;
    outer: for (let i = 0; i < out.length; i++) {
      const f = out[i]!;
      for (let j = i + 1; j < out.length; j++) {
        const g = out[j]!;
        if (dot(f.n, g.n) < 0.999 || Math.abs(dot(sub(g.a, f.a), f.n)) > 0.01) continue;
        const g0 = dot(sub(g.a, f.a), f.u), g1 = dot(sub(g.b, f.a), f.u);
        const lo = Math.min(g0, g1), hi = Math.max(g0, g1);
        if (lo > f.L + 0.01 || hi < -0.01) continue;
        const s0 = Math.min(0, lo), s1 = Math.max(f.L, hi);
        const a = add(f.a, f.u, s0), b = add(f.a, f.u, s1);
        out[i] = { a, b, u: f.u, n: f.n, L: s1 - s0 };
        out.splice(j, 1);
        merged = true;
        break outer;
      }
    }
  }
  return out;
}

/** Abschnitte der Fläche, die in der Höhe z frei liegen (nicht von einem anderen Abschnitt verdeckt): [von, bis] längs der Fläche */
function freeSpans(f: VolFace, z: number, vols: readonly Vol[], own: Vol): [number, number][] {
  const others = vols.filter((v) => v !== own && v.z0 < z && v.z1 > z);
  if (!others.length) return [[0, f.L]];
  const cuts = [0, f.L];
  for (const v of others) {
    for (const [p, q] of v.edges) {
      for (const e of [p, q]) {
        const d = sub(e, f.a);
        if (Math.abs(dot(d, f.n)) < 0.03) cuts.push(dot(d, f.u));
      }
      // Kante kreuzt die Flächenlinie
      const dp = dot(sub(p, f.a), f.n), dq = dot(sub(q, f.a), f.n);
      if (dp * dq < -1e-6) {
        const t = dp / (dp - dq);
        cuts.push(dot(sub(add(p, sub(q, p), t), f.a), f.u));
      }
    }
  }
  const cs = [...new Set(cuts.filter((c) => c >= 0 && c <= f.L).map((c) => Math.round(c * 1000) / 1000))].sort((x, y) => x - y);
  const out: [number, number][] = [];
  for (let i = 0; i + 1 < cs.length; i++) {
    const s0 = cs[i]!, s1 = cs[i + 1]!;
    if (s1 - s0 < 0.02) continue;
    const probe = add(add(f.a, f.u, (s0 + s1) / 2), f.n, 0.04);
    if (others.some((v) => inEdges(probe, v.edges))) continue;
    const last = out[out.length - 1];
    if (last && Math.abs(last[1] - s0) < 1e-3) last[1] = s1;
    else out.push([s0, s1]);
  }
  return out;
}

/** Abschnitte der Fläche, über denen in der Höhe z ein Baukörper steht (Probe knapp hinter der Fläche): dort läuft die Wand weiter */
function risingSpans(f: VolFace, z: number, vols: readonly Vol[]): [number, number][] {
  const above = vols.filter((v) => v.z0 < z && v.z1 > z);
  if (!above.length) return [];
  const cuts = [0, f.L];
  for (const v of above) {
    for (const [p, q] of v.edges) {
      for (const e of [p, q]) cuts.push(dot(sub(e, f.a), f.u));
      const dp = dot(sub(p, f.a), f.n) + 0.04, dq = dot(sub(q, f.a), f.n) + 0.04;
      if (dp * dq < -1e-9) cuts.push(dot(sub(add(p, sub(q, p), dp / (dp - dq)), f.a), f.u));
    }
  }
  const cs = [...new Set(cuts.filter((c) => c >= 0 && c <= f.L).map((c) => Math.round(c * 1000) / 1000))].sort((x, y) => x - y);
  const out: [number, number][] = [];
  for (let i = 0; i + 1 < cs.length; i++) {
    const s0 = cs[i]!, s1 = cs[i + 1]!;
    if (s1 - s0 < 0.02) continue;
    const probe = add(add(f.a, f.u, (s0 + s1) / 2), f.n, -0.04);
    if (!above.some((v) => inEdges(probe, v.edges))) continue;
    const last = out[out.length - 1];
    if (last && Math.abs(last[1] - s0) < 1e-3) last[1] = s1;
    else out.push([s0, s1]);
  }
  return out;
}

/** Abschnitte a ohne die Abschnitte b */
function minusSpans(a: readonly [number, number][], b: readonly [number, number][]): [number, number][] {
  let out = a.map((x) => [...x] as [number, number]);
  for (const [b0, b1] of b) {
    out = out.flatMap(([x0, x1]) => {
      if (b1 <= x0 + 1e-3 || b0 >= x1 - 1e-3) return [[x0, x1] as [number, number]];
      const r: [number, number][] = [];
      if (b0 - x0 > 0.02) r.push([x0, b0]);
      if (x1 - b1 > 0.02) r.push([b1, x1]);
      return r;
    });
  }
  return out;
}

/** Dachrand: frei liegende Abschnitte an der Oberkante, über denen kein Baukörper weiterläuft (Staffelgeschoss, höherer Nachbar) */
const roofEdgeSpans = (f: VolFace, top: number, vols: readonly Vol[], own: Vol): [number, number][] =>
  minusSpans(freeSpans(f, top - 0.05, vols, own), risingSpans(f, top + 0.05, vols));

/** Öffnung auf die passende Volumenfläche legen (Lage längs der Fläche, Normale der Fläche); null ohne Fläche in Reichweite */
function snapToFace(p: Placed, faces: readonly VolFace[]): { face: VolFace; s0: number; s1: number } | null {
  const m = add(p.a, p.u, p.L / 2);
  let best: { face: VolFace; d: number } | null = null;
  for (const f of faces) {
    if (dot(p.n, f.n) < 0.85) continue;
    const rel = sub(m, f.a);
    const s = dot(rel, f.u);
    if (s < -0.15 || s > f.L + 0.15) continue;
    const d = Math.abs(dot(rel, f.n));
    if (d > 0.6) continue;
    if (!best || d < best.d) best = { face: f, d };
  }
  if (!best) return null;
  const f = best.face;
  const sa = dot(sub(p.a, f.a), f.u), sb = dot(sub(add(p.a, p.u, p.L), f.a), f.u);
  const s0 = Math.max(0.02, Math.min(sa, sb)), s1 = Math.min(f.L - 0.02, Math.max(sa, sb));
  return s1 - s0 < 0.2 ? null : { face: f, s0, s1 };
}

/** Läuft die Wand am Ende der Fläche in derselben Flucht auf einem anderen Abschnitt weiter (Fuge statt Ecke)? */
function continuesAt(f: VolFace, atStart: boolean, z: number, vols: readonly Vol[], own: Vol): boolean {
  return !!neighbourAt(f, atStart, z, vols, own);
}

/** Abschnitt, auf dem die Wand am Ende der Fläche in derselben Flucht weiterläuft (null: Ecke) */
function neighbourAt(f: VolFace, atStart: boolean, z: number, vols: readonly Vol[], own: Vol): Vol | null {
  const q = add(f.a, f.u, atStart ? -0.05 : f.L + 0.05);
  for (const v of vols) {
    if (v === own || v.z0 >= z || v.z1 <= z) continue;
    for (const g of v.faces) {
      if (dot(g.n, f.n) < 0.999) continue;
      const rel = sub(q, g.a);
      if (Math.abs(dot(rel, g.n)) > 0.02) continue;
      const s = dot(rel, g.u);
      if (s > -0.01 && s < g.L + 0.01) return v;
    }
  }
  return null;
}

// ---- Dach ----

/** Kanten zu geschlossenen Ringen ketten */
function chainRings(edges: readonly [PtM, PtM][]): PtM[][] {
  const key = (p: PtM) => `${p.x.toFixed(3)},${p.y.toFixed(3)}`;
  const adj = new Map<string, { p: PtM; i: number }[]>();
  edges.forEach(([a, b], i) => {
    for (const [from, to] of [[a, b], [b, a]] as const) {
      const k = key(from);
      if (!adj.has(k)) adj.set(k, []);
      adj.get(k)!.push({ p: to, i });
    }
  });
  const used = new Set<number>();
  const rings: PtM[][] = [];
  edges.forEach(([a, b], i) => {
    if (used.has(i)) return;
    used.add(i);
    const ring = [a];
    let cur = b;
    for (let guard = 0; guard < edges.length + 2; guard++) {
      if (key(cur) === key(a)) break;
      ring.push(cur);
      const nx = (adj.get(key(cur)) ?? []).find((e) => !used.has(e.i));
      if (!nx) break;
      used.add(nx.i);
      cur = nx.p;
    }
    if (ring.length >= 3 && key(cur) === key(a)) rings.push(ring);
  });
  return rings;
}

const area2 = (r: readonly PtM[]): number => r.reduce((s, p, i) => s + p.x * r[(i + 1) % r.length]!.y - r[(i + 1) % r.length]!.x * p.y, 0);

/** Dreiecke eines einfachen Rings (Ohren abschneiden) */
function earclip(ring: readonly PtM[]): [PtM, PtM, PtM][] {
  const cross = (o: PtM, a: PtM, b: PtM) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  // Punkte auf einer geraden Kante vorab entfernen (Nutzer 26.11.: Dreiecksfläche über Innenecken). Sonst fand sich kein Ohr,
  // und der Notfall unten ließ einen beliebigen Punkt fallen – auch eine echte Ecke.
  const pts0 = area2(ring) < 0 ? [...ring].reverse() : [...ring];
  const pts: PtM[] = [];
  for (let i = 0; i < pts0.length; i++) {
    const a = pts0[(i + pts0.length - 1) % pts0.length]!, b = pts0[i]!, c = pts0[(i + 1) % pts0.length]!;
    if (Math.abs(cross(a, b, c)) > 1e-6 * Math.max(1, len(sub(c, a)))) pts.push(b);
  }
  if (pts.length < 3) return [];
  const out: [PtM, PtM, PtM][] = [];
  const same = (p: PtM, q: PtM) => Math.abs(p.x - q.x) < 1e-6 && Math.abs(p.y - q.y) < 1e-6;
  // q links der Kante p→r oder höchstens `tol` Meter rechts davon
  const leftOf = (p: PtM, r: PtM, q: PtM, tol: number) => cross(p, r, q) > -tol * len(sub(r, p));
  // Ohr a-b-c: kein anderer Punkt darin. Erst streng (Nutzer 30.11.: Dreiecksfläche über der Innenecke eines Eckabschnitts) – ein
  // Punkt auf der Kante oder bis 1 mm daneben sperrt das Ohr; die Innenecke lag 0,1 mm neben der Diagonale zweier Außenecken und
  // galt als draußen, das Ohr überdeckte sie. Nur wenn so kein Ohr bleibt (kollineare Punkte), die alte Prüfung ohne Rand.
  const isEar = (i: number, strict: boolean) => {
    const a = pts[(i + pts.length - 1) % pts.length]!, b = pts[i]!, c = pts[(i + 1) % pts.length]!;
    if (cross(a, b, c) <= 1e-9) return false;
    const tol = strict ? 1e-3 : -1e-12;
    return !pts.some((q) => q !== a && q !== b && q !== c && !same(q, a) && !same(q, b) && !same(q, c) && leftOf(a, b, q, tol) && leftOf(b, c, q, tol) && leftOf(c, a, q, tol));
  };
  let guard = pts.length * pts.length + 8;
  while (pts.length > 3 && guard-- > 0) {
    let i = pts.findIndex((_, k) => isEar(k, true));
    if (i < 0) i = pts.findIndex((_, k) => isEar(k, false));
    if (i < 0) {
      pts.splice(0, 1); // entartet (kollineare Punkte): Punkt fallen lassen
      continue;
    }
    out.push([pts[(i + pts.length - 1) % pts.length]!, pts[i]!, pts[(i + 1) % pts.length]!]);
    pts.splice(i, 1);
  }
  if (pts.length === 3 && cross(pts[0]!, pts[1]!, pts[2]!) > 1e-9) out.push([pts[0]!, pts[1]!, pts[2]!]);
  return out;
}

// ---- Zusammenbau ----

export interface FacadeBlockInput {
  layout: FacadeLayout | null;
  floors: readonly FacadeFloor[];
  /** Außenkanten des Volumens im Grundriss (gebäudelokal) */
  edges: readonly [PtM, PtM][];
  flatRoof: boolean;
  /** Räume unter dem Mindestwert der Belichtung (FacadeOpening.room): ihre Fenster bekommen im 3D einen roten Rahmen */
  dim?: ReadonlySet<string>;
  /**
   * genutztes Dachgeschoss (attic.ts): Dachdreiecke `[x, y, z, …]` (gebäudelokal, z über der Traufe = Oberkante des Abschnitts) und
   * Gauben bzw. Dachflächenfenster je Fensterachse des obersten Geschosses
   */
  attic?: { tris: readonly number[]; win: 'dormer' | 'skylight' };
}

/** Schlüssel der Markierung „zu wenig Tageslicht“ in `FacadeMeshes` (rote Rahmen, Dok. 76 §21) */
export const FACADE_WARN = '__warn';

/** Zählung der Formate je Symbolgruppe (für den Symbol-Editor) */
/** `depth`: Auskragung (nur Balkon) */
export type FormatStats = Map<string, Map<string, { w: number; h: number; sill: number; count: number; depth?: number }>>;

/** Schlüssel der Kantenlinien in `FacadeMeshes` (Streckenpaare, keine Dreiecke) */
export const FACADE_LINES = '__lines';
/** Umrisskanten der Wandschicht (Gebäudeecken, Dachrand): bei Auswahl kräftiger gezeichnet */
export const FACADE_OUTLINE = '__outline';

/**
 * Aufzeichnung der Bauteile beim Zusammenbau (Dok. 76 §12): dieselben Lagen und Maße wie das 3D, für Fassadenansichten und
 * Kennzahlen (facadeElevation.ts, facadeStats.ts). Gebäudelokal; Längen längs einer Fläche ab `face.a` in Richtung `face.u`.
 */
export interface FacadeRecord {
  /** Laibungstiefe (Stärke der Wandschicht) */
  reveal: number;
  wall: string;
  roof: string;
  railing: ResolvedDesign['railing'];
  /** frei liegende Wandabschnitte je Geschoss: [s0, s1] Rohbaukante, [e0, e1] mit Eckzuschlag der Wandschicht */
  walls: { face: VolFace; s0: number; s1: number; e0: number; e1: number; z0: number; z1: number; mat: string }[];
  /** Aussparungen der Wandschicht (überlappende Öffnungen zu einem Feld zusammengefasst), wie sie im 3D geschnitten sind */
  cuts: { face: VolFace; s0: number; s1: number; z0: number; z1: number }[];
  /**
   * Öffnungen: a = linke untere Ecke von außen gesehen, u nach rechts, n nach außen (Rohbaukante); `group` = Symbolgruppe,
   * null bei Loggien und Laubengängen im Volumen; `face` null, wenn keine Fläche in Reichweite lag (Bauteile flach vor der Wand)
   */
  openings: { face: VolFace | null; kind: Placed['kind'] | 'balcony'; group: string | null; a: PtM; u: PtM; n: PtM; L: number; z0: number; z1: number; guard: boolean; sill: boolean; depth: number; floorZ: number; zone: Zone; side: Side; front: Front | null; noise: FacadeNoise | null; at?: GuardAt | null }[];
  /** Attika über dem Dachrand einer Fläche, z0 = Dachoberkante */
  parapets: { face: VolFace; e0: number; e1: number; z0: number; z1: number; mat: string }[];
  /** Gliederung der Wand (Sockel, Geschossband, Lisene, Gesims): Feld auf der Fläche, `out` vor der Wandschicht, `over` = Wandmaterial darunter */
  trims: { kind: TrimKind | 'corner' | 'patch'; face: VolFace; s0: number; s1: number; z0: number; z1: number; out: number; mat: string; over: string }[];
  /** Balkonplatten und außen liegende Laubengänge: Ring, Oberkante der Platte, Geländer (Strecken) */
  slabs: { ring: PtM[]; z: number; rails: [PtM, PtM][] }[];
  /** Geschosse je Abschnitt (Höhenkoten) und Dachoberkante */
  levels: { z: number; h: number }[];
  top: number;
  /** Dachlandschaft (Dok. 76 §21): Flachdachfläche, davon begrünt, Modulfläche Photovoltaik, Dachterrasse (m²) */
  roofs: { area: number; green: number; pv: number; terrace: number };
  /** Photovoltaik-Module (Grundriss der Modulfläche) und Terrassenfelder für die Ansichten */
  roofItems: { kind: 'pv' | 'terrace'; ring: PtM[]; z0: number; z1: number }[];
}
export const emptyRecord = (d: ResolvedDesign): FacadeRecord => ({ reveal: d.reveal, wall: d.wall, roof: d.roof, railing: d.railing, walls: [], cuts: [], openings: [], parapets: [], trims: [], slabs: [], levels: [], top: 0, roofs: { area: 0, green: 0, pv: 0, terrace: 0 }, roofItems: [] });

/** Eckbetonung nur an Flächen ab dieser Länge (m) */
const CORNER_MIN = 4;

/** Leistung je m² Modulfläche (kWp), übliche monokristalline Module */
export const PV_KWP_PER_M2 = 0.21;
/** Anteil der Dachfläche, den eine Dachterrasse einnimmt (der sonnigste Teil) */
const TERRACE_SHARE = 0.35;

/**
 * Photovoltaik und Dachterrasse auf einem Flachdach-Ring (Dok. 76 §21). Raster längs der längsten Kante; Abstand zum Dachrand
 * (Attika, Absturz) 1,0 m. Die Terrasse nimmt den südlichen Teil des Dachs (35 %), die Module in Reihen den Rest, nach Süden
 * geneigt. `blocked` = Stelle unter einem höheren Abschnitt (Staffelgeschoss).
 */
function roofLandscape(m: FacadeMeshes, ring: readonly PtM[], z: number, design: ResolvedDesign, rotation: number, blocked: (q: PtM) => boolean, rec?: FacadeRecord) {
  let best = 0, u: PtM = { x: 1, y: 0 };
  ring.forEach((p, i) => {
    const d = sub(ring[(i + 1) % ring.length]!, p), l = len(d);
    if (l > best) { best = l; u = unit(d); }
  });
  let v: PtM = { x: -u.y, y: u.x };
  const r = (rotation * Math.PI) / 180;
  const south: PtM = { x: -Math.sin(r), y: -Math.cos(r) };
  // v zeigt nach Norden (Module steigen nach Norden an)
  if (dot(v, south) > 0) v = { x: -v.x, y: -v.y };
  const ss = ring.map((p) => dot(p, u)), ts = ring.map((p) => dot(p, v));
  const s0 = Math.min(...ss), s1 = Math.max(...ss), t0 = Math.min(...ts), t1 = Math.max(...ts);
  const at = (s: number, t: number): PtM => add({ x: u.x * s, y: u.y * s }, v, t);
  const MARGIN = 1.0;
  const ok = (q: PtM) => inRing(q, ring) && ringDist(q, ring) >= MARGIN - 1e-6 && !blocked(q);
  const okRect = (sa: number, sb: number, ta: number, tb: number) => [at(sa, ta), at(sb, ta), at(sb, tb), at(sa, tb), at((sa + sb) / 2, (ta + tb) / 2)].every(ok);
  // Terrasse: 1-m-Felder, die südlichsten 35 % der möglichen Felder (Schwelle in t, kleiner = südlicher)
  let tCut = -Infinity;
  if (design.terrace) {
    const cells: { s: number; t: number }[] = [];
    for (let s = s0 + MARGIN; s + 1 <= s1 - MARGIN + 1e-6; s += 1) for (let t = t0 + MARGIN; t + 1 <= t1 - MARGIN + 1e-6; t += 1) if (okRect(s, s + 1, t, t + 1)) cells.push({ s, t });
    if (cells.length) {
      const sorted = cells.map((c) => c.t).sort((a, b) => a - b);
      tCut = sorted[Math.max(0, Math.ceil(sorted.length * (design.pv ? TERRACE_SHARE : 0.5)) - 1)]! + 1;
      const deck = bucket(m, 'deck');
      // Felder einer Reihe zu Streifen zusammenfassen
      const rows = new Map<number, number[]>();
      for (const c of cells) if (c.t + 1 <= tCut + 1e-6) (rows.get(c.t) ?? rows.set(c.t, []).get(c.t)!).push(c.s);
      for (const [t, list] of rows) {
        list.sort((a, b) => a - b);
        let a = list[0]!, e = a + 1;
        const flush = () => {
          fbox(deck, at(0, 0), u, v, a, e, t, t + 1, z, z + 0.12);
          rec?.roofItems.push({ kind: 'terrace', ring: [at(a, t), at(e, t), at(e, t + 1), at(a, t + 1)], z0: z, z1: z + 0.12 });
          if (rec) rec.roofs.terrace += e - a;
        };
        for (const sv of list.slice(1)) {
          if (Math.abs(sv - e) < 1e-6) e = sv + 1;
          else { flush(); a = sv; e = sv + 1; }
        }
        flush();
      }
    }
  }
  if (design.pv) {
    // Module 1,7 × 1,0 m quer zur Reihe, Reihenabstand 1,7 m (Verschattung), 15° nach Süden geneigt
    const PW = 1.7, PD = 1.0, PITCH = 1.7, lo = 0.25, hi = 0.25 + PD * Math.tan((15 * Math.PI) / 180);
    const pv = bucket(m, 'pv');
    const tStart = design.terrace && tCut > -Infinity ? tCut + 0.6 : t0 + MARGIN;
    for (let t = tStart; t + PD <= t1 - MARGIN + 1e-6; t += PITCH) {
      for (let s = s0 + MARGIN; s + PW <= s1 - MARGIN + 1e-6; s += PW + 0.02) {
        if (!okRect(s, s + PW, t, t + PD)) continue;
        const p0 = at(s, t), p1 = at(s + PW, t), p2 = at(s + PW, t + PD), p3 = at(s, t + PD);
        // Süden (t klein) unten, Norden oben
        solid(pv, [v3(p0, z + lo), v3(p1, z + lo), v3(p2, z + hi), v3(p3, z + hi)], [v3(p0, z + lo + 0.04), v3(p1, z + lo + 0.04), v3(p2, z + hi + 0.04), v3(p3, z + hi + 0.04)]);
        rec?.roofItems.push({ kind: 'pv', ring: [p0, p1, p2, p3], z0: z + lo, z1: z + hi + 0.04 });
        if (rec) rec.roofs.pv += PW * PD;
      }
    }
  }
}

/**
 * Lage des Gebäudes für die Fassadenordnung (Dok. 76 §13–14): Drehung (Himmelsrichtung), Lage einer Fassadenstelle zur Straße
 * und ihre Lärmklasse. `p` = Punkt auf der Rohbaukante, `n` = Normale nach außen (gebäudelokal).
 */
/**
 * Absturzsicherung nach Landesrecht (guardLaw.ts): ab `minFall` Absturzhöhe; Fensterbrüstung bzw. Umwehrung je [bis `threshold`,
 * darüber] in Metern über dem Fußboden
 */
export interface GuardHeights { minFall: number; threshold: number; sill: [number, number]; railing: [number, number] }
/** Musterbauordnung § 38 (wie die meisten Länder) */
export const GUARD_MBO: GuardHeights = { minFall: 1.0, threshold: 12, sill: [0.8, 0.9], railing: [0.9, 1.1] };

/**
 * Absturzsicherung einer Öffnung (Dok. 94 §4): `null`, wenn keine nötig ist (Absturzhöhe gering, Brüstung hoch genug). Fenster mit
 * Brüstung messen gegen die Fensterbrüstung, bodentiefe Öffnungen gegen die Umwehrung. `fall` = Unterkante der Öffnung über
 * Gelände, `sill` = Brüstung über dem Fußboden, beides in Metern.
 */
export function guardFor(law: GuardHeights, kind: Placed['kind'], fall: number, sill: number, transom: boolean): GuardAt | null {
  if (fall < law.minFall) return null;
  const hi = fall > law.threshold;
  const need = kind === 'window' ? law.sill[hi ? 1 : 0] : law.railing[hi ? 1 : 0];
  if (sill >= need - 1e-3) return null;
  // Kämpfer liegt mindestens auf dem Horizont der Brüstungen (0,90 m, Dok. 94 P4): sonst bleibt unter ihm bei 0,50 m Brüstung nur
  // ein 24 cm hohes Glasfeld
  return { top: (transom ? Math.max(need, TRANSOM_HORIZON) : need) - sill, transom };
}
/** Höhe des Kämpfers über dem Fußboden mindestens (m): Brüstungslinie der übrigen Fenster */
export const TRANSOM_HORIZON = 0.9;

export interface FacadeContext {
  rotation?: number;
  /** Höhen der Absturzsicherung des Landes; ohne Angabe die Musterbauordnung */
  guard?: GuardHeights;
  frontAt?: (p: PtM, n: PtM) => Front | null;
  noiseAt?: (p: PtM, n: PtM) => FacadeNoise | null;
}

/** Fassade eines Gebäudes aus seinen Abschnitten: Wandschicht mit Öffnungen, Symbol-Bauteile, Freisitze, Attika und Dach */

/**
 * `skin = false` (Färbung nach Wohnungen, Sonne usw.): keine Wandschicht, damit die Farben des Baukörpers an den Wänden sichtbar
 * bleiben – die Bauteile sitzen dann flach vor der Wand. Attika und Dachfläche bleiben.
 */
export function composeFacade(blocks: readonly FacadeBlockInput[], design: ResolvedDesign = resolveDesign(null), into: FacadeMeshes = emptyMeshes(), stats?: FormatStats, skin = true, rec?: FacadeRecord, ctx: FacadeContext = {}): FacadeMeshes {
  const m = into;
  const rotation = ctx.rotation ?? 0;
  const T = skin ? design.reveal : 0.06;
  if (rec) {
    rec.reveal = T;
    for (const b of blocks) for (const f of b.floors) rec.levels.push({ z: f.z, h: f.h });
    rec.top = Math.max(rec.top, ...blocks.map((b) => { const l = b.floors[b.floors.length - 1]; return l ? l.z + l.h : 0; }));
  }
  const off: number[] = [];
  const wallOf = (mat: string): number[] => (skin ? bucket(m, mat) : off);
  const lines = bucket(m, FACADE_LINES);
  const line = (p: PtM, z0: number, q: PtM, z1: number) => lines.push(...v3(p, z0), ...v3(q, z1));
  const outlineLines = bucket(m, FACADE_OUTLINE);
  const outline = (p: PtM, z0: number, q: PtM, z1: number) => outlineLines.push(...v3(p, z0), ...v3(q, z1));
  const vols: Vol[] = blocks.map((b) => {
    const all = b.floors[b.floors.length - 1];
    return { edges: b.edges, faces: facesOf(b.edges), z0: b.floors[0]?.z ?? 0, z1: all ? all.z + all.h : 0 };
  });
  const allFaces = vols.flatMap((v) => v.faces);
  /** Aussparungen je Fläche (über alle Abschnitte: eine Öffnung kann auf der Fläche des Nachbarabschnitts liegen) */
  const holes = new Map<VolFace, { s0: number; s1: number; z0: number; z1: number }[]>();
  const volOf = new Map<VolFace, Vol>();
  for (const v of vols) for (const f of v.faces) volOf.set(f, v);
  // Fassadenordnung (Dok. 76 §13): Zone eines Geschosses und Seite einer Fläche
  const base0 = Math.min(...vols.filter((v) => v.faces.length).map((v) => v.z0), Infinity);
  const covered = vols.map((v) => vols.some((o) => {
    if (o === v || !o.edges.length || Math.abs(o.z0 - v.z1) > 0.05) return false;
    const c = o.edges.reduce((a, [p]) => ({ x: a.x + p.x / o.edges.length, y: a.y + p.y / o.edges.length }), { x: 0, y: 0 });
    return inEdges(c, v.edges);
  }));
  const zoneOf = (bi: number, i: number): Zone => {
    const fl = blocks[bi]!.floors[i]!;
    if (fl.z < base0 + 0.5) return 'base';
    return i === blocks[bi]!.floors.length - 1 && !covered[bi] ? 'top' : 'regular';
  };
  const sides = new Map<VolFace, Side>();
  const sideOfFace = (f: VolFace): Side => {
    let v = sides.get(f);
    if (!v) sides.set(f, (v = sideOf(f.n, rotation)));
    return v;
  };
  /** waagerechtes Bauteil der Gliederung auf einer Fläche von sA bis sB, um die Öffnungen herum */
  const strip = (kind: TrimKind | 'corner' | 'patch', f: VolFace, sA: number, sB: number, z0: number, z1: number, out: number, mat: string, over: string) => {
    if (z1 - z0 < 0.01 || sB - sA < 0.01) return;
    const hs = (holes.get(f) ?? []).filter((h) => h.z1 > z0 + 1e-3 && h.z0 < z1 - 1e-3 && h.s1 > sA && h.s0 < sB).sort((x, y) => x.s0 - y.s0);
    const emit = (a: number, b: number) => {
      if (b - a < 0.02) return;
      fbox(bucket(m, mat), f.a, f.u, f.n, a, b, T, T + out, z0, z1);
      rec?.trims.push({ kind, face: f, s0: a, s1: b, z0, z1, out, mat, over });
    };
    let c = sA;
    for (const h of hs) {
      if (h.s0 > c) emit(c, h.s0);
      c = Math.max(c, h.s1);
    }
    emit(c, sB);
  };

  // Fassadenordnung (Dok. 94 Schritt 3): Wohnfenster auf Feldmitten und Breiten der Familie, ohne Innenwände zu kreuzen
  const orderGrid = facadeGridOption({ grid: orderOf(design.order)?.grid });
  // Ordnung je Seite (Dok. 94 P10): Hofseite mit eigener Ordnung – Format, Teilung, Muster, Bänder, Versatz, Eckfenster
  const court = orderOf(design.orderCourt);
  const courtOf = (o: { a: PtM; b: PtM; n: PtM }) => !!court && ctx.frontAt?.(mid(o.a, o.b), o.n) === 'court';
  const pick = <T,>(o: { a: PtM; b: PtM; n: PtM }, street: T, hof: T | undefined): T => (hof !== undefined && courtOf(o) ? hof : street);
  const ribbonOf = (o: FacadeOpening) => pick(o, design.ribbon, court ? !!court.ribbon : undefined);
  const staggerOf = (o: FacadeOpening) => pick(o, design.stagger, court ? !!court.stagger : undefined);
  const cornerOf = (o: FacadeOpening) => pick(o, design.cornerWindows, court ? !!court.cornerWindows : undefined);
  const formatOf = (o: FacadeOpening) => pick(o, design.format, court?.format);
  const rulesOf = (p: Placed) => (court && ctx.frontAt?.(add(p.a, p.u, p.L / 2), p.n) === 'court' ? court.rules : design.rules);
  blocks.forEach((b0, bi) => {
    let lay = b0.layout;
    if (lay && orderGrid && lay.stops) lay = composeOpenings(lay, orderGrid.widthsMm.map((w) => w / 1000), orderGrid.fieldMm / 1000);
    if (lay && (design.cornerWindows || court?.cornerWindows)) lay = cornerOpenings(lay, cornerOf);
    if (lay && (design.ribbon || court?.ribbon)) lay = ribbonOpenings(lay, ribbonOf);
    const b = lay !== b0.layout ? { ...b0, layout: lay } : b0;
    // Versatz je Geschoss: Regelgeschosse abwechselnd um ±⅛ Feld (je 0,31 m bei Feldern von 2,5 m) verschoben
    const shifted = b.layout && (design.stagger || court?.stagger) ? [staggerOpenings(b.layout, 0.32, staggerOf), staggerOpenings(b.layout, -0.32, staggerOf)] : null;
    const vol = vols[bi]!;
    const n = b.floors.length;
    if (!vol.faces.length || !n) return;
    const pre = b.layout ? prepare(b.layout) : null;
    // Fassadenregeln: Achsen der Öffnungen je Fassadenlinie (Grundriss wie Achsraster)
    const ruleAxes = b.layout && (design.rules.length || court?.rules.length) ? openingAxes(b.layout.openings) : null;
    // Dachgeschoss: Achsen der Wohnöffnungen des obersten Geschosses je Fläche (Gauben, Dachflächenfenster)
    const topAxes = new Map<VolFace, { s: number; w: number }[]>();
    for (let i = 0; i < n; i++) {
      const fl = b.floors[i]!;
      const ground = i === 0;
      const flLayout = shifted && !ground && i < n ? shifted[i % 2]! : b.layout;
      let placed = flLayout && pre ? floorOpenings(flLayout, fl, ground, pre, ctx.frontAt, court ? formatOf : design.format, design.baseLarge) : [];
      let floorFz = b.layout?.freisitze ?? [];
      if (ruleAxes && b.layout && !fl.commercial) {
        const r = applyFacadeRules(placed, b.layout, ruleAxes, court ? rulesOf : design.rules, i, n, fl, ground);
        placed = r.placed;
        floorFz = r.freisitze;
      }
      const zm = fl.z + fl.h / 2;
      for (const p of placed) {
        const hit = snapToFace(p, vol.faces) ?? snapToFace(p, allFaces);
        if (hit) {
          // Fläche liegt dort an einem anderen Abschnitt (Fuge, Knoten): die Öffnung wäre im Inneren des Gebäudes
          const c = (hit.s0 + hit.s1) / 2;
          if (!freeSpans(hit.face, zm, vols, volOf.get(hit.face) ?? vol).some(([x0, x1]) => c > x0 && c < x1)) continue;
        }
        let a = p.a, u = p.u, nrm = p.n, L = p.L, depth = T, cutOutline = false;
        if (hit) {
          const f = hit.face;
          // Richtung der Fläche kann gegen u laufen: linke Ecke von außen gesehen bestimmen
          const along = dot(p.u, f.u) >= 0;
          a = add(f.a, f.u, along ? hit.s0 : hit.s1);
          u = along ? f.u : { x: -f.u.x, y: -f.u.y };
          nrm = f.n;
          L = hit.s1 - hit.s0;
          if (!holes.has(f)) holes.set(f, []);
          holes.get(f)!.push({ s0: hit.s0, s1: hit.s1, z0: p.z0, z1: p.z1 });
          cutOutline = skin;
          if (b.attic && i === n - 1 && (RULE_KINDS.has(p.kind) || p.kind === 'loggia')) (topAxes.get(f) ?? topAxes.set(f, []).get(f)!).push({ s: (hit.s0 + hit.s1) / 2, w: hit.s1 - hit.s0 });
        } else {
          // keine Fläche in Reichweite: Bauteile flach vor die ursprüngliche Lage (ohne Aussparung)
          a = add(p.a, p.n, T);
          depth = 0.03;
        }
        const H = p.z1 - p.z0;
        // Absturzsicherung (Dok. 94 §4): Höhe aus Absturzhöhe und Landesrecht
        const at = p.guard ? guardFor(ctx.guard ?? GUARD_MBO, p.kind, p.z0 - base0, p.z0 - fl.z, !!p.transom) : null;
        const zone = zoneOf(bi, i), side = hit ? sideOfFace(hit.face) : sideOf(nrm, rotation);
        const pc = add(a, u, L / 2);
        const front = ctx.frontAt?.(pc, nrm) ?? null, noise = ctx.noiseAt?.(pc, nrm) ?? null;
        // zu wenig Tageslicht (Dok. 76 §21): roter Rahmen vor der Öffnung
        if (p.room && b.dim?.has(p.room)) {
          const wr = bucket(m, FACADE_WARN), o0 = T + 0.04, o1 = T + 0.09, q = 0.12;
          fbox(wr, a, u, nrm, -q, 0, o0, o1, p.z0 - q, p.z1 + q);
          fbox(wr, a, u, nrm, L, L + q, o0, o1, p.z0 - q, p.z1 + q);
          fbox(wr, a, u, nrm, 0, L, o0, o1, p.z1, p.z1 + q);
          fbox(wr, a, u, nrm, 0, L, o0, o1, p.z0 - q, p.z0);
        }
        rec?.openings.push({ face: hit?.face ?? null, kind: p.kind, group: p.kind === 'loggia' ? null : groupKey(p.kind, L), a, u, n: nrm, L, z0: p.z0, z1: p.z1, guard: !!at, sill: p.sill, depth, floorZ: fl.z, zone, side, front, noise, at });
        if (p.kind === 'loggia') {
          if (cutOutline) {
            const o0 = add(a, nrm, T), o1 = add(o0, u, L);
            line(o0, p.z0, o1, p.z0);
            line(o0, p.z1, o1, p.z1);
            line(o0, p.z0, o0, p.z1);
            line(o1, p.z0, o1, p.z1);
          }
          // Einschnitt im Schatten: dunkle Rückfläche auf dem Rohbau, Deckenstirn bleibt Wand; Brüstung als Glas in der Außenebene
          fbox(bucket(m, 'recess'), a, u, nrm, 0, L, 0.002, 0.012, p.z0, p.z1);
          if (!ground) {
            if (p.floor) prism(bucket(m, 'slab'), p.floor, fl.z - 0.2, fl.z + 0.02);
            else fbox(bucket(m, 'slab'), a, u, nrm, 0, L, 0, depth + 0.02, fl.z - 0.2, fl.z + 0.02);
            const o = add(a, nrm, depth);
            if (!p.open) railing(m, add(o, u, L), o, nrm, fl.z + 0.02, design);
          }
          continue;
        }
        const g = groupKey(p.kind, L);
        const division = court && front === 'court' ? court.division : design.division;
        let sym = finishParts(partsFor(design, g, zone, side, front, isLoud(design.noise, noise)), p.kind, L, H, division, at);
        const wm = wallFor(design, zone, side, front);
        // Fensterband: geschlossene Paneele in den Lücken zwischen den früheren Fenstern (Dok. 94 F-Band)
        if (p.panels?.length) sym = [...sym, ...p.panels.map(([x0, x1], q): SymPart => ({ id: `panel${q}`, name: 'Panel', mat: design.frame ?? 'metal_dark', x: [{ at: 'start', d: x0 }, { at: 'start', d: x1 }], z: [{ at: 'start', d: 0.04 }, { at: 'end', d: -0.04 }], y: [{ at: 'start', d: 0.085 }, { at: 'start', d: 0.1 }] }))];
        // tiefe Laibung nach Süden und Westen (Dok. 94 P10): vorgesetzte Rahmung in der Wandfarbe, 18 cm tief
        if (design.deepReveals && (side === 'S' || side === 'W') && (p.kind === 'window' || p.kind === 'french' || p.kind === 'glassDoor')) {
          const D = 0.18, w = 0.09;
          sym = [...sym,
            { id: 'rv-l', name: 'Reveal left', mat: WALL_REF, x: [{ at: 'start', d: -w }, { at: 'start', d: 0 }], z: [{ at: 'start', d: 0 }, { at: 'end', d: w }], y: [{ at: 'end', d: 0 }, { at: 'end', d: D }] },
            { id: 'rv-r', name: 'Reveal right', mat: WALL_REF, x: [{ at: 'end', d: 0 }, { at: 'end', d: w }], z: [{ at: 'start', d: 0 }, { at: 'end', d: w }], y: [{ at: 'end', d: 0 }, { at: 'end', d: D }] },
            { id: 'rv-t', name: 'Reveal top', mat: WALL_REF, x: [{ at: 'start', d: -w }, { at: 'end', d: w }], z: [{ at: 'end', d: 0 }, { at: 'end', d: w }], y: [{ at: 'end', d: 0 }, { at: 'end', d: D }] },
          ];
        }
        if (cutOutline) {
          // Kante der Aussparung in der Außenebene: Rechteck, beim Rundfenster die Ellipse
          const o0 = add(a, nrm, T);
          if (sym.some((q) => q.shape === 'roundHole')) {
            const pt = (t: number): [PtM, number] => [add(o0, u, L / 2 + (Math.cos(t) * L) / 2), p.z0 + H / 2 + (Math.sin(t) * H) / 2];
            for (let i = 0; i < 32; i++) {
              const [q0, z0] = pt((i * Math.PI) / 16), [q1, z1] = pt(((i + 1) * Math.PI) / 16);
              line(q0, z0, q1, z1);
            }
          } else if (sym.some((q) => q.shape === 'archHole')) {
            // Bogenfenster: Kante entlang des Bogens statt der geraden Oberkante
            const hole = resolveParts(sym.filter((q) => q.shape === 'archHole'), L, H, depth, { guard: !!at, sill: p.sill })[0];
            const ring = hole ? partOutline(hole) : null;
            const o1 = add(o0, u, L);
            line(o0, p.z0, o1, p.z0);
            if (ring) {
              const zs = p.z0 + ring[0]![1];
              line(o0, p.z0, o0, zs);
              line(o1, p.z0, o1, zs);
              const arc = ring.slice(3);
              for (let k = 0; k + 1 < arc.length; k++) line(add(o0, u, arc[k]![0]), p.z0 + arc[k]![1], add(o0, u, arc[k + 1]![0]), p.z0 + arc[k + 1]![1]);
            }
          } else {
            const o1 = add(o0, u, L);
            line(o0, p.z0, o1, p.z0);
            line(o0, p.z1, o1, p.z1);
            line(o0, p.z0, o0, p.z1);
            line(o1, p.z0, o1, p.z1);
          }
        }
        if (stats) {
          // auf ganze Zentimeter mit kleinem Zuschlag (wie facadeStats): 1,385 m darf nicht in 1,38 und 1,39 zerfallen
          const key = `${(Math.round((L + 1e-4) * 100) / 100).toFixed(2)}x${(Math.round((H + 1e-4) * 100) / 100).toFixed(2)}`;
          if (!stats.has(g)) stats.set(g, new Map());
          const e = stats.get(g)!.get(key);
          if (e) e.count++;
          else stats.get(g)!.set(key, { w: L, h: H, sill: p.z0 - fl.z, count: 1 });
        }
        for (const bx of resolveParts(sym, L, H, depth, { guard: !!at && !at.transom, sill: p.sill })) {
          emitPart(bucket(m, partMat(bx.part.mat, wm)), a, u, nrm, p.z0, bx);
        }
      }
      // Balkone und außen liegende Laubengänge
      if (b.layout && !fl.commercial) {
        for (const fz of floorFz) {
          if (fz.kind === 'bay') {
            if (!ground) bay(m, fz, fl, T, design, wallFor(design, zoneOf(bi, i), sideOf(fz.n, rotation), ctx.frontAt?.(mid(fz.a, fz.b), fz.n) ?? null));
            continue;
          }
          if (fz.kind === 'winterGarden') {
            if (!ground) winterGarden(m, fz, fl, T, design);
            continue;
          }
          if (fz.kind !== 'balcony') continue;
          const L = len(sub(fz.b, fz.a));
          if (L < 0.3) continue;
          const u = unit(sub(fz.b, fz.a));
          const fa = add(fz.a, fz.n, fz.depth), fb = add(fz.b, fz.n, fz.depth);
          if (ground) {
            // Terrasse im EG: flache Platte
            prism(bucket(m, 'slab'), [fz.a, fz.b, fb, fa], fl.z, fl.z + 0.08);
            continue;
          }
          // Balkon als Symbol (Dok. 76 §17): sobald er bearbeitet ist, aus seinen Bauteilen statt aus Platte und Geländer
          const bZone = zoneOf(bi, i), bSide = sideOf(fz.n, rotation);
          const bFront = ctx.frontAt?.(add(fz.a, u, L / 2), fz.n) ?? null;
          const bSym = partsFor(design, BALCONY, bZone, bSide, bFront);
          if (stats) {
            const key = `${L.toFixed(2)}x${fz.depth.toFixed(2)}`;
            if (!stats.has(BALCONY)) stats.set(BALCONY, new Map());
            const e = stats.get(BALCONY)!.get(key);
            if (e) e.count++;
            else stats.get(BALCONY)!.set(key, { w: L, h: fl.h, sill: 0, count: 1, depth: fz.depth });
          }
          if (design.custom.has(BALCONY) || bSym !== design.groups[BALCONY]) {
            // linke Ecke von außen gesehen (rechts = Normale um 90° gedreht)
            const right = dot(u, { x: -fz.n.y, y: fz.n.x }) >= 0;
            const ba = right ? fz.a : fz.b, bu = right ? u : { x: -u.x, y: -u.y };
            const bw = wallFor(design, bZone, bSide, bFront);
            for (const bx of resolveParts(bSym, L, fl.h, fz.depth, { guard: true, sill: true })) emitPart(bucket(m, partMat(bx.part.mat, bw)), ba, bu, fz.n, fl.z, bx);
            rec?.openings.push({ face: null, kind: 'balcony', group: BALCONY, a: ba, u: bu, n: fz.n, L, z0: fl.z, z1: fl.z + fl.h, guard: true, sill: true, depth: fz.depth, floorZ: fl.z, zone: bZone, side: bSide, front: bFront, noise: null });
            continue;
          }
          prism(bucket(m, 'slab'), [fz.a, fz.b, fb, fa], fl.z - 0.2, fl.z + 0.02);
          // Seiten ab der Außenkante der Wandschicht; vor einer Teil-Loggia ist die Wandschicht ausgeschnitten, das Geländer läuft bis zur Fassadenebene
          const sT = fz.open ? 0 : T;
          rec?.slabs.push({ ring: [fz.a, fz.b, fb, fa], z: fl.z + 0.02, rails: [[fb, fa], [fa, add(fz.a, fz.n, sT)], [add(fz.b, fz.n, sT), fb]] });
          railing(m, fb, fa, { x: -fz.n.x, y: -fz.n.y }, fl.z + 0.02, design);
          // Seiten: Glas nach innen zur Mittellinie des Balkons
          railing(m, fa, add(fz.a, fz.n, sT), u, fl.z + 0.02, design);
          railing(m, add(fz.b, fz.n, sT), fb, { x: -u.x, y: -u.y }, fl.z + 0.02, design);
        }
        for (const g of b.layout.galleries) {
          if (g.inside || ground) continue;
          prism(bucket(m, 'slab'), g.ring, fl.z - 0.22, fl.z + 0.02);
          rec?.slabs.push({ ring: g.ring, z: fl.z + 0.02, rails: g.rails });
          const c = g.ring.reduce((s, p) => ({ x: s.x + p.x / g.ring.length, y: s.y + p.y / g.ring.length }), { x: 0, y: 0 });
          for (const [a, bb] of g.rails) {
            const u = unit(sub(bb, a));
            let nn: PtM = { x: -u.y, y: u.x };
            if (dot(nn, sub(c, mid(a, bb))) < 0) nn = { x: -nn.x, y: -nn.y };
            railing(m, a, bb, nn, fl.z + 0.02, design);
          }
        }
      }
    }
    // Flachdach: Attika (Wandschicht läuft hoch, innen aufgedoppelt), Abdeckblech, Dachfläche
    if (n === b.floors.length && (skin || b.flatRoof)) {
      // Oberkante der Wandschicht bzw. der Attika
      const top = vol.z1, P = b.flatRoof ? design.parapet : 0;
      for (const f of vol.faces) {
        for (const [sa, sb] of roofEdgeSpans(f, top, vols, vol)) {
          const o = P > 0.02 ? T + 0.025 : T, z = P > 0.02 ? top + P + 0.035 : top;
          // Innenecke: Dachrand endet, wo sich die Außenkanten beider Attiken treffen (sonst steht er über)
          const inner = (at: number, dir: 1 | -1) => {
            const q = add(add(f.a, f.u, at + dir * 0.05), f.n, 0.05);
            return vols.some((v) => v.z0 < top - 0.05 && v.z1 > top - 0.05 && inEdges(q, v.edges));
          };
          const cA = sa < 1e-3 && continuesAt(f, true, top - 0.05, vols, vol), cB = sb > f.L - 1e-3 && continuesAt(f, false, top - 0.05, vols, vol);
          const ea = cA ? sa : inner(sa, -1) ? sa + o : sa < 1e-3 ? -T : sa;
          const eb = cB ? sb : inner(sb, 1) ? sb - o : sb > f.L - 1e-3 ? f.L + T : sb;
          if (eb - ea > 0.02) outline(add(add(f.a, f.u, ea), f.n, o), z, add(add(f.a, f.u, eb), f.n, o), z);
        }
      }
    }
    if (b.flatRoof && n === b.floors.length) {
      const top = vol.z1;
      const P = design.parapet;
      if (P > 0.02) {
        for (const f of vol.faces) {
          for (const [sa, sb] of roofEdgeSpans(f, top, vols, vol)) {
            const ea = sa < 1e-3 && !continuesAt(f, true, top - 0.05, vols, vol) ? -T : sa, eb = sb > f.L - 1e-3 && !continuesAt(f, false, top - 0.05, vols, vol) ? f.L + T : sb;
            const pm = wallFor(design, zoneOf(bi, n - 1), sideOfFace(f), ctx.frontAt?.(add(f.a, f.u, (sa + sb) / 2), f.n) ?? null);
            fbox(bucket(m, pm), f.a, f.u, f.n, ea, eb, -0.14, T, top, top + P);
            rec?.parapets.push({ face: f, e0: ea, e1: eb, z0: top, z1: top + P + 0.035, mat: pm });
            fbox(bucket(m, 'sill'), f.a, f.u, f.n, ea - 0.02, eb + 0.02, -0.16, T + 0.025, top + P, top + P + 0.035);
          }
        }
      }
      const roof = bucket(m, design.roof);
      const rings = chainRings(b.edges);
      for (const ring of rings) {
        for (const [p, q, r] of earclip(ring)) prism(roof, [p, q, r], top, top + 0.06);
      }
      // Dachlandschaft (Dok. 76 §21): Begrünung zählt als Fläche, Photovoltaik und Dachterrasse liegen auf dem Dach
      const above = vols.filter((o) => o !== vol && o.edges.length && Math.abs(o.z0 - top) < 0.05);
      for (const ring of rings) {
        const free = Math.abs(area2(ring)) / 2;
        if (rec) {
          rec.roofs.area += free;
          if (design.roof === 'roof_green') rec.roofs.green += free;
        }
        if (design.pv || design.terrace) roofLandscape(m, ring, top + 0.06, design, rotation, (q) => above.some((o) => inEdges(q, o.edges)), rec);
      }
    }
    // genutztes Dachgeschoss: Gauben bzw. Dachflächenfenster über den Fensterachsen des obersten Geschosses (ohne Grundriss:
    // Achsraster wie die Proxy-Fassade)
    if (b.attic && !b.flatRoof && n === b.floors.length) {
      for (const f of vol.faces) {
        if (f.L < 2) continue;
        let axes = topAxes.get(f) ?? [];
        if (!axes.length) {
          const k = Math.max(1, Math.round(f.L / PROXY_BAY));
          axes = Array.from({ length: k }, (_, j) => ({ s: ((j + 0.5) * f.L) / k, w: 1.26 }));
        }
        // eine Gaube je Achse: nahe beieinander liegende Öffnungen (Fenster und Fenstertür eines Raums) zusammenfassen
        const merged: { s: number; w: number }[] = [];
        for (const a of [...axes].sort((p, q) => p.s - q.s)) {
          const l = merged[merged.length - 1];
          if (l && a.s - l.s < 1.6) {
            const lo = Math.min(l.s - l.w / 2, a.s - a.w / 2), hi = Math.max(l.s + l.w / 2, a.s + a.w / 2);
            l.s = (lo + hi) / 2;
            l.w = Math.min(1.6, hi - lo);
          } else merged.push({ ...a });
        }
        const wm = wallFor(design, 'top', sideOfFace(f), ctx.frontAt?.(add(f.a, f.u, f.L / 2), f.n) ?? null);
        atticWindows(m, f, vol.z1, b.attic.tris, b.attic.win, merged, wm, design.frame ?? 'frame');
      }
    }
  });
  // Öffnungen einer Fläche über alle Geschosse, längs der Fläche zusammengefasst (für durchlaufende Lisenen)
  const axesCache = new Map<VolFace, { s0: number; s1: number }[]>();
  const axesOf = (f: VolFace) => {
    let v = axesCache.get(f);
    if (!v) {
      v = [];
      for (const h of [...(holes.get(f) ?? [])].sort((x, y) => x.s0 - y.s0)) {
        const l = v[v.length - 1];
        if (l && h.s0 < l.s1 + 1e-3) l.s1 = Math.max(l.s1, h.s1);
        else v.push({ s0: h.s0, s1: h.s1 });
      }
      axesCache.set(f, v);
    }
    return v;
  };
  /** freie Wand an einem Ende der Fläche bis zur ersten Öffnung aller Geschosse */
  const freeAt = (f: VolFace, atStart: boolean): number => {
    const ax = axesOf(f);
    if (!ax.length) return f.L;
    return atStart ? ax[0]!.s0 : f.L - ax[ax.length - 1]!.s1;
  };
  /** Breite des Eckpfeilers an einem Ende der Fläche (0 = keiner): gleich auf beiden Flächen der Ecke, 0,2 … 1,2 m */
  const cornerPier = (f: VolFace, atStart: boolean): number => {
    const vol = vols.find((v) => v.faces.includes(f));
    if (!vol) return 0;
    const p = atStart ? f.a : add(f.a, f.u, f.L);
    const g = vol.faces.find((h) => h !== f && h.L >= CORNER_MIN && Math.abs(dot(h.u, f.u)) < 0.7 && (len(sub(h.a, p)) < 0.05 || len(sub(add(h.a, h.u, h.L), p)) < 0.05));
    if (!g) return 0;
    const gAtStart = len(sub(g.a, p)) < 0.05;
    const W = Math.min(1.2, freeAt(f, atStart) - 0.1, freeAt(g, gAtStart) - 0.1);
    return W >= 0.2 ? W : 0;
  };
  /**
   * Modulfugen einer Fläche (Büro-Ordnungen): aus den Öffnungen des Grundrisses bzw. Achsrasters vor dem Zusammenfassen zu Bändern –
   * Mitte jeder Fuge unter 0,5 m zwischen zwei Glasfeldern, dazu die Enden jedes Glasbands. Jede `every`-te Fuge eines Bands trägt ein
   * Glied, die Enden immer.
   */
  const jointCache = new Map<VolFace, number[]>();
  const jointsOf = (f: VolFace, lay: FacadeLayout | null, every: number): number[] => {
    let v = jointCache.get(f);
    if (v) return v;
    const sp: [number, number][] = [];
    for (const o of lay?.openings ?? []) {
      if (o.kind !== 'window' && o.kind !== 'french') continue;
      if (dot(o.n, f.n) < 0.9 || Math.abs(dot(sub(mid(o.a, o.b), f.a), f.n)) > 0.6) continue;
      const s0 = dot(sub(o.a, f.a), f.u), s1 = dot(sub(o.b, f.a), f.u);
      const x0 = Math.max(0, Math.min(s0, s1)), x1 = Math.min(f.L, Math.max(s0, s1));
      if (x1 - x0 > 0.2 && !sp.some(([p, q]) => Math.abs(p - x0) < 0.05 && Math.abs(q - x1) < 0.05)) sp.push([x0, x1]);
    }
    sp.sort((p, q) => p[0] - q[0]);
    v = [];
    let k = 0;
    for (let j = 0; j < sp.length; j++) {
      const gapBefore = j > 0 ? sp[j]![0] - sp[j - 1]![1] : Infinity;
      if (gapBefore >= -0.01 && gapBefore < 0.5) {
        k++;
        if (k % every === 0) v.push((sp[j - 1]![1] + sp[j]![0]) / 2);
      } else {
        // neues Band: Ende des vorigen und Anfang dieses
        if (j > 0) v.push(sp[j - 1]![1]);
        v.push(sp[j]![0]);
        k = 0;
      }
    }
    if (sp.length) v.push(sp[sp.length - 1]![1]);
    jointCache.set(f, v);
    return v;
  };
  if (skin) {
    blocks.forEach((b, bi) => {
      const vol = vols[bi]!;
      const n = b.floors.length;
      for (let i = 0; i < n; i++) {
        const fl = b.floors[i]!;
        const zm = fl.z + fl.h / 2;
        // Wandschicht: frei liegende Abschnitte jeder Fläche, um die Öffnungen herum
        const zone = zoneOf(bi, i);
        for (const f of vol.faces) {
          const hs = (holes.get(f) ?? []).filter((h) => h.z1 > fl.z && h.z0 < fl.z + fl.h).sort((x, y) => x.s0 - y.s0);
          for (const [sa, sb] of freeSpans(f, zm, vols, vol)) {
            // Wandmaterial des Abschnitts: Zone vor Straße/Hof (in der Mitte des Abschnitts bestimmt) vor Himmelsrichtung
            const wm = wallFor(design, zone, sideOfFace(f), ctx.frontAt?.(add(f.a, f.u, (sa + sb) / 2), f.n) ?? null);
            const wall = wallOf(wm);
            // an den Enden der Fläche um die Schichtstärke verlängern (Ecken schließen)
            const nbA = sa < 1e-3 ? neighbourAt(f, true, zm, vols, vol) : null, nbB = sb > f.L - 1e-3 ? neighbourAt(f, false, zm, vols, vol) : null;
            const ea = sa < 1e-3 && !nbA ? -T : sa, eb = sb > f.L - 1e-3 && !nbB ? f.L + T : sb;
            // Kanten auf der Außenseite der Wandschicht (Nutzer 26.11.: die Linien des Baukörpers liegen bis 50 cm dahinter und
            // erschienen doppelt). Ecken im obersten Geschoss laufen bis zur Oberkante der Attika, wo der Dachrand frei liegt.
            const vert = (at: number, z1: number, draw: typeof line) => draw(add(add(f.a, f.u, at), f.n, T), fl.z, add(add(f.a, f.u, at), f.n, T), z1);
            const attikaTop = (at: number) => {
              if (i !== n - 1 || !b.flatRoof || design.parapet <= 0.02) return fl.z + fl.h;
              const probe = Math.min(f.L - 0.05, Math.max(0.05, at));
              return roofEdgeSpans(f, vol.z1, vols, vol).some(([r0, r1]) => probe >= r0 - 1e-3 && probe <= r1 + 1e-3) ? vol.z1 + design.parapet + 0.035 : fl.z + fl.h;
            };
            // Innenecke (Nutzer 26.11.: fehlende senkrechte Linien): steht hinter dem Ende ein Baukörper (derselbe Abschnitt an einer
            // einspringenden Ecke oder ein anderer), liegt die Kante dort, wo sich die Außenseiten beider Wandschichten treffen –
            // eine Schichtstärke vor dem Ende. Die Wand selbst bleibt (verdeckt) verlängert; Linien enden an der Innenecke.
            const blocked = (at: number, dir: 1 | -1) => {
              const q = add(add(f.a, f.u, at + dir * 0.05), f.n, 0.05);
              return vols.some((v) => v.z0 < zm && v.z1 > zm && inEdges(q, v.edges));
            };
            const innerA = !nbA && blocked(sa, -1), innerB = !nbB && blocked(sb, 1);
            const la = innerA ? sa + T : ea, lb = innerB ? sb - T : eb;
            if (innerA) vert(la, attikaTop(sa), outline);
            else if (ea < sa) vert(ea, attikaTop(sa), outline);
            if (innerB) vert(lb, attikaTop(sb), outline);
            else if (eb > sb) vert(eb, attikaTop(sb), outline);
            if (i > 0 && lb - la > 0.02) line(add(add(f.a, f.u, la), f.n, T), fl.z, add(add(f.a, f.u, lb), f.n, T), fl.z);
            // Abschnittsfuge: genau eine Linie. Bei Höhensprung zeichnet sie der höhere Abschnitt in der Flucht seiner Ecke
            // darüber (Schichtstärke vor der Fuge), damit die senkrechte Linie durchläuft; bei gleicher Höhe die Fläche am Anfang.
            if (nbA) {
              const d = vol.z1 - nbA.z1;
              if (d > 0.05) vert(-T, fl.z + fl.h, line);
              else if (d > -0.05) vert(0, fl.z + fl.h, line);
            }
            if (nbB && vol.z1 - nbB.z1 > 0.05) vert(f.L + T, fl.z + fl.h, line);
            let s = ea;
            // überlappende Öffnungen zu einem Feld zusammenfassen
            const fields: { s0: number; s1: number; z0: number; z1: number }[] = [];
            for (const h of hs) {
              if (h.s1 <= sa || h.s0 >= sb) continue;
              const c = { s0: Math.max(sa, h.s0), s1: Math.min(sb, h.s1), z0: Math.max(fl.z, h.z0), z1: Math.min(fl.z + fl.h, h.z1) };
              const lastF = fields[fields.length - 1];
              if (lastF && c.s0 < lastF.s1 + 1e-3) {
                lastF.s1 = Math.max(lastF.s1, c.s1);
                lastF.z0 = Math.min(lastF.z0, c.z0);
                lastF.z1 = Math.max(lastF.z1, c.z1);
              } else fields.push(c);
            }
            rec?.walls.push({ face: f, s0: sa, s1: sb, e0: ea, e1: eb, z0: fl.z, z1: fl.z + fl.h, mat: wm });
            for (const h of fields) {
              rec?.cuts.push({ face: f, ...h });
              fbox(wall, f.a, f.u, f.n, s, h.s0, 0, T, fl.z, fl.z + fl.h);
              fbox(wall, f.a, f.u, f.n, h.s0, h.s1, 0, T, fl.z, h.z0);
              fbox(wall, f.a, f.u, f.n, h.s0, h.s1, 0, T, h.z1, fl.z + fl.h);
              s = h.s1;
            }
            fbox(wall, f.a, f.u, f.n, s, eb, 0, T, fl.z, fl.z + fl.h);
            // Patchwork (Resource Rows): Wandfelder 1,25 m × halbe Geschosshöhe in zwei weiteren Tönen des Materials, fest gestreut
            if (design.patchwork && zone !== 'base') {
              const tones = PATCH_TONES[wm] ?? [];
              const fk = vol.faces.indexOf(f);
              const W = 1.25, hz = fl.h / 2;
              for (let c0 = Math.floor(sa / W) * W; c0 < sb - 0.05; c0 += W) {
                for (let r = 0; r < 2; r++) {
                  const q = ruleHash(`${bi}|${fk}|${Math.round(c0 / W)}|${i}|${r}`);
                  const tone = q < 0.5 ? null : q < 0.8 ? tones[0] : tones[1];
                  if (tone) strip('patch', f, Math.max(sa, c0), Math.min(sb, c0 + W), fl.z + r * hz, fl.z + (r + 1) * hz, 0.006, tone, wm);
                }
              }
            }
            // Gliederung: Sockel, Geschossband, Lisenen, Gesims
            const tr = design.trims;
            const cornerA = ea < sa, cornerB = eb > sb;
            if (tr.plinth && zone === 'base') strip('plinth', f, cornerA ? ea - tr.plinth.out : sa, cornerB ? eb + tr.plinth.out : sb, fl.z, fl.z + Math.min(tr.plinth.size, fl.h), tr.plinth.out, tr.plinth.mat, wm);
            // Band vor der Deckenstirn: Oberkante = Oberkante Rohdecke, damit bodentiefe Öffnungen frei bleiben
            if (tr.band && fl.z > base0 + 0.5) strip('band', f, cornerA ? ea - tr.band.out : sa, cornerB ? eb + tr.band.out : sb, fl.z - tr.band.size, fl.z, tr.band.out, tr.band.mat, wm);
            if (tr.cornice && i === n - 1 && !covered[bi]) strip('cornice', f, cornerA ? ea - tr.cornice.out : sa, cornerB ? eb + tr.cornice.out : sb, fl.z + fl.h - tr.cornice.size, fl.z + fl.h, tr.cornice.out, tr.cornice.mat, wm);
            if (tr.pilaster) {
              const w = tr.pilaster.size, o = tr.pilaster.out;
              const put = (a: number, b: number) => {
                fbox(bucket(m, tr.pilaster!.mat), f.a, f.u, f.n, a, b, T, T + o, fl.z, fl.z + fl.h);
                rec?.trims.push({ kind: 'pilaster', face: f, s0: a, s1: b, z0: fl.z, z1: fl.z + fl.h, out: o, mat: tr.pilaster!.mat, over: wm });
              };
              // Achsen über alle Geschosse der Fläche: Lücken zwischen den Öffnungen aller Geschosse, damit die Lisenen durchlaufen
              const axes = axesOf(f).filter((x) => x.s1 > sa && x.s0 < sb);
              const first = axes[0]?.s0 ?? sb, last = axes[axes.length - 1]?.s1 ?? sa;
              // an freien Ecken und in jeder Wandachse zwischen zwei Öffnungen
              if (cornerA && first - sa >= w + 0.05) put(ea - o, sa + w);
              if (cornerB && sb - Math.max(last, cornerA ? sa + w : sa) >= w + 0.05) put(sb - w, eb + o);
              for (let k = 0; k + 1 < axes.length; k++) {
                const g0 = axes[k]!.s1, g1 = axes[k + 1]!.s0;
                if (g1 - g0 >= w + 0.1) put((g0 + g1 - w) / 2, (g0 + g1 + w) / 2);
              }
            }
            // senkrechte Glieder der Büro-Ordnung (Pfosten, Lamellen, Pfeiler) auf den Modulfugen, über die ganze Geschosshöhe
            const mu = design.mullions;
            if (mu) {
              for (const at of jointsOf(f, b.layout, Math.max(1, Math.round(mu.every)))) {
                const a0 = Math.max(ea, at - mu.size / 2), a1 = Math.min(eb, at + mu.size / 2);
                if (a1 - a0 < 0.02 || at < sa - 0.05 || at > sb + 0.05) continue;
                fbox(bucket(m, mu.mat), f.a, f.u, f.n, a0, a1, T, T + mu.out, fl.z, fl.z + fl.h);
                rec?.trims.push({ kind: 'pilaster', face: f, s0: a0, s1: a1, z0: fl.z, z1: fl.z + fl.h, out: mu.out, mat: mu.mat, over: wm });
              }
            }
            // Eckbetonung (Dok. 76 §21): an freien Ecken ein Feld über die ganze Geschosshöhe im abgesetzten Material
            // nur an Gebäudeecken: beide anstoßenden Flächen mindestens 4 m lang (keine Fassadensprünge der Plastizität)
            // Eckpfeiler (Nutzer 29.11.2026): auf beiden Seiten der Ecke gleich breit, über alle Geschosse durchlaufend und nur in der
            // Wand zwischen Ecke und erster Öffnung (aller Geschosse) – vorher ein Feld bis 2,4 m, aus dem die Fenster geschnitten
            // wurden: unterbrochene, je Seite und Geschoss verschieden breite Reste
            if (design.corner && skin && f.L >= CORNER_MIN) {
              const O = 0.04;
              if (cornerA && sa < 1e-3) {
                const W = cornerPier(f, true);
                if (W) strip('corner', f, ea - O, sa + W, fl.z, fl.z + fl.h, O, design.corner, wm);
              }
              if (cornerB && sb > f.L - 1e-3) {
                const W = cornerPier(f, false);
                if (W) strip('corner', f, sb - W, eb + O, fl.z, fl.z + fl.h, O, design.corner, wm);
              }
            }
          }
        }
      }
    });
  }
  for (const k of Object.keys(m)) if (!m[k]!.length) delete m[k];
  return m;
}

/** Bauteile eines Abschnitts über alle Geschosse (Volumen = Umriss des Grundrisses) */
export function facadeMeshes(layout: FacadeLayout, floors: readonly FacadeFloor[], into: FacadeMeshes = emptyMeshes(), design?: ResolvedDesign): FacadeMeshes {
  const edges = layout.outline.map((p, i) => [p, layout.outline[(i + 1) % layout.outline.length]!] as [PtM, PtM]);
  return composeFacade([{ layout, floors, edges, flatRoof: false }], design, into);
}

/**
 * Außenkanten des 3D-Volumens eines Abschnitts (Randkanten der Bodenfläche der `block-volume`-Meshes, gebäudelokal). Der Baukörper
 * der Engine weicht an schiefen Ecken um einige Zentimeter vom Umriss des Grundrisses ab – ohne Ausrichtung steckten die Bauteile
 * dort im Volumen.
 */
export function volumeFaces(meshDatas: readonly MeshData[] | undefined, blockIndex: number): [PtM, PtM][] {
  const out: [PtM, PtM][] = [];
  for (const md of meshDatas ?? []) {
    if (md.properties?.type !== 'block-volume' || (md.properties.blockIndex ?? 0) !== blockIndex || !md.mesh) continue;
    const { positions: P, indices: I } = md.mesh;
    let z0 = Infinity;
    for (let i = 2; i < P.length; i += 3) z0 = Math.min(z0, P[i]!);
    const count = new Map<string, { a: number; b: number; n: number }>();
    for (let t = 0; t + 2 < I.length; t += 3) {
      const v = [I[t]!, I[t + 1]!, I[t + 2]!];
      if (!v.every((k) => Math.abs(P[k * 3 + 2]! - z0) < 1e-3)) continue;
      for (let e = 0; e < 3; e++) {
        const a = v[e]!, b = v[(e + 1) % 3]!;
        const ka = `${P[a * 3]!.toFixed(3)},${P[a * 3 + 1]!.toFixed(3)}`, kb = `${P[b * 3]!.toFixed(3)},${P[b * 3 + 1]!.toFixed(3)}`;
        const key = ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
        const c = count.get(key);
        if (c) c.n++;
        else count.set(key, { a, b, n: 1 });
      }
    }
    for (const { a, b, n } of count.values()) if (n === 1) out.push([{ x: P[a * 3]!, y: P[a * 3 + 1]! }, { x: P[b * 3]!, y: P[b * 3 + 1]! }]);
  }
  return cleanOutline(out);
}

/**
 * Umriss aus Randkanten bereinigen: Eckabschnitte kommen als zwei aneinanderliegende Quader (Nutzer 26.11.: fehlende Wand und
 * Kanten an der Ecke). Die gemeinsame Kante ist im einen Quader lang, im anderen kürzer (T-Stoß) und hob sich deshalb nicht auf; die
 * lange Kante lag zur Hälfte innen und fiel samt ihrem äußeren Teil weg. Kanten an fremden Endpunkten teilen, Paare streichen.
 */
export function cleanOutline(edges: readonly [PtM, PtM][]): [PtM, PtM][] {
  const pts = edges.flatMap(([a, b]) => [a, b]);
  const split: [PtM, PtM][] = [];
  for (const [a, b] of edges) {
    const d = sub(b, a), L = len(d);
    if (L < 1e-6) continue;
    const u = { x: d.x / L, y: d.y / L };
    const ts = [0, L];
    for (const q of pts) {
      const r = sub(q, a), t = dot(r, u);
      if (t > 1e-3 && t < L - 1e-3 && Math.abs(r.x * u.y - r.y * u.x) < 1e-3) ts.push(t);
    }
    ts.sort((x, y) => x - y);
    for (let i = 0; i + 1 < ts.length; i++) if (ts[i + 1]! - ts[i]! > 1e-3) split.push([add(a, u, ts[i]!), add(a, u, ts[i + 1]!)]);
  }
  const key = (p: PtM) => `${p.x.toFixed(3)},${p.y.toFixed(3)}`;
  const count = new Map<string, number>();
  const k2 = ([a, b]: [PtM, PtM]) => { const ka = key(a), kb = key(b); return ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`; };
  for (const e of split) count.set(k2(e), (count.get(k2(e)) ?? 0) + 1);
  return split.filter((e) => count.get(k2(e)) === 1);
}

/** Versatz längs n bis zur nächsten parallelen Volumenfläche (±0,35 m), 0 ohne passende Fläche */
function faceShift(a: PtM, b: PtM, n: PtM, faces: readonly [PtM, PtM][]): number {
  const u = unit(sub(b, a)), m = mid(a, b);
  let best = 0, bestAbs = Infinity;
  for (const [p, q] of faces) {
    const fu = sub(q, p), fl = len(fu);
    if (fl < 0.2 || Math.abs(dot(unit(fu), u)) < 0.99) continue;
    const t = dot(sub(m, p), fu) / (fl * fl);
    if (t < -0.05 || t > 1.05) continue;
    const d = dot(sub(p, m), n);
    if (Math.abs(d) <= 0.35 && Math.abs(d) < bestAbs) { best = d; bestAbs = Math.abs(d); }
  }
  return best;
}

/** Bauteile auf die Außenflächen des Volumens schieben (Öffnungen, Freisitze, Kerne, Fassadenkanten) */
export function alignToVolume(l: FacadeLayout, faces: readonly [PtM, PtM][]): FacadeLayout {
  if (!faces.length) return l;
  const mv = <T extends { a: PtM; b: PtM; n: PtM }>(x: T): T => {
    const d = faceShift(x.a, x.b, x.n, faces);
    return d ? { ...x, a: add(x.a, x.n, d), b: add(x.b, x.n, d) } : x;
  };
  return { ...l, openings: l.openings.map(mv), freisitze: l.freisitze.map(mv), cores: l.cores.map(mv), facadeEdges: l.facadeEdges.map(mv) };
}

/** Teil eines Geschossstapels (Dok. 68; wie `StackPart` der Engine): zusammenhängende Geschosse mit eigenem Umriss */
export interface FacadeStackPart { blockIndex: number | null; z0: number; polygon: readonly PtM[]; modified: boolean; floorHeights: readonly number[] }

export interface FacadeOptions {
  /** Zahl der Geschosse mit Grundriss (Geschossstapel, Dok. 68: veränderte Geschosse haben keinen) */
  floorsOf?: (blockIndex: number) => number | undefined;
  /** Teile des Geschossstapels: veränderte Geschosse bekommen Wandschicht und Dach ohne Öffnungen */
  parts?: readonly FacadeStackPart[];
  design?: ResolvedDesign;
  stats?: FormatStats;
  /** Wandschicht und Dach erzeugen (aus bei Färbungen des Baukörpers) */
  skin?: boolean;
  /** Bauteile für Ansichten und Kennzahlen aufzeichnen (Dok. 76 §12) */
  record?: FacadeRecord;
  /** Drehung des Gebäudes in Grad (Himmelsrichtung der Flächen für Symbole und Material je Seite, Dok. 76 §13) */
  rotation?: number;
  /** Lage zur Straße und Lärmklasse je Fassadenstelle (Dok. 76 §14) */
  context?: Pick<FacadeContext, 'frontAt' | 'noiseAt' | 'guard'>;
  /** Räume unter dem Mindestwert der Belichtung je Abschnitt (Dok. 76 §21) */
  dimRooms?: (blockIndex: number) => ReadonlySet<string> | undefined;
  /** Achsraster-Fassade für Abschnitte ohne Grundriss (Standard an; Dok. 85 §3) */
  proxy?: boolean;
  /** Startwert der Balkonverteilung der Proxy-Fassade (z. B. Gebäude-ID) */
  seed?: string;
  /** Bürobau (Dok. 121): Achsraster als Glasfeld je 1,35-m-Modul statt Wohnfenstern und Balkonen */
  office?: boolean;
  /** Hotel/Wohnheim (Dok. 121): Achsraster je Zimmerachse, Lochfenster ohne Balkone */
  lodging?: { axis: number };
  /** Hotel/Wohnheim (unabhängige Prüfung 15.12.2026): Fenster aus den Zimmergrundrissen je Abschnitt statt der festen Achse */
  lodgingWindows?: (blockIndex: number) => readonly { at: PtM; dir: PtM; width: number }[] | undefined;
  /** genutztes Dachgeschoss je Abschnitt (null = Gebäude ohne Abschnitte): Dachdreiecke und Fensterart (attic.ts atticWindowsRoof) */
  attic?: (blockIndex: number | null) => FacadeBlockInput['attic'] | null | undefined;
}

const ringEdges = (r: readonly PtM[]): [PtM, PtM][] => r.map((q, i) => [q, r[(i + 1) % r.length]!] as [PtM, PtM]);
// ---- Proxy-Fassade ohne Grundriss (Dok. 85 §3, Vorbild Planimetric) ----

/** Achsmaß der Proxy-Fassade (m) */
export const PROXY_BAY = 3.0;
/** Anteil der Achsen mit Balkon (deterministisch je Achse) */
export const PROXY_BALCONY_SHARE = 0.2;

/** Ganzzahliger Hash (FNV-1a) → [0, 1): stabile Verteilung der Balkone, springt nicht bei jedem Neuaufbau */
export function proxyHash(key: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  // Durchmischung (MurmurHash3 fmix32): ohne sie ändern ähnliche Schlüssel (nur die letzte Ziffer anders) kaum die oberen Bits –
  // die Balkone ballten sich dann auf einer Fläche
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/**
 * Fassade aus einem Achsraster, solange es noch keinen Grundriss gibt: je Außenfläche n = round(L / Achsmaß) Achsen, gestreckt
 * auf die Kantenlänge, Fenster mittig; ein fester Hash aus Abschnitt, Fläche und Achse setzt Balkone (bodentiefes Fenster mit
 * Balkon davor) – nicht an den Enden einer Fläche und nur an Flächen ab 6 m. Der Hauseingang liegt in der Mitte der längsten
 * Fläche. Flächen an Nachbarabschnitten verwirft composeFacade (freeSpans). Sobald ein Grundriss vorliegt, ersetzt er dieses Raster.
 */
export function proxyLayout(edges: readonly [PtM, PtM][], seed: string, opts: { bay?: number; balconyShare?: number; office?: boolean } = {}): FacadeLayout | null {
  const faces = facesOf(edges);
  if (!faces.length) return null;
  if (opts.office) return officeProxyLayout(faces);
  const bayTarget = opts.bay ?? PROXY_BAY;
  const share = opts.balconyShare ?? PROXY_BALCONY_SHARE;
  const openings: FacadeOpening[] = [];
  const freisitze: FacadeFreisitz[] = [];
  const cores: FacadeCoreFace[] = [];
  const longest = faces.reduce((m, f) => (f.L > m.L ? f : m), faces[0]!);
  faces.forEach((f, fi) => {
    if (f.L < 1.2) return;
    const n = Math.max(1, Math.round(f.L / bayTarget));
    const axis = f.L / n;
    const entrance = f === longest ? Math.floor(n / 2) : -1;
    for (let k = 0; k < n; k++) {
      const c = (k + 0.5) * axis;
      if (k === entrance) {
        const w = Math.min(axis - 0.4, 1.4);
        cores.push({ a: add(f.a, f.u, c - w / 2), b: add(f.a, f.u, c + w / 2), n: f.n });
        continue;
      }
      const balcony = f.L >= 6 && n >= 3 && k > 0 && k < n - 1 && proxyHash(`${seed}|${fi}|${k}`) < share;
      if (balcony) {
        const w = Math.min(axis - 0.5, 1.0);
        openings.push({ kind: 'french', a: add(f.a, f.u, c - w / 2), b: add(f.a, f.u, c + w / 2), n: f.n, sill: 0, height: 2.25 });
        const bw = Math.min(axis - 0.2, 3.0);
        freisitze.push({ kind: 'balcony', a: add(f.a, f.u, c - bw / 2), b: add(f.a, f.u, c + bw / 2), n: f.n, depth: 1.6 });
      } else {
        const w = Math.min(axis - 0.6, 1.26);
        if (w < 0.5) continue;
        openings.push({ kind: 'window', a: add(f.a, f.u, c - w / 2), b: add(f.a, f.u, c + w / 2), n: f.n, sill: 0.9, height: 1.4 });
      }
    }
  });
  if (!openings.length && !cores.length) return null;
  return { outline: [], openings, freisitze, cores, galleries: [], facadeEdges: faces.filter((f) => f.L >= 1.2).map((f) => ({ a: f.a, b: f.b, n: f.n })), source: 'variant' };
}

/**
 * Hotel/Wohnheim (Dok. 121, unabhängige Prüfung 15.12.2026): Lochfenster dort, wo der Zimmergrundriss (lodgingBlockLayouts) sie setzt –
 * barrierefreie Zimmer und Suiten mit breiterer Achse stimmen so mit der Fassade überein. Je Fenster die nächste Außenfläche (≤ 0,6 m),
 * Eingang in der Mitte der längsten Fläche; null ohne Fenster (dann das Achsraster).
 */
export function roomWindowLayout(edges: readonly [PtM, PtM][], windows: readonly { at: PtM; dir: PtM; width: number }[]): FacadeLayout | null {
  const faces = facesOf(edges).filter((f) => f.L >= 1.2);
  if (!faces.length || !windows.length) return null;
  const openings: FacadeOpening[] = [];
  const onFace = (f: VolFace, q: PtM): { t: number; d: number } => {
    const v = sub(q, f.a);
    const t = v.x * f.u.x + v.y * f.u.y;
    return { t, d: Math.abs(v.x * f.n.x + v.y * f.n.y) };
  };
  for (const w of windows) {
    let best: { f: VolFace; t: number; d: number } | null = null;
    for (const f of faces) {
      const o = onFace(f, w.at);
      if (o.t < -0.05 || o.t > f.L + 0.05 || o.d > 0.6) continue;
      if (!best || o.d < best.d) best = { f, ...o };
    }
    if (!best) continue;
    const half = Math.min(w.width, best.f.L - 0.4) / 2;
    if (half < 0.25) continue;
    const t = Math.max(half + 0.1, Math.min(best.f.L - half - 0.1, best.t));
    openings.push({ kind: 'window', a: add(best.f.a, best.f.u, t - half), b: add(best.f.a, best.f.u, t + half), n: best.f.n, sill: 0.9, height: 1.5 });
  }
  if (!openings.length) return null;
  const longest = faces.reduce((m, f) => (f.L > m.L ? f : m), faces[0]!);
  const c = longest.L / 2;
  const cores: FacadeCoreFace[] = [{ a: add(longest.a, longest.u, c - 0.8), b: add(longest.a, longest.u, c + 0.8), n: longest.n }];
  // Fenster im Eingang entfallen
  const kept = openings.filter((o) => o.n !== longest.n || Math.abs(len(sub(o.a, longest.a)) - c) > 1.4 && Math.abs(len(sub(o.b, longest.a)) - c) > 1.4);
  return { outline: [], openings: kept, freisitze: [], cores, galleries: [], facadeEdges: faces.map((f) => ({ a: f.a, b: f.b, n: f.n })), source: 'variant' };
}

/** Bürobau ohne Grundriss (Dok. 121): Glasfeld je 1,35-m-Modul (1,25 m Glas, Brüstung 15 cm), Eingang in der Mitte der längsten Fläche */
export const OFFICE_MODULE = 1.35;
function officeProxyLayout(faces: VolFace[]): FacadeLayout | null {
  const openings: FacadeOpening[] = [];
  const cores: FacadeCoreFace[] = [];
  const longest = faces.reduce((m, f) => (f.L > m.L ? f : m), faces[0]!);
  for (const f of faces) {
    if (f.L < 1.2) continue;
    const n = Math.max(1, Math.round(f.L / OFFICE_MODULE));
    const axis = f.L / n;
    const entrance = f === longest ? Math.floor(n / 2) : -1;
    for (let k = 0; k < n; k++) {
      const c = (k + 0.5) * axis, w = axis - 0.1;
      if (k === entrance) cores.push({ a: add(f.a, f.u, c - w / 2), b: add(f.a, f.u, c + w / 2), n: f.n });
      else openings.push({ kind: 'window', a: add(f.a, f.u, c - w / 2), b: add(f.a, f.u, c + w / 2), n: f.n, sill: 0.15, height: 2.6 });
    }
  }
  if (!openings.length && !cores.length) return null;
  return { outline: [], openings, freisitze: [], cores, galleries: [], facadeEdges: faces.filter((f) => f.L >= 1.2).map((f) => ({ a: f.a, b: f.b, n: f.n })), source: 'variant' };
}

const partInput = (p: FacadeStackPart, flatRoof: boolean, proxy?: string, office = false): FacadeBlockInput => {
  let z = p.z0;
  const floors = p.floorHeights.map((h) => {
    const f = { z, h, commercial: false };
    z += h;
    return f;
  });
  const edges = ringEdges(p.polygon);
  return { layout: proxy ? proxyLayout(edges, proxy, { office }) : null, floors, edges, flatRoof };
};

/**
 * Fassade eines Gebäudes aus den wirksamen Plänen je Abschnitt; `meshDatas` = Volumen der Engine. Abschnitte ohne Grundriss
 * bekommen die geschlossene Wandschicht und das Dach, damit das Gebäude einheitlich aussieht.
 */
export function buildingFacade(blocks: readonly Block[], plans: readonly { blockIndex: number; variant: FpVariant }[], meshDatas?: readonly MeshData[], opt: FacadeOptions = {}): FacadeMeshes | null {
  const inputs: FacadeBlockInput[] = [];
  let any = false;
  blocks.forEach((bl, bi) => {
    const p = plans.find((x) => x.blockIndex === bi);
    let edges = volumeFaces(meshDatas, bi);
    let layout: FacadeLayout | null = null;
    if (p && p.variant.outline?.length) {
      const l = alignToVolume(facadeLayout(p.variant), edges);
      if (l.openings.length || l.freisitze.length) {
        layout = l;
        any = true;
      }
      if (!edges.length) edges = l.outline.map((q, i) => [q, l.outline[(i + 1) % l.outline.length]!] as [PtM, PtM]);
    }
    // ohne Grundriss: Achsraster (Proxy-Fassade) statt geschlossener Wandschicht
    if (!layout && opt.proxy !== false && edges.length && opt.lodgingWindows) {
      layout = roomWindowLayout(edges, opt.lodgingWindows(bi) ?? []);
      if (layout) any = true;
    }
    if (!layout && opt.proxy !== false && edges.length) {
      layout = proxyLayout(edges, `${opt.seed ?? ''}#${bi}`, opt.lodging ? { bay: opt.lodging.axis, balconyShare: 0 } : { office: opt.office });
      if (layout) any = true;
    }
    const roof = (bl as { roof?: { type?: string } }).roof;
    const all = blockFloors(bl);
    const lim = opt.floorsOf?.(bi);
    const cut = lim !== undefined && lim < all.length;
    // unter einem veränderten Geschoss endet der Abschnitt mit einer Dachfläche (Terrasse), darüber folgen die Stapelteile
    const dim = opt.dimRooms?.(bi);
    const flat = cut || !roof || roof.type === 'flat';
    const attic = flat ? null : opt.attic?.(bi);
    inputs.push({ layout, floors: cut ? all.slice(0, Math.max(0, lim)) : all, edges, flatRoof: flat, ...(dim?.size ? { dim } : {}), ...(attic ? { attic } : {}) });
    if (cut) for (const part of opt.parts ?? []) if (part.blockIndex === bi && part.modified && part.polygon.length >= 3) inputs.push(partInput(part, true, opt.office && opt.proxy !== false ? `${opt.seed ?? ''}#${bi}+` : undefined, opt.office));
  });
  const skin = opt.skin !== false;
  if (!any && !inputs.some((i) => i.edges.length)) return null;
  return composeFacade(inputs, opt.design, emptyMeshes(), opt.stats, skin, opt.record, { ...opt.context, rotation: opt.rotation ?? 0 });
}

/**
 * Wandschicht und Dach eines Gebäudes ohne Abschnitte (einfaches Volumen): Umriss und Geschosshöhen, bei einem Geschossstapel
 * dessen Teile. Bei einer Färbung des Baukörpers (`skin = false`) bleiben Attika und Dachfläche.
 */
export function simpleFacade(outline: readonly PtM[], floorHeights: readonly number[], flatRoof: boolean, opt: Pick<FacadeOptions, 'parts' | 'design' | 'skin' | 'stats' | 'record' | 'rotation' | 'context' | 'proxy' | 'seed' | 'attic' | 'office'> = {}): FacadeMeshes | null {
  const proxy = (k: string | number) => (opt.proxy === false ? undefined : `${opt.seed ?? ''}#${k}`);
  const parts = (opt.parts ?? []).filter((p) => p.polygon.length >= 3 && p.floorHeights.length);
  let inputs: FacadeBlockInput[];
  if (parts.length) {
    const top = Math.max(...parts.map((p) => p.z0 + p.floorHeights.reduce((a, h) => a + h, 0)));
    // Bürobau: auch aufgesetzte Teile verglast (keine geschlossenen Fassaden außer am Kern)
    inputs = parts.map((p, i) => partInput(p, p.modified || p.z0 + p.floorHeights.reduce((a, h) => a + h, 0) < top - 1e-3 || flatRoof, p.modified && !opt.office ? undefined : proxy(i), opt.office));
  } else {
    if (outline.length < 3 || !floorHeights.length) return null;
    inputs = [partInput({ blockIndex: null, z0: 0, polygon: outline, modified: false, floorHeights }, flatRoof, proxy(0), opt.office)];
    const attic = flatRoof ? null : opt.attic?.(null);
    if (attic) inputs[0] = { ...inputs[0]!, attic };
  }
  return composeFacade(inputs, opt.design, emptyMeshes(), opt.stats, opt.skin !== false, opt.record, { ...opt.context, rotation: opt.rotation ?? 0 });
}
