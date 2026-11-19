// Steigung auf den Alltagswegen (Eignungsprofil Stufe 5, Profil Senioren): Höhen aus den offenen AWS Terrain Tiles (Terrarium-
// Kodierung, Höhe = R·256 + G + B/256 − 32768 m; Mapzen/Joerd, Quellen u. a. SRTM, EU-DEM, Landesmodelle – dieselben Kacheln, die
// der Browser für die Kartenebene „Gelände“ lädt). Abgetastet entlang der berechneten Fußwege des Standort-Plans zu Hausarzt,
// Apotheke, Supermarkt und Haltestelle.
//
// Kacheln: Zoom 14 (≈ 6 m je Pixel in Mitteleuropa; die Daten selbst sind oft 30 m fein), auf der Platte zwischengespeichert
// (`<Datenordner>/terrain/14/x/y.png`, die Kacheln ändern sich nicht), dekodiert im Speicher gemerkt. Gesendet werden nur
// Kachelnummern, keine Projektdaten.
//
// Rechnung (routeGrade): Weg alle 5 m abgetastet (bilinear zwischen den Pixelmitten); Stellen auf Brücken und in Tunneln (≤ 4 m
// von einem so gekennzeichneten Straßenstück) werden übersprungen und linear überbrückt – das Geländemodell zeigt dort den Grund
// unter der Brücke. Maßgebend ist das steilste 50-m-Stück (kürzere Stücke löst das Modell nicht auf), in beide Richtungen
// (hin und zurück); dazu der größere von Anstieg und Abstieg (der Rückweg steigt den Abstieg hinauf).
import fs from 'node:fs';
import path from 'node:path';
import type { LonLat } from './types.js';

export const TERRAIN_ZOOM = 14;
const TILE = 256;
export const terrainUrl = (z: number, x: number, y: number) => `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${x}/${y}.png`;
export const TERRAIN_SOURCE_NAME = 'AWS Terrain Tiles (Mapzen/Joerd; SRTM, EU-DEM u. a.)';

/** Abtastschritt entlang des Wegs (m) */
export const GRADE_STEP_M = 5;
/** Länge des Stücks, über das die Steigung gemessen wird (m) */
export const GRADE_WINDOW_M = 50;
/** Abstand zu Brücken- und Tunnelstücken, ab dem eine Abtaststelle zählt (m) */
const BRIDGE_SKIP_M = 4;

/* ------------------------------------------------------------------ */
/* Kacheln                                                             */
/* ------------------------------------------------------------------ */

/** Kachelpixel (global, Pixelmitten bei x + 0,5) eines Orts */
export function lonLatToPixel([lon, lat]: LonLat, z: number): { px: number; py: number } {
  const n = 2 ** z * TILE;
  const s = Math.sin((lat * Math.PI) / 180);
  return { px: ((lon + 180) / 360) * n, py: (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n };
}

export const tileKey = (z: number, x: number, y: number) => `${z}/${x}/${y}`;

/** Terrarium-RGB(A) → Höhen (m) */
export function decodeTerrarium(rgba: ArrayLike<number>, width: number, height: number, channels = 4): Float32Array {
  const out = new Float32Array(width * height);
  for (let i = 0; i < out.length; i++) {
    const o = i * channels;
    out[i] = rgba[o]! * 256 + rgba[o + 1]! + rgba[o + 2]! / 256 - 32768;
  }
  return out;
}

export type HeightAt = (p: LonLat) => number | null;

/** Höhe an einem Ort, bilinear zwischen den Pixelmitten, auch über Kachelgrenzen; null, wenn eine Kachel fehlt */
export function heightSampler(tiles: ReadonlyMap<string, Float32Array | null>, z = TERRAIN_ZOOM): HeightAt {
  const at = (gx: number, gy: number): number | null => {
    const tx = Math.floor(gx / TILE);
    const ty = Math.floor(gy / TILE);
    const t = tiles.get(tileKey(z, tx, ty));
    if (!t) return null;
    return t[(gy - ty * TILE) * TILE + (gx - tx * TILE)]!;
  };
  return (p) => {
    const { px, py } = lonLatToPixel(p, z);
    const fx = px - 0.5;
    const fy = py - 0.5;
    const x0 = Math.floor(fx);
    const y0 = Math.floor(fy);
    const ax = fx - x0;
    const ay = fy - y0;
    const h00 = at(x0, y0), h10 = at(x0 + 1, y0), h01 = at(x0, y0 + 1), h11 = at(x0 + 1, y0 + 1);
    if (h00 === null || h10 === null || h01 === null || h11 === null) return null;
    return (h00 * (1 - ax) + h10 * ax) * (1 - ay) + (h01 * (1 - ax) + h11 * ax) * ay;
  };
}

/** Kacheln, die ein Rechteck (lon/lat) berührt, plus ein Pixel Rand für die bilineare Abtastung */
export function tilesFor(bounds: [number, number, number, number], z = TERRAIN_ZOOM): { x: number; y: number }[] {
  const a = lonLatToPixel([bounds[0], bounds[3]], z);
  const b = lonLatToPixel([bounds[2], bounds[1]], z);
  const out: { x: number; y: number }[] = [];
  for (let x = Math.floor((a.px - 1) / TILE); x <= Math.floor((b.px + 1) / TILE); x++)
    for (let y = Math.floor((a.py - 1) / TILE); y <= Math.floor((b.py + 1) / TILE); y++) out.push({ x, y });
  return out;
}

export interface TerrainDeps {
  fetch: typeof fetch;
  /** Platten-Zwischenspeicher; null = keiner */
  cacheDir: string | null;
  timeoutMs: number;
}

/** dekodierte Kacheln im Speicher (≈ 256 kB je Kachel) */
const memo = new Map<string, Float32Array>();
const MEMO_MAX = 96;

async function decodePng(buf: Buffer): Promise<Float32Array> {
  const { createCanvas, loadImage } = await import('@napi-rs/canvas');
  const img = await loadImage(buf);
  const c = createCanvas(TILE, TILE);
  const g = c.getContext('2d');
  g.imageSmoothingEnabled = false;
  g.drawImage(img, 0, 0, TILE, TILE);
  return decodeTerrarium(g.getImageData(0, 0, TILE, TILE).data, TILE, TILE);
}

/** eine Kachel: Speicher → Platte → Netz; null, wenn sie nicht zu bekommen ist */
async function loadTile(z: number, x: number, y: number, deps: TerrainDeps): Promise<Float32Array | null> {
  const key = tileKey(z, x, y);
  const hit = memo.get(key);
  if (hit) return hit;
  const file = deps.cacheDir ? path.join(deps.cacheDir, String(z), String(x), `${y}.png`) : null;
  let buf: Buffer | null = null;
  if (file) {
    try {
      buf = fs.readFileSync(file);
    } catch {
      /* noch nicht geladen */
    }
  }
  if (!buf) {
    const r = await deps.fetch(terrainUrl(z, x, y), { headers: { 'User-Agent': 'PLOTRA-Eignungsprofil/1.0' }, signal: AbortSignal.timeout(deps.timeoutMs) });
    if (!r.ok) return null;
    buf = Buffer.from(await r.arrayBuffer());
    if (file) {
      try {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(`${file}.part`, buf);
        fs.renameSync(`${file}.part`, file);
      } catch {
        /* Platte voll o. Ä.: ohne Zwischenspeicher weiter */
      }
    }
  }
  const h = await decodePng(buf);
  memo.set(key, h);
  if (memo.size > MEMO_MAX) memo.delete(memo.keys().next().value!);
  return h;
}

/** Kacheln eines Rechtecks laden (parallel, je Kachel eine Wiederholung); Fehlschläge als null */
export async function loadTerrain(bounds: [number, number, number, number], deps: TerrainDeps, z = TERRAIN_ZOOM): Promise<Map<string, Float32Array | null>> {
  const out = new Map<string, Float32Array | null>();
  await Promise.all(
    tilesFor(bounds, z).map(async ({ x, y }) => {
      let h: Float32Array | null = null;
      for (let i = 0; i < 2 && !h; i++) {
        try {
          h = await loadTile(z, x, y, deps);
        } catch {
          h = null;
        }
      }
      out.set(tileKey(z, x, y), h);
    }),
  );
  return out;
}

/* ------------------------------------------------------------------ */
/* Steigung entlang eines Wegs                                         */
/* ------------------------------------------------------------------ */

export interface XY {
  x: number;
  y: number;
}

export interface RouteGrade {
  /** steilstes Stück über GRADE_WINDOW_M (%, beide Richtungen) */
  maxGrade: number;
  /** größerer Wert von Anstieg und Abstieg entlang des Wegs (m) */
  climb: number;
  /** Weglänge (m) */
  length: number;
  /** Höhen am Anfang und Ende (m) */
  from: number;
  to: number;
}

/**
 * Steigung eines Wegs (lokale Meter). `height` liefert die Höhe eines lokalen Punkts (null = keine Daten), `skip` markiert Stellen
 * auf Brücken bzw. in Tunneln (übersprungen, linear überbrückt). null, wenn weniger als die Hälfte der Stellen eine Höhe hat.
 */
export function routeGrade(pts: readonly XY[], height: (p: XY) => number | null, skip?: (p: XY) => boolean, step = GRADE_STEP_M, window = GRADE_WINDOW_M): RouteGrade | null {
  if (pts.length < 2) return null;
  // abtasten
  const d: number[] = [];
  const h: (number | null)[] = [];
  let acc = 0;
  let carry = 0;
  const sample = (p: XY, at: number) => {
    d.push(at);
    h.push(skip?.(p) ? null : height(p));
  };
  sample(pts[0]!, 0);
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1]!;
    const b = pts[i]!;
    const l = Math.hypot(b.x - a.x, b.y - a.y);
    if (l < 1e-9) continue;
    let t = step - carry;
    while (t <= l) {
      sample({ x: a.x + ((b.x - a.x) * t) / l, y: a.y + ((b.y - a.y) * t) / l }, acc + t);
      t += step;
    }
    carry = l - (t - step);
    acc += l;
  }
  if (acc - d[d.length - 1]! > 0.5) sample(pts[pts.length - 1]!, acc);
  const known = h.filter((v) => v !== null).length;
  if (known < Math.max(2, h.length / 2)) return null;
  // Lücken linear überbrücken, an den Enden waagrecht fortsetzen
  const z: number[] = new Array(h.length);
  let last = -1;
  for (let i = 0; i < h.length; i++) {
    if (h[i] === null) continue;
    if (last < 0) for (let k = 0; k < i; k++) z[k] = h[i]!;
    else for (let k = last + 1; k < i; k++) z[k] = h[last]! + ((h[i]! - h[last]!) * (d[k]! - d[last]!)) / (d[i]! - d[last]!);
    z[i] = h[i]!;
    last = i;
  }
  for (let k = last + 1; k < h.length; k++) z[k] = h[last]!;
  // steilstes Stück
  let maxGrade = 0;
  if (acc <= window) maxGrade = acc > 0 ? Math.abs(z[z.length - 1]! - z[0]!) / acc : 0;
  else {
    let j = 0;
    for (let i = 0; i < z.length; i++) {
      while (j < z.length && d[j]! - d[i]! < window) j++;
      if (j >= z.length) break;
      maxGrade = Math.max(maxGrade, Math.abs(z[j]! - z[i]!) / (d[j]! - d[i]!));
    }
  }
  let up = 0;
  let down = 0;
  for (let i = 1; i < z.length; i++) {
    const dz = z[i]! - z[i - 1]!;
    if (dz > 0) up += dz;
    else down -= dz;
  }
  const r1 = (v: number) => Math.round(v * 10) / 10;
  return { maxGrade: r1(maxGrade * 100), climb: r1(Math.max(up, down)), length: Math.round(acc), from: r1(z[0]!), to: r1(z[z.length - 1]!) };
}

/** Stellen auf Brücken und in Tunneln: Abstand zu den Stücken unter BRIDGE_SKIP_M */
export function bridgeSkip(segments: readonly (readonly XY[])[]): (p: XY) => boolean {
  if (!segments.length) return () => false;
  return (p) => {
    for (const line of segments) {
      for (let i = 1; i < line.length; i++) {
        const a = line[i - 1]!;
        const b = line[i]!;
        const abx = b.x - a.x, aby = b.y - a.y;
        const l2 = abx * abx + aby * aby;
        const t = l2 > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * abx + (p.y - a.y) * aby) / l2)) : 0;
        if (Math.hypot(p.x - a.x - abx * t, p.y - a.y - aby * t) <= BRIDGE_SKIP_M) return true;
      }
    }
    return false;
  };
}

/** Nur für Tests: Speicher leeren */
export function clearTerrainMemo(): void {
  memo.clear();
}
