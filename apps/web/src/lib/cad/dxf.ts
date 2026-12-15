// DXF-Leser (ASCII) für den Planimport: LINE, LWPOLYLINE, POLYLINE (2D), CIRCLE, ARC, ELLIPSE, SPLINE (Näherung über
// Stütz- bzw. Kontrollpunkte) und INSERT (Blöcke werden aufgelöst, auch verschachtelt und als Raster). Ebenen mit Farbe und
// Sichtbarkeit aus der Ebenentabelle, Einheit aus $INSUNITS. Texte, Schraffuren, Bemaßungen und 3D-Körper fallen weg.
import { LayerSet, type CadDrawing, type CadPath } from './drawing';

type Pair = [number, string];
interface Rec {
  type: string;
  codes: Pair[];
  /** VERTEX-Sätze einer POLYLINE */
  vertices?: Rec[];
}
/** Affine Abbildung x' = a·x + c·y + e, y' = b·x + d·y + f */
type Mat = [number, number, number, number, number, number];
const ID: Mat = [1, 0, 0, 1, 0, 0];
const mul = (m: Mat, n: Mat): Mat => [
  m[0] * n[0] + m[2] * n[1],
  m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3],
  m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4],
  m[1] * n[4] + m[3] * n[5] + m[5]
];

/** $INSUNITS → Meter je Einheit */
const INSUNITS: Record<number, number> = { 1: 0.0254, 2: 0.3048, 3: 1609.344, 4: 0.001, 5: 0.01, 6: 1, 7: 1000, 8: 2.54e-8, 9: 2.54e-5, 10: 0.9144, 11: 1e-10, 12: 1e-9, 13: 1e-6, 14: 0.1, 15: 10, 16: 100, 17: 1e9 };

/** Grenzen gegen riesige oder bösartige Dateien */
const MAX_POINTS = 2_000_000;
const MAX_DEPTH = 8;
const ARC_STEP = (5 * Math.PI) / 180;

/** AutoCAD-Farbindex (ACI) → #rrggbb; 7 (weiß/schwarz) wird dunkelgrau, damit es auf der hellen Karte sichtbar bleibt */
export function aciColor(i: number): string {
  const hex = (r: number, g: number, b: number) => '#' + [r, g, b].map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('');
  i = Math.abs(i);
  const base: Record<number, string> = { 1: '#ff0000', 2: '#ffff00', 3: '#00ff00', 4: '#00ffff', 5: '#0000ff', 6: '#ff00ff', 7: '#333333', 8: '#808080', 9: '#c0c0c0' };
  if (base[i]) return base[i];
  if (i >= 250 && i <= 255) {
    const g = [51, 91, 132, 173, 214, 255][i - 250];
    return hex(g, g, g);
  }
  if (i < 10 || i > 249) return '#333333';
  // 10…249: Farbton in 15°-Schritten, je Zehnerstelle fünf Helligkeiten, gerade = voll, ungerade = blass
  const hue = (Math.floor(i / 10) - 1) * 15;
  const k = i % 10;
  const v = [1, 1, 0.8, 0.8, 0.6, 0.6, 0.5, 0.5, 0.3, 0.3][k];
  const s = k % 2 === 0 ? 1 : 0.5;
  const c = v * s;
  const h = hue / 60;
  const x = c * (1 - Math.abs((h % 2) - 1));
  const [r1, g1, b1] = h < 1 ? [c, x, 0] : h < 2 ? [x, c, 0] : h < 3 ? [0, c, x] : h < 4 ? [0, x, c] : h < 5 ? [x, 0, c] : [c, 0, x];
  const m = v - c;
  return hex((r1 + m) * 255, (g1 + m) * 255, (b1 + m) * 255);
}

function trueColor(v: number): string {
  return '#' + (v & 0xffffff).toString(16).padStart(6, '0');
}

function pairs(text: string): Pair[] {
  const lines = text.split(/\r\n|\r|\n/);
  const out: Pair[] = [];
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const code = parseInt(lines[i].trim(), 10);
    if (Number.isNaN(code)) throw new Error('Invalid DXF file');
    out.push([code, lines[i + 1].trim()]);
  }
  return out;
}

const num = (r: Rec, code: number, d = 0): number => {
  const p = r.codes.find((c) => c[0] === code);
  const v = p ? parseFloat(p[1]) : NaN;
  return Number.isFinite(v) ? v : d;
};
const str = (r: Rec, code: number, d = ''): string => r.codes.find((c) => c[0] === code)?.[1] ?? d;

/** Bogen um (cx, cy) von a0 nach a1 (Bogenmaß, gegen den Uhrzeigersinn) */
function arcPts(cx: number, cy: number, r: number, a0: number, a1: number, out: number[], skipFirst = false) {
  while (a1 <= a0) a1 += Math.PI * 2;
  const n = Math.max(2, Math.ceil((a1 - a0) / ARC_STEP));
  for (let k = skipFirst ? 1 : 0; k <= n; k++) {
    const a = a0 + ((a1 - a0) * k) / n;
    out.push(cx + r * Math.cos(a), cy + r * Math.sin(a));
  }
}

/** Polylinie mit Ausbuchtungen (bulge je Scheitel) → Punkte */
function bulgePts(v: { x: number; y: number; b: number }[], closed: boolean): number[] {
  const out: number[] = [];
  const n = v.length;
  for (let i = 0; i < n; i++) {
    const p = v[i];
    if (i === 0) out.push(p.x, p.y);
    const last = i === n - 1;
    if (last && !closed) break;
    const q = v[(i + 1) % n];
    if (Math.abs(p.b) > 1e-9) {
      // Bogen p → q mit Öffnungswinkel 4·atan(b)
      const th = 4 * Math.atan(p.b);
      const dx = q.x - p.x;
      const dy = q.y - p.y;
      const chord = Math.hypot(dx, dy);
      if (chord > 1e-12) {
        const r = chord / (2 * Math.sin(Math.abs(th) / 2));
        const mx = (p.x + q.x) / 2;
        const my = (p.y + q.y) / 2;
        const h = Math.sqrt(Math.max(0, r * r - (chord / 2) ** 2)) * Math.sign(p.b) * (Math.abs(th) > Math.PI ? -1 : 1);
        const cx = mx - (dy / chord) * h;
        const cy = my + (dx / chord) * h;
        const a0 = Math.atan2(p.y - cy, p.x - cx);
        const steps = Math.max(2, Math.ceil(Math.abs(th) / ARC_STEP));
        for (let k = 1; k <= steps; k++) {
          const a = a0 + (th * k) / steps;
          out.push(cx + r * Math.cos(a), cy + r * Math.sin(a));
        }
        continue;
      }
    }
    if (!(last && closed)) out.push(q.x, q.y);
  }
  // geschlossen: letzter Bogenpunkt fällt auf den Anfang → weglassen
  if (closed && out.length >= 4 && Math.abs(out[out.length - 2] - out[0]) < 1e-9 && Math.abs(out[out.length - 1] - out[1]) < 1e-9) out.length -= 2;
  return out;
}

/** Datensätze eines Abschnitts (ab Index i hinter „0 SECTION / 2 name“) bis ENDSEC bzw. Stoppwort */
function records(p: Pair[], i: number, stop: Set<string>): { recs: Rec[]; next: number } {
  const recs: Rec[] = [];
  let cur: Rec | null = null;
  for (; i < p.length; i++) {
    const [c, v] = p[i];
    if (c === 0) {
      if (stop.has(v)) break;
      cur = { type: v, codes: [] };
      recs.push(cur);
    } else cur?.codes.push([c, v]);
  }
  // POLYLINE + VERTEX … SEQEND zusammenfassen
  const out: Rec[] = [];
  for (let k = 0; k < recs.length; k++) {
    const r = recs[k];
    if (r.type === 'POLYLINE') {
      r.vertices = [];
      while (k + 1 < recs.length && recs[k + 1].type === 'VERTEX') r.vertices.push(recs[++k]);
      if (k + 1 < recs.length && recs[k + 1].type === 'SEQEND') k++;
    } else if (r.type === 'VERTEX' || r.type === 'SEQEND') continue;
    out.push(r);
  }
  return { recs: out, next: i };
}

export function parseDxf(text: string): CadDrawing {
  if (text.startsWith('AutoCAD Binary DXF')) throw new Error('Binary DXF is not supported. Please save the drawing as ASCII DXF.');
  const p = pairs(text);
  let unitCode = 0;
  const layerDefs = new Map<string, { color: string; visible: boolean }>();
  const blocks = new Map<string, { base: [number, number]; recs: Rec[] }>();
  let entities: Rec[] = [];
  for (let i = 0; i < p.length; i++) {
    if (p[i][0] !== 0 || p[i][1] !== 'SECTION') continue;
    const name = p[i + 1]?.[1];
    i += 2;
    if (name === 'HEADER') {
      for (; i < p.length && !(p[i][0] === 0 && p[i][1] === 'ENDSEC'); i++) {
        if (p[i][0] === 9 && p[i][1] === '$INSUNITS' && p[i + 1]?.[0] === 70) unitCode = parseInt(p[i + 1][1], 10) || 0;
      }
    } else if (name === 'TABLES') {
      const { recs, next } = records(p, i, new Set(['ENDSEC']));
      i = next;
      for (const r of recs) {
        if (r.type !== 'LAYER') continue;
        const ln = str(r, 2);
        if (!ln) continue;
        const aci = num(r, 62, 7);
        const tc = r.codes.find((c) => c[0] === 420);
        const frozen = (num(r, 70) & 1) === 1;
        layerDefs.set(ln, { color: tc ? trueColor(parseInt(tc[1], 10)) : aciColor(aci), visible: aci >= 0 && !frozen });
      }
    } else if (name === 'BLOCKS') {
      for (; i < p.length && !(p[i][0] === 0 && p[i][1] === 'ENDSEC'); i++) {
        if (p[i][0] !== 0 || p[i][1] !== 'BLOCK') continue;
        // Kopf des Blocks bis zum ersten Objekt
        const head: Rec = { type: 'BLOCK', codes: [] };
        i++;
        for (; i < p.length && p[i][0] !== 0; i++) head.codes.push(p[i]);
        const { recs, next } = records(p, i, new Set(['ENDBLK', 'ENDSEC']));
        i = next;
        const bn = str(head, 2);
        if (bn) blocks.set(bn, { base: [num(head, 10), num(head, 20)], recs });
        // ENDBLK-Kopf überspringen
        if (p[i]?.[1] === 'ENDSEC') i--;
      }
    } else if (name === 'ENTITIES') {
      const r = records(p, i, new Set(['ENDSEC']));
      entities = r.recs;
      i = r.next;
    }
  }

  const layers = new LayerSet(() => aciColor(7));
  const paths: CadPath[] = [];
  const skipped: Record<string, number> = {};
  let total = 0;
  const skip = (t: string) => (skipped[t] = (skipped[t] ?? 0) + 1);
  const layerIndex = (name: string) => {
    const d = layerDefs.get(name);
    return layers.get(name, d ? { color: d.color, visible: d.visible } : undefined);
  };
  const emit = (layer: string, pts: number[], closed: boolean, m: Mat) => {
    if (pts.length < 4 || total > MAX_POINTS) return;
    const out = new Array<number>(pts.length);
    for (let k = 0; k < pts.length; k += 2) {
      const x = pts[k];
      const y = pts[k + 1];
      out[k] = m[0] * x + m[2] * y + m[4];
      out[k + 1] = m[1] * x + m[3] * y + m[5];
    }
    if (!out.every(Number.isFinite)) return;
    total += out.length / 2;
    paths.push({ layer: layerIndex(layer), closed, pts: out });
  };

  const walk = (recs: Rec[], m: Mat, parentLayer: string | null, depth: number) => {
    for (const r of recs) {
      if (total > MAX_POINTS) return;
      let layer = str(r, 8, '0');
      if (parentLayer !== null && layer === '0') layer = parentLayer;
      // Objektkoordinatensystem mit Extrusion (0, 0, −1): gespiegelt in x
      const ocs: Mat = num(r, 230, 1) < 0 ? mul(m, [-1, 0, 0, 1, 0, 0]) : m;
      switch (r.type) {
        case 'LINE':
          emit(layer, [num(r, 10), num(r, 20), num(r, 11), num(r, 21)], false, m);
          break;
        case 'LWPOLYLINE': {
          const v: { x: number; y: number; b: number }[] = [];
          for (const [c, val] of r.codes) {
            if (c === 10) v.push({ x: parseFloat(val), y: 0, b: 0 });
            else if (c === 20 && v.length) v[v.length - 1].y = parseFloat(val);
            else if (c === 42 && v.length) v[v.length - 1].b = parseFloat(val) || 0;
          }
          const closed = (num(r, 70) & 1) === 1;
          emit(layer, bulgePts(v, closed), closed, ocs);
          break;
        }
        case 'HATCH': {
          // Ränder der Schraffur als geschlossene Linien (PLOTRA-Grundrisse geben Wände nur gefüllt aus, Nutzer 15.12.2026):
          // Polylinienränder (92 Bit 2) mit Stich, Kantenränder mit Strecken; Bögen/Ellipsen/Splines der Kantenränder fehlen
          const c = r.codes;
          let i = c.findIndex(([k]) => k === 91);
          if (i < 0) { skip(r.type); break; }
          const val = (k: number) => (c[i]?.[0] === k ? parseFloat(c[i++]![1]) : NaN);
          while (++i < c.length && c[i]![0] === 92) {
            const kind = parseInt(c[i++]![1], 10);
            if (kind & 2) {
              const bulge = val(72) === 1;
              val(73);
              const n = val(93);
              const v: { x: number; y: number; b: number }[] = [];
              for (let k = 0; k < n; k++) v.push({ x: val(10), y: val(20), b: bulge ? val(42) || 0 : 0 });
              if (v.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y))) emit(layer, bulgePts(v, true), true, ocs);
            } else {
              const n = val(93);
              const pts: number[] = [];
              for (let k = 0; k < n && c[i]?.[0] === 72; k++) {
                const t = val(72);
                if (t !== 1) { skip('HATCH-Kante'); break; }
                const x1 = val(10), y1 = val(20), x2 = val(11), y2 = val(21);
                if (!pts.length) pts.push(x1, y1);
                pts.push(x2, y2);
              }
              if (pts.length >= 6) emit(layer, pts.slice(0, -2), true, ocs);
            }
            // Quellobjekte des Randes überspringen
            while (i < c.length && c[i]![0] !== 92 && c[i]![0] !== 75) i++;
            i--;
          }
          break;
        }
        case 'POLYLINE': {
          const flags = num(r, 70);
          // 3D-Netze und Vielflächennetze: keine Planlinien
          if (flags & (16 | 64)) {
            skip(r.type);
            break;
          }
          const v = (r.vertices ?? []).filter((x) => !(num(x, 70) & 16)).map((x) => ({ x: num(x, 10), y: num(x, 20), b: num(x, 42) }));
          const closed = (flags & 1) === 1;
          emit(layer, bulgePts(v, closed), closed, flags & 8 ? m : ocs);
          break;
        }
        case 'CIRCLE': {
          const out: number[] = [];
          arcPts(num(r, 10), num(r, 20), num(r, 40), 0, Math.PI * 2, out);
          out.length -= 2;
          emit(layer, out, true, ocs);
          break;
        }
        case 'ARC': {
          const out: number[] = [];
          arcPts(num(r, 10), num(r, 20), num(r, 40), (num(r, 50) * Math.PI) / 180, (num(r, 51) * Math.PI) / 180, out);
          emit(layer, out, false, ocs);
          break;
        }
        case 'ELLIPSE': {
          const cx = num(r, 10);
          const cy = num(r, 20);
          const mx = num(r, 11);
          const my = num(r, 21);
          const ratio = num(r, 40, 1);
          let t0 = num(r, 41, 0);
          let t1 = num(r, 42, Math.PI * 2);
          if (num(r, 230, 1) < 0) [t0, t1] = [-t1, -t0];
          while (t1 <= t0) t1 += Math.PI * 2;
          const full = Math.abs(t1 - t0 - Math.PI * 2) < 1e-6;
          const n = Math.max(4, Math.ceil((t1 - t0) / ARC_STEP));
          const out: number[] = [];
          for (let k = 0; k < (full ? n : n + 1); k++) {
            const t = t0 + ((t1 - t0) * k) / n;
            const c = Math.cos(t);
            const s = Math.sin(t);
            out.push(cx + mx * c - my * ratio * s, cy + my * c + mx * ratio * s);
          }
          emit(layer, out, full, m);
          break;
        }
        case 'SPLINE': {
          // Näherung: Stützpunkte (11/21), sonst Kontrollpunkte (10/20)
          const fit: number[] = [];
          const ctrl: number[] = [];
          for (const [c, val] of r.codes) {
            if (c === 11) fit.push(parseFloat(val), 0);
            else if (c === 21 && fit.length) fit[fit.length - 1] = parseFloat(val);
            else if (c === 10) ctrl.push(parseFloat(val), 0);
            else if (c === 20 && ctrl.length) ctrl[ctrl.length - 1] = parseFloat(val);
          }
          emit(layer, fit.length >= 4 ? fit : ctrl, (num(r, 70) & 1) === 1, m);
          break;
        }
        case 'INSERT': {
          const b = blocks.get(str(r, 2));
          if (!b || depth >= MAX_DEPTH) {
            skip(r.type);
            break;
          }
          const sx = num(r, 41, 1);
          const sy = num(r, 42, 1);
          const rot = (num(r, 50) * Math.PI) / 180;
          const cols = Math.max(1, Math.min(100, num(r, 70, 1)));
          const rows = Math.max(1, Math.min(100, num(r, 71, 1)));
          const dc = num(r, 44);
          const dr = num(r, 45);
          const c = Math.cos(rot);
          const s = Math.sin(rot);
          for (let ri = 0; ri < rows; ri++)
            for (let ci = 0; ci < cols; ci++) {
              // Rasterversatz im gedrehten System, Block relativ zum Basispunkt, skaliert, gedreht, verschoben
              const ox = ci * dc;
              const oy = ri * dr;
              const ix = num(r, 10) + c * ox - s * oy;
              const iy = num(r, 20) + s * ox + c * oy;
              const local: Mat = [c * sx, s * sx, -s * sy, c * sy, ix - (c * sx * b.base[0] - s * sy * b.base[1]), iy - (s * sx * b.base[0] + c * sy * b.base[1])];
              walk(b.recs, mul(ocs, local), layer, depth + 1);
            }
          break;
        }
        default:
          skip(r.type);
      }
    }
  };
  walk(entities, ID, null, 0);

  return { format: 'dxf', layers: layers.layers, paths, unitToMetre: INSUNITS[unitCode] ?? null, crs: null, skipped };
}
