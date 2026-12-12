import { describe, expect, it } from 'vitest';
import { basementBase, buildingBasement, CELLAR_M2, CELLAR_SPOT_SHARE, centroidOf, coresWithoutAirlock, garageLevels, garagePropsOf, garageRooms, pointInRing, zoneObstacles } from '../src/basement.js';
import { aisleDir, fullAisleOf, garageLayout, rampZones } from '../src/garage.js';
import { computeStatistics, detailedMeshes } from '../src/statistics.js';
import type { Building, Parking, PlotraObject } from '../src/types.js';
import { rect, run } from './helpers.js';
import polygonClipping from 'polygon-clipping';

/** exakte Schnittfläche zweier Polygone (Räume sind nach dem Zuschlagen von Resten nicht immer konvex) */
function overlapArea(a: { x: number; y: number }[], b: { x: number; y: number }[]): number {
  const r = (q: { x: number; y: number }[]) => [q.map((v) => [v.x, v.y] as [number, number])];
  let area = 0;
  for (const pg of polygonClipping.intersection(r(a), r(b)))
    for (const [k, ring] of pg.entries()) {
      let s = 0;
      for (let i = 0; i + 1 < ring.length; i++) s += ring[i]![0] * ring[i + 1]![1] - ring[i + 1]![0] * ring[i]![1];
      area += (k === 0 ? 1 : -1) * Math.abs(s / 2);
    }
  return area;
}

// Nutzerentscheidung 20.11.2026: Stellplatzzahl der Statistik = UG-Plan. Das 1. UG verliert die Plätze unter der
// Nebenraumzone (Kellerabteile, Kellergang, Technik, Fahrradraum an den Kernen); tiefere UG behalten das volle Layout.
const garageOf = (objs: PlotraObject[]) => objs.find((o): o is Parking => o.type === 'parking' && !!(o as Parking).properties.garage)!;
const stat = (objs: PlotraObject[], n: string) => computeStatistics(objs).find((s) => s.name === n)?.value;
const strip = (objs: PlotraObject[]) =>
  objs.map((o) => (o.type === 'building' && o.detailing.type === 'detailed' ? ({ ...o, detailing: { ...o.detailing, meshDatas: undefined } } as unknown as PlotraObject) : o));

describe('Nebenraumzone im 1. UG und Tiefgarage', () => {
  // Blockrand über einer gemeinsamen Tiefgarage wie Neustadt 848/a (zwei Häuser, mehrere Kerne, eine Garage)
  const r = run(rect(80, 60), { plannedParking: true, parkingSolution: ['undergroundParking'], targetParkingRatio: 1, maxUndergroundLevels: 3, setbackRules: { enabled: false } } as never);
  const objs = r.result.plotraObjects;
  const p = garageOf(objs);

  it('Statistik = Plan: Kennzahl und Generatormeldung zählen das 1. UG ohne die Nebenraumzone', () => {
    const gl = garageLevels(p, objs)!;
    // Hausanschluss und Technik liegen in Restflächen; Kellerabteile gibt es ohne Angabe am Gebäude nicht
    expect(gl.obstacles.length).toBeGreaterThan(0);
    expect(gl.displaced).toBeGreaterThanOrEqual(0);
    expect(gl.spots).toBe(gl.first.spots.length + gl.rest.spots.length * (gl.levels - 1));
    expect(r.stat('UNDERGROUND_PARKING_SPOTS')).toBe(gl.spots);
    const [, got] = r.result.messages.find((m) => /required spots provided/.test(m.message))!.message.match(/(\d+) of (\d+)/)!.map(Number);
    expect(got).toBe(gl.spots);
    expect(r.result.messages.some((m) => /give way to the cellar zone/.test(m.message))).toBe(gl.displaced > 0);
    // ohne gespeicherte meshDatas (Server) rechnet die Statistik sie nach: dieselbe Zahl
    expect(stat(strip(objs), 'UNDERGROUND_PARKING_SPOTS')).toBe(gl.spots);
  });

  it('kein Stellplatz des 1. UG liegt auf einem Nebenraum, keine Zufahrt läuft hinein', () => {
    const gl = garageLevels(p, objs)!;
    // die volle Gasse vor jedem Platz: senkrecht die eingestellte Breite, schräg die Einbahngasse des Winkels
    const full = fullAisleOf(garagePropsOf(p.properties));
    for (const s of gl.first.spots) {
      const n = aisleDir(s);
      const a = full(s);
      const front = [s[0], s[1], { x: s[1].x + n.x * a, y: s[1].y + n.y * a }, { x: s[0].x + n.x * a, y: s[0].y + n.y * a }];
      for (const o of gl.obstacles) {
        expect(overlapArea(s, o)).toBeLessThan(0.02);
        expect(overlapArea(front, o)).toBeLessThan(0.02);
      }
    }
  });

  it('Raumgraph (Nutzer 02.12.2026): jeder Treppenraum in der Tiefgarage erreicht sie nur über eine Schleuse', () => {
    const bs = objs.filter((o): o is Building => o.type === 'building').map((b) => buildingBasement(b, objs)).filter((x) => x?.zone.graph);
    expect(bs.length).toBeGreaterThan(0);
    let cores = 0;
    for (const bb of bs) {
      const g = bb!.zone.graph!;
      const coreIds = g.nodes.filter((n) => n.kind === 'core').map((n) => n.id);
      cores += coreIds.length;
      // keine Tür vom Treppenraum direkt in die Garage
      expect(g.edges.some((e) => (coreIds.includes(e.a) && e.b === 'garage') || (coreIds.includes(e.b) && e.a === 'garage'))).toBe(false);
      // jeder Treppenraum: Tür zur eigenen Schleuse, die Schleuse hat die Tür zur Garage
      expect(coresWithoutAirlock(g)).toEqual([]);
      expect(bb!.zone.airlocks).toEqual({ needed: coreIds.length, placed: coreIds.length });
      // die Schleuse grenzt an ihren Treppenraum (höchstens 0,6 m bzw. auf dem Stellplatz am Kern)
      for (const n of g.nodes.filter((x) => x.kind === 'airlock')) {
        const r = bb!.zone.rooms[n.room!]!;
        expect(r.core).toBeDefined();
        expect(r.area).toBeGreaterThanOrEqual(4.9);
      }
    }
    expect(cores).toBeGreaterThan(0);
  });

  it('Türen (Nutzer 02.12.2026): jedes Kellerabteil und jeder Nebenraum ist über Türen von der Garage erreichbar, keine Zwickelräume', () => {
    // alle Wohnungen ohne Abstellraum: viele Kellerabteile, auch auf Stellplätzen
    const oc = objs.map((o) => (o.type === 'building' ? ({ ...o, properties: { ...o.properties, cellarUnits: 9999 } } as PlotraObject) : o));
    const bs = oc.filter((o): o is Building => o.type === 'building').map((b) => buildingBasement(b, oc)).filter((x) => x?.zone.graph);
    let cellars = 0;
    for (const bb of bs) {
      const g = bb!.zone.graph!;
      // Weg nur über Kanten mit Tür im Plan
      const reach = new Set(['garage']);
      for (let grow = true; grow; ) {
        grow = false;
        for (const e of g.edges.filter((x) => x.at))
          for (const [a, b] of [[e.a, e.b], [e.b, e.a]] as const) if (reach.has(a) && !reach.has(b)) { reach.add(b); grow = true; }
      }
      bb!.zone.rooms.forEach((r, i) => {
        if (r.kind === 'installation' || r.kind === 'storage' || r.kind === 'cellarRoom') return;
        expect(reach.has(`room:${i}`), `${r.kind} ${r.no ?? ''} ohne Tür erreichbar`).toBe(true);
        if (r.kind === 'cellar' || r.kind === 'ancillary') cellars++;
        // Tür in einer Kante des Raums, lichte Breite 0,9 m
        for (const d of r.doors ?? []) expect(Math.hypot(d.at[1][0] - d.at[0][0], d.at[1][1] - d.at[0][1])).toBeCloseTo(0.9, 2);
      });
      // Schleuse: Tür zum Treppenraum und zur Garage
      for (const r of bb!.zone.rooms.filter((x) => x.kind === 'airlock')) expect(r.doors?.map((d) => d.to).sort()).toEqual(['core', 'garage']);
      // keine Zwickel: Räume mit Wand sind nirgends schmaler als 1,5 m (kleinste Breite der Hülle) und haben höchstens 8 Ecken
      for (const r of bb!.zone.rooms.filter((x) => x.kind !== 'installation' && x.kind !== 'storage' && x.kind !== 'cellar')) {
        // Ecken ohne die Versätze der Kernumrisse (bis 15 cm)
        const corners = r.ring.filter((a, i) => Math.hypot(r.ring[(i + 1) % r.ring.length]![0] - a[0], r.ring[(i + 1) % r.ring.length]![1] - a[1]) > 0.15).length;
        // ein Nebenraum füllt ein ganzes Zonenstück (Nutzer 08.12.2026) und folgt Umriss und Kernen: mehr Ecken; seine Front zur
        // Fahrfläche prüft die UG-Prüfung (Nischen, ug.roomInDrive)
        if (r.kind !== 'ancillary') expect(corners, `${r.kind} ${r.area} m²`).toBeLessThanOrEqual(8);
        const w = Math.min(...r.ring.map((a, i) => {
          const b = r.ring[(i + 1) % r.ring.length]!;
          const L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
          const ds = r.ring.map((q) => Math.abs((q[0] - a[0]) * (b[1] - a[1]) - (q[1] - a[1]) * (b[0] - a[0])) / L);
          return Math.max(...ds);
        }));
        expect(w, `${r.kind} ${r.area} m²`).toBeGreaterThanOrEqual(1.5 - 1e-3);
      }
    }
    expect(cellars).toBeGreaterThan(0);
    // keine Tür öffnet auf die Rampe oder ihre An- und Abfahrt (Nutzer 02.12.2026)
    const p2 = garageOf(oc);
    const pos = p2.transformation.position;
    const ramp = p2.properties.garage!.ramp!.map((v) => ({ x: v.x + pos.x, y: v.y + pos.y }));
    const zone = rampZones(ramp, Math.max(p2.properties.aisleWidth ?? 6.5, 5.5)).occupied.map((v) => [v.x, v.y] as [number, number]);
    for (const r of garageRooms(p2, oc).rooms)
      for (const d of r.doors ?? []) {
        const [a, b] = d.at;
        const m: [number, number] = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
        const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
        const n: [number, number] = [-(b[1] - a[1]) / L, (b[0] - a[0]) / L];
        for (const k of [0.3, -0.3]) expect(pointInRing([m[0] + n[0] * k, m[1] + n[1] * k], zone), `${r.kind} Tür zur Rampe`).toBe(false);
      }
  });

  it('Podest (Nutzer 02.12.2026: Schleusen und Nebenräume nur vom Podest aus erschlossen): Kerntür der Schleuse an der Podestkante', () => {
    // je Kern eine Podestkante: die Kernseite gegenüber der Kerntür ohne Podest (die schwierigere Lage)
    const seg = (q: [number, number], a: [number, number], b: [number, number]) => { const dx = b[0] - a[0], dy = b[1] - a[1], l = dx * dx + dy * dy; const t = l ? Math.max(0, Math.min(1, ((q[0] - a[0]) * dx + (q[1] - a[1]) * dy) / l)) : 0; return Math.hypot(q[0] - a[0] - dx * t, q[1] - a[1] - dy * t); };
    const withL = objs.map((o) => {
      if (o.type !== 'building') return o;
      const bb = buildingBasement(o as Building, objs);
      if (!bb) return o;
      const edges = bb.cores.map((k) => {
        const door = bb.zone.rooms.find((x) => x.kind === 'airlock' && x.doors?.some((d) => d.to === 'core') && Math.min(...k.map((_, i) => seg(x.ring[0]!, k[i]!, k[(i + 1) % k.length]!))) < 3)?.doors?.find((d) => d.to === 'core');
        const m: [number, number] | null = door ? [(door.at[0][0] + door.at[1][0]) / 2, (door.at[0][1] + door.at[1][1]) / 2] : null;
        const i = m ? k.map((_, j) => ({ j, d: seg(m, k[j]!, k[(j + 1) % k.length]!) })).sort((x, y) => x.d - y.d)[0]!.j : 0;
        const o2 = (i + 2) % k.length;
        return [k[o2]!, k[(o2 + 1) % k.length]!] as [[number, number], [number, number]];
      });
      return { ...o, properties: { ...o.properties, landingEdges: edges } } as PlotraObject;
    });
    let checked = 0;
    for (const o of withL) {
      if (o.type !== 'building') continue;
      const bb = buildingBasement(o as Building, withL);
      if (!bb) continue;
      const edges = (o.properties as unknown as { landingEdges: [number, number][][] }).landingEdges;
      for (const al of bb.zone.rooms.filter((x) => x.kind === 'airlock')) {
        const d = al.doors?.find((x) => x.to === 'core');
        expect(d, 'Schleuse ohne Tür zum Podest').toBeTruthy();
        const m: [number, number] = [(d!.at[0][0] + d!.at[1][0]) / 2, (d!.at[0][1] + d!.at[1][1]) / 2];
        expect(Math.min(...edges.map(([a, b]) => seg(m, a!, b!)))).toBeLessThan(0.7);
        checked++;
      }
      // keine Tür zum Treppenraum abseits des Podests
      for (const r0 of bb.zone.rooms) for (const d of r0.doors ?? []) if (d.to === 'core') {
        const m: [number, number] = [(d.at[0][0] + d.at[1][0]) / 2, (d.at[0][1] + d.at[1][1]) / 2];
        expect(Math.min(...edges.map(([a, b]) => seg(m, a!, b!)))).toBeLessThan(0.7);
      }
    }
    expect(checked).toBeGreaterThan(0);
  });

  it('Rettungswege (MGarVO § 12, Nutzer 02.12.2026): Lauflänge jedes Stellplatzes zur nächsten Schleuse, über 30 m gemeldet', () => {
    const gr = garageRooms(p, objs);
    const e = gr.escape!;
    expect(e.limit).toBe(30);
    expect(Number.isFinite(e.maxM)).toBe(true);
    expect(e.maxM).toBeGreaterThan(0);
    // die Zahl über der Grenze passt zur längsten Strecke
    expect(e.over > 0).toBe(e.maxM > 30);
    // ohne Gebäude darüber: keine Treppenräume der Häuser, keine Prüfung
    const alone = garageRooms(p, objs.filter((o) => o.type !== 'building'));
    expect(alone.escape).toBeUndefined();
  });

  it('Mehr-Ebenen-Garage: nur das 1. UG verdrängt, tiefere UG = volles Layout', () => {
    const gl = garageLevels(p, objs)!;
    const tw = (q: { x: number; y: number }[]) => q.map((v) => ({ x: v.x + p.transformation.position.x, y: v.y + p.transformation.position.y }));
    const pr = p.properties;
    const full = garageLayout(tw(p.footprint.type === 'polygon' ? p.footprint.polygon : []), pr.garage!.cores.map(tw), pr.garage!.ramp ? tw(pr.garage!.ramp) : null, garagePropsOf(pr));
    expect(gl.rest.spots.length).toBe(full.spots.length);
    expect(gl.first.spots.length).toBeLessThanOrEqual(full.spots.length);
  });

  it('Kellerabteile nur für Wohnungen ohne Abstellraum (cellarUnits am Gebäude); sie liegen in Restflächen, bevor Stellplätze weichen', () => {
    const bs = objs.filter((o): o is Building => o.type === 'building');
    // ohne Angabe: kein Abteil
    for (const b of bs) {
      const bb = buildingBasement(b, objs);
      if (bb) expect(bb.zone.cellars).toEqual({ needed: 0, placed: 0 });
    }
    // alle Wohnungen ohne Abstellraum: je Wohnung ein Abteil, alle untergebracht
    const all = objs.map((o) => (o.type === 'building' ? ({ ...o, properties: { ...o.properties, cellarUnits: 9999 } } as PlotraObject) : o));
    const p2 = garageOf(all);
    const withUg = all.filter((o): o is Building => o.type === 'building').map((b) => buildingBasement(b, all)).filter((x) => !!x);
    expect(withUg.length).toBeGreaterThan(0);
    for (const bb of withUg) expect(bb!.zone.cellars.needed).toBe(bb!.units);
    const units = withUg.reduce((n, bb) => n + bb!.units, 0);
    // Stressfall (jede Wohnung ein Abteil): Abteile zuerst in Restflächen, dann auf Stellplätzen nächst den Kernen – je Stellplatz zwei
    // (hinten und vorn, dazwischen der Gang) –, aber höchstens CELLAR_SPOT_SHARE der Stellplätze (Nutzer 02.12.2026: „ohne eine
    // immense Stellplatzanzahl einzubüßen“); der Rest wird gemeldet (needed > placed)
    // seit Nutzer 08.12.2026: je Zonenstück EIN Nebenraum, Abteile (2 × 2 m) sind Bedarf an dessen Fläche nach Technik/HA – keine
    // Stellplätze mehr für Abteile; untergebracht ist genau, was die Nebenraumfläche nach der Technik fasst
    const placedAll = withUg.reduce((n, bb) => n + bb!.zone.cellars.placed, 0);
    expect(placedAll).toBeGreaterThan(0);
    expect(placedAll).toBeLessThanOrEqual(units);
    for (const bb of withUg) {
      const d = bb!.zone.demand;
      if (!d) continue;
      expect(bb!.zone.cellars.placed).toBe(Math.min(bb!.zone.cellars.needed, Math.floor(Math.max(0, d.areaM2 - d.technicalM2) / CELLAR_M2 + 1e-6)));
    }
    const gl = garageLevels(p2, all)!;
    const none = garageLevels(p, objs)!;
    // das volle Layout bleibt; für Abteile weichen höchstens CELLAR_SPOT_SHARE der Plätze (dazu Schleusen, Technik je ein Platz)
    expect(gl.rest.spots.length).toBe(none.rest.spots.length);
    const gr = garageRooms(p2, all);
    const onSpots = gr.rooms.filter((r) => r.kind === 'cellarRoom').reduce((n, r) => n + gl.rest.spots.filter((sp) => pointInRing(centroidOf(sp.map((v) => [v.x, v.y] as [number, number])), r.ring)).length, 0);
    expect(onSpots).toBeLessThanOrEqual(Math.floor(gl.rest.spots.length * CELLAR_SPOT_SHARE));
    // + 10: schmale Restflächen vor der Fassadenflucht sind Garagenboden statt Nebenraum (Nutzer 09.12.2026), der Bedarf kostet zwei Plätze mehr
    expect(gl.displaced).toBeLessThan(none.displaced + Math.floor(gl.rest.spots.length * CELLAR_SPOT_SHARE) + 10);
    // kein Raum auf einem Stellplatz des 1. UG, und jeder Stellplatz bleibt erreichbar (Teilmenge des vollen Layouts)
    for (const s0 of gl.first.spots) for (const o of gl.obstacles) expect(overlapArea(s0, o)).toBeLessThan(0.02);
    // detailedMeshes (Server) und gespeicherte meshDatas ergeben dieselbe Grundlage
    const b = bs[0]!;
    expect(basementBase(detailedMeshes(b))?.units).toBe(basementBase((b.detailing as { meshDatas?: never }).meshDatas)?.units);
  });

  it('ohne Gebäude darüber: 1. UG = volles Layout (Zahl unverändert)', () => {
    const alone = objs.filter((o) => o.type !== 'building');
    const gl = garageLevels(p, alone)!;
    expect(gl.displaced).toBe(0);
    expect(gl.spots).toBe(gl.rest.spots.length * gl.levels);
    expect(stat(alone, 'UNDERGROUND_PARKING_SPOTS')).toBe(gl.spots);
  });
});

describe('ohne Tiefgarage unverändert', () => {
  it('ebenerdige Stellplätze zählen wie bisher; UG nur als Keller (ohne Stellplätze, ohne Fahrradraum), „Keller aus“ ohne UG', () => {
    const r = run(rect(120, 80), { plannedParking: true, parkingSolution: ['groundParking'], targetParkingRatio: 0.5, targetFloorAreaRatio: 1.2, setbackRules: { enabled: false } } as never);
    const objs = r.result.plotraObjects;
    expect(objs.some((o) => o.type === 'parking' && (o as Parking).properties.garage)).toBe(false);
    for (const b of objs.filter((o): o is Building => o.type === 'building')) {
      // Dok. 96: Keller ist Vorgabe – UG unter dem Gebäude ohne Garage, Hausanschluss und Technik unten, Fahrradraum im EG
      const bb = buildingBasement(b, objs);
      expect(bb).not.toBeNull();
      expect(bb!.garages).toEqual([]);
      expect(bb!.zone.technical).toBe(true);
      expect(bb!.zone.bikes.placed).toBe(0);
      expect(buildingBasement({ ...b, properties: { ...b.properties, cellar: false } } as Building, objs)).toBeNull();
    }
    const [, got] = r.result.messages.find((m) => /required spots provided/.test(m.message))!.message.match(/(\d+) of (\d+)/)!.map(Number);
    expect(r.stat('GROUND_PARKING_SPOTS')).toBe(got);
    expect(r.result.messages.some((m) => /cellar zone/.test(m.message))).toBe(false);
  });
});

// Jeder Lauf plant eine ganze Zone samt Tiefgarage (130–250 s je nach Auslastung der Maschine) – eigene Zeitgrenze statt der 180 s
// des Pakets, damit der Test an der Prüfung scheitert und nicht an der Uhr
describe('Stellplatzbedarf nach Ortsrecht im Generator', { timeout: 600_000 }, () => {
  const base = { plannedParking: true, parkingSolution: ['undergroundParking'], targetParkingRatio: 1, maxUndergroundLevels: 3, setbackRules: { enabled: false } };
  const required = (r: ReturnType<typeof run>) => Number(r.result.messages.find((m) => /required spots provided/.test(m.message))!.message.match(/of (\d+)/)![1]);
  const unitsOf = (r: ReturnType<typeof run>) => computeStatistics(r.result.plotraObjects).find((s) => s.name === 'NUMBER_OF_APTS')!.value;

  it('rechnet mit der Regel statt mit dem Schlüssel und legt die Herleitung am Parkobjekt ab', () => {
    const plain = run(rect(80, 60), base as never);
    const rule = run(rect(80, 60), { ...base, parkingDemand: { ruleId: 'dresden' }, garageLand: 'SN' } as never);
    const n = unitsOf(rule);
    expect(unitsOf(plain)).toBe(n);
    expect(required(plain)).toBe(n);
    expect(required(rule)).toBe(Math.ceil(n * 0.8 - 1e-6));
    const p = rule.result.plotraObjects.find((o) => o.type === 'parking' && (o.properties as { demand?: unknown }).demand) as { properties: { requiredSpots: number; demand: { ruleId: string; required: number } } };
    expect(p.properties.demand.ruleId).toBe('dresden');
    expect(p.properties.requiredSpots).toBe(p.properties.demand.required);
    expect(rule.result.messages.some((m) => /^Parking: demand \d+ spot\(s\) by Dresden \(.+; base [\d.]+, reduction 0 %\)\.$/.test(m.message))).toBe(true);
  });

  it('Minderung und Carsharing-Stellplätze: weniger notwendige, die Carsharing-Plätze werden mitgebaut', () => {
    const r = run(rect(80, 60), { ...base, parkingDemand: { ruleId: 'dresden', choices: { reductions: { 'oepnv-1-300': true, carsharing: 2 } } } } as never);
    const n = unitsOf(r);
    expect(required(r)).toBe(Math.ceil(n * 0.8 * 0.7 - 10 - 1e-6) + 2);
  });

  it('unbekannte Regel: Rückfall auf den Schlüssel; zu schmale Fahrgasse wird gegen die Garagenverordnung gemeldet', () => {
    const r = run(rect(80, 60), { ...base, parkingDemand: { ruleId: 'gibt-es-nicht' }, garageLand: 'BY', parkingLayout: { spotAngle: 90, spotWidth: 2.5, spotDepth: 5, aisleWidth: 5.5 } } as never);
    expect(required(r)).toBe(unitsOf(r));
    expect(r.result.messages.some((m) => /^Garage: aisle width 5\.5 m is below the minimum 6 m \(GaStellV .+\)\.$/.test(m.message))).toBe(true);
    const sn = run(rect(80, 60), { ...base, garageLand: 'SN', parkingLayout: { spotAngle: 90, spotWidth: 2.5, spotDepth: 5, aisleWidth: 5.5 } } as never);
    expect(sn.result.messages.some((m) => /^Garage: aisle width/.test(m.message))).toBe(false);
  });
});
