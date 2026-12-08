/**
 * Leipziger Straße 1 (Dresden), Haus 1, Westflügel (Block 0, 25,375 × 13 m, Stand 27.11.2026), Eingabe wie sie der Server aus
 * dem Gebäude baut (blockToGenInputs). Die Zonen-Suche (ZONES:3Zi, weiche Stufe) legte an das Wohnungsende eine Wohnküche über
 * die Fassadenspalte, HWR und Diele darunter – die Wohnküche erreichte die Diele nur über einen 0,20 m schmalen Streifen
 * zwischen der Kerbe des Nachbarn und dem Dielenband. Der Streifen genügte der „offenen“ Verbindung (nur gemeinsame Wandlänge)
 * bzw. der gelockerten Türtiefe (0,20 m); gen/detail setzte die Tür in den Streifen, im Plan lag sie in der Wand, die
 * Wohnküche hatte keinen Zugang – und die Prüfung meldete „bestanden“. Jetzt braucht eine Tür oder Öffnung in einen
 * Aufenthaltsraum dahinter die volle Türtiefe des Raums (gen/unit/zones sharedBackedInto).
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { generate, newCaches, resetDeriveMemo } from '@/host';
import type { DetailedUnit, Rect, RoomType } from '@/model';

const input = JSON.parse(readFileSync(fileURLToPath(new URL('../fixtures/leipziger1/leipziger1-haus1-b0.input.json', import.meta.url)), 'utf8'));

/** Aufenthaltsräume (Kochnische ist Teil eines Raums) */
const AUFENTHALT: ReadonlySet<RoomType> = new Set<RoomType>(['WOHNEN', 'WOHNKUECHE', 'ESSEN', 'KUECHE', 'SCHLAFEN', 'ZIMMER', 'SCHALTZIMMER']);
const CIRC: ReadonlySet<RoomType> = new Set<RoomType>(['DIELE', 'FLUR']);
/** Schwenkbereich eines Türblatts (gen/detail/doors DOOR_BACK_DEPTH) */
const SWING = 900;

/** Tiefe eines Raums (alle Stücke zusammen) ab Punkt t einer Wandlinie in Richtung dir */
function depthFrom(rs: readonly Rect[], h: boolean, line: number, t: number, dir: 1 | -1): number {
  let pos = line;
  for (let g = 0; g < 16; g++) {
    const p = pos + dir;
    const r = rs.find((q) => (h ? t > q.x0 && t < q.x1 && p > q.y0 && p < q.y1 : t > q.y0 && t < q.y1 && p > q.x0 && p < q.x1));
    if (!r) break;
    pos = h ? (dir > 0 ? r.y1 : r.y0) : dir > 0 ? r.x1 : r.x0;
  }
  return Math.abs(pos - line);
}

/**
 * Längste Strecke des Durchgangs (Raster 125 mm), hinter der der Raum ≥ SWING tief ist, und die geringste gemessene Tiefe. Eine
 * Tür braucht die Tiefe über ihre ganze lichte Breite, eine Öffnung über mindestens 0,80 m.
 */
function backing(rs: readonly Rect[], a: { x: number; y: number }, b: { x: number; y: number }): { run: number; min: number; len: number } {
  const h = a.y === b.y;
  const line = h ? a.y : a.x;
  const lo = h ? Math.min(a.x, b.x) : Math.min(a.y, b.y);
  const hi = h ? Math.max(a.x, b.x) : Math.max(a.y, b.y);
  let out = { run: 0, min: Infinity, len: hi - lo };
  for (const dir of [1, -1] as const) {
    let run = 0;
    let best = 0;
    let min = Infinity;
    for (let t = lo; t < hi; t += 125) {
      const d = depthFrom(rs, h, line, Math.min(t + 62.5, (t + hi) / 2), dir);
      min = Math.min(min, d);
      run = d >= SWING ? run + Math.min(125, hi - t) : 0;
      best = Math.max(best, run);
    }
    if (best > out.run || (best === out.run && min < Infinity && (out.min === Infinity || min > out.min))) out = { run: best, min, len: hi - lo };
  }
  return out;
}

/**
 * Durchgänge der Wohnung (Wohnungstür, Innentüren, Öffnungen) mit ihrer Strecke auf der Wandlinie. Eine Tür ist nur dann ein
 * Zugang zu einem Aufenthaltsraum, wenn der Raum hinter ihr über die ganze lichte Breite ≥ SWING tief ist.
 */
function reachable(u: DetailedUnit): { reached: Set<string>; blocked: string[] } {
  const room = new Map(u.rooms.map((r) => [r.id, r]));
  const edges: { a: string; b: string; seg: { a: { x: number; y: number }; b: { x: number; y: number } }; what: string }[] = [];
  for (const d of u.doors) {
    if (d.kind !== 'interior') continue;
    const r = room.get(d.between[0]);
    const s = room.get(d.between[1]);
    if (!r || !s) continue;
    // Wandlinie: Kante, auf der beide Räume an der Türmitte aneinanderstoßen
    const onH = r.axisRects.some((q) => (q.y0 === d.center.y || q.y1 === d.center.y) && d.center.x >= q.x0 && d.center.x <= q.x1);
    const half = d.clearWidth / 2;
    const seg = onH
      ? { a: { x: d.center.x - half, y: d.center.y }, b: { x: d.center.x + half, y: d.center.y } }
      : { a: { x: d.center.x, y: d.center.y - half }, b: { x: d.center.x, y: d.center.y + half } };
    edges.push({ a: r.id, b: s.id, seg, what: `Tür ${r.label_de}–${s.label_de}` });
  }
  for (const o of u.openings) {
    if (room.has(o.between[0]) && room.has(o.between[1])) edges.push({ a: o.between[0], b: o.between[1], seg: o.seg, what: `Öffnung ${room.get(o.between[0])!.label_de}–${room.get(o.between[1])!.label_de}` });
  }
  const blocked: string[] = [];
  const ok = (to: string, e: (typeof edges)[number]): boolean => {
    const r = room.get(to)!;
    const k = backing(r.axisRects, e.seg.a, e.seg.b);
    if (!AUFENTHALT.has(r.type)) return k.min > 0 || k.run > 0;
    const pass = e.what.startsWith('Tür') ? k.run >= k.len - 1 : k.run >= 800;
    if (!pass) blocked.push(`${e.what}: ${r.label_de} hinter dem Durchgang nur auf ${k.run} von ${k.len} mm ≥ ${SWING} mm tief (min. ${k.min} mm)`);
    return pass;
  };
  const entrance = u.doors.find((d) => d.kind === 'entrance');
  const start = entrance?.between.find((id) => room.has(id));
  const reached = new Set<string>(start ? [start] : []);
  const q = [...reached];
  while (q.length) {
    const x = q.shift()!;
    for (const e of edges) {
      const y = e.a === x ? e.b : e.b === x ? e.a : null;
      if (!y || reached.has(y) || !ok(y, e)) continue;
      reached.add(y);
      q.push(y);
    }
  }
  return { reached, blocked };
}

describe('Leipziger 1, Haus 1 Westflügel: jeder Aufenthaltsraum hat einen Zugang', () => {
  it('jeder Aufenthaltsraum ist von der Wohnungstür über Diele/Flur durch eine Tür oder Öffnung mit voller Raumtiefe erreichbar; die Wohnküche direkt von Diele/Flur', () => {
    resetDeriveMemo();
    const r = generate({ ...input, pipeline: 'v2' }, { caches: newCaches() });
    expect(r.variants.length).toBeGreaterThan(0);
    for (const v of r.variants) {
      for (const u of v.floor.units) {
        const tag = `${v.id} ${u.id} (${u.patternId})`;
        const { reached, blocked } = reachable(u);
        for (const room of u.rooms.filter((q) => AUFENTHALT.has(q.type))) {
          expect(reached.has(room.id), `${tag}: ${room.label_de} ${room.areaNet.toFixed(1)} m² ohne Zugang. ${blocked.join('; ')}`).toBe(true);
        }
        // die Wohnküche hängt unmittelbar an Diele/Flur (Fall Leipziger 1: Tür nur in den 0,20-m-Streifen)
        for (const wk of u.rooms.filter((q) => q.type === 'WOHNKUECHE')) {
          const viaCirc = [...u.doors.filter((d) => d.kind === 'interior'), ...u.openings].some((d) => {
            const other = d.between.find((id) => id !== wk.id);
            return d.between.includes(wk.id) && !!other && CIRC.has(u.rooms.find((q) => q.id === other)?.type as RoomType);
          });
          if (!viaCirc) continue; // Wohnküche als Diele (Laubengang) oder hinter Wohnen: Erreichbarkeit oben
          expect(reached.has(wk.id), `${tag}: Wohnküche ohne Tür mit Raumtiefe zur Diele. ${blocked.join('; ')}`).toBe(true);
        }
      }
    }
  }, 600_000);
});
