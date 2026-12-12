// Prüfstand EG/UG am Projekt Neustadt 848/a (Nutzer 05.12.2026): Grundrisse aus dem Projekt, Tiefgarage neu geplant wie der
// Generator (planDeferredGarage, gespeichert in neustadt-848a-garage-neu.json)
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { localOf } from '@plotra/engine/basement';
import type { BuildingObject, PlotraObject } from '../types';
import { footprintPolygon, transformPoints } from '../util/geo';
import type { FpVariant } from './floorPlanDto';
import { groundFloorOf } from './groundFloorOf';
import { basementPlan } from './basementPlan';
import { auditBasement, auditGroundFloor, blockOf } from './floorAudit';
import type { Ring } from './floorPlan';
import { outerWallThickness } from './outerWall';

const fx = JSON.parse(readFileSync(new URL('./__fixtures__/neustadt-848a-eg-ug.json', import.meta.url), 'utf8')) as { objects: PlotraObject[]; plans: Record<string, { blockIndex: number; variant: FpVariant }[]> };
const park = JSON.parse(readFileSync(new URL('./__fixtures__/neustadt-848a-garage-neu.json', import.meta.url), 'utf8')) as PlotraObject;
const objects = fx.objects.map((o) => (o.type === 'parking' ? park : o));
const [bid, plans] = Object.entries(fx.plans)[0]!;
const b = objects.find((o) => o.id === bid) as BuildingObject;

/** Umriss eines Objekts in den Koordinaten des UG-Plans von `b` (gebäudelokal) */
const inPlan = (o: PlotraObject): Ring => {
  const loc = localOf(b as never);
  const t = o.transformation as { position: { x: number; y: number }; rotation?: number };
  return transformPoints(footprintPolygon((o as { footprint?: unknown }).footprint as never), { position: t.position, rotation: t.rotation ?? 0 }).map((p) => loc(p));
};

const centerOf = (r: Ring, dx: number): [number, number] => [r.reduce((s, p) => s + p[0], 0) / r.length + dx, r.reduce((s, p) => s + p[1], 0) / r.length];

describe('Prüfstand EG/UG Neustadt 848/a', () => {
  it('EG: lückenlos, Räume im Umriss ohne Überlappung, Kernwände, jeder Nebenraum mit Tür', { timeout: 120_000 }, () => {
    const gp = groundFloorOf(b, objects, plans)!;
    expect(auditGroundFloor(gp)).toEqual([]);
  });

  // Nutzer 08.12.2026: „die EG entsprechen noch nicht der Darstellung der Obergeschosse“
  it('EG wie die Obergeschosse: Außenwand deckungsgleich und gleich stark, Kerne aus der Kernzeichnung darüber, Wandstärken wie oben, Türen mit Aufschlag, Fenster', { timeout: 120_000 }, () => {
    const gp = groundFloorOf(b, objects, plans)!;
    expect(gp.blocks.every((x) => typeof x.blockIndex === 'number')).toBe(true);
    expect(auditGroundFloor(gp, { plans, wallT: outerWallThickness(plans as never) })).toEqual([]);
  });

  it('EG-Prüfung erkennt Abweichungen von den Obergeschossen', { timeout: 120_000 }, () => {
    const gp = groundFloorOf(b, objects, plans)!;
    const wallT = outerWallThickness(plans as never);
    const rules = (g: typeof gp, t = wallT) => new Set(auditGroundFloor(g, { plans, wallT: t }).map((i) => i.rule));
    // andere Außenwandstärke als darüber
    expect(rules(gp, wallT - 0.1).has('eg.outerWall')).toBe(true);
    // eigene Wandstärken (früher 17,5 / 24 / 11,5 cm)
    const odd = { ...gp, blocks: gp.blocks.map((x) => ({ ...x, partitions: x.partitions.map((w) => ({ ...w, t: w.kind === 'partition' ? 0.175 : w.t })) })) };
    expect(rules(odd).has('eg.wallKinds')).toBe(true);
    // Kern verschoben: die Kernzeichnung darüber läge auf Räumen des EG
    const sh = (r: Ring): Ring => r.map(([x, y]) => [x + 4, y] as [number, number]);
    const moved = { ...gp, blocks: gp.blocks.map((x) => ({ ...x, stairs: x.stairs.map(sh), landings: x.landings.map(sh), lifts: x.lifts.map(sh), shafts: x.shafts.map(sh) })) };
    expect(rules(moved).has('eg.coreDrawing')).toBe(true);
    // schräge Raumkante (früher am Eckabschnitt: fremder Kern achsparallel im Gebäude ausgeschnitten)
    const tilt = (r: Ring): Ring => { const c = r.reduce((s, p) => [s[0] + p[0] / r.length, s[1] + p[1] / r.length], [0, 0]); const k = Math.cos(0.2), n = Math.sin(0.2); return r.map(([x, y]) => [c[0] + (x - c[0]) * k - (y - c[1]) * n, c[1] + (x - c[0]) * n + (y - c[1]) * k] as [number, number]); };
    const skewed = { ...gp, blocks: gp.blocks.map((x, i) => (i ? x : { ...x, rooms: x.rooms.map((r, k) => (k ? r : { ...r, ring: tilt(r.ring) })) })) };
    expect(new Set(auditGroundFloor(skewed).map((i) => i.rule)).has('eg.skewEdge')).toBe(true);
    // Foyer ohne Podest daneben: keine Tür zum Treppenraum
    const far = (r: Ring): Ring => r.map(([x, y]) => [x + 40, y] as [number, number]);
    const noLanding = { ...gp, blocks: gp.blocks.map((x, i) => (i ? x : { ...x, landings: [], floorLandings: [], stairs: x.stairs.map(far) })) };
    expect(rules(noLanding).has('eg.coreAccess')).toBe(true);
    // Schacht im EG und doppelt dicke Wand (Nutzer 08.12.2026: „zeichne keine Schächte“, „Wandstärken … zu dick“)
    const withShaft = { ...gp, blocks: gp.blocks.map((x, i) => (i ? x : { ...x, shafts: [x.rooms[0]!.ring.map(([px, py]) => [px, py] as [number, number]).slice(0, 4)] })) };
    expect(rules(withShaft).has('eg.shafts')).toBe(true);
    const fat = { ...gp, blocks: gp.blocks.map((x) => ({ ...x, partitions: x.partitions.map((w) => ({ ...w, t: w.kind === 'partition' && w.t > 0.15 ? 0.7 : w.t })) })) };
    expect(rules(fat).has('eg.wallThick')).toBe(true);
    // Ladentür im Laden statt in der Fassade (Nutzer 08.12.2026: Tür auf der Grenze zweier Flügel des Eckabschnitts)
    const shopRing = (x: (typeof gp.blocks)[number]) => x.rooms.find((r) => r.kind === 'commercial')!.ring;
    const inner = { ...gp, blocks: gp.blocks.map((x, i) => (i ? x : { ...x, doors: [...x.doors, { kind: 'shop' as const, a: centerOf(shopRing(x), -0.6), b: centerOf(shopRing(x), 0.6) }] })) };
    expect(new Set(auditGroundFloor(inner).map((i) => i.rule)).has('eg.shopDoor')).toBe(true);
    // schmaler und kleiner Raum (Nutzer 08.12.2026: früher Müll- und Kinderwagenraum 1,60 m tief, Reststreifen 1,70 m breit)
    const squeeze = (r: Ring, f: number, g: number): Ring => { const [p0, p1, p2, p3] = r as [Ring[0], Ring[0], Ring[0], Ring[0]]; const at = (a: Ring[0], c: Ring[0], t: number) => [a[0] + (c[0] - a[0]) * t, a[1] + (c[1] - a[1]) * t] as [number, number]; const q1 = at(p0, p1, g); return [p0, q1, at(q1, at(p1, p2, 1), f), at(p0, p3, f)]; };
    const rect = gp.blocks[0]!.rooms.findIndex((r) => r.ring.length === 4 && r.kind !== 'sanitary' && r.kind !== 'foyer');
    const withRoom = (ring: Ring) => ({ ...gp, blocks: gp.blocks.map((x, i) => (i ? x : { ...x, rooms: x.rooms.map((r, k) => (k === rect ? { ...r, ring, area: Math.abs(ring.reduce((s, p, j) => { const q = ring[(j + 1) % ring.length]!; return s + p[0] * q[1] - q[0] * p[1]; }, 0) / 2) } : r)) })) });
    const r0 = gp.blocks[0]!.rooms[rect]!.ring;
    expect(new Set(auditGroundFloor(withRoom(squeeze(r0, 0.3, 1))).map((i) => i.rule)).has('eg.narrowRoom')).toBe(true);
    expect(new Set(auditGroundFloor(withRoom(squeeze(r0, 0.6, 0.3))).map((i) => i.rule)).has('eg.tinyRoom')).toBe(true);
  });

  it('UG: im Grundstück, Außenwände genau die der Obergeschosse (Block der Gebäude samt Hof), Rampe im Gebäuderaster und nicht halb unter dem Haus, Bedarf gedeckt, je Treppenraum eine Schleuse, jeder Raum mit Tür, keine Kleinstflächen und übergroßen Resträume', { timeout: 120_000 }, () => {
    const bp = basementPlan(b, objects, plans)!;
    const plot = inPlan(objects.find((o) => o.type === 'zone')!);
    const block = blockOf(objects.filter((o) => o.type === 'building').map(inPlan));
    // Nutzer 07.12.2026: die Garage füllt nicht das Grundstück; ihre Außenwände sind die der Obergeschosse (auch schräge, kein
    // rechtwinkliges Abtreppen), offene Stellen schließen gerade Wände zwischen Gebäudeecken; darüber hinaus nur Rampe und Zufahrt.
    // Lager höchstens 60 m², Fahrradräume nur nach Bedarf größer
    if (process.env.AUDIT_DUMP) console.log('AUDIT ' + JSON.stringify(auditBasement(bp, { required: 30, plot, block, beyondM2: 2, matchM2: 1 }), (k, v) => (typeof v === 'number' ? Math.round(v * 100) / 100 : v)));
    expect(auditBasement(bp, { required: 30, plot, block, beyondM2: 2, matchM2: 1 })).toEqual([]);
  });

  it('UG-Prüfung erkennt eine Garage über das Grundstück hinaus und über den Block', () => {
    const bp = basementPlan(b, objects, plans)!;
    const plot = inPlan(objects.find((o) => o.type === 'zone')!);
    const block = blockOf(objects.filter((o) => o.type === 'building').map(inPlan));
    const xs = plot.map((p) => p[0]), ys = plot.map((p) => p[1]);
    const big: Ring = [[Math.min(...xs) - 5, Math.min(...ys) - 5], [Math.max(...xs) + 5, Math.min(...ys) - 5], [Math.max(...xs) + 5, Math.max(...ys) + 5], [Math.min(...xs) - 5, Math.max(...ys) + 5]];
    const lv = bp.levels[0]!;
    const wide = { ...bp, levels: [{ ...lv, outline: [big] }, ...bp.levels.slice(1)] };
    const rules = new Set(auditBasement(wide, { plot, block }).map((i) => i.rule));
    expect(rules.has('ug.outsidePlot')).toBe(true);
    expect(rules.has('ug.beyondBlock')).toBe(true);
    // und eine Garage, die den Block nicht ganz deckt (abgetreppte Außenwand)
    const lo = Math.min(...block.flat().map((p) => p[1]));
    const cut = { ...bp, levels: [{ ...lv, outline: lv.outline.map((r) => r.map(([x, y]) => [x, Math.max(y, lo + 3)] as [number, number])) }, ...bp.levels.slice(1)] };
    expect(new Set(auditBasement(cut, { plot, block, matchM2: 1 }).map((i) => i.rule)).has('ug.blockMismatch')).toBe(true);
  });

  // Nutzer 07.12.2026 (Durchsicht Neustadt 848/a): Fahrradraum in der Fahrgasse, schlecht anfahrbare Plätze an den Kernen,
  // Reststreifen zwischen Reihe und Außenwand, leere Flächen – die Prüfung erkennt jeden dieser Fehler
  it('UG-Prüfung erkennt Raum in der Gasse und in der Fahrfläche, Nischen, vereinzelte Plätze am Kern, Reststreifen an der Wand und leere Flächen', { timeout: 120_000 }, () => {
    const bp = basementPlan(b, objects, plans)!;
    const lv = bp.levels[0]!;
    const g = lv.garages[0]!;
    const rulesOf = (level: typeof lv) => new Set(auditBasement({ ...bp, levels: [level, ...bp.levels.slice(1)] }).map((i) => i.rule));
    const issuesOf0 = (level: typeof lv) => auditBasement({ ...bp, levels: [level, ...bp.levels.slice(1)] });
    const add = (p: [number, number], q: [number, number], k: number): [number, number] => [p[0] + q[0] * k, p[1] + q[1] * k];
    const unit = (p: [number, number], q: [number, number]): [number, number] => { const l = Math.hypot(q[0] - p[0], q[1] - p[1]); return [(q[0] - p[0]) / l, (q[1] - p[1]) / l]; };
    expect([...rulesOf(lv)].filter((r) => ['ug.roomInAisle', 'ug.roomInDrive', 'ug.straySpot', 'ug.wallStrip', 'ug.emptyArea', 'ug.driveReach'].includes(r))).toEqual([]);
    // ein Lager mitten in der Gasse vor einem Platz
    const s = g.spots[Math.floor(g.spots.length / 2)]!;
    const u = unit(s[0]!, s[1]!), n = unit(s[3]!, s[0]!);
    const c = add([(s[0]![0] + s[1]![0]) / 2, (s[0]![1] + s[1]![1]) / 2], n, 3.25);
    const box: Ring = [add(add(c, u, -1.5), n, -1.25), add(add(c, u, 1.5), n, -1.25), add(add(c, u, 1.5), n, 1.25), add(add(c, u, -1.5), n, 1.25)];
    const lone = { kind: 'storage', ring: box, area: 7.5, label: 'Storage room' } as unknown as (typeof lv.rooms)[number];
    expect(rulesOf({ ...lv, rooms: [...lv.rooms, lone] }).has('ug.roomInAisle')).toBe(true);
    // … er schnürt die Gasse ein: das Fahrzeug (Gassenbreite) kommt von der Rampe nicht mehr vor den Platz (Nutzer 08.12.2026)
    expect(rulesOf({ ...lv, rooms: [...lv.rooms, lone] }).has('ug.driveReach')).toBe(true);
    // … je Platz (Nutzer 08.12.2026): Räume schneiden die Gasse vor einem Stück der Reihe ab (quer an beiden Enden, davor längs) – die
    // Gasse ist zerteilt, die Plätze dahinter zählen einzeln als unerreicht, auch wenn der Rest der Gasse befahrbar bleibt
    {
      const dot = (p: [number, number], q: [number, number]) => p[0] * q[0] + p[1] * q[1];
      const sub = (p: [number, number], q: [number, number]): [number, number] => [p[0] - q[0], p[1] - q[1]];
      const row = g.spots.filter((t) => Math.abs(dot(sub(t[0]!, s[0]!), n)) < 0.1 && dot(unit(t[3]!, t[0]!), n) > 0.99 && Math.abs(dot(sub(t[0]!, s[0]!), u)) < 5.5);
      const us = row.flatMap((t) => [t[0]!, t[1]!].map((p) => dot(sub(p, s[0]!), u)));
      const u0 = Math.min(...us), u1 = Math.max(...us), A = 6.5;
      const at = (x: number, y: number) => add(add(s[0]!, u, x), n, y);
      const box2 = (x0: number, x1: number, y0: number, y1: number): Ring => [at(x0, y0), at(x1, y0), at(x1, y1), at(x0, y1)];
      const cut = [box2(u0 - 1, u0, 0.05, A + 1), box2(u1, u1 + 1, 0.05, A + 1), box2(u0 - 1, u1 + 1, A, A + 1)].map((ring) => ({ ...lone, ring }));
      const reach = issuesOf0({ ...lv, rooms: [...lv.rooms, ...cut] }).find((i) => i.rule === 'ug.driveReach');
      expect(row.length).toBeGreaterThan(1);
      expect(Number(reach?.detail.match(/^(\d+)/)?.[1] ?? 0)).toBeGreaterThanOrEqual(row.length);
    }
    // … er liegt in der Gasse vor dem Platz (Nutzer 07.12.2026 (2): die Fahrfläche ist frei), als L auch mit Nische zur Fahrfläche
    const issuesOf = (level: typeof lv) => auditBasement({ ...bp, levels: [level, ...bp.levels.slice(1)] });
    expect(issuesOf({ ...lv, rooms: [...lv.rooms, lone] }).some((i) => i.rule === 'ug.roomInDrive' && i.detail.includes('Fahrgasse'))).toBe(true);
    const ell: Ring = [add(add(c, u, -1.5), n, -1.25), add(add(c, u, 1.5), n, -1.25), add(c, u, 1.5), c, add(c, n, 1.25), add(add(c, u, -1.5), n, 1.25)];
    expect(issuesOf({ ...lv, rooms: [...lv.rooms, { ...lone, ring: ell }] }).some((i) => i.rule === 'ug.roomInDrive' && i.detail.includes('Nische'))).toBe(true);
    // ein einzelner Platz 0,5 m vor einer Kernwand
    const core = lv.cores[0]!;
    const cm: [number, number] = [core.reduce((a, p) => a + p[0], 0) / core.length, core.reduce((a, p) => a + p[1], 0) / core.length];
    const [a0, b0] = [core[0]!, core[1]!];
    const t = unit(a0, b0), m: [number, number] = [(a0[0] + b0[0]) / 2, (a0[1] + b0[1]) / 2];
    let o: [number, number] = [-t[1], t[0]];
    if (o[0] * (m[0] - cm[0]) + o[1] * (m[1] - cm[1]) < 0) o = [-o[0], -o[1]];
    const stray: Ring = [add(add(m, t, -1.25), o, 5.5), add(add(m, t, 1.25), o, 5.5), add(add(m, t, 1.25), o, 0.5), add(add(m, t, -1.25), o, 0.5)];
    expect(rulesOf({ ...lv, garages: [{ ...g, spots: [...g.spots, stray] }, ...lv.garages.slice(1)] }).has('ug.straySpot')).toBe(true);
    // die Reihe an der Außenwand 1,5 m von der Wand abgerückt
    const edges = lv.outline.flatMap((r) => r.map((p, i) => [p, r[(i + 1) % r.length]!] as const));
    const atWall = (q: Ring) => [q[2]!, q[3]!].every((p) => edges.some(([e0, e1]) => {
      const ex = e1[0] - e0[0], ey = e1[1] - e0[1], l2 = ex * ex + ey * ey;
      const k = Math.max(0, Math.min(1, ((p[0] - e0[0]) * ex + (p[1] - e0[1]) * ey) / l2));
      return Math.hypot(e0[0] + ex * k - p[0], e0[1] + ey * k - p[1]) < 0.1;
    }));
    const moved = g.spots.map((q) => (atWall(q) ? (q.map((p) => add(p, unit(q[3]!, q[0]!), 1.5)) as Ring) : q));
    if (moved.some((q, i) => q !== g.spots[i])) expect(rulesOf({ ...lv, garages: [{ ...g, spots: moved }, ...lv.garages.slice(1)] }).has('ug.wallStrip')).toBe(true);
    else {
      // alle Reihen stehen am Band (Nebenräume unter den Fassaden, Nutzer 09.12.2026): ein Platz 1,5 m vor der längsten Außenwand
      const [e0, e1] = [...edges].sort((x, y) => Math.hypot(y[1][0] - y[0][0], y[1][1] - y[0][1]) - Math.hypot(x[1][0] - x[0][0], x[1][1] - x[0][1]))[0]!;
      const te = unit(e0, e1), me: [number, number] = [(e0[0] + e1[0]) / 2, (e0[1] + e1[1]) / 2];
      let ne: [number, number] = [-te[1], te[0]];
      const pir = (q: [number, number], r: Ring) => { let c = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) if ((r[i]![1] > q[1]) !== (r[j]![1] > q[1]) && q[0] < ((r[j]![0] - r[i]![0]) * (q[1] - r[i]![1])) / (r[j]![1] - r[i]![1]) + r[i]![0]) c = !c; return c; };
      if (!lv.outline.some((r) => pir(add(me, ne, 1), r))) ne = [-ne[0], -ne[1]];
      const sp: Ring = [add(add(me, te, 1.25), ne, 6.5), add(add(me, te, -1.25), ne, 6.5), add(add(me, te, -1.25), ne, 1.5), add(add(me, te, 1.25), ne, 1.5)];
      expect(rulesOf({ ...lv, rooms: [], otherRooms: [], cores: [], otherCores: [], garages: [{ ...g, spots: [sp], ramp: null, rests: [] }] }).has('ug.wallStrip')).toBe(true);
    }
    // ein Nebenraum weg: seine Fläche bliebe leer (je Zonenstück EIN Nebenraum, Nutzer 08.12.2026 – früher der größte Abstellraum;
    // die großen Nebenräume liegen jetzt zwischen zwei Fahrflächen, ohne sie wäre ihr Boden eine Durchfahrt (route), keine Sackfläche)
    const ancs = [...lv.rooms].filter((r) => r.kind === 'ancillary').sort((x, y) => y.area - x.area);
    expect(ancs.some((big) => rulesOf({ ...lv, rooms: lv.rooms.filter((r) => r !== big) }).has('ug.emptyArea'))).toBe(true);
    // Restfläche hinter einem Kern (Nutzer 08.12.2026: „unten hinter den Treppenkernen bleiben Restflächen“): ein Nebenraum, der an
    // einem Treppenkern liegt, weg – sein Boden braucht keine Gasse und keine Tür, er ist leer
    const segD = (p: [number, number], e0: [number, number], e1: [number, number]) => {
      const ex = e1[0] - e0[0], ey = e1[1] - e0[1], l2 = ex * ex + ey * ey || 1;
      const k = Math.max(0, Math.min(1, ((p[0] - e0[0]) * ex + (p[1] - e0[1]) * ey) / l2));
      return Math.hypot(e0[0] + ex * k - p[0], e0[1] + ey * k - p[1]);
    };
    // Berührung an einer Kante: Ecken des Raums auf Kernkanten und Ecken des Kerns auf Raumkanten (ein Nebenraum füllt ein ganzes
    // Zonenstück, seine Kante läuft am Kern vorbei)
    const onEdges = (a: Ring, k: Ring) => a.filter((p) => k.some((q, i) => segD(p, q, k[(i + 1) % k.length]!) < 0.05)).length;
    const atCore = lv.rooms
      .filter((r) => r.kind === 'ancillary' && r.area >= 4 && lv.cores.some((k) => onEdges(r.ring, k) + onEdges(k, r.ring) >= 2))
      .sort((x, y) => x.area - y.area)
      .slice(0, 3);
    expect(atCore.length).toBeGreaterThan(0);
    expect(atCore.some((r) => rulesOf({ ...lv, rooms: lv.rooms.filter((x) => x !== r) }).has('ug.emptyArea'))).toBe(true);
  });

  // Nutzer 07.12.2026 (3): „die Rampe funktioniert nicht“, „warum haben die Treppenkerne eine merkwürdige Geometrie statt eines
  // einfachen Rechtecks?“, „die Schleuse soll immer vom Treppenraum in die Garage führen“
  it('UG-Prüfung erkennt Rampe ohne Zufahrt oder Anschluss, zu schmale Rampe, Kerne ohne Rechteck und Schleusen ohne Weg', { timeout: 120_000 }, () => {
    const bp = basementPlan(b, objects, plans)!;
    const lv = bp.levels[0]!;
    const g = lv.garages.find((x) => x.ramp)!;
    const plot = inPlan(objects.find((o) => o.type === 'zone')!);
    const block = blockOf(objects.filter((o) => o.type === 'building').map(inPlan));
    // je Regel die Zahl der Befunde: der eingebaute Fehler kommt zu denen des Plans hinzu
    const countOf = (level: typeof lv, rule: string) => auditBasement({ ...bp, levels: [level, ...bp.levels.slice(1)] }, { plot, block }).filter((i) => i.rule === rule).length;
    const rulesOf = (level: typeof lv) => ({ has: (rule: string) => countOf(level, rule) > countOf(lv, rule) });
    expect(countOf(lv, 'ug.rampMouth')).toBe(0);
    expect(countOf(lv, 'ug.coreShape')).toBe(0);
    expect(countOf(lv, 'ug.rampSection')).toBe(0);
    // Rampe verkehrt herum: das Portal läge im Haus
    const [r0, r1, r2, r3] = g.ramp!;
    const turned = { ...lv, garages: lv.garages.map((x) => (x === g ? { ...x, ramp: [r2!, r3!, r0!, r1!] } : x)) };
    expect(rulesOf(turned).has('ug.rampMouth')).toBe(true);
    // ein Raum vor der Mündung
    const e1: [number, number] = [(r2![0] + r3![0]) / 2, (r2![1] + r3![1]) / 2], e0: [number, number] = [(r0![0] + r1![0]) / 2, (r0![1] + r1![1]) / 2];
    const L = Math.hypot(e1[0] - e0[0], e1[1] - e0[1]), u: [number, number] = [(e1[0] - e0[0]) / L, (e1[1] - e0[1]) / L], n: [number, number] = [-u[1], u[0]];
    const at = (k: number, t: number): [number, number] => [e1[0] + u[0] * k + n[0] * t, e1[1] + u[1] * k + n[1] * t];
    const plug = { kind: 'storage', ring: [at(1, -1.5), at(1, 1.5), at(4, 1.5), at(4, -1.5)], area: 9, label: 'Storage room' } as unknown as (typeof lv.rooms)[number];
    expect(rulesOf({ ...lv, rooms: [...lv.rooms, plug] }).has('ug.rampMouth')).toBe(true);
    // Rampe auf 3,0 m verschmälert: eine Großgarage braucht neben der Fahrbahn (2,75 m) den Gehweg (0,80 m, M-GarVO § 3 Abs. 5, § 4 Abs. 3)
    const toward = (p: [number, number], q: [number, number], w: number): [number, number] => { const d = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1; return [p[0] + ((q[0] - p[0]) * w) / d, p[1] + ((q[1] - p[1]) * w) / d]; };
    const narrow = { ...lv, garages: lv.garages.map((x) => (x === g ? { ...x, ramp: [r0!, toward(r0!, r1!, 3.0), toward(r3!, r2!, 3.0), r3!] } : x)) };
    expect(rulesOf(narrow).has('ug.rampSection')).toBe(true);
    // ein Kern mit Zacke
    const c = lv.cores[0]!;
    const m: [number, number] = [(c[0]![0] + c[1]![0]) / 2, (c[0]![1] + c[1]![1]) / 2];
    const jag: Ring = [c[0]!, m, [m[0] + 0.2, m[1] + 0.3], c[1]!, ...c.slice(2)];
    expect(rulesOf({ ...lv, cores: [jag, ...lv.cores.slice(1)] }).has('ug.coreShape')).toBe(true);
    // eine Schleuse ohne Tür zur Garage
    const als = lv.rooms.filter((r) => r.kind === 'airlock' && (r.doors ?? []).some((d) => d.to === 'garage'));
    const shut = (al: (typeof als)[number]) => ({ ...al, doors: (al.doors ?? []).filter((d) => d.to !== 'garage') });
    expect(als.some((al) => rulesOf({ ...lv, rooms: lv.rooms.map((r) => (r === al ? shut(al) : r)) }).has('ug.airlockPath'))).toBe(true);
  });

  it('UG-Prüfung erkennt Nebenräume mit Tür zur Garage, ohne Tür, zu schmale Kellergänge und Zoneninseln ohne Schleuse (Nutzer 08.12.2026)', { timeout: 120_000 }, () => {
    const bp = basementPlan(b, objects, plans)!;
    const lv = bp.levels[0]!;
    const countOf = (level: typeof lv, rule: string) => auditBasement({ ...bp, levels: [level, ...bp.levels.slice(1)] }).filter((i) => i.rule === rule).length;
    const rulesOf = (level: typeof lv) => ({ has: (rule: string) => countOf(level, rule) > countOf(lv, rule) });
    expect(countOf(lv, 'ug.roomAccess')).toBe(0);
    expect(countOf(lv, 'ug.zoneIsland')).toBe(0);
    // ein Raum mit Tür (nicht Schleuse, nicht Abteil): die Tür führt zur Garage
    const r0 = lv.rooms.find((r) => !['airlock', 'cellar', 'corridor'].includes(r.kind) && (r.doors ?? []).length)!;
    const toGarage = { ...r0, doors: r0.doors!.map((d) => ({ ...d, to: 'garage' as const })) };
    expect(rulesOf({ ...lv, rooms: lv.rooms.map((r) => (r === r0 ? toGarage : r)) }).has('ug.roomAccess')).toBe(true);
    // derselbe Raum ohne Tür
    expect(rulesOf({ ...lv, rooms: lv.rooms.map((r) => (r === r0 ? { ...r0, doors: [] } : r)) }).has('ug.roomAccess')).toBe(true);
    // ein Kellergang auf 1,0 m verschmälert
    const c0 = lv.rooms.find((r) => r.kind === 'corridor');
    if (c0) {
      const xs = c0.ring.map((p) => p[0]), ys = c0.ring.map((p) => p[1]);
      const x0 = Math.min(...xs), y0 = Math.min(...ys);
      const thin = { ...c0, ring: [[x0, y0], [x0 + 1.0, y0], [x0 + 1.0, y0 + 4], [x0, y0 + 4]] as Ring };
      expect(rulesOf({ ...lv, rooms: lv.rooms.map((r) => (r === c0 ? thin : r)) }).has('ug.roomAccess')).toBe(true);
    }
    // ein Abstellraum allein in der Garage: Insel ohne Schleuse und ohne Tür zum Treppenraum
    const g = lv.garages.find((x) => x.spots.length)!;
    // der Platz am weitesten von allen Räumen (Mittelblock)
    const gap = (q: Ring) => Math.min(...lv.rooms.concat(lv.otherRooms).flatMap((r) => r.ring.flatMap((a) => q.map((b) => Math.hypot(a[0] - b[0], a[1] - b[1])))));
    const s0 = [...g.spots].sort((x, y) => gap(y) - gap(x))[0]!;
    const island = { kind: 'storage', ring: s0, area: 12.5, label: 'Storage room', doors: [{ at: [s0[0]!, s0[1]!], to: 'aisle' }] } as unknown as (typeof lv.rooms)[number];
    expect(rulesOf({ ...lv, rooms: [...lv.rooms, island], garages: lv.garages.map((x) => (x === g ? { ...x, spots: x.spots.filter((y) => y !== s0) } : x)) }).has('ug.zoneIsland')).toBe(true);
  });
});
