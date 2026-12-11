// UG-Blatt im Schritt „Grundrisse“ (Nutzer 02.12.2026): Restflächen schraffiert, Kerne als schraffierte Fläche, Nebenräume als
// einfache Flächen – nach dem Generieren der Grundrisse mit Wänden und Kellerabteilen –, Rampe mit Steigungskeil (Spitze bergauf)
// und Zufahrt im 1. UG. UG_SVG_OUT=<Ordner> schreibt die Blätter zusätzlich als SVG (Sichtprüfung).
import { describe, expect, it, vi } from 'vitest';
import { render } from 'svelte/server';
import { mkdirSync, writeFileSync } from 'node:fs';
import type { BuildingObject, PlotraObject } from '../lib/types';

vi.setConfig({ testTimeout: 120_000 });
// generierte Grundrisse: ein Abschnitt mit Plan genügt (das UG zeichnet Treppen, Aufzüge und Schächte nicht); seine Wohnung ohne
// Abstellraum – alle Wohnungen brauchen ein Kellerabteil
const state = { generated: false, drawing: [] as unknown[], cores: [] as unknown[], id: '' };
vi.mock('../lib/workspace/effectivePlans.svelte', () => ({
  effectivePlans: (o: { id: string }) => (state.generated && o.id === state.id ? [{ blockIndex: 0, variant: { outline: [], cores: state.cores, shafts: [], units: [{ rooms: [] }], drawing: state.drawing } }] : [])
}));
import Host from './__test__/BasementSheetHost.svelte';
import { plan } from '../lib/workspace/planState.svelte';
import { basementLevels, basementPlan, landingEdges } from '../lib/workspace/basementPlan';

const rect = (w: number, h: number) => [{ x: -w / 2, y: -h / 2 }, { x: w / 2, y: -h / 2 }, { x: w / 2, y: h / 2 }, { x: -w / 2, y: h / 2 }];
async function generate(): Promise<PlotraObject[]> {
  const eng = await import('@plotra/engine');
  const zone = { id: 'zone-ug', type: 'zone', footprint: { type: 'polygon', polygon: rect(80, 60) }, transformation: { position: { x: 120, y: -40 }, rotation: 0 }, properties: { isLocked: true, isVisible: true, type: 'generative-zone', name: 'Zone' } };
  const r = eng.generateOnParcel({ generativeZone: zone as never, inputs: { plannedParking: true, parkingSolution: ['undergroundParking'], targetParkingRatio: 1, maxUndergroundLevels: 3, setbackRules: { enabled: false } } as never, plotraObjects: [], seed: 7 });
  return r.plotraObjects as unknown as PlotraObject[];
}
const pts = (d: string) => [...d.matchAll(/(-?\d+(?:\.\d+)?)[ ,](-?\d+(?:\.\d+)?)/g)].map((m) => [Number(m[1]), Number(m[2])] as [number, number]);

describe('BasementSheet: Untergeschoss im Schritt Grundrisse', () => {
  it('vor und nach dem Generieren: Flächen, Wände, Schraffuren, Rampe mit Keil zur Einfahrt', async () => {
    const objs = await generate();
    for (const o of objs) if (o.type === 'building') (o.properties as { cellarUnits?: number }).cellarUnits = 9999;
    const b = objs.find((o): o is BuildingObject => o.type === 'building' && o.detailing.type === 'detailed' && basementLevels(o, objs) > 0)!;
    expect(b).toBeTruthy();
    plan.buildingId = b.id;
    const out = process.env.UG_SVG_OUT;
    const levels = basementLevels(b, objs);
    // Kernzeichnung des „generierten“ Grundrisses: je Kern die Kernfläche und ein Treppenlauf (Linie)
    const cores = basementPlan(b, objs)!.levels[0]!.cores;
    // Podest je Kern: 1,5 m tiefer Streifen an der ersten Kernseite, die Treppe dahinter (Nutzer 02.12.2026: Schleusen und
    // Nebenräume nur vom Podest aus erschlossen)
    state.id = b.id;
    state.cores = cores.map((c) => {
      const [a, q] = [c[0]!, c[1]!], o = c[2]!;
      const L = Math.hypot(q[0] - a[0], q[1] - a[1]), u = [(q[0] - a[0]) / L, (q[1] - a[1]) / L];
      let n = [-u[1]!, u[0]!];
      if ((o[0] - a[0]) * n[0]! + (o[1] - a[1]) * n[1]! < 0) n = [-n[0]!, -n[1]!];
      const at = (s0: number, t0: number) => ({ x: a[0] + u[0]! * s0 + n[0]! * t0, y: a[1] + u[1]! * s0 + n[1]! * t0 });
      const D = Math.abs((o[0] - a[0]) * n[0]! + (o[1] - a[1]) * n[1]!);
      return { landing: [at(0, 0), at(L, 0), at(L, 1.5), at(0, 1.5)], stair: [at(0, 1.5), at(L, 1.5), at(L, D), at(0, D)] };
    });
    state.drawing = cores.flatMap((c) => [
      { k: 'poly', s: 'core', p: c.map(([x, y]) => ({ x, y })) },
      { k: 'line', s: 'core', p: [c[0], c[2]].map(([x, y]) => ({ x: x!, y: y! })) }
    ]);
    for (const generated of [false, true]) {
      state.generated = generated;
      for (let lvl = 1; lvl <= Math.min(levels, 2); lvl++) {
        plan.floor = -lvl;
        const body = render(Host, { props: { ws: { objects: objs, panelOpen: false, selected: null, readOnly: false } as never } }).body;
        const svg = body.match(/<svg[^>]*role="img"[\s\S]*?<\/svg>/)?.[0] ?? '';
        expect(svg.length).toBeGreaterThan(0);
        expect(svg).not.toContain('NaN');
        // Kerne: vor dem Generieren schraffiert, danach der Treppenraum aus dem Grundriss; Restflächen und Zufahrt bleiben weiß
        const ownHatched = (svg.match(/fill="url\(#ug-core-hatch\)" stroke="[^"]+" stroke-width="1.2"/g) ?? []).length;
        if (generated) expect(ownHatched).toBe(0);
        else expect(ownHatched).toBeGreaterThan(0);
        expect(svg).not.toContain('ug-rest-hatch');
        // gestrichelt nur Abfangungen (Wand darüber ohne Stützenachse; seit 11.12. ist das Stützenraster Vorgabe)
        for (const m of svg.match(/<path[^>]*stroke-dasharray="4 3"[^>]*>(<title>[^<]*<\/title>)?/g) ?? []) expect(m).toContain('transfer needed');
        // Rampe: Keil mit der Spitze am hohen Ende (Kote der Einfahrt), Basis an der Mündung
        const wedge = svg.match(/<path d="([^"]+)"[^>]*><title>The ramp rises towards the tip of the wedge\.<\/title>/);
        expect(wedge).toBeTruthy();
        const [p0, p1, tip] = pts(wedge![1]);
        const hi = lvl === 1 ? '±0.00' : '−3.00', lo = lvl === 1 ? '−3.00' : '−6.00';
        const kote = (t: string) => {
          const m = svg.match(new RegExp(`<text x="(-?[\\d.]+)" y="(-?[\\d.]+)"[^>]*>${t.replace('.', '\\.')}</text>`));
          return [Number(m![1]), Number(m![2])] as [number, number];
        };
        const [hx, hy] = kote(hi), [lx, ly] = kote(lo);
        const dd = (p: [number, number], x: number, y: number) => Math.hypot(p[0] - x, p[1] - y);
        const base: [number, number] = [(p0![0] + p1![0]) / 2, (p0![1] + p1![1]) / 2];
        expect(dd(tip!, hx, hy)).toBeLessThan(dd(base, hx, hy));
        expect(dd(base, lx, ly)).toBeLessThan(dd(tip!, lx, ly));
        expect(svg).toContain('Ramp 14 %');
        // Zufahrt nur im 1. UG
        expect(svg.includes('Ramp access')).toBe(lvl === 1);
        // Nebenräume: vor dem Generieren einfache Flächen mit Hinweis, danach mit Wänden (weiße Wand mit dunkler Kante)
        // (ohne <defs>: die Maske an den Kernkanten – BasementSheet ug-no-core-walls – nutzt dieselbe Strichart)
        const walls = (svg.replace(/<defs>[\s\S]*?<\/defs>/g, '').match(/stroke-linejoin="miter"/g) ?? []).length;
        // (Nebenräume liegen im 1. UG; tiefere UG haben nur Stellplätze und Restflächen)
        if (generated && lvl === 1) expect(walls).toBeGreaterThan(0);
        // Kellerabteile ohne eigene Wand: Wände nur um Räume (je Raum Kontur + weiße Wand)
        expect(walls % 2).toBe(0);
        if (!generated) expect(walls).toBe(0);
        // Türen (Nutzer 02.12.2026): nach dem Generieren in jedem Abteil und Nebenraum des 1. UG, davor keine
        const doors = (svg.match(/class="ug-door"/g) ?? []).length;
        if (generated && lvl === 1) expect(doors).toBeGreaterThan(0);
        if (!generated) expect(doors).toBe(0);
        // jeder Raum mit Wand (außer den Abteilen) hat eine Tür zur Garage (Kellerräume: zur Garage oder über ihre Abteile)
        if (lvl === 1) {
          const det = generated ? [{ variant: { outline: [], cores: state.cores, shafts: [], units: [{ rooms: [] }], drawing: state.drawing } as never }] : [];
          const lv1 = basementPlan(b, objs, det)!.levels[0]!;
          // Nebenräume zur Garage, zur Schleuse oder – ohne Schleuse daneben – zum Podest (Engine zoneDoors, wt/performance)
          for (const r of [...lv1.rooms, ...lv1.otherRooms].filter((x) => !['cellar', 'storage', 'installation', 'cellarRoom'].includes(x.kind)))
            expect(r.doors?.some((d) => d.to === 'garage' || d.to === 'core' || d.to === 'airlock'), `${r.kind} ${r.area} m² ohne Tür`).toBe(true);
          // generiert: jede Tür zum Treppenraum liegt an einer Podestkante (Podest = Streifen an der ersten Kernseite)
          if (generated) {
            const edges = landingEdges(det);
            expect(edges.length).toBeGreaterThan(0);
            const seg = (q: number[], a: number[], c: number[]) => { const dx = c[0]! - a[0]!, dy = c[1]! - a[1]!, l = dx * dx + dy * dy; const t = l ? Math.max(0, Math.min(1, ((q[0]! - a[0]!) * dx + (q[1]! - a[1]!) * dy) / l)) : 0; return Math.hypot(q[0]! - a[0]! - dx * t, q[1]! - a[1]! - dy * t); };
            const coreDoors = lv1.rooms.flatMap((r) => (r.doors ?? []).filter((d) => d.to === 'core'));
            expect(coreDoors.length).toBeGreaterThan(0);
            // Türdicke: Podestkante innen, Schleuse außen vor der Kernwand
            for (const d of coreDoors) expect(Math.min(...edges.map(([a, c]) => seg([(d.at[0][0] + d.at[1][0]) / 2, (d.at[0][1] + d.at[1][1]) / 2], a, c)))).toBeLessThan(0.8);
          }
        }
        if (lvl === 1) expect(body.includes('walls and individual cellar compartments follow')).toBe(!generated);
        if (out) {
          mkdirSync(out, { recursive: true });
          writeFileSync(`${out}/ug${lvl}${generated ? '-generiert' : ''}.svg`, svg.replace(/<!--[^>]*-->/g, '').replace('<svg', '<svg xmlns="http://www.w3.org/2000/svg" width="1600" style="background:#fff"'));
        }
      }
    }
  });
});
