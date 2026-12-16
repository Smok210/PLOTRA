/**
 * Büro-Punkthaus (Dok. 121, Paritätsprüfung 16.12.2026): kleine kompakte Vielecke (unter 700 m²) plant das Wohnen als Punkthaus mit
 * vier Wohnungen um einen Mittelkern (fan.ts, Kreuz/Windmühle). Für Büro trug dort nur ein Riegel quer durch den Umriss (70–80 % der
 * Fläche). Hier wird dieselbe Fächerteilung zu vier Büroeinheiten: je Einheit Eingang vom Kern, WC und Teeküche am Kern, der Rest
 * eine offene Bürofläche mit Arbeitsplätzen bis 7,5 m hinter der Fassade (ASR A3.4 Sichtverbindung).
 */
import { add, dist, distPointSegment, dot, ensureCCW, insetPolygon, len, mul, norm, pointInPolygon, polygonArea, sub, type V } from './geometry.js';
import { DESK_D, DESK_W, placeAlongWalls, type OfficeDoor, type OfficeFurniture, type OfficeLayout, type OfficeRoom, type OfficeWall, type OfficeWindow } from './officeRooms.js';
import type { FanDivision } from './fan.js';
import { officeSpec } from './office.js';

const r4 = (n: number) => Math.round(n * 1e4) / 1e4;
const rp = (p: V): V => ({ x: r4(p.x), y: r4(p.y) });
const degOf = (d: V) => (Math.atan2(d.y, d.x) * 180) / Math.PI;
/** Tageslichttiefe der Arbeitsplätze (Abstand Tischmitte – Fassade) */
const DAYLIGHT = 7.5;
const DOOR_W = 1.0;
const WIN_W = 1.5;
const WIN_PITCH = 2.7;
/** Grundfläche je Arbeitsplatz im Großraum (ASR A1.2) */
const ASR_AREA = 12;
/** Sanitärblock am Kern: WC 1,6 m + Teeküche 2,0 m breit, 2,4 m tief */
const WC_W = 1.6, KI_W = 2.0, SAN_D = 2.4;

interface Edge { a: V; b: V; kind: 'aussen' | 'kern' | 'innen' }

/** Kanten eines Einheitsrings: am Kern, an einer Nachbareinheit oder Fassade */
function edgesOf(ring: V[], core: V[], others: V[][]): Edge[] {
  const onRing = (p: V, R: V[]) => R.some((q, k) => distPointSegment(p, q, R[(k + 1) % R.length]!) < 0.15);
  return ring.map((a, k) => {
    const b = ring[(k + 1) % ring.length]!;
    const m = mul(add(a, b), 0.5);
    const kind: Edge['kind'] = onRing(m, core) ? 'kern' : others.some((o) => onRing(m, o)) ? 'innen' : 'aussen';
    return { a, b, kind };
  });
}

/** Rechteck ganz im Ring (Ecken innen oder auf dem Rand) */
const rectIn = (q: V[], R: V[]) => q.every((p) => pointInPolygon(p, R) || R.some((s, k) => distPointSegment(p, s, R[(k + 1) % R.length]!) < 0.02));
const rect = (o: V, ex: V, ey: V, w: number, d: number): V[] => [o, add(o, mul(ex, w)), add(add(o, mul(ex, w)), mul(ey, d)), add(o, mul(ey, d))];
const overlaps = (a: V[], b: V[]) => {
  // achsparallel im selben Rahmen genügt nicht; konservativ: eine Ecke oder die Mitte des einen im anderen
  const c = (q: V[]) => mul(q.reduce((s, p) => add(s, p), { x: 0, y: 0 }), 1 / q.length);
  return a.some((p) => pointInPolygon(p, b)) || b.some((p) => pointInPolygon(p, a)) || pointInPolygon(c(a), b) || pointInPolygon(c(b), a);
};

/**
 * Raumaufteilung je Büroeinheit der Fächerteilung (Schlüssel = Einheit). Gebäudelokale Koordinaten wie fan.units[].polygon.
 */
export function officeFanLayouts(fan: FanDivision): Map<number, OfficeLayout> {
  const out = new Map<number, OfficeLayout>();
  const core = ensureCCW(fan.core.map((p) => ({ ...p })));
  const rings = fan.units.map((u) => ensureCCW(u.polygon.map((p) => ({ ...p }))));
  rings.forEach((ring, ui) => {
    const others = rings.filter((_, j) => j !== ui);
    const edges = edgesOf(ring, core, others);
    const rooms: OfficeRoom[] = [];
    const walls: OfficeWall[] = [];
    const doors: OfficeDoor[] = [];
    const windows: OfficeWindow[] = [];
    const furniture: OfficeFurniture[] = [];
    const findings: OfficeLayout['findings'] = [];
    // Wände: Fassade und Kern ganz; die Trennwand zur Nachbareinheit zeichnet die Einheit mit der kleineren Nummer
    for (const e of edges) {
      if (e.kind === 'innen') {
        const j = rings.findIndex((o, k) => k !== ui && o.some((q, i) => distPointSegment(mul(add(e.a, e.b), 0.5), q, o[(i + 1) % o.length]!) < 0.15));
        // die Nachbareinheit mit kleinerer Nummer zeichnet sie; hier unsichtbar, damit der Raum der Einheit geschlossen ist
        if (j >= 0 && j < ui) { walls.push({ a: rp(e.a), b: rp(e.b), t: 0, kind: 'virtuell' }); continue; }
      }
      walls.push({ a: rp(e.a), b: rp(e.b), t: e.kind === 'aussen' ? 0.4 : e.kind === 'kern' ? 0.25 : 0.2, kind: e.kind === 'innen' ? 'innen' : e.kind });
    }
    // Eingang: längste Kernkante, Tür an ihrem Ende zur Einheitsmitte hin
    const coreEdges = edges.filter((e) => e.kind === 'kern' && dist(e.a, e.b) >= DOOR_W + 0.4).sort((x, y) => dist(y.a, y.b) - dist(x.a, x.b));
    const ce = coreEdges[0];
    const cen = mul(ring.reduce((s, p) => add(s, p), { x: 0, y: 0 }), 1 / ring.length);
    let san: V[] | null = null;
    let wc: V[] | null = null, ki: V[] | null = null;
    if (ce) {
      const ex = norm(sub(ce.b, ce.a));
      // CCW-Ring: das Innere liegt links der Kante
      const ey = { x: -ex.y, y: ex.x };
      const L = dist(ce.a, ce.b);
      // Tür am Ende der Kernkante nahe der Einheitsmitte, Sanitärblock am anderen Ende
      const tDoor = dot(sub(cen, ce.a), ex) > L / 2 ? L - 0.2 - DOOR_W / 2 : 0.2 + DOOR_W / 2;
      const doorAt = add(ce.a, mul(ex, tDoor));
      doors.push({ at: rp(doorAt), dir: rp(ex), width: DOOR_W, into: rp(add(doorAt, mul(ey, 0.6))), kind: 'treppenhaus' });
      // Sanitärblock längs der Kernkante, wenn er neben die Tür passt; sonst längs der nächsten Kernkante
      const tryBlock = (e: Edge, avoid: V | null): V[] | null => {
        const fx = norm(sub(e.b, e.a)), fy = { x: -fx.y, y: fx.x }, Le = dist(e.a, e.b);
        // der Block liegt ganz auf der Kante (Kerbe im Ring der Bürofläche); an einer Trennwand am Ende beim Kern
        const tc = (p: V) => Math.min(...core.map((c, i) => distPointSegment(p, c, core[(i + 1) % core.length]!)));
        const nearCoreEnd = e.kind === 'innen' ? (tc(e.b) < tc(e.a) ? Le - (WC_W + KI_W) : 0) : null;
        for (const s0 of nearCoreEnd !== null ? [nearCoreEnd] : [0, Le - (WC_W + KI_W)]) {
          if (s0 < -1e-6 || s0 + WC_W + KI_W > Le + 1e-6) continue;
          const o = add(e.a, mul(fx, s0));
          const q = rect(o, fx, fy, WC_W + KI_W, SAN_D);
          if (!rectIn(q, ring)) continue;
          if (avoid && pointInPolygon(add(avoid, mul(fy, 0.6)), q)) continue;
          if (avoid && distPointSegment(avoid, q[0]!, q[1]!) < DOOR_W / 2 + 0.1) continue;
          return q;
        }
        return null;
      };
      // am Kern (neben der Tür), sonst an der Trennwand zur Nachbareinheit beim Kern (die Kernkanten der Kreuzteilung sind kürzer als 3,6 m)
      const toCore = (p: V) => Math.min(...core.map((c, i) => distPointSegment(p, c, core[(i + 1) % core.length]!)));
      const partyAtCore = edges.filter((e) => e.kind === 'innen' && Math.min(toCore(e.a), toCore(e.b)) < 0.3);
      san = tryBlock(ce, doorAt) ?? coreEdges.slice(1).map((e) => tryBlock(e, null)).find((q) => !!q) ?? partyAtCore.map((e) => tryBlock(e, doorAt)).find((q) => !!q) ?? null;
      if (san) {
        const fx = norm(sub(san[1]!, san[0]!)), fy = norm(sub(san[3]!, san[0]!));
        wc = rect(san[0]!, fx, fy, WC_W, SAN_D);
        ki = rect(add(san[0]!, mul(fx, WC_W)), fx, fy, KI_W, SAN_D);
        rooms.push({ ring: wc.map(rp), kind: 'wc', unit: ui, workplaces: 0, area: r4(WC_W * SAN_D), window: false, name: 'WC' });
        rooms.push({ ring: ki.map(rp), kind: 'kitchen', unit: ui, workplaces: 0, area: r4(KI_W * SAN_D), window: false, name: 'Teeküche' });
        walls.push({ a: rp(san[3]!), b: rp(san[2]!), t: 0.125, kind: 'innen' });
        walls.push({ a: rp(san[1]!), b: rp(san[2]!), t: 0.125, kind: 'innen' });
        walls.push({ a: rp(san[0]!), b: rp(san[3]!), t: 0.125, kind: 'innen' });
        walls.push({ a: rp(add(san[0]!, mul(fx, WC_W))), b: rp(add(san[3]!, mul(fx, WC_W))), t: 0.125, kind: 'innen' });
        // Türen von der Bürofläche
        const dWc = add(add(san[3]!, mul(fx, WC_W / 2)), mul(fy, 0));
        const dKi = add(add(san[3]!, mul(fx, WC_W + KI_W / 2)), mul(fy, 0));
        doors.push({ at: rp(dWc), dir: rp(fx), width: 0.8, into: rp(add(dWc, mul(fy, -0.6))), kind: 'innen' });
        doors.push({ at: rp(dKi), dir: rp(fx), width: 0.9, into: rp(add(dKi, mul(fy, -0.6))), kind: 'innen' });
        // Möbel im lichten Raum (Achsmaß minus halbe Wand, Kernwand bis 0,25 m), Richtung aus der Kante – vorher ragten WC und Küchenzeile
        // in die Kernwand (Editorprüfung 16.12.2026: „WC ragt in eine Wand“, seitlich 0 cm)
        const clearOf = (q: V[]) => insetPolygon(q, 0.13)?.polygon ?? q;
        placeAlongWalls(clearOf(wc), furniture, doors, [], 'wc', 0.4, 0.6, 0.55);
        placeAlongWalls(clearOf(ki), furniture, doors, [], 'kuechenzeile', Math.min(KI_W - 0.4, 1.8), 0.6, 0.9);
      }
    } else findings.push({ kind: 'unitNoCore', at: rp(cen), room: 0 });
    // Bürofläche: der Einheitsring ohne den Sanitärblock (der Block liegt an einer Kante: Kerbe in den Ring)
    let openRing = ring;
    if (san) {
      const k = ring.findIndex((a, i) => { const b = ring[(i + 1) % ring.length]!; return distPointSegment(san![0]!, a, b) < 0.02 && distPointSegment(san![1]!, a, b) < 0.02; });
      if (k >= 0) {
        const a = ring[k]!;
        const notch = [san[0]!, san[3]!, san[2]!, san[1]!].filter((p, i, arr) => i === 0 || dist(p, arr[i - 1]!) > 0.01);
        const ordered = dist(a, san[0]!) <= dist(a, san[1]!) ? notch : [san[1]!, san[2]!, san[3]!, san[0]!];
        openRing = [...ring.slice(0, k + 1), ...ordered.filter((p) => dist(p, a) > 0.01 && dist(p, ring[(k + 1) % ring.length]!) > 0.01), ...ring.slice(k + 1)];
      }
    }
    const facades = edges.filter((e) => e.kind === 'aussen');
    // Fenster im Achsraster je Fassadenkante
    for (const e of facades) {
      const L = dist(e.a, e.b), ex = norm(sub(e.b, e.a));
      const n = Math.max(0, Math.floor((L - 0.6) / WIN_PITCH));
      if (n === 0 && L >= 1.2) windows.push({ at: rp(mul(add(e.a, e.b), 0.5)), dir: rp(ex), width: r4(Math.min(WIN_W, L - 0.6)) });
      for (let i = 0; i < n; i++) windows.push({ at: rp(add(e.a, mul(ex, (L - n * WIN_PITCH) / 2 + (i + 0.5) * WIN_PITCH))), dir: rp(ex), width: WIN_W });
    }
    // Arbeitsplätze: Tischpaare (Rücken an Rücken) im Raster längs der längsten Fassadenkante, 1 m Abstand zu Wänden, Tischmitte höchstens
    // 7,5 m hinter einer Fassade, frei von Tür- und Sanitärzonen
    // Rasterrichtung: jede Fassadenkante ab 2 m, die meisten Plätze gewinnen, bei Gleichstand die längere Kante (Achteck 16.12.2026: an der
    // längsten Schrägkante blieb das Raster lückig, an der Geraden daneben passen mehr Tische)
    // ASR A1.2 (Großraum): 12 m² Grundfläche je Arbeitsplatz einschließlich Verkehrs- und Möblierungsflächen
    const maxWp = Math.floor(polygonArea(openRing) / ASR_AREA);
    const base = furniture.length;
    let best: { wp: number; skew: number; furn: typeof furniture } | null = null;
    // Abweichung einer Richtung von der Kernachse (0 = parallel oder senkrecht zum Kern)
    const ka = norm(sub(core[1]!, core[0]!));
    const skewOf = (d: V) => { const c = Math.abs(dot(d, ka)); return Math.min(c, Math.sqrt(Math.max(0, 1 - c * c))); };
    for (const main of facades.filter((e) => dist(e.a, e.b) >= 2).sort((x, y) => dist(y.a, y.b) - dist(x.a, x.b))) {
    furniture.length = base;
    const placed: V[][] = [];
    let wp = 0;
    {
      const ex = norm(sub(main.b, main.a)), ey = { x: -ex.y, y: ex.x };
      const us = openRing.map((p) => dot(sub(p, main.a), ex)), vs = openRing.map((p) => dot(sub(p, main.a), ey));
      const u0 = Math.min(...us), u1 = Math.max(...us), v1 = Math.max(...vs);
      const P = (u: number, v: number) => add(main.a, add(mul(ex, u), mul(ey, v)));
      const keep = [...doors.map((d) => { const c = d.into; return rect(add(c, add(mul(ex, -0.9), mul(ey, -0.9))), ex, ey, 1.8, 1.8); })];
      const wallClear = (q: V[]) => q.every((p) => !openRing.some((s, k) => distPointSegment(p, s, openRing[(k + 1) % openRing.length]!) < 0.6));
      const dayOk = (c: V) => facades.some((e) => distPointSegment(c, e.a, e.b) <= DAYLIGHT);
      // Reihen: Tischpaar 1,6 m tief (2 × 0,8) + je Seite 1,0 m Stuhl-/Bewegungsfläche = 3,6 m Reihenabstand
      for (let v = 1.0; v + 2 * DESK_D <= v1 - 0.6; v += 2 * DESK_D + 2.0) {
        for (let u = u0 + 0.8; u + DESK_W <= u1 - 0.8; u += DESK_W) {
          for (const side of [0, 1] as const) {
            const o = P(u, v + side * DESK_D);
            const q = rect(o, ex, ey, DESK_W, DESK_D);
            // Stuhl- und Bewegungsfläche vor dem Tisch: 1,0 m frei bis Wand und Möbel (ASR A1.2 Nr. 5.3); der Ring läuft auf der
            // Wandachse, daher 1,15 m bis zur Achse
            const CHAIR_Z = 1.15;
            const chairQ = side === 0 ? rect(P(u, v - CHAIR_Z), ex, ey, DESK_W, CHAIR_Z) : rect(P(u, v + 2 * DESK_D), ex, ey, DESK_W, CHAIR_Z);
            const all = [...q, ...chairQ];
            if (wp >= maxWp) continue;
            if (!rectIn(q, openRing) || !rectIn(chairQ, openRing) || !wallClear(q)) continue;
            const c = mul(add(q[0]!, q[2]!), 0.5);
            if (!dayOk(c) || keep.some((k) => overlaps(k, q) || overlaps(k, chairQ)) || placed.some((p) => overlaps(p, q) || overlaps(p, chairQ))) continue;
            void all;
            placed.push(q);
            // Rückseite des Tischs an der Paarmitte, Tiefe zeigt links der Längsrichtung
            if (side === 0) {
              const back = P(u + DESK_W / 2, v + DESK_D);
              furniture.push({ type: 'schreibtisch', back: rp(back), rotation: r4(degOf(mul(ex, -1))), w: DESK_W, d: DESK_D, at: rp(P(u + DESK_W / 2, v + DESK_D / 2)) });
              furniture.push({ type: 'stuhl', back: rp(P(u + DESK_W / 2, v - 0.6)), rotation: r4(degOf(ex)), w: 0.5, d: 0.5, at: rp(P(u + DESK_W / 2, v - 0.35)) });
            } else {
              const back = P(u + DESK_W / 2, v + DESK_D);
              furniture.push({ type: 'schreibtisch', back: rp(back), rotation: r4(degOf(ex)), w: DESK_W, d: DESK_D, at: rp(P(u + DESK_W / 2, v + 1.5 * DESK_D)) });
              furniture.push({ type: 'stuhl', back: rp(P(u + DESK_W / 2, v + 2 * DESK_D + 0.6)), rotation: r4(degOf(mul(ex, -1))), w: 0.5, d: 0.5, at: rp(P(u + DESK_W / 2, v + 2 * DESK_D + 0.35)) });
            }
            wp++;
          }
        }
      }
    }
    const skew = skewOf(norm(sub(main.b, main.a)));
    if (!best || wp > best.wp || (wp === best.wp && skew < best.skew - 0.05)) best = { wp, skew, furn: furniture.slice(base) };
    }
    furniture.length = base;
    if (best) furniture.push(...best.furn);
    const wp = best?.wp ?? 0;
    rooms.unshift({ ring: openRing.map(rp), kind: wp >= 3 ? 'open' : wp === 2 ? 'double' : 'single', unit: ui, workplaces: wp, area: r4(polygonArea(openRing)), window: windows.length > 0, name: 'Bürofläche' });
    out.set(ui, { rooms, walls, doors, windows, furniture, findings, workplaces: wp });
    void len;
  });
  return out;
}

/** Geschosse eines Punkthauses, die als Büroeinheiten geplant werden (Bürogeschosse mit Arbeitsplätzen) */
export function officeFanFloors(floorFunctionIds: readonly (string | undefined)[]): number[] {
  return floorFunctionIds.flatMap((id, i) => (officeSpec(id)?.workplaces ? [i] : []));
}
