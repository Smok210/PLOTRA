/**
 * Exporte der Massenstudie (RFC 026, A7) – eigene, abhängigkeitsfreie Schreiber:
 *  - IFC 4 (SPF): Projekt → Grundstück → Gebäude → Geschosse; je Geschoss ein Volumen als IfcBuildingElementProxy
 *    (Extrusion), Wohnungen (falls übernommen) als IfcSpace; Georeferenz über IfcMapConversion + IfcProjectedCRS
 *    (Vectorworks, BIMcollab Zoom, FZK-Viewer lesen das). Einheiten Meter.
 *  - glTF 2.0 binär (.glb): je Farbe ein Netz (Y oben), Ursprung in `asset.extras`.
 *  - CityJSON 2.0: LoD1-Solids je Gebäude in UTM (EPSG 25832/25833), ganzzahlig mit transform.
 *  - GeoJSON (RFC 7946, WGS 84): Grundstück, Grundflächen, Abstandsflächen.
 *  - DXF R12 (Meter, lokal): Lageplan-Layer und 3DFACE-Volumen.
 */
import type { MassingVariant, SiteModel, UnitTypeKey, XY } from '@/model';
import { unproject } from '@/site';

export interface Prism {
  name: string;
  kind: 'masse' | 'staffel' | 'wohnung' | 'tiefgarage';
  buildingId: string;
  storey: number;
  ring: XY[];
  z0: number;
  h: number;
  color: string;
  unitType?: UnitTypeKey;
}

export interface PlanUnitsIn { buildingId: string; volumeId?: string; storeys: number[]; storeyHeightM: number; units: { id: string; unitType: UnitTypeKey; ring: XY[] }[] }

const UNIT_COLOR: Record<UnitTypeKey, string> = { '1Zi': '#f6d66b', '2Zi': '#9ccf9f', '3Zi': '#86b7e3', '4Zi': '#c3a3dc', '5Zi': '#ef9c86' };
const ccwRing = (r: XY[]): XY[] => {
  let s = 0;
  for (let i = 0; i < r.length; i++) { const a = r[i]!, b = r[(i + 1) % r.length]!; s += a.x * b.y - b.x * a.y; }
  return s < 0 ? [...r].reverse() : r;
};

/** Volumen als Prismen je Geschoss (Wohnungen ersetzen die Geschossfläche, wo übernommen). */
export function massingPrisms(m: MassingVariant, planUnits: readonly PlanUnitsIn[] = []): Prism[] {
  const out: Prism[] = [];
  for (const b of m.buildings) {
    // je Geschoss das passende Programm (EG, Regel, Staffel – RFC 026 §8)
    const puAt = (k: number, vid?: string) => planUnits.find((p) => p.buildingId === b.id && p.storeys.includes(k) && (p.volumeId == null || vid == null || p.volumeId === vid));
    for (const [vi, v] of b.volumes.entries()) {
      const sh = v.storeyHeightM;
      for (let k = 0; k < v.storeys; k++) {
        const pu = puAt(k, v.id);
        if (pu) {
          if (pu.volumeId ? pu.volumeId === v.id : vi === 0) for (const u of pu.units) out.push({ name: `${b.id} ${k}. Geschoss ${u.id}`, kind: 'wohnung', buildingId: b.id, storey: k, ring: ccwRing(u.ring), z0: k * sh, h: sh, color: UNIT_COLOR[u.unitType], unitType: u.unitType });
          continue;
        }
        out.push({ name: `${b.id} ${v.id} ${k}. Geschoss`, kind: 'masse', buildingId: b.id, storey: k, ring: ccwRing(v.footprint), z0: k * sh, h: sh, color: k === 0 ? '#d9d2c3' : '#f3f0ea' });
      }
      const puS = puAt(v.storeys, v.id);
      if (v.stackedSetbackM > 0 && puS) {
        if (puS.volumeId ? puS.volumeId === v.id : vi === 0) for (const u of puS.units) out.push({ name: `${b.id} Staffel ${u.id}`, kind: 'wohnung', buildingId: b.id, storey: v.storeys, ring: ccwRing(u.ring), z0: v.storeys * sh, h: sh, color: UNIT_COLOR[u.unitType], unitType: u.unitType });
      } else if (v.stackedSetbackM > 0) {
        const inner = inset(ccwRing(v.footprint), v.stackedSetbackM);
        if (inner) out.push({ name: `${b.id} ${v.id} Staffel`, kind: 'staffel', buildingId: b.id, storey: v.storeys, ring: inner, z0: v.storeys * sh, h: sh, color: '#ece7dd' });
      }
    }
  }
  // Tiefgarage (RFC 026 §7): je Ebene ein Prisma unter Gelände, dem ersten Gebäude zugeordnet
  const g = m.parking?.garage;
  if (g && m.buildings[0]) {
    for (let l = 1; l <= g.levels; l++) out.push({ name: `Tiefgarage ${l}. UG (${g.count} St.)`, kind: 'tiefgarage', buildingId: m.buildings[0].id, storey: -l, ring: ccwRing(g.ring), z0: -3 * l, h: 3, color: '#9aa3ad' });
  }
  return out;
}

function inset(r: XY[], d: number): XY[] | null {
  const n = r.length, out: XY[] = [];
  for (let i = 0; i < n; i++) {
    const p = r[(i - 1 + n) % n]!, c = r[i]!, q = r[(i + 1) % n]!;
    const e1 = nrm({ x: c.x - p.x, y: c.y - p.y }), e2 = nrm({ x: q.x - c.x, y: q.y - c.y });
    const bis = nrm({ x: -e1.y - e2.y, y: e1.x + e2.x });
    const cos = bis.x * -e1.y + bis.y * e1.x;
    if (cos < 0.2) return null;
    out.push({ x: c.x + (bis.x * d) / cos, y: c.y + (bis.y * d) / cos });
  }
  return out;
}
const nrm = (v: XY): XY => { const l = Math.hypot(v.x, v.y) || 1; return { x: v.x / l, y: v.y / l }; };

const attribution = (site: SiteModel) => [...new Set(site.sources.map((s) => s.attribution_de))].join('; ');
const f6 = (x: number) => (Math.round(x * 1e6) / 1e6).toString();

// ---------------------------------------------------------------------------------------------------------------
// GeoJSON
// ---------------------------------------------------------------------------------------------------------------

export function massingToGeoJson(site: SiteModel, m: MassingVariant): string {
  const ll = (p: XY) => { const g = unproject(p.x + site.origin.x, p.y + site.origin.y, site.crs); return [Number(g.lon.toFixed(8)), Number(g.lat.toFixed(8))]; };
  const poly = (r: XY[]) => ({ type: 'Polygon', coordinates: [[...ccwRing(r), ccwRing(r)[0]!].map(ll)] });
  const feats: object[] = [{ type: 'Feature', properties: { art: 'Grundstück', name: site.name, flaeche_m2: site.parcels.reduce((a, p) => a + p.areaM2, 0) }, geometry: poly(site.boundary) }];
  for (const b of m.buildings) for (const v of b.volumes) feats.push({ type: 'Feature', properties: { art: 'Baukörper', gebaeude: b.id, volumen: v.id, typologie: b.typology, geschosse: v.storeys, staffel: v.stackedSetbackM > 0, hoehe_m: v.storeys * v.storeyHeightM, tiefe_m: v.depthM }, geometry: poly(v.footprint) });
  for (const s of m.setbacks) feats.push({ type: 'Feature', properties: { art: 'Abstandsfläche', gebaeude: s.volumeId, konflikt: s.conflict }, geometry: poly(s.ring) });
  return JSON.stringify({ type: 'FeatureCollection', name: `${site.name} – ${m.label_de}`, attribution: attribution(site), kennzahlen: m.metrics, features: feats }, null, 1);
}

// ---------------------------------------------------------------------------------------------------------------
// CityJSON 2.0 (LoD1)
// ---------------------------------------------------------------------------------------------------------------

export function massingToCityJson(site: SiteModel, m: MassingVariant, groundZ = 0): string {
  const verts: number[][] = [];
  const vid = (x: number, y: number, z: number) => { verts.push([Math.round(x * 1000), Math.round(y * 1000), Math.round(z * 1000)]); return verts.length - 1; };
  const objects: Record<string, unknown> = {};
  for (const p of massingPrisms(m)) {
    const r = p.ring;
    const bot = r.map((q) => vid(q.x, q.y, p.z0)), top = r.map((q) => vid(q.x, q.y, p.z0 + p.h));
    const shell: number[][][] = [[[...bot].reverse()], [top]];
    for (let i = 0; i < r.length; i++) { const j = (i + 1) % r.length; shell.push([[bot[i]!, bot[j]!, top[j]!, top[i]!]]); }
    const id = `${m.id}-${p.buildingId}-${p.storey}${p.kind === 'staffel' ? 'S' : ''}`.replace(/[^\w-]/g, '_');
    const parent = `${m.id}-${p.buildingId}`.replace(/[^\w-]/g, '_');
    objects[parent] ??= { type: 'Building', attributes: { typologie: m.buildings.find((b) => b.id === p.buildingId)?.typology }, children: [] as string[] };
    (objects[parent] as { children: string[] }).children.push(id);
    objects[id] = { type: 'BuildingPart', parents: [parent], attributes: { geschoss: p.storey, art: p.kind }, geometry: [{ type: 'Solid', lod: '1', boundaries: [shell] }] };
  }
  const epsg = site.crs.split(':')[1];
  return JSON.stringify({
    type: 'CityJSON', version: '2.0',
    transform: { scale: [0.001, 0.001, 0.001], translate: [site.origin.x, site.origin.y, groundZ] },
    metadata: { referenceSystem: `https://www.opengis.net/def/crs/EPSG/0/${epsg}`, title: `${site.name} – ${m.label_de}`, pointOfContact: { contactName: 'BKG-H Plattform (intern)' }, attribution: attribution(site) },
    CityObjects: objects, vertices: verts,
  });
}

// ---------------------------------------------------------------------------------------------------------------
// glTF 2.0 binär
// ---------------------------------------------------------------------------------------------------------------

function triangulateConvexOrEar(r: XY[]): number[][] {
  // Ohrenschnitt (CCW, einfache Polygone)
  const idx = r.map((_, i) => i);
  const tris: number[][] = [];
  const cross = (a: XY, b: XY, c: XY) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  let guard = 0;
  while (idx.length > 3 && guard++ < 10000) {
    let cut = false;
    for (let i = 0; i < idx.length; i++) {
      const ia = idx[(i - 1 + idx.length) % idx.length]!, ib = idx[i]!, ic = idx[(i + 1) % idx.length]!;
      const a = r[ia]!, b = r[ib]!, c = r[ic]!;
      if (cross(a, b, c) <= 1e-9) continue;
      const inside = idx.some((k) => k !== ia && k !== ib && k !== ic && cross(a, b, r[k]!) > 0 && cross(b, c, r[k]!) > 0 && cross(c, a, r[k]!) > 0);
      if (inside) continue;
      tris.push([ia, ib, ic]);
      idx.splice(i, 1);
      cut = true;
      break;
    }
    if (!cut) break;
  }
  if (idx.length === 3) tris.push([idx[0]!, idx[1]!, idx[2]!]);
  return tris;
}

export function massingToGlb(site: SiteModel, m: MassingVariant, planUnits: readonly PlanUnitsIn[] = []): Uint8Array {
  const groups = new Map<string, number[]>();
  const push = (color: string, ...v: number[]) => { const g = groups.get(color) ?? []; g.push(...v); groups.set(color, g); };
  for (const p of massingPrisms(m, planUnits)) {
    const r = p.ring, z0 = p.z0, z1 = p.z0 + p.h - 0.1;
    const P = (q: XY, z: number) => [q.x, z, -q.y];
    for (const t of triangulateConvexOrEar(r)) {
      push(p.color, ...P(r[t[0]!]!, z1), ...P(r[t[1]!]!, z1), ...P(r[t[2]!]!, z1));
      push(p.color, ...P(r[t[0]!]!, z0), ...P(r[t[2]!]!, z0), ...P(r[t[1]!]!, z0));
    }
    for (let i = 0; i < r.length; i++) {
      const a = r[i]!, b = r[(i + 1) % r.length]!;
      push(p.color, ...P(a, z0), ...P(b, z0), ...P(b, z1), ...P(a, z0), ...P(b, z1), ...P(a, z1));
    }
  }
  const bufs: Float32Array[] = [];
  const accessors: object[] = [], views: object[] = [], meshes: object[] = [], nodes: object[] = [], materials: object[] = [];
  let off = 0;
  for (const [color, pos] of groups) {
    const a = new Float32Array(pos);
    const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < a.length; i += 3) for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k]!, a[i + k]!); max[k] = Math.max(max[k]!, a[i + k]!); }
    views.push({ buffer: 0, byteOffset: off, byteLength: a.byteLength, target: 34962 });
    accessors.push({ bufferView: views.length - 1, componentType: 5126, count: a.length / 3, type: 'VEC3', min, max });
    const c = color.replace('#', '');
    const rgb = [0, 2, 4].map((i) => (parseInt(c.slice(i, i + 2), 16) / 255) ** 2.2);
    materials.push({ pbrMetallicRoughness: { baseColorFactor: [...rgb, 1], metallicFactor: 0, roughnessFactor: 0.9 }, name: color });
    meshes.push({ primitives: [{ attributes: { POSITION: accessors.length - 1 }, material: materials.length - 1 }] });
    nodes.push({ mesh: meshes.length - 1, name: `Masse ${color}` });
    bufs.push(a);
    off += a.byteLength;
  }
  const json = {
    asset: { version: '2.0', generator: 'BKG-H Plattform', copyright: attribution(site), extras: { crs: site.crs, origin: site.origin, note: 'lokale Meter, Y oben, −Z = Nord' } },
    scene: 0, scenes: [{ nodes: nodes.map((_, i) => i) }], nodes, meshes, materials, accessors, bufferViews: views, buffers: [{ byteLength: off }],
  };
  const enc = new TextEncoder();
  let jb = enc.encode(JSON.stringify(json));
  const jpad = (4 - (jb.length % 4)) % 4;
  if (jpad) { const t = new Uint8Array(jb.length + jpad); t.set(jb); t.fill(0x20, jb.length); jb = t; }
  const total = 12 + 8 + jb.length + 8 + off;
  const out = new Uint8Array(total);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, 0x46546c67, true); dv.setUint32(4, 2, true); dv.setUint32(8, total, true);
  dv.setUint32(12, jb.length, true); dv.setUint32(16, 0x4e4f534a, true); out.set(jb, 20);
  let p = 20 + jb.length;
  dv.setUint32(p, off, true); dv.setUint32(p + 4, 0x004e4942, true); p += 8;
  for (const b of bufs) { out.set(new Uint8Array(b.buffer), p); p += b.byteLength; }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// IFC 4
// ---------------------------------------------------------------------------------------------------------------

const B64 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_$';
/** Deterministische IFC-GlobalId (22 Zeichen) aus einem Schlüssel. */
export function ifcGuid(key: string): string {
  const h = [0x811c9dc5, 0x01000193, 0x12345678, 0x9e3779b9];
  for (let i = 0; i < key.length; i++) for (let k = 0; k < 4; k++) h[k] = Math.imul((h[k]! ^ key.charCodeAt(i)) >>> 0, 16777619 + k * 2) >>> 0;
  const bytes: number[] = [];
  for (const x of h) bytes.push((x >>> 24) & 255, (x >>> 16) & 255, (x >>> 8) & 255, x & 255);
  let s = B64[(bytes[0]! >> 6) & 3]!; // erstes Zeichen 0–3
  let acc = BigInt(0);
  for (const b of bytes) acc = (acc << BigInt(8)) | BigInt(b);
  acc &= (BigInt(1) << BigInt(126)) - BigInt(1);
  const tail: string[] = [];
  for (let i = 0; i < 21; i++) { tail.push(B64[Number(acc & BigInt(63))]!); acc >>= BigInt(6); }
  s += tail.reverse().join('');
  return s;
}
const ifcStr = (s: string) => `'${s.replace(/\\/g, '\\\\').replace(/'/g, "''").replace(/[^\x20-\x7e]/g, (c) => `\\X2\\${c.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')}\\X0\\`)}'`;
const ifcNum = (x: number) => { const s = f6(x); return s.includes('.') || s.includes('e') ? s : `${s}.`; };

export function massingToIfc(site: SiteModel, m: MassingVariant, projectName: string, isoNow: string, planUnits: readonly PlanUnitsIn[] = [], groundZ = 0): string {
  const L: string[] = [];
  let n = 0;
  const e = (s: string) => { n++; L.push(`#${n}=${s};`); return `#${n}`; };
  const pt3 = (x: number, y: number, z: number) => e(`IFCCARTESIANPOINT((${ifcNum(x)},${ifcNum(y)},${ifcNum(z)}))`);
  const pt2 = (x: number, y: number) => e(`IFCCARTESIANPOINT((${ifcNum(x)},${ifcNum(y)}))`);
  const person = e(`IFCPERSON($,${ifcStr('BKG-H')},$,$,$,$,$,$)`);
  const org = e(`IFCORGANIZATION($,${ifcStr('KNERER UND LANG')},$,$,$)`);
  const po = e(`IFCPERSONANDORGANIZATION(${person},${org},$)`);
  const app = e(`IFCAPPLICATION(${org},'0.2',${ifcStr('BKG-H Plattform')},'BKGH')`);
  const ts = Math.floor(Date.parse(isoNow) / 1000) || 0;
  const oh = e(`IFCOWNERHISTORY(${po},${app},$,.ADDED.,$,$,$,${ts})`);
  const o = pt3(0, 0, 0), dz = e('IFCDIRECTION((0.,0.,1.))'), dx = e('IFCDIRECTION((1.,0.,0.))');
  const ax = e(`IFCAXIS2PLACEMENT3D(${o},${dz},${dx})`);
  const ctx = e(`IFCGEOMETRICREPRESENTATIONCONTEXT($,'Model',3,1.E-05,${ax},$)`);
  const body = e(`IFCGEOMETRICREPRESENTATIONSUBCONTEXT('Body','Model',*,*,*,*,${ctx},$,.MODEL_VIEW.,$)`);
  const units = [e('IFCSIUNIT(*,.LENGTHUNIT.,$,.METRE.)'), e('IFCSIUNIT(*,.AREAUNIT.,$,.SQUARE_METRE.)'), e('IFCSIUNIT(*,.VOLUMEUNIT.,$,.CUBIC_METRE.)'), e('IFCSIUNIT(*,.PLANEANGLEUNIT.,$,.RADIAN.)')];
  const ua = e(`IFCUNITASSIGNMENT((${units.join(',')}))`);
  const proj = e(`IFCPROJECT('${ifcGuid(`p-${projectName}-${m.id}`)}',${oh},${ifcStr(projectName)},${ifcStr(`Massenstudie ${m.label_de}`)},$,$,$,(${ctx}),${ua})`);
  const zone = site.crs === 'EPSG:25832' ? '32N' : '33N';
  const crs = e(`IFCPROJECTEDCRS('${site.crs}',${ifcStr(`ETRS89 / UTM zone ${zone}`)},'ETRS89','DHHN2016','UTM','${zone}',${units[0]})`);
  // IfcMapConversion: lokale Achsen = Gitterachsen (x Ost, y Nord), Ursprung = Projektursprung
  e(`IFCMAPCONVERSION(${ctx},${crs},${ifcNum(site.origin.x)},${ifcNum(site.origin.y)},${ifcNum(groundZ)},1.,0.,1.)`);
  const dms = (v: number) => { const a = Math.abs(v); const d = Math.floor(a), mi = Math.floor((a - d) * 60), s = Math.floor(((a - d) * 60 - mi) * 60); return `(${Math.sign(v) * d},${Math.sign(v) * mi},${Math.sign(v) * s})`; };
  const sitePl = e(`IFCLOCALPLACEMENT($,${ax})`);
  // Grundstücksfläche als Fläche
  const sRing = ccwRing(site.boundary);
  const sPoly = e(`IFCPOLYLINE((${[...sRing, sRing[0]!].map((p) => pt3(p.x, p.y, 0)).join(',')}))`);
  const sRep = e(`IFCSHAPEREPRESENTATION(${ctx},'FootPrint','Curve2D',(${sPoly}))`);
  const sShape = e(`IFCPRODUCTDEFINITIONSHAPE($,$,(${sRep}))`);
  const siteE = e(`IFCSITE('${ifcGuid(`s-${site.id}`)}',${oh},${ifcStr(site.name)},${ifcStr(site.parcels.map((p) => p.id).join(', '))},$,${sitePl},${sShape},$,.ELEMENT.,${dms(site.lonLat.lat)},${dms(site.lonLat.lon)},${ifcNum(groundZ)},$,$)`);
  e(`IFCRELAGGREGATES('${ifcGuid(`ra-p-${m.id}`)}',${oh},$,$,${proj},(${siteE}))`);
  const prisms = massingPrisms(m, planUnits);
  const bldgs: string[] = [];
  for (const b of m.buildings) {
    const bPl = e(`IFCLOCALPLACEMENT(${sitePl},${ax})`);
    const bE = e(`IFCBUILDING('${ifcGuid(`b-${m.id}-${b.id}`)}',${oh},${ifcStr(`Gebäude ${b.id}`)},${ifcStr(b.typology)},$,${bPl},$,$,.ELEMENT.,$,$,$)`);
    bldgs.push(bE);
    const ps = prisms.filter((p) => p.buildingId === b.id);
    const storeyIdx = [...new Set(ps.map((p) => p.storey))].sort((a, c) => a - c);
    const storeys: string[] = [];
    for (const k of storeyIdx) {
      const z = ps.find((p) => p.storey === k)!.z0;
      const stPl = e(`IFCLOCALPLACEMENT(${bPl},${e(`IFCAXIS2PLACEMENT3D(${pt3(0, 0, z)},${dz},${dx})`)})`);
      const name = k < 0 ? `${-k}. UG` : k === 0 ? 'EG' : ps.some((p) => p.storey === k && (p.kind === 'staffel' || p.name.includes('Staffel'))) ? 'Staffelgeschoss' : `${k}. OG`;
      const st = e(`IFCBUILDINGSTOREY('${ifcGuid(`st-${m.id}-${b.id}-${k}`)}',${oh},${ifcStr(name)},$,$,${stPl},$,$,.ELEMENT.,${ifcNum(z)})`);
      storeys.push(st);
      const elems: string[] = [];
      for (const p of ps.filter((q) => q.storey === k)) {
        const poly = e(`IFCPOLYLINE((${[...p.ring, p.ring[0]!].map((q) => pt2(q.x, q.y)).join(',')}))`);
        const prof = e(`IFCARBITRARYCLOSEDPROFILEDEF(.AREA.,$,${poly})`);
        const solid = e(`IFCEXTRUDEDAREASOLID(${prof},${e(`IFCAXIS2PLACEMENT3D(${o},$,$)`)},${dz},${ifcNum(p.h)})`);
        const rep = e(`IFCSHAPEREPRESENTATION(${body},'Body','SweptSolid',(${solid}))`);
        const shape = e(`IFCPRODUCTDEFINITIONSHAPE($,$,(${rep}))`);
        const pl = e(`IFCLOCALPLACEMENT(${stPl},${ax})`);
        const gid = ifcGuid(`el-${m.id}-${p.name}`);
        elems.push(p.kind === 'wohnung'
          ? e(`IFCSPACE('${gid}',${oh},${ifcStr(p.name.split(' ').pop() ?? p.name)},${ifcStr(`Wohnung ${p.unitType}`)},${ifcStr(p.unitType ?? '')},${pl},${shape},${ifcStr(`${p.unitType} Wohnung`)},.ELEMENT.,.SPACE.,$)`)
          : e(`IFCBUILDINGELEMENTPROXY('${gid}',${oh},${ifcStr(p.name)},${ifcStr('Massenkörper (Geschoss)')},${ifcStr(p.kind === 'staffel' ? 'Staffelgeschoss' : p.kind === 'tiefgarage' ? 'Tiefgarage' : 'Vollgeschoss')},${pl},${shape},$,.ELEMENT.)`));
      }
      const spaces = elems.filter((x, i) => ps.filter((q) => q.storey === k)[i]?.kind === 'wohnung');
      const others = elems.filter((x) => !spaces.includes(x));
      if (others.length) e(`IFCRELCONTAINEDINSPATIALSTRUCTURE('${ifcGuid(`rc-${m.id}-${b.id}-${k}`)}',${oh},$,$,(${others.join(',')}),${st})`);
      if (spaces.length) e(`IFCRELAGGREGATES('${ifcGuid(`ra-sp-${m.id}-${b.id}-${k}`)}',${oh},$,$,${st},(${spaces.join(',')}))`);
    }
    e(`IFCRELAGGREGATES('${ifcGuid(`ra-b-${m.id}-${b.id}`)}',${oh},$,$,${bE},(${storeys.join(',')}))`);
  }
  e(`IFCRELAGGREGATES('${ifcGuid(`ra-s-${m.id}`)}',${oh},$,$,${siteE},(${bldgs.join(',')}))`);
  const header = [
    'ISO-10303-21;', 'HEADER;',
    `FILE_DESCRIPTION(('ViewDefinition [ReferenceView_V1.2]',${ifcStr(`Quellen: ${attribution(site)}`)}),'2;1');`,
    `FILE_NAME(${ifcStr(`${projectName}.ifc`)},'${isoNow.slice(0, 19)}',('BKG-H'),('KNERER UND LANG'),'BKG-H Plattform','BKG-H 0.2','');`,
    "FILE_SCHEMA(('IFC4'));", 'ENDSEC;', 'DATA;',
  ];
  return [...header, ...L, 'ENDSEC;', 'END-ISO-10303-21;', ''].join('\n');
}

// ---------------------------------------------------------------------------------------------------------------
// DXF R12 (Lageplan + 3DFACE)
// ---------------------------------------------------------------------------------------------------------------

export const SITE_DXF_LAYERS = {
  grundstueck: '01 Lageplan-Grundstueck',
  flurstuecke: '01 Lageplan-Flurstuecke',
  umgebung: '01 Lageplan-Umgebung',
  abstand: '01 Lageplan-Abstandsflaechen',
  masse: '01 Lageplan-Masse',
  masse3d: '01 Masse-3D',
  kerne: '01 Lageplan-Kerne',
  stellplaetze: '01 Lageplan-Stellplaetze',
  tiefgarage: '01 Lageplan-Tiefgarage',
} as const;

export function massingToDxf(site: SiteModel, m: MassingVariant): string {
  const out: string[] = [];
  const g = (c: number, v: string | number) => out.push(String(c), typeof v === 'number' ? f6(v) : v);
  const ascii = (s: string) => s.replace(/[^\x20-\x7e]/g, (c) => `\\U+${c.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')}`);
  g(999, ascii(`BKG-H Plattform – ${site.name} – ${m.label_de}`));
  g(999, ascii(`Lokale Meter; Ursprung ${site.crs} E ${site.origin.x} N ${site.origin.y}`));
  g(999, ascii(`Quellen: ${attribution(site)}`));
  g(0, 'SECTION'); g(2, 'HEADER'); g(9, '$ACADVER'); g(1, 'AC1009'); g(9, '$INSUNITS'); g(70, '6'); g(0, 'ENDSEC');
  g(0, 'SECTION'); g(2, 'TABLES'); g(0, 'TABLE'); g(2, 'LAYER'); g(70, String(Object.keys(SITE_DXF_LAYERS).length));
  const colors = [7, 8, 9, 5, 7, 7, 8, 9, 9];
  Object.values(SITE_DXF_LAYERS).forEach((l, i) => { g(0, 'LAYER'); g(2, l); g(70, '0'); g(62, String(colors[i])); g(6, 'CONTINUOUS'); });
  g(0, 'ENDTAB'); g(0, 'ENDSEC');
  g(0, 'SECTION'); g(2, 'ENTITIES');
  const pline = (ring: XY[], layer: string, z = 0) => {
    g(0, 'POLYLINE'); g(8, layer); g(66, '1'); g(10, 0); g(20, 0); g(30, z); g(70, '1');
    for (const p of ring) { g(0, 'VERTEX'); g(8, layer); g(10, p.x); g(20, p.y); g(30, z); }
    g(0, 'SEQEND'); g(8, layer);
  };
  const face = (a: number[], b: number[], c: number[], d: number[]) => {
    g(0, '3DFACE'); g(8, SITE_DXF_LAYERS.masse3d);
    [a, b, c, d].forEach((p, i) => { g(10 + i, p[0]!); g(20 + i, p[1]!); g(30 + i, p[2]!); });
  };
  pline(site.boundary, SITE_DXF_LAYERS.grundstueck);
  for (const p of site.parcels) pline(p.ring, SITE_DXF_LAYERS.flurstuecke);
  for (const b of site.buildings) if (!b.demolish) pline(b.footprint, SITE_DXF_LAYERS.umgebung);
  for (const s of m.setbacks) pline(s.ring, SITE_DXF_LAYERS.abstand);
  for (const b of m.buildings) for (const c of b.cores ?? []) pline(c.ring, SITE_DXF_LAYERS.kerne);
  for (const r of m.parking?.surface.stalls ?? []) pline(r, SITE_DXF_LAYERS.stellplaetze);
  for (const r of m.parking?.surface.aisles ?? []) pline(r, SITE_DXF_LAYERS.stellplaetze);
  if (m.parking?.garage) { pline(m.parking.garage.ring, SITE_DXF_LAYERS.tiefgarage); pline(m.parking.garage.ramp, SITE_DXF_LAYERS.tiefgarage); }
  for (const p of massingPrisms(m)) {
    pline(p.ring, SITE_DXF_LAYERS.masse, p.z0);
    const r = p.ring, z1 = p.z0 + p.h;
    for (let i = 0; i < r.length; i++) {
      const a = r[i]!, b = r[(i + 1) % r.length]!;
      face([a.x, a.y, p.z0], [b.x, b.y, p.z0], [b.x, b.y, z1], [a.x, a.y, z1]);
    }
    for (const t of triangulateConvexOrEar(r)) {
      const [a, b, c] = t.map((k) => r[k]!) as [XY, XY, XY];
      face([a.x, a.y, z1], [b.x, b.y, z1], [c.x, c.y, z1], [c.x, c.y, z1]);
    }
  }
  g(0, 'ENDSEC'); g(0, 'EOF');
  return `${out.join('\n')}\n`;
}
