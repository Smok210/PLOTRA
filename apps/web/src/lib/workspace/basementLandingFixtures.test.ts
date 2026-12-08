// UG mit echten Grundrissen (Nutzer 02.12.2026: „Nebenräume und Schleusen nur vom Podest aus erschlossen“): die Kerne der
// Grundriss-Fixtures (Podest, Treppe, Aufzug – Stichflur, Laubengang, Hochhaus, Zeile, Ecke …) werden in vier Drehlagen auf die
// Kerne einer generierten Szene mit Tiefgarage gelegt. Geprüft: jede Schleuse an einer Podestkante (sonst gemeldet), keine Tür zum
// Treppenraum abseits des Podests, Rettungswege, Stellplatzverlust. UG_FIX_REPORT=1 druckt die Tabelle.
import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import type { BuildingObject, PlotraObject } from '../types';
import type { FpDraw, FpVariant } from './floorPlanDto';
import { basementLevels, basementPlan, coreMoveImpact, landingEdges, planCoreProps, withLandings } from './basementPlan';
import { pointInRing, type P, type Ring } from './floorPlan';
import { worldOf } from '@plotra/engine/basement';

vi.setConfig({ testTimeout: 1_800_000 });

type Pt = { x: number; y: number };
const FIX = process.env.UG_FIX_ONLY ? process.env.UG_FIX_ONLY.split(',') : ['planModel-neustadt-stichflur', 'planModel-laubengang', 'planModel-hochhaus-kochnische', 'planModel-hochhaus-punkthaus', 'planModel-stufe3', 'planModel-gerade', 'planModel-g3-block2-ecke-84grad', 'planModel-g3-block3-gebaeudefuge', 'planModel-zeile-neustadt', 'planModel-alt-diele'];
const load = (n: string) => JSON.parse(readFileSync(new URL(`./__fixtures__/${n}.json`, import.meta.url), 'utf8')) as FpVariant;

/** Kerngruppe der Fixture: Podest, Treppe, Aufzug (cores[0]) bzw. die Kernflächen um das erste Podest der Zeichnung */
function coreGroup(v: FpVariant): { core: { landing: Pt[]; stair: Pt[]; lift?: Pt[] } | null; draw: FpDraw[] } {
  const polys = (v.drawing ?? []).filter((d) => d.k === 'poly' && (d.s === 'core' || d.s === 'shaft'));
  const cen = (q: readonly Pt[]) => ({ x: q.reduce((s, p) => s + p.x, 0) / q.length, y: q.reduce((s, p) => s + p.y, 0) / q.length });
  const c0 = v.cores?.[0];
  let anchor: Pt;
  if (c0?.landing?.length) anchor = cen(c0.landing);
  else {
    const ids = new Set<string>();
    const m = typeof v.model === 'string' ? JSON.parse(v.model) : v.model;
    for (const part of (Array.isArray(m) ? m : Object.values(m ?? {})) as { rooms?: { id: string; type: string }[] }[]) for (const r of part.rooms ?? []) if (r.type === 'LANDING') ids.add(r.id);
    const l = polys.find((d) => d.e && ids.has(d.e));
    if (!l) return { core: null, draw: [] };
    anchor = cen(l.p);
  }
  const near = polys.filter((d) => Math.hypot(cen(d.p).x - anchor.x, cen(d.p).y - anchor.y) < 6);
  return { core: c0?.landing?.length ? { landing: c0.landing, stair: c0.stair, ...(c0.lift ? { lift: c0.lift } : {}) } : null, draw: near };
}

const longest = (q: readonly Pt[]) => {
  let best = 0, ang = 0;
  q.forEach((a, i) => { const b = q[(i + 1) % q.length]!; const l = Math.hypot(b.x - a.x, b.y - a.y); if (l > best) { best = l; ang = Math.atan2(b.y - a.y, b.x - a.x); } });
  return ang;
};

/** Variante dieser Fixture auf die Kerne eines Gebäudes gelegt (Drehlage rot × 90°) */
function placed(v: FpVariant, cores: Ring[], rot: number): FpVariant {
  const g = coreGroup(v);
  const all = [...(g.core ? [g.core.landing, g.core.stair, ...(g.core.lift ? [g.core.lift] : [])] : []), ...g.draw.map((d) => d.p)];
  const pts = all.flat();
  const c = { x: pts.reduce((s, p) => s + p.x, 0) / pts.length, y: pts.reduce((s, p) => s + p.y, 0) / pts.length };
  const src = longest(g.core?.landing ?? g.draw[0]!.p);
  const outCores: FpVariant['cores'] = [];
  const outDraw: FpDraw[] = [];
  for (const k of cores) {
    const kp = k.map(([x, y]) => ({ x, y }));
    const kc = { x: kp.reduce((s, p) => s + p.x, 0) / kp.length, y: kp.reduce((s, p) => s + p.y, 0) / kp.length };
    const th = longest(kp) - src + (rot * Math.PI) / 2;
    const cs = Math.cos(th), sn = Math.sin(th);
    const T = (p: Pt): Pt => ({ x: kc.x + (p.x - c.x) * cs - (p.y - c.y) * sn, y: kc.y + (p.x - c.x) * sn + (p.y - c.y) * cs });
    if (g.core) outCores.push({ landing: g.core.landing.map(T), stair: g.core.stair.map(T), ...(g.core.lift ? { lift: g.core.lift.map(T) } : {}) });
    outDraw.push(...g.draw.map((d) => ({ ...d, p: d.p.map(T) })));
  }
  return { ...v, cores: outCores, shafts: [], drawing: outDraw } as FpVariant;
}

const seg = (q: P, a: P, b: P) => { const dx = b[0] - a[0], dy = b[1] - a[1], l = dx * dx + dy * dy; const t = l ? Math.max(0, Math.min(1, ((q[0] - a[0]) * dx + (q[1] - a[1]) * dy) / l)) : 0; return Math.hypot(q[0] - a[0] - dx * t, q[1] - a[1] - dy * t); };

describe('UG mit echten Grundrissen: Schleusen und Türen am Podest', () => {
  it('alle Fixtures, vier Drehlagen', async () => {
    const eng = await import('@plotra/engine');
    const rect = (w: number, h: number) => [{ x: -w / 2, y: -h / 2 }, { x: w / 2, y: -h / 2 }, { x: w / 2, y: h / 2 }, { x: -w / 2, y: h / 2 }];
    const zone = { id: 'zone-ug', type: 'zone', footprint: { type: 'polygon', polygon: rect(80, 60) }, transformation: { position: { x: 120, y: -40 }, rotation: 0 }, properties: { isLocked: true, isVisible: true, type: 'generative-zone', name: 'Zone' } };
    const r = eng.generateOnParcel({ generativeZone: zone as never, inputs: { plannedParking: true, parkingSolution: ['undergroundParking'], targetParkingRatio: 1, maxUndergroundLevels: 3, setbackRules: { enabled: false } } as never, plotraObjects: [], seed: 7 });
    const objs = r.plotraObjects as unknown as PlotraObject[];
    for (const o of objs) if (o.type === 'building') (o.properties as { cellarUnits?: number }).cellarUnits = 9999;
    const houses = objs.filter((o): o is BuildingObject => o.type === 'building' && o.detailing.type === 'detailed' && basementLevels(o, objs) > 0);
    expect(houses.length).toBeGreaterThan(0);
    const coresOf = new Map(houses.map((b) => [b.id, basementPlan(b, objs)!.levels[0]!.cores]));
    const base = houses.reduce((s, b) => s + basementPlan(b, objs)!.levels[0]!.spots, 0) / houses.length;
    const rows: Record<string, unknown>[] = [];
    let offLanding = 0, noCoreDoor = 0, needed = 0, placedN = 0;
    for (const f of FIX) {
      const v = load(f);
      for (let rot = 0; rot < 4; rot++) {
        const plans = new Map(houses.map((b) => [b.id, [{ variant: placed(v, coresOf.get(b.id)!, rot) }]]));
        const plansOf = (o: BuildingObject) => plans.get(o.id) ?? [];
        const aug = withLandings(objs, plansOf);
        let al = 0, alOk = 0, off = 0, need = 0, spots = 0, edgesN = 0, cRooms = 0, cAtLanding = 0, cells = 0;
        // Podestkanten aller Häuser in Weltlage (ein Raum darf an das Podest des Nachbarhauses grenzen)
        const W = (o: BuildingObject) => { const w = worldOf(o as never); return (q: P): P => { const v = w({ x: q[0], y: q[1] }); return [v.x, v.y]; }; };
        const allEdges = houses.flatMap((o) => landingEdges(plansOf(o)).map(([a, c]) => [W(o)(a), W(o)(c)] as [P, P]));
        // Treppenräume mit Grundriss (Welt): nur deren Türen müssen am Podest liegen – ein Kern ohne Grundriss (hier vom UG-Plan nicht
        // erfasst) bekommt seine Schleuse am Kernumriss
        const planRings = houses.flatMap((o) => (planCoreProps(plansOf(o))?.planCores ?? []).map((r) => r.map(W(o))));
        const atPlanCore = (m: P) => planRings.some((r) => r.some((a, i) => seg(m, a, r[(i + 1) % r.length]!) < 1.0));
        for (const b of houses) {
          const bp = basementPlan(b, aug, plansOf(b), plansOf)!;
          const edges = landingEdges(plansOf(b));
          edgesN += edges.length;
          const lv = bp.levels[0]!;
          spots += lv.spots;
          need += bp.airlocks.needed;
          for (const room of lv.rooms) {
            for (const d of room.doors ?? []) {
              if (d.to !== 'core') continue;
              const m: P = W(b)([(d.at[0][0] + d.at[1][0]) / 2, (d.at[0][1] + d.at[1][1]) / 2]);
              if (atPlanCore(m) && Math.min(...allEdges.map(([a, c]) => seg(m, a, c))) > 0.9) { off++; if (process.env.UG_FIX_REPORT) console.log('OFF', f, rot, room.kind, Math.min(...allEdges.map(([a, c]) => seg(m, a, c))).toFixed(2)); }
            }
            if (room.kind === 'cellar') cells++;
            if (room.kind === 'cellarRoom') { cRooms++; if (room.doors?.some((d) => d.to === 'core')) cAtLanding++; }
            if (room.kind === 'airlock') {
              al++;
              if (room.doors?.some((d) => d.to === 'core')) alOk++;
              else if (process.env.UG_FIX_REPORT) console.log('NOCORE', f, rot, room.area, JSON.stringify(room.doors), Math.min(...room.ring.flatMap((q) => allEdges.map(([a, c]) => seg(W(b)(q), a, c)))).toFixed(2), JSON.stringify(room.ring.map(W(b)).map((q) => q.map((x) => Math.round(x * 10) / 10))));
            }
          }
        }
        offLanding += off;
        noCoreDoor += al - alOk;
        needed += need;
        placedN += alOk;
        const g = aug.find((o) => o.type === 'parking' && (o.properties as { garage?: unknown }).garage);
        if (process.env.UG_FIX_REPORT && g) { const B = await import('@plotra/engine/basement'); const pcN = aug.reduce((n, o) => n + ((o.properties as { planCores?: unknown[] }).planCores?.length ?? 0), 0); console.log('CORES', f, rot, (g.properties as { garage: { cores: unknown[] } }).garage.cores.length, B.garageCoresOf(g as never, aug as never).length, pcN); }
        const esc = g ? (await import('@plotra/engine/basement')).garageRooms(g as never, aug as never).escape : undefined;
        if (process.env.UG_FIX_DUMP && g && rot === Number(process.env.UG_FIX_ROT ?? 0)) {
          const B = await import('@plotra/engine/basement');
          const { garageSvg } = await import('../../../../../packages/engine/test/garageAudit');
          const gr = B.garageRooms(g as never, aug as never);
          const tw = B.worldOf(g as never);
          const outline = ((g as unknown as { footprint: { polygon: { x: number; y: number }[] } }).footprint.polygon).map(tw);
          const gp = (g.properties as { garage: { ramp?: { x: number; y: number }[] } }).garage;
          const fs = await import('node:fs');
          const labels = gr.rooms.map((r) => { const c = r.ring.reduce((a, q) => [a[0] + q[0] / r.ring.length, a[1] + q[1] / r.ring.length], [0, 0]); const k = r.kind === 'airlock' ? 'S' : r.kind === 'cellarRoom' ? 'K' : r.kind === 'cellar' ? '' : r.kind.slice(0, 3); return k ? `<text x="${c[0].toFixed(1)}" y="${(-c[1]).toFixed(1)}" font-size="1.2" text-anchor="middle">${k}</text>` : ''; }).join('');
          const doors = gr.rooms.flatMap((r) => (r.doors ?? []).map((d) => `<line x1="${d.at[0][0]}" y1="${-d.at[0][1]}" x2="${d.at[1][0]}" y2="${-d.at[1][1]}" stroke="${d.to === 'core' ? '#d00' : '#090'}" stroke-width="0.4"/>`)).join('');
          const svg = garageSvg(outline, B.garageCoresOf(g as never, aug as never), gp.ramp ? gp.ramp.map(tw) : null, gr.first, gr.rooms.map((r) => r.ring.map(([x, y]) => ({ x, y }))), []).replace('</svg>', `${labels}${doors}</svg>`);
          fs.writeFileSync(`${process.env.UG_FIX_DUMP}/${f}.svg`, svg);
        }
        rows.push({ f: f.replace('planModel-', ''), rot, edges: edgesN, need, airlocks: al, atLanding: alOk, offLanding: off, cellars: cells, cellarRooms: cRooms, cellarAtLanding: cAtLanding, spotsLost: Math.round((base - spots / houses.length) * 10) / 10, escMax: esc ? Math.round(esc.maxM) : '-', escOver: esc?.over ?? '-' });
      }
    }
    if (process.env.UG_FIX_REPORT) console.table(rows);
    // keine Tür zum Treppenraum abseits des Podests, jede Schleuse mit Tür zum Podest
    expect(offLanding).toBe(0);
    expect(noCoreDoor).toBe(0);
    expect(placedN).toBeGreaterThan(0);
    void needed;
    void pointInRing;
  });

  it('verschobener Treppenraum (Editor-Warnung): Folgen für Stellplätze, Schleusen und Rettungswege', async () => {
    const eng = await import('@plotra/engine');
    const rect = (w: number, h: number) => [{ x: -w / 2, y: -h / 2 }, { x: w / 2, y: -h / 2 }, { x: w / 2, y: h / 2 }, { x: -w / 2, y: h / 2 }];
    const zone = { id: 'zone-ug', type: 'zone', footprint: { type: 'polygon', polygon: rect(80, 60) }, transformation: { position: { x: 120, y: -40 }, rotation: 0 }, properties: { isLocked: true, isVisible: true, type: 'generative-zone', name: 'Zone' } };
    const r = eng.generateOnParcel({ generativeZone: zone as never, inputs: { plannedParking: true, parkingSolution: ['undergroundParking'], targetParkingRatio: 1, maxUndergroundLevels: 3, setbackRules: { enabled: false } } as never, plotraObjects: [], seed: 7 });
    const objs = r.plotraObjects as unknown as PlotraObject[];
    const b = objs.find((o): o is BuildingObject => o.type === 'building' && o.detailing.type === 'detailed' && basementLevels(o, objs) > 0)!;
    const cores = basementPlan(b, objs)!.levels[0]!.cores;
    const v = load('planModel-gerade');
    const computed = [{ variant: placed(v, cores, 1) }];
    // um 8 m verschoben (core.move): alle Punkte der Kerngruppe
    const mv = (q: Pt[]) => q.map((p) => ({ x: p.x + 8, y: p.y }));
    const cv = computed[0]!.variant;
    const edited = [{ variant: { ...cv, cores: cv.cores.map((c) => ({ landing: mv(c.landing), stair: mv(c.stair), ...(c.lift ? { lift: mv(c.lift) } : {}) })), drawing: (cv.drawing ?? []).map((d) => ({ ...d, p: mv(d.p) })) } as FpVariant }];
    const same = coreMoveImpact(b, objs, computed, computed, () => []);
    expect(same).not.toBeNull();
    expect(same!.spots).toBe(0);
    const moved = coreMoveImpact(b, objs, edited, computed, () => [])!;
    expect(moved).not.toBeNull();
    expect(moved.airlocks.needed).toBeGreaterThan(0);
    expect(JSON.stringify(moved)).not.toBe(JSON.stringify(same));
  });
});

