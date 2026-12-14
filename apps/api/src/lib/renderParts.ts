/**
 * Bauteilkarte fürs KI-Rendering (Dok. 115 Stufe A): Der Browser rendert dieselbe Ansicht ein drittes Mal, jede Fläche eines
 * geplanten Gebäudes in einer eigenen, exakten Kennfarbe (ohne Kantenglättung, ohne Licht) – eine Farbe je Gebäude × Bauteil ×
 * Material. Diese Karte geht NIE ans Modell (die farbige Karte färbte die Ergebnisse ein, Nutzer 02.12./10.12.2026). Der Server
 * macht daraus:
 *
 * - eine Bauteiltabelle als Text: je Gebäude die Bauteile mit Material und – für Flächen – Bildbereichen im Boxformat von Gemini
 *   `[ymin, xmin, ymax, xmax]` (0–1000);
 * - die Materialtreue: Passt die Farbe jeder Fläche im Ergebnis zu ihrem Material? (grobe Farbklassen, siehe materialFidelity)
 */
import { createCanvas, loadImage } from '@napi-rs/canvas';

/** Bauteile der Karte; Flächenbauteile bekommen Bildbereiche, die übrigen werden nur je Gebäude genannt */
export const PART_KINDS = ['walls', 'trim', 'roof', 'awnings', 'terrace', 'pv', 'slabs', 'frames', 'glazing', 'railings', 'sills', 'doors'] as const;
export type PartKind = (typeof PART_KINDS)[number];
const AREA_PARTS: ReadonlySet<PartKind> = new Set(['walls', 'trim', 'roof', 'awnings', 'terrace', 'pv']);
/** Bauteile, deren Farbe die Materialtreue prüft (Glas, Rahmen, Geländer: zu klein oder spiegelnd) */
const CHECKED_PARTS: ReadonlySet<PartKind> = new Set(['walls', 'trim', 'roof']);

const PART_LABEL: Record<PartKind, string> = {
  walls: 'walls',
  trim: 'facade trim (plinth, bands, cornice)',
  roof: 'roof',
  awnings: 'awnings',
  terrace: 'roof terrace',
  pv: 'solar panels',
  slabs: 'balcony slabs',
  frames: 'window frames',
  glazing: 'glazing',
  railings: 'railings',
  sills: 'window sills',
  doors: 'entrance doors',
};

/**
 * Materialien der Fassadengestaltung (apps/web/src/lib/scene/facadeDesign.ts FACADE_MATS): Beschreibung fürs Modell und Grundfarbe
 * für die Materialtreue. Gleiche Kennungen und Texte wie im Web (dort in renderParts.test.ts gegen diese Datei geprüft).
 */
export const DESIGN_MATERIALS = {
  glass: ['clear glazing', '#7d9299'],
  railGlass: ['frameless glass balustrades', '#a9c2c4'],
  frame: ['anthracite window frames', '#3a4044'],
  frame_white: ['white window frames', '#eef0ed'],
  frame_wood: ['natural timber window frames', '#b08a5e'],
  frame_bronze: ['bronze anodised window frames', '#7a6248'],
  rail: ['dark steel railings', '#41474b'],
  sill: ['aluminium window sills', '#d0d5d1'],
  slab: ['light precast concrete slabs', '#e6eae7'],
  door: ['solid dark entrance doors', '#5d6468'],
  plaster_white: ['smooth white mineral render', '#f1f1ec'],
  plaster_warm: ['warm grey fine-grained render', '#d9d2c5'],
  plaster_sage: ['sage green mineral render', '#b9c4b4'],
  brick_red: ['red clinker brick in stretcher bond', '#a4573f'],
  brick_light: ['sand-coloured facing brick', '#cdbb9d'],
  brick_dark: ['dark anthracite clinker brick', '#4b4543'],
  concrete: ['fair-faced concrete with fine formwork joints', '#b4b6b2'],
  timber: ['vertical larch timber cladding', '#b9925f'],
  timber_grey: ['silver-grey weathered timber cladding', '#9c9a90'],
  metal_dark: ['dark standing-seam metal', '#454b4f'],
  metal_light: ['light anodised aluminium panels', '#c5cacb'],
  stone: ['light limestone cladding', '#cfc7b6'],
  textile_green: ['green fabric awnings', '#2f9e57'],
  textile_sand: ['sand-coloured fabric awnings', '#d8c7a2'],
  textile_terracotta: ['terracotta fabric awnings', '#c0694a'],
  roof_gravel: ['gravel-covered flat roof', '#c6c8c2'],
  roof_green: ['extensive green roof with sedum', '#8fae84'],
  roof_membrane: ['grey roofing membrane', '#8d9291'],
  roof_tile_red: ['red clay roof tiles', '#9c4b36'],
  roof_tile_dark: ['dark anthracite clay roof tiles', '#4d4a48'],
  roof_slate: ['natural slate roofing', '#4a5058'],
  roof_seam: ['grey standing-seam zinc roofing', '#7b8185'],
  pv: ['rows of dark photovoltaic panels on the flat roof', '#2c3b52'],
  deck: ['timber-decked roof terrace', '#a77d52'],
  glass_spandrel: ['dark enamelled spandrel glass', '#56656b'],
} as const satisfies Record<string, readonly [string, string]>;

/** Wandmaterial aus dem Render-Panel (FACADE_MATERIALS ohne „gemischt“/„wie gestaltet“) */
const PANEL_MATERIALS: Record<string, readonly [string, string | null]> = {
  redBrick: ['red clinker brick with fine light mortar joints, matt', '#a4573f'],
  lightBrick: ['light sand-coloured brick with matching joints, matt', '#cdbb9d'],
  whiteRender: ['smooth white mineral render, matt', '#f1f1ec'],
  woodCladding: ['vertical untreated larch timber cladding, evenly toned', '#b9925f'],
  glassAndSteel: ['glass curtain wall with slim dark steel mullions', null],
  zinc: ['standing-seam zinc in dark blue-grey, matt', '#5b6670'],
  concrete: ['smooth light grey fair-faced concrete with a regular formwork pattern', '#b4b6b2'],
};
/** Dachwahl aus dem Render-Panel (ROOFS ohne „auto“) */
const PANEL_ROOFS: Record<string, readonly [string, string]> = {
  gravel: ['light grey gravel', '#c6c8c2'],
  green: ['extensive green roof with low sedum planting', '#8fae84'],
  solar: ['rows of dark solar panels on a light membrane', '#2c3b52'],
  clayTile: ['red clay tiles', '#9c4b36'],
  standingSeam: ['dark grey standing-seam metal', '#5d6468'],
};

/** Kennung eines Materials in der Karte: `design:<FACADE_MATS-id>`, `panel:<FACADE_MATERIALS>`, `roof:<ROOFS>` */
export function materialInfo(ref: string): { text: string; colour: string | null } | null {
  const [ns, id] = ref.split(':') as [string, string | undefined];
  if (!id) return null;
  if (ns === 'design' && id in DESIGN_MATERIALS) {
    const [text, colour] = DESIGN_MATERIALS[id as keyof typeof DESIGN_MATERIALS];
    return { text, colour };
  }
  if (ns === 'panel' && PANEL_MATERIALS[id]) return { text: PANEL_MATERIALS[id]![0], colour: PANEL_MATERIALS[id]![1] };
  if (ns === 'roof' && PANEL_ROOFS[id]) return { text: PANEL_ROOFS[id]![0], colour: PANEL_ROOFS[id]![1] };
  return null;
}

/** Eintrag der Legende: Kennfarbe in der Karte → Gebäude, Bauteil, Material */
export interface PartLegendEntry {
  colour: string;
  building: string;
  part: PartKind;
  material: string;
}

/** Ergebnis der Auswertung je Eintrag (Gebäude von links nach rechts gezählt, ab 1) */
export interface PartRegion {
  building: number;
  part: PartKind;
  material: string;
  /** Anteil am Bild 0–1 */
  share: number;
  /** Bildbereiche `[ymin, xmin, ymax, xmax]` in 0–1000 (nur Flächenbauteile, größte zuerst, höchstens drei) */
  boxes: [number, number, number, number][];
}

const hex = (c: string) => parseInt(c.replace('#', ''), 16);

interface Decoded {
  w: number;
  h: number;
  /** Index der Legende je Pixel, −1 = keine Angabe */
  label: Int16Array;
}

/** Karte in natürlicher Größe lesen (kein Skalieren: das würde Kennfarben mischen); nur exakte Kennfarben zählen */
async function decodeMap(png: Buffer, legend: readonly PartLegendEntry[]): Promise<Decoded> {
  const img = await loadImage(png);
  const w = img.width;
  const h = img.height;
  const c = createCanvas(w, h);
  const g = c.getContext('2d');
  g.drawImage(img, 0, 0);
  const data = g.getImageData(0, 0, w, h).data;
  const index = new Map<number, number>();
  legend.forEach((e, i) => index.set(hex(e.colour), i));
  const label = new Int16Array(w * h).fill(-1);
  for (let p = 0; p < w * h; p++) {
    const k = (data[p * 4]! << 16) | (data[p * 4 + 1]! << 8) | data[p * 4 + 2]!;
    const i = index.get(k);
    if (i !== undefined) label[p] = i;
  }
  return { w, h, label };
}

/** Gebäude-Nummern: von links nach rechts, bei gleicher Lage von hinten nach vorn (wie facadesPerBuilding in renderPrompts.ts) */
export function numberBuildings(ids: readonly string[], positions: Readonly<Record<string, { x: number; y: number }>>): Map<string, number> {
  const known = [...new Set(ids)].filter((id) => positions[id]);
  known.sort((a, b) => positions[a]!.x - positions[b]!.x || positions[a]!.y - positions[b]!.y);
  return new Map(known.map((id, i) => [id, i + 1]));
}

/**
 * Karte auswerten: Anteil je Eintrag und – für Flächenbauteile – zusammenhängende Bereiche als Boxen. Bereiche werden auf einem
 * groben Raster gesucht (lange Seite 160 Zellen), Splitter unter 0,15 % der Zellen fallen weg. Einträge ohne Pixel fallen weg.
 */
export async function analysePartMap(
  png: Buffer,
  legend: readonly PartLegendEntry[],
  positions: Readonly<Record<string, { x: number; y: number }>>,
): Promise<PartRegion[]> {
  if (!legend.length) return [];
  const { w, h, label } = await decodeMap(png, legend);
  const counts = new Array<number>(legend.length).fill(0);
  for (let p = 0; p < label.length; p++) if (label[p]! >= 0) counts[label[p]!]!++;

  // grobes Raster: je Zelle der häufigste Eintrag (Zellen mit weniger als einem Drittel Pixel des Eintrags gelten als leer)
  const cell = Math.max(1, Math.ceil(Math.max(w, h) / 160));
  const gw = Math.ceil(w / cell);
  const gh = Math.ceil(h / cell);
  const grid = new Int16Array(gw * gh).fill(-1);
  const tally = new Map<number, number>();
  for (let gy = 0; gy < gh; gy++) {
    for (let gx = 0; gx < gw; gx++) {
      tally.clear();
      let n = 0;
      for (let y = gy * cell; y < Math.min(h, (gy + 1) * cell); y++)
        for (let x = gx * cell; x < Math.min(w, (gx + 1) * cell); x++) {
          n++;
          const l = label[y * w + x]!;
          if (l >= 0) tally.set(l, (tally.get(l) ?? 0) + 1);
        }
      let best = -1;
      let bestN = 0;
      for (const [l, k] of tally) if (k > bestN) [best, bestN] = [l, k];
      if (best >= 0 && bestN * 3 >= n) grid[gy * gw + gx] = best;
    }
  }
  const minCells = Math.max(2, Math.round(gw * gh * 0.0015));
  const boxesOf = new Map<number, { cells: number; box: [number, number, number, number] }[]>();
  const seen = new Uint8Array(gw * gh);
  const stack: number[] = [];
  for (let start = 0; start < grid.length; start++) {
    const l = grid[start]!;
    if (l < 0 || seen[start] || !AREA_PARTS.has(legend[l]!.part)) continue;
    let x0 = gw, y0 = gh, x1 = -1, y1 = -1, cells = 0;
    stack.push(start);
    seen[start] = 1;
    while (stack.length) {
      const p = stack.pop()!;
      const x = p % gw;
      const y = (p - x) / gw;
      cells++;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
      for (const q of [x > 0 ? p - 1 : -1, x < gw - 1 ? p + 1 : -1, y > 0 ? p - gw : -1, y < gh - 1 ? p + gw : -1]) {
        if (q >= 0 && !seen[q] && grid[q] === l) {
          seen[q] = 1;
          stack.push(q);
        }
      }
    }
    if (cells < minCells) continue;
    const box: [number, number, number, number] = [
      Math.round(((y0 * cell) / h) * 1000),
      Math.round(((x0 * cell) / w) * 1000),
      Math.min(1000, Math.round((((y1 + 1) * cell) / h) * 1000)),
      Math.min(1000, Math.round((((x1 + 1) * cell) / w) * 1000)),
    ];
    boxesOf.set(l, [...(boxesOf.get(l) ?? []), { cells, box }]);
  }

  const numbers = numberBuildings(
    legend.map((e) => e.building),
    positions,
  );
  const out: PartRegion[] = [];
  legend.forEach((e, i) => {
    const building = numbers.get(e.building);
    if (!counts[i] || !building || !materialInfo(e.material)) return;
    const boxes = (boxesOf.get(i) ?? []).sort((a, b) => b.cells - a.cells).slice(0, 3).map((b) => b.box);
    // Flächenbauteil ohne nennenswerten Bereich (nur Splitter im Bild): nicht nennen
    if (AREA_PARTS.has(e.part) && !boxes.length) return;
    out.push({ building, part: e.part, material: e.material, share: Math.round((counts[i]! / label.length) * 10000) / 10000, boxes });
  });
  return out.sort((a, b) => a.building - b.building || PART_KINDS.indexOf(a.part) - PART_KINDS.indexOf(b.part) || b.share - a.share);
}

const where = (box: [number, number, number, number]) => {
  const x = (box[1] + box[3]) / 2;
  return x < 333 ? 'left' : x > 667 ? 'right' : 'centre';
};

/**
 * Bauteiltabelle als Prompttext: je Gebäude eine Zeile mit Bauteil, Material und (für Flächen) Boxen. Höchstens 12 Gebäude und
 * rund `maxChars` Zeichen – wird es länger, fallen die Zeilen der Gebäude ganz rechts weg.
 */
export function partTableText(regions: readonly PartRegion[], maxChars = 1800): string | null {
  if (!regions.length) return null;
  const byBuilding = new Map<number, PartRegion[]>();
  for (const r of regions) byBuilding.set(r.building, [...(byBuilding.get(r.building) ?? []), r]);
  const rows: string[] = [];
  for (const [n, list] of [...byBuilding].sort((a, b) => a[0] - b[0]).slice(0, 12)) {
    const items = list.map((r) => {
      const text = materialInfo(r.material)!.text;
      const boxes = r.boxes.map((b) => `[${b.join(',')}]`).join(' ');
      return `${PART_LABEL[r.part]} – ${text}${boxes ? ` ${boxes}` : ''}`;
    });
    const first = list.flatMap((r) => r.boxes)[0];
    rows.push(`Building ${n}${first ? ` (${where(first)})` : ''}: ${items.join('; ')}.`);
  }
  const head = 'Materials by building part, read from the 3D model (boxes as [ymin, xmin, ymax, xmax] on the first image, 0–1000):';
  const tail = 'Every material stays on its part, inside its box and within the outline the first image shows; parts without a box follow the facade pattern of the first image.';
  let body = rows;
  while (body.length > 1 && [head, ...body, tail].join('\n').length > maxChars) body = body.slice(0, -1);
  return [head, ...body, tail].join('\n');
}

// ---------------------------------------------------------------- Materialtreue

/** sRGB-Hex bzw. Bytes → CIE L*a*b* (D65) */
function lab(r: number, g: number, b: number): [number, number, number] {
  const lin = (v: number) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const R = lin(r), G = lin(g), B = lin(b);
  const f = (t: number) => (t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116);
  const X = f((0.4124 * R + 0.3576 * G + 0.1805 * B) / 0.95047);
  const Y = f(0.2126 * R + 0.7152 * G + 0.0722 * B);
  const Z = f((0.0193 * R + 0.1192 * G + 0.9505 * B) / 1.08883);
  return [116 * Y - 16, 500 * (X - Y), 200 * (Y - Z)];
}
const labHex = (c: string) => lab((hex(c) >> 16) & 255, (hex(c) >> 8) & 255, hex(c) & 255);
const chroma = (l: readonly number[]) => Math.hypot(l[1]!, l[2]!);
const hueDeg = (l: readonly number[]) => ((Math.atan2(l[2]!, l[1]!) * 180) / Math.PI + 360) % 360;

/**
 * Passt eine gemessene Farbe (Median der Fläche im Ergebnis) zum Material? Bewusst grob, weil Licht, Schatten und Jahreszeit die
 * Fläche stark verändern: weiße/helle Materialien müssen hell und fast unbunt bleiben, dunkle dunkel, bunte (Ziegel, Holz, Grün)
 * im Farbton bis 45° daneben und nicht grau werden; mittlere Grautöne dürfen nicht bunt werden.
 */
export function colourMatches(expected: string, measured: readonly [number, number, number], hueTolerance = 45): boolean {
  const e = labHex(expected);
  const m = measured;
  const ce = chroma(e);
  const cm = chroma(m);
  if (ce >= 15) {
    const d = Math.abs(hueDeg(e) - hueDeg(m));
    return cm >= 7 && Math.min(d, 360 - d) <= hueTolerance;
  }
  if (e[0] >= 80) return m[0] >= 55 && cm <= 25;
  if (e[0] <= 40) return m[0] <= 60 && cm <= 30;
  return cm <= 25;
}

export interface MaterialFidelity {
  /** Anteil der geprüften Fläche, deren Farbe zum Material passt (0–1) */
  score: number;
  /** Flächen, die nicht passen (für Protokoll und spätere Nachbesserung, Dok. 115 §4.4) */
  misses: { building: number; part: PartKind; material: string }[];
}

/**
 * Materialtreue: Die Karte wird auf die Größe des Ergebnisses gebracht (nächster Nachbar über die Koordinaten, keine Mischung),
 * je geprüftem Eintrag werden die Pixel im Inneren der Fläche (nicht am Rand, 1 Kartenpixel Abstand) gesammelt und deren Median
 * in Lab gegen das Material geprüft. null, wenn keine prüfbare Fläche im Bild ist.
 */
export async function materialFidelity(
  result: Buffer,
  partMap: Buffer,
  legend: readonly PartLegendEntry[],
  positions: Readonly<Record<string, { x: number; y: number }>>,
): Promise<MaterialFidelity | null> {
  try {
    const map = await decodeMap(partMap, legend);
    const img = await loadImage(result);
    const scale = Math.min(1, 768 / Math.max(img.width, img.height));
    const rw = Math.max(8, Math.round(img.width * scale));
    const rh = Math.max(8, Math.round(img.height * scale));
    const c = createCanvas(rw, rh);
    const g = c.getContext('2d');
    g.drawImage(img, 0, 0, rw, rh);
    const px = g.getImageData(0, 0, rw, rh).data;
    const numbers = numberBuildings(
      legend.map((e) => e.building),
      positions,
    );
    const samples = new Map<number, number[][]>();
    const at = (x: number, y: number) => (x < 0 || y < 0 || x >= map.w || y >= map.h ? -2 : map.label[y * map.w + x]!);
    for (let y = 0; y < rh; y += 2) {
      for (let x = 0; x < rw; x += 2) {
        const mx = Math.floor(((x + 0.5) / rw) * map.w);
        const my = Math.floor(((y + 0.5) / rh) * map.h);
        const l = at(mx, my);
        if (l < 0) continue;
        const e = legend[l]!;
        if (!CHECKED_PARTS.has(e.part)) continue;
        // nur im Inneren der Fläche messen
        if (at(mx - 1, my) !== l || at(mx + 1, my) !== l || at(mx, my - 1) !== l || at(mx, my + 1) !== l) continue;
        const i = (y * rw + x) * 4;
        const list = samples.get(l) ?? [];
        list.push(lab(px[i]!, px[i + 1]!, px[i + 2]!));
        samples.set(l, list);
      }
    }
    let total = 0;
    let good = 0;
    const misses: MaterialFidelity['misses'] = [];
    for (const [l, list] of samples) {
      const e = legend[l]!;
      const info = materialInfo(e.material);
      const building = numbers.get(e.building);
      if (!info?.colour || !building || list.length < 12) continue;
      const med = (k: number) => list.map((v) => v[k]!).sort((a, b) => a - b)[list.length >> 1]!;
      // Gründächer schwanken echt zwischen Grün und Sedum-Braun (Probe 10.12.: Median ockerbraun) – weiterer Farbtonbereich
      const ok = colourMatches(info.colour, [med(0), med(1), med(2)], /green/.test(e.material) ? 100 : 45);
      total += list.length;
      if (ok) good += list.length;
      else misses.push({ building, part: e.part, material: e.material });
    }
    if (!total) return null;
    return { score: Math.round((good / total) * 1000) / 1000, misses };
  } catch {
    return null;
  }
}
