// IFC4-Export im Browser (Dok. 85 §5; Vorbild Planimetric, eigener abhängigkeitsfreier Schreiber wie der Massenstudien-Export
// des Servers, der das alte Modell liest und nicht ins Web-Bundle darf). Aus den Szenario-Objekten:
//   IfcProject → IfcSite (Referenzpunkt als Breite/Länge) → IfcBuilding je Gebäude → IfcBuildingStorey je Geschosshöhe
//   - je Abschnitt und Geschoss ein Volumen (IfcBuildingElementProxy, Extrusion des Abschnittsumrisses), Nutzung als ObjectType
//   - Wohnungen der Teilung als IfcSpace (Extrusion des Wohnungsumrisses, Name = Wohnungstyp)
//   - geneigte Dächer als IfcRoof (Flächenmodell aus denselben Dreiecken wie das 3D)
// Koordinaten in Metern, x Ost, y Nord, z oben, Ursprung = Referenzpunkt des Projekts.
import type { BuildingObject, PlotraObject, Point2, Roof } from '../types';
import { blockPolygon, footprintPolygon, transformPoints } from '../util/geo';
import { blockFloors } from '../scene/facade3d';
import { meshOutline } from '../scene/unitOutline';
import { roofCaps, roofTriangles } from '../scene/roofs';
import { polygonRoofTriangles } from '../scene/skeletonRoof';
import { ringArea } from '../workspace/floorPlan';

export interface IfcExportOptions {
  projectName: string;
  /** Referenzpunkt [lon, lat] (WGS 84) */
  lonLat: [number, number];
  /** Zeitstempel ISO 8601 (Standard: jetzt) */
  isoNow?: string;
  /** Anzeigename je Gebäude */
  buildingName?: (b: BuildingObject) => string;
  /** Übersetzung der Nutzung (ObjectType) */
  label?: (s: string) => string;
}

/** IFC-Zeichenkette (ISO 10303-21): Apostroph verdoppeln, alles außerhalb von ASCII als \X2\…\X0\ */
export function ifcString(s: string): string {
  let out = '';
  let wide = '';
  const flush = () => {
    if (wide) out += `\\X2\\${wide}\\X0\\`;
    wide = '';
  };
  for (const ch of s) {
    const c = ch.codePointAt(0)!;
    if (c >= 32 && c <= 126) {
      flush();
      out += ch === "'" ? "''" : ch === '\\' ? '\\\\' : ch;
    } else {
      for (let i = 0; i < ch.length; i++) wide += ch.charCodeAt(i).toString(16).toUpperCase().padStart(4, '0');
    }
  }
  flush();
  return `'${out}'`;
}

const GUID_CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_$';
/** Deterministische IFC-GlobalId (22 Zeichen, komprimierte GUID) aus einem Schlüssel – gleicher Export, gleiche Ids */
export function ifcGuid(key: string): string {
  let h1 = 0x811c9dc5, h2 = 0x01000193, h3 = 0x9e3779b9, h4 = 0x85ebca6b;
  for (let i = 0; i < key.length; i++) {
    const c = key.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193);
    h2 = Math.imul(h2 ^ c, 0x5bd1e995);
    h3 = Math.imul(h3 ^ c, 0x27d4eb2f);
    h4 = Math.imul(h4 ^ c, 0x165667b1);
  }
  const words = [h1, h2, h3, h4].map((h) => h >>> 0);
  let out = GUID_CHARS[words[0]! % 4]!; // erstes Zeichen nur 0–3 (128 Bit)
  let k = 0;
  for (let i = 1; i < 22; i++) {
    const w = words[k % 4]!;
    out += GUID_CHARS[(w >>> ((i * 6) % 26)) & 63]!;
    words[k % 4] = Math.imul(w ^ (w >>> 13), 0x5bd1e995) >>> 0;
    k++;
  }
  return out;
}

const num = (x: number) => {
  const r = Math.round(x * 1e4) / 1e4;
  const s = String(r === 0 ? 0 : r);
  return s.includes('.') || s.includes('e') ? s : `${s}.`;
};

/** Winkel in Grad → IfcCompoundPlaneAngleMeasure (Grad, Minuten, Sekunden, Millionstel) */
function compound(deg: number): string {
  const sign = deg < 0 ? -1 : 1;
  let a = Math.abs(deg);
  const d = Math.floor(a);
  a = (a - d) * 60;
  const m = Math.floor(a);
  a = (a - m) * 60;
  const s = Math.floor(a);
  const u = Math.round((a - s) * 1e6);
  return `(${sign * d},${sign * m},${sign * s},${sign * u})`;
}

const ccw = (r: Point2[]): Point2[] => (r.reduce((s, p, i) => s + p.x * r[(i + 1) % r.length]!.y - r[(i + 1) % r.length]!.x * p.y, 0) < 0 ? [...r].reverse() : r);
const clean = (r: Point2[]): Point2[] => {
  const out: Point2[] = [];
  for (const p of r) {
    const q = out[out.length - 1];
    if (!q || Math.hypot(p.x - q.x, p.y - q.y) > 1e-4) out.push(p);
  }
  if (out.length > 1 && Math.hypot(out[0]!.x - out[out.length - 1]!.x, out[0]!.y - out[out.length - 1]!.y) < 1e-4) out.pop();
  return out;
};

interface Element {
  kind: 'proxy' | 'space' | 'roof';
  name: string;
  objectType?: string;
  /** Extrusion (Grundriss in Weltkoordinaten, Unterkante, Höhe) */
  ring?: Point2[];
  z0: number;
  h?: number;
  /** Dreiecke in Weltkoordinaten (Dach) */
  tris?: number[];
}

/** Elemente eines Gebäudes je Geschoss-Unterkante (gerundet auf cm) */
function buildingElements(b: BuildingObject, label: (s: string) => string): Map<number, Element[]> {
  const byZ = new Map<number, Element[]>();
  const push = (z: number, e: Element) => {
    const k = Math.round(z * 100) / 100;
    (byZ.get(k) ?? byZ.set(k, []).get(k)!).push(e);
  };
  const world = (r: Point2[]) => transformPoints(r, b.transformation);
  const worldTris = (t: number[], top: number): number[] => {
    const out: number[] = [];
    for (let i = 0; i < t.length; i += 3) {
      const [p] = transformPoints([{ x: t[i]!, y: t[i + 1]! }], b.transformation);
      out.push(p!.x, p!.y, top + t[i + 2]!);
    }
    return out;
  };
  const use = (commercial: boolean) => label(commercial ? 'Commercial' : 'Residential');
  const d = b.detailing;
  const fp = b.footprint;
  if (d.type === 'detailed' && fp.type === 'polyline') {
    const tops: number[] = [];
    d.blocks.forEach((bl, bi) => {
      const poly = clean(blockPolygon(bl, fp.width));
      const floors = blockFloors(bl);
      floors.forEach((f, fi) => {
        if (poly.length >= 3) push(f.z, { kind: 'proxy', name: `${label('Section')} ${bi + 1} · ${label('Floor')} ${fi}`, objectType: use(f.commercial), ring: world(ccw(poly)), z0: f.z, h: f.h });
      });
      const last = floors[floors.length - 1];
      tops.push(last ? last.z + last.h : 0);
    });
    // Wohnungen (Teilung der Engine)
    for (const md of d.meshDatas ?? []) {
      if (md.properties?.type !== 'apartment' || !md.mesh?.indices?.length) continue;
      const ol = meshOutline(md.mesh.positions, md.mesh.indices);
      if (!ol) continue;
      const outer = ol.rings.filter((r) => ringArea(r) > 0).sort((a, c) => ringArea(c) - ringArea(a))[0];
      if (!outer) continue;
      const ring = clean(outer.map(([x, y]) => ({ x, y })));
      if (ring.length >= 3) push(ol.zmin, { kind: 'space', name: label(md.properties.unitTypeName ?? 'Apartment'), objectType: 'Apartment', ring: world(ccw(ring)), z0: ol.zmin, h: ol.zmax - ol.zmin });
    }
    // geneigte Dächer
    const caps = roofCaps(d.blocks.map((bl, bi) => ({ centerline: bl.centerline, roof: bl.roof, top: tops[bi]! })));
    d.blocks.forEach((bl, bi) => {
      if (!bl.roof || bl.roof.type === 'flat') return;
      const t = roofTriangles(bl.centerline, bl.widths?.length ? bl.widths : fp.width, bl.roof, caps[bi]!.start, caps[bi]!.end);
      if (t) push(tops[bi]!, { kind: 'roof', name: `${label('Roof')} ${bi + 1}`, objectType: bl.roof.type, z0: tops[bi]!, tris: worldTris(t, tops[bi]!) });
    });
  } else {
    const poly = clean(footprintPolygon(fp));
    if (poly.length < 3) return byZ;
    const heights = d.type === 'basic' ? d.floors.map((f) => f.height) : d.type === 'volume' ? [d.height] : [];
    let z = 0;
    heights.forEach((h, fi) => {
      push(z, { kind: 'proxy', name: `${label('Floor')} ${fi}`, objectType: use(false), ring: world(ccw(poly)), z0: z, h });
      z += h;
    });
    const roof = (d as { roof?: Roof }).roof;
    if (roof && roof.type !== 'flat' && fp.type === 'polygon') {
      const t = polygonRoofTriangles(poly, roof);
      if (t) push(z, { kind: 'roof', name: label('Roof'), objectType: roof.type, z0: z, tris: worldTris(t, z) });
    }
  }
  return byZ;
}

/** IFC4-Datei (SPF) der sichtbaren Gebäude des Szenarios */
export function scenarioToIfc(objects: readonly PlotraObject[], opts: IfcExportOptions): string {
  const label = opts.label ?? ((s: string) => s);
  const lines: string[] = [];
  let next = 1;
  const e = (body: string): string => {
    const id = `#${next++}`;
    lines.push(`${id}=${body};`);
    return id;
  };
  const now = opts.isoNow ?? new Date().toISOString();
  const stamp = Math.floor(Date.parse(now) / 1000) || 0;

  // Kopfdaten des Projekts
  const person = e(`IFCPERSON($,$,'',$,$,$,$,$)`);
  const org = e(`IFCORGANIZATION($,'PLOTRA',$,$,$)`);
  const po = e(`IFCPERSONANDORGANIZATION(${person},${org},$)`);
  const app = e(`IFCAPPLICATION(${org},'1.0','PLOTRA','PLOTRA')`);
  const owner = e(`IFCOWNERHISTORY(${po},${app},$,.ADDED.,${stamp},$,$,${stamp})`);
  const origin = e(`IFCCARTESIANPOINT((0.,0.,0.))`);
  const zAxis = e(`IFCDIRECTION((0.,0.,1.))`);
  const xAxis = e(`IFCDIRECTION((1.,0.,0.))`);
  const world = e(`IFCAXIS2PLACEMENT3D(${origin},${zAxis},${xAxis})`);
  const north = e(`IFCDIRECTION((0.,1.))`);
  const ctx = e(`IFCGEOMETRICREPRESENTATIONCONTEXT($,'Model',3,1.E-05,${world},${north})`);
  const body = e(`IFCGEOMETRICREPRESENTATIONSUBCONTEXT('Body','Model',*,*,*,*,${ctx},$,.MODEL_VIEW.,$)`);
  const units = [
    e(`IFCSIUNIT(*,.LENGTHUNIT.,$,.METRE.)`),
    e(`IFCSIUNIT(*,.AREAUNIT.,$,.SQUARE_METRE.)`),
    e(`IFCSIUNIT(*,.VOLUMEUNIT.,$,.CUBIC_METRE.)`),
    e(`IFCSIUNIT(*,.PLANEANGLEUNIT.,$,.RADIAN.)`)
  ];
  const unitAssign = e(`IFCUNITASSIGNMENT((${units.join(',')}))`);
  const project = e(`IFCPROJECT('${ifcGuid('project:' + opts.projectName)}',${owner},${ifcString(opts.projectName)},$,$,$,$,(${ctx}),${unitAssign})`);

  const placeAt = (rel: string | null, z = 0): string => {
    const pt = z ? e(`IFCCARTESIANPOINT((0.,0.,${num(z)}))`) : origin;
    const ax = e(`IFCAXIS2PLACEMENT3D(${pt},${zAxis},${xAxis})`);
    return e(`IFCLOCALPLACEMENT(${rel ?? '$'},${ax})`);
  };
  const [lon, lat] = opts.lonLat;
  const sitePlace = placeAt(null);
  const site = e(`IFCSITE('${ifcGuid('site:' + opts.projectName)}',${owner},${ifcString(label('Site'))},$,$,${sitePlace},$,$,.ELEMENT.,${compound(lat)},${compound(lon)},0.,$,$)`);
  e(`IFCRELAGGREGATES('${ifcGuid('agg:project')}',${owner},$,$,${project},(${site}))`);

  /** Extrusion eines Rings (z0 relativ zur Platzierung) */
  const extrusion = (ring: Point2[], z0: number, h: number): string => {
    const pts = ring.map((p) => e(`IFCCARTESIANPOINT((${num(p.x)},${num(p.y)}))`));
    const poly = e(`IFCPOLYLINE((${[...pts, pts[0]].join(',')}))`);
    const prof = e(`IFCARBITRARYCLOSEDPROFILEDEF(.AREA.,$,${poly})`);
    const pos = e(`IFCAXIS2PLACEMENT3D(${e(`IFCCARTESIANPOINT((0.,0.,${num(z0)}))`)},$,$)`);
    const solid = e(`IFCEXTRUDEDAREASOLID(${prof},${pos},${zAxis},${num(Math.max(0.01, h))})`);
    const rep = e(`IFCSHAPEREPRESENTATION(${body},'Body','SweptSolid',(${solid}))`);
    return e(`IFCPRODUCTDEFINITIONSHAPE($,$,(${rep}))`);
  };
  /** Flächenmodell aus Dreiecken (z relativ zur Platzierung) */
  const surface = (tris: number[], dz: number): string => {
    const faces: string[] = [];
    const pt = new Map<string, string>();
    const P = (x: number, y: number, z: number) => {
      const k = `${num(x)},${num(y)},${num(z - dz)}`;
      let id = pt.get(k);
      if (!id) pt.set(k, (id = e(`IFCCARTESIANPOINT((${k}))`)));
      return id;
    };
    for (let i = 0; i + 8 < tris.length; i += 9) {
      const a = P(tris[i]!, tris[i + 1]!, tris[i + 2]!), b = P(tris[i + 3]!, tris[i + 4]!, tris[i + 5]!), c = P(tris[i + 6]!, tris[i + 7]!, tris[i + 8]!);
      if (a === b || b === c || a === c) continue;
      const loop = e(`IFCPOLYLOOP((${a},${b},${c}))`);
      faces.push(e(`IFCFACE((${e(`IFCFACEOUTERBOUND(${loop},.T.)`)}))`));
    }
    const shell = e(`IFCOPENSHELL((${faces.join(',')}))`);
    const model = e(`IFCSHELLBASEDSURFACEMODEL((${shell}))`);
    const rep = e(`IFCSHAPEREPRESENTATION(${body},'Body','SurfaceModel',(${model}))`);
    return e(`IFCPRODUCTDEFINITIONSHAPE($,$,(${rep}))`);
  };

  const buildings: string[] = [];
  let bIndex = 0;
  for (const o of objects) {
    if (o.type !== 'building' || o.properties?.isVisible === false) continue;
    const b = o as BuildingObject;
    const byZ = buildingElements(b, label);
    if (![...byZ.values()].some((l) => l.some((x) => x.kind === 'proxy'))) continue;
    bIndex++;
    const bPlace = placeAt(sitePlace);
    const bName = opts.buildingName?.(b) ?? `${label('Building')} ${bIndex}`;
    const bld = e(`IFCBUILDING('${ifcGuid('bld:' + b.id)}',${owner},${ifcString(bName)},$,$,${bPlace},$,$,.ELEMENT.,$,$,$)`);
    buildings.push(bld);
    const storeys: string[] = [];
    const zs = [...byZ.keys()].sort((a, c) => a - c);
    // Geschosse aus den Volumen; Dächer und Wohnungen gehören zum Geschoss darunter (eigene Höhe wäre ein leeres Geschoss)
    const storeyZ = zs.filter((z) => byZ.get(z)!.some((x) => x.kind === 'proxy'));
    const host = (z: number) => storeyZ.filter((s) => s <= z + 0.05).pop() ?? storeyZ[0]!;
    const members = new Map<number, string[]>();
    const spaces = new Map<number, string[]>();
    const storeyPlace = new Map<number, string>();
    storeyZ.forEach((z, si) => {
      const pl = placeAt(bPlace, z);
      storeyPlace.set(z, pl);
      const st = e(`IFCBUILDINGSTOREY('${ifcGuid(`st:${b.id}:${z}`)}',${owner},${ifcString(`${label('Floor')} ${si}`)},$,$,${pl},$,$,.ELEMENT.,${num(z)})`);
      storeys.push(st);
      members.set(z, []);
      spaces.set(z, []);
    });
    let k = 0;
    for (const z of zs) {
      for (const el of byZ.get(z)!) {
        const sz = host(z);
        const pl = storeyPlace.get(sz)!;
        const guid = ifcGuid(`el:${b.id}:${k++}`);
        if (el.kind === 'roof') {
          const shape = surface(el.tris!, sz);
          members.get(sz)!.push(e(`IFCROOF('${guid}',${owner},${ifcString(el.name)},$,${ifcString(el.objectType ?? '')},${pl},${shape},$,${el.objectType === 'hip' || el.objectType === 'pyramid' ? '.HIP_ROOF.' : el.objectType === 'monopitch' ? '.SHED_ROOF.' : el.objectType === 'gable' ? '.GABLE_ROOF.' : '.USERDEFINED.'})`));
        } else if (el.kind === 'space') {
          const shape = extrusion(el.ring!, el.z0 - sz, el.h ?? 3);
          spaces.get(sz)!.push(e(`IFCSPACE('${guid}',${owner},${ifcString(el.name)},$,${ifcString(el.objectType ?? '')},${pl},${shape},$,.ELEMENT.,.INTERNAL.,$)`));
        } else {
          const shape = extrusion(el.ring!, el.z0 - sz, el.h ?? 3);
          members.get(sz)!.push(e(`IFCBUILDINGELEMENTPROXY('${guid}',${owner},${ifcString(el.name)},$,${ifcString(el.objectType ?? '')},${pl},${shape},$,.ELEMENT.)`));
        }
      }
    }
    e(`IFCRELAGGREGATES('${ifcGuid('agg:' + b.id)}',${owner},$,$,${bld},(${storeys.join(',')}))`);
    storeyZ.forEach((z, si) => {
      const st = storeys[si]!;
      const m = members.get(z)!;
      if (m.length) e(`IFCRELCONTAINEDINSPATIALSTRUCTURE('${ifcGuid(`cont:${b.id}:${z}`)}',${owner},$,$,(${m.join(',')}),${st})`);
      const sp = spaces.get(z)!;
      if (sp.length) e(`IFCRELAGGREGATES('${ifcGuid(`sp:${b.id}:${z}`)}',${owner},$,$,${st},(${sp.join(',')}))`);
    });
  }
  if (buildings.length) e(`IFCRELAGGREGATES('${ifcGuid('agg:site')}',${owner},$,$,${site},(${buildings.join(',')}))`);

  const header = [
    'ISO-10303-21;',
    'HEADER;',
    `FILE_DESCRIPTION(('ViewDefinition [ReferenceView_V1.2]'),'2;1');`,
    `FILE_NAME(${ifcString(opts.projectName + '.ifc')},'${now.slice(0, 19)}',(''),('PLOTRA'),'PLOTRA','PLOTRA','');`,
    `FILE_SCHEMA(('IFC4'));`,
    'ENDSEC;',
    'DATA;'
  ];
  return [...header, ...lines, 'ENDSEC;', 'END-ISO-10303-21;', ''].join('\n');
}
