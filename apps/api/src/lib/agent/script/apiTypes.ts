/**
 * API-Doku bei Bedarf (Dok. 88 §6): TypeScript-Deklarationen je Modul für `read_api_types`. Die Eingabetypen der
 * schreibenden Aufrufe werden aus den JSON-Schemas der Chat-Werkzeuge erzeugt – Doku und Prüfung bleiben gleich.
 */
import type { ToolSpec } from '../tools.js';
import { SCRIPT_API_VERSION, SCRIPT_HINTS } from './scriptLog.js';

export const API_MODULES = ['overview', 'scene', 'geom', 'build', 'zone', 'examples'] as const;
export type ApiModule = (typeof API_MODULES)[number];

type J = Record<string, any>;

/** JSON-Schema → kompakter TypeScript-Typ mit Beschreibungen als Kommentar */
export function schemaToTs(s: J, indent = ''): string {
  if (!s || typeof s !== 'object') return 'unknown';
  if (s.anyOf) return (s.anyOf as J[]).map((x) => schemaToTs(x, indent)).join(' | ');
  if (s.enum) return (s.enum as unknown[]).map((v) => JSON.stringify(v)).join(' | ');
  switch (s.type) {
    case 'string':
      return 'string';
    case 'number':
      return 'number';
    case 'integer':
      return 'number /* integer */';
    case 'boolean':
      return 'boolean';
    case 'null':
      return 'null';
    case 'array':
      return `Array<${schemaToTs(s.items ?? {}, indent)}>`;
    case 'object': {
      const props = (s.properties ?? {}) as Record<string, J>;
      const req = new Set<string>(s.required ?? []);
      const inner = indent + '  ';
      const lines = Object.entries(props).map(([k, v]) => {
        const doc = v.description ? `${inner}/** ${String(v.description).replace(/\*\//g, '*\\/')} */\n` : '';
        return `${doc}${inner}${k}${req.has(k) ? '' : '?'}: ${schemaToTs(v, inner)};`;
      });
      return lines.length ? `{\n${lines.join('\n')}\n${indent}}` : 'Record<string, never>';
    }
    default:
      return 'unknown';
  }
}

const OVERVIEW = `// PLOTRA script API – overview
// A script is plain JavaScript (ES2020, no imports, no async/await needed: every call returns its result directly).
// It runs against a COPY of the open scenario; only when the whole script succeeds is the result saved, once.
// Errors thrown by a call (e.g. a building leaves the zone) stop the script unless you catch them – then nothing is saved.
// Coordinates everywhere: metres, x = east, y = north, origin = centre of the site (same as positions in get_scenario).
// Globals: scene (read), geom (geometry helpers), build (create/change/remove buildings), zone (generator), log(...).
// Deterministic: Math.random has a fixed seed, Date is fixed.
// Limits: 20 000 characters, 2 s computing time (time inside PLOTRA calls is not counted), 200 changes, 2 000 calls.
// The value of a final \`return\` is passed back to you. Use log() for short notes (≤ 4 KB in total).
// Modules for read_api_types: scene, geom, build, zone, examples.`;

const SCENE = `declare const scene: {
  /** Generative zones, site boundary and other zones. polygon relative to the site centre. streetEdges = indices of polygon edges that touch a street. streets = the same edges with outward compass side, half street width and the street name from the map (null when unknown) – use them for "along X-Straße" or "at the corner of X and Y". */
  zones(): Array<{ id: string; kind: 'generative-zone' | 'site-boundary' | string; name: string | null; area: number; centre: Pt; polygon: Pt[]; streetEdges: number[]; streets: Array<{ edge: number; faces: string; length: number; halfWidth: number; name: string | null }> }>;
  /** The site (site boundary, else the generative zone) or null. */
  site(): { polygon: Pt[]; area: number } | null;
  /** Buildings of the scenario. outline = footprint polygon (world, relative to the site centre). */
  buildings(filter?: { minFloors?: number; maxFloors?: number; zoneId?: string; ids?: string[] }): Building[];
  building(id: string): Building;
  /** Key figures right now (inside the script they already include your changes). */
  stats(): { gfa: number | null; far: number | null; siteCoverage: number | null; units: number | null; buildings: number; maxHeight: number };
  /** Abstandsflächen (§ 6 MBO/SächsBO) of all buildings right now. */
  setbacks(): { violations: number; buildings: Array<{ buildingId: string; issues: string[]; maxDepth: number }> } | null;
  /** Neighbouring buildings (context) within radius m of the site (default 80), nearest first, max 60. */
  neighbours(radius?: number): Array<{ id: string; polygon: Pt[]; height: number; distance: number }>;
};
type Pt = { x: number; y: number };
type Building = {
  id: string; type: 'building'; locked: boolean;
  detailing: 'detailed (with unit plans)' | 'basic' | 'volume';
  floors: number; height: number; gfa: number | null;
  position: { east: number; north: number; direction: string };
  outline: Pt[];
  footprint: 'line' | 'polygon';
  sections?: Array<{ index: number; floors: number; roof: string; length: number; position: { east: number; north: number; direction: string } }>;
  stack?: unknown[];
};`;

const GEOM = `declare const geom: {
  area(poly: Pt[]): number;
  centroid(poly: Pt[]): Pt;
  bbox(poly: Pt[]): { minX: number; minY: number; maxX: number; maxY: number; width: number; height: number };
  translate(poly: Pt[], dx: number, dy: number): Pt[];
  /** degrees counter-clockwise, about the centroid unless given */
  rotate(poly: Pt[], deg: number, about?: Pt): Pt[];
  /** shortest distance between points/polygons (0 if one contains the other) */
  distance(a: Pt | Pt[], b: Pt | Pt[]): number;
  /** point (or every point of a polygon) inside poly */
  inside(pt: Pt | Pt[], poly: Pt[]): boolean;
  /** offset outwards (d > 0) or inwards (d < 0) */
  offset(poly: Pt[], d: number): Pt[];
  /** point on edge \`edge\` at share t (0…1) */
  alongEdge(poly: Pt[], edge: number, t: number): Pt;
  /** edges with length, direction (deg from east, ccw), outward compass side ('N','NE',…) and midpoint */
  edges(poly: Pt[]): Array<{ index: number; from: Pt; to: Pt; length: number; angle: number; faces: string; mid: Pt }>;
  /** rectangle around a centre, rotated by deg */
  rect(cx: number, cy: number, w: number, h: number, deg?: number): Pt[];
};
type Pt = { x: number; y: number };`;

const EXAMPLES = `// 1) Four twisted octagonal towers in a row, each two floors higher
const z = scene.zones().find(z => z.kind === 'generative-zone') || scene.zones()[0];
const b = geom.bbox(z.polygon);
const step = (b.width - 30) / 3;
for (let i = 0; i < 4; i++) {
  build.custom({ shape: { type: 'regularPolygon', sides: 8, diameter: 20 }, floors: 5 + 2 * i,
    position: { east: b.minX + 15 + i * step, north: (b.minY + b.maxY) / 2 }, rotation: 0,
    stack: [{ type: 'drehung', degPerFloor: 3 }] });
}
return scene.stats();

// 2) Set-back top floor on every building with more than 6 floors
for (const bl of scene.buildings({ minFloors: 7 })) {
  if (!bl.locked) build.update(bl.id, { stack: [{ type: 'staffel', floors: 1, depth: 2, keepCoreSide: true }] });
}

// 3) Slab along the longest street edge, tower 12 m beside its east end
const site = scene.zones()[0];
const e = geom.edges(site.polygon).filter(e => site.streetEdges.includes(e.index)).sort((a, b) => b.length - a.length)[0];
const slab = build.custom({ shape: { type: 'rectangle', length: Math.min(60, e.length - 10), depth: 13 }, floors: 5,
  rotation: e.angle, position: geom.translate([e.mid], 0, 0)[0], towards: e.faces, margin: 3 });
log('slab', slab.id, slab.gfa);

// 4) Try a variant of densities and keep the one that meets the target (errors are caught, nothing else changes)
for (const far of [2.4, 2.1, 1.8]) {
  try { zone.generate({ targetFloorAreaRatio: far, parking: { type: 'undergroundGarage', spotsPerUnit: 0.8 } }); }
  catch (err) { log('FAR', far, 'failed:', err.message); continue; }
  if (scene.setbacks().violations === 0) { log('FAR', far, 'ok'); break; }
}`;

export function apiTypes(module: ApiModule, tool: (name: string) => ToolSpec | undefined): string {
  const ts = (name: string) => {
    const t = tool(name);
    return t ? schemaToTs(t.input_schema as J) : 'unknown';
  };
  switch (module) {
    case 'overview':
      return `${OVERVIEW}\n// API version ${SCRIPT_API_VERSION}. Known pitfalls (from scripts that failed before):\n${SCRIPT_HINTS.map((h) => `// - ${h}`).join('\n')}`;
    case 'scene':
      return SCENE;
    case 'geom':
      return GEOM;
    case 'build':
      return `declare const build: {
  /** New building of a given shape. Same rules as create_custom_building – but \`position\` is relative to the SITE centre here (like all script coordinates). Returns the new building (id, gfa, height, setbacks, notes). Without position and rotation it places itself inside the zone (zone-edge directions, nearest to the centre); with a position it shifts up to 6 m. Throws when it fits nowhere (the message gives the size that would fit) or overlaps (set replaceExisting to clear unlocked buildings in the way). */
  custom(input: CustomBuildingInput): { id: string; building: object; gfa: number; height: number; rotation: number; scenarioFAR: number; setbacks?: { violations: number; issues: string[]; maxDepth: number }; notes: string[] };
  /** Change floors, floor height, roof, stack or plasticity (same as update_building, without buildingId). */
  update(id: string, patch: UpdateBuildingPatch): { ok: true; building: object };
  /** Remove buildings (locked ones stay). */
  remove(ids: string | string[]): { ok: true; deleted: string[]; keptLocked: string[] };
  /** Split one section of a detailed building off as a point house with inner core. */
  toTower(id: string, sectionIndex: number, extend?: number): { ok: true; tower: object; rest: object[] };
  /** Facade design of one building or 'all' (same fields as set_facade_design). */
  facade(idOrAll: string | 'all', patch: FacadePatch): { ok: true; buildings: string[] };
  /** Unit plans (Typengrundrisse) for massing buildings, e.g. after build.custom: line buildings get units, compact polygons a fan division. mix in percent. Same as plan_units. */
  planUnits(ids: string | string[] | 'all', mix?: { studio?: number; oneBed?: number; twoBed?: number; threeBed?: number; fourBed?: number }): { ok: true; results: Array<{ id: string; ok: boolean; message?: string }>; scenario: { units: number; GFA: number; NIA: number; FAR: number; requiredSpots: number } };
};
type CustomBuildingInput = ${ts('create_custom_building')};
type UpdateBuildingPatch = Omit<${ts('update_building')}, 'buildingId'>;
type FacadePatch = Omit<${ts('set_facade_design')}, 'buildingId' | 'allBuildings'>;`;
    case 'zone':
      return `declare const zone: {
  /** Run PLOTRA's generator on a zone (blocks, slabs, point houses with unit plans and parking), replacing the unlocked buildings on it. zoneId defaults to the only generative zone. Needs the density and parking from the user/brief. */
  generate(input: GenerateInput): { ok: true; buildings: object[]; messages: string[]; result: { GFA: number; FAR: number; units: number; siteCoverage: number; parkingSpots: number; requiredSpots: number } };
};
type GenerateInput = Omit<${ts('generate_zone')}, 'zoneId'> & { zoneId?: string };`;
    case 'examples':
      return EXAMPLES;
  }
}
