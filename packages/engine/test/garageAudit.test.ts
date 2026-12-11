import { describe, expect, it } from 'vitest';
import { DEAD_END_MAX_M, garageDeadEnds, garageLayout, planGarage } from '../src/garage.js';
import { garageLevels, garagePropsOf } from '../src/basement.js';
import type { Parking } from '../src/types.js';
import type { V } from '../src/geometry.js';
import { writeFileSync } from 'node:fs';
import { auditGarage, garageSvg, type AuditResult } from './garageAudit.js';
const DUMP = process.env.GARAGE_DUMP;
const dump = (n: string, svg: string) => { if (DUMP) writeFileSync(`${DUMP}/${n.replace(/[^\w]+/g, '_')}.svg`, svg); };
import { rect, run } from './helpers.js';

const props = { spotWidth: 2.5, spotDepth: 5, aisleWidth: 6.5 };
const R = (x0: number, y0: number, x1: number, y1: number): V[] => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
const edgesOf = (z: V[]) => z.map((p, i) => [p, z[(i + 1) % z.length]!] as [V, V]);

interface Case { name: string; zone: V[]; cores: V[][]; street: number }
const CASES: Case[] = [];
for (const [w, h] of [[40, 30], [55, 35], [80, 60], [100, 45], [120, 40], [34, 50]] as const)
  for (const nc of [0, 1, 3])
    for (const street of [0, 1, 2, 3]) {
      const cores: V[][] = [];
      if (nc >= 1) cores.push(R(w * 0.3, h * 0.45, w * 0.3 + 5, h * 0.45 + 6));
      if (nc >= 3) cores.push(R(w * 0.65, h * 0.4, w * 0.65 + 5, h * 0.4 + 6), R(w * 0.45, h * 0.75, w * 0.45 + 4.5, h * 0.75 + 5));
      CASES.push({ name: `${w}x${h} k${nc} s${street}`, zone: R(0, 0, w, h), cores, street });
    }
// L-Form und Trapez
const L: V[] = [{ x: 0, y: 0 }, { x: 70, y: 0 }, { x: 70, y: 30 }, { x: 30, y: 30 }, { x: 30, y: 60 }, { x: 0, y: 60 }];
const T: V[] = [{ x: 0, y: 0 }, { x: 80, y: 0 }, { x: 70, y: 50 }, { x: 6, y: 50 }];
for (const street of [0, 1, 5]) CASES.push({ name: `L s${street}`, zone: L, cores: [R(10, 35, 15, 41), R(45, 10, 50, 16)], street });
for (const street of [0, 2]) CASES.push({ name: `Trapez s${street}`, zone: T, cores: [R(25, 20, 30, 26), R(50, 22, 55, 28)], street });

const fmt = (n: string, r: AuditResult) => `${n.padEnd(18)} Plätze ${String(r.spots).padStart(4)}  unerreichbar ${r.unreachable}  Rampe×Gasse ${r.rampOnDrive}/${r.rampOnSpotAisle}  Mündung ${r.mouthBlocked ? 'ZU' : 'ok'}  Sackgassen ${r.deadEnds} (${r.deadEndSpots} Pl.)`;

describe('Prüfstand Tiefgarage (Nutzer 30.11.2026)', () => {
  it('garageLayout mit geplanter Rampe: Bericht', () => {
    const lines: string[] = [];
    const tot = { spots: 0, unreachable: 0, ramp: 0, mouth: 0, dead: 0, deadSpots: 0, cases: 0, far: 0 };
    for (const c of CASES) {
      const st = edgesOf(c.zone)[c.street % c.zone.length]!;
      const plan = planGarage(c.zone, c.cores, [st], 400, 1, props);
      if (!plan?.ramp) { lines.push(`${c.name.padEnd(18)} keine Rampe`); continue; }
      const l = garageLayout(plan.polygon, c.cores, plan.ramp, { ...props, hint: plan.hint ?? null });
      const r = auditGarage(plan.polygon, c.cores, plan.ramp, props, l);
      const de = garageDeadEnds(plan.polygon, c.cores, plan.ramp, props, l);
      lines.push(`${fmt(c.name, r)}  längste ${de.longest.toFixed(1)} m  >${DEAD_END_MAX_M} m: ${de.far}`);
      tot.far += de.far;
      if (r.unreachable || r.rampOnDrive || r.deadEnds) dump(c.name, garageSvg(plan.polygon, c.cores, plan.ramp, l, [], r.bad));
      tot.cases++; tot.spots += r.spots; tot.unreachable += r.unreachable; tot.ramp += r.rampOnDrive + r.rampOnSpotAisle; tot.mouth += r.mouthBlocked ? 1 : 0; tot.dead += r.deadEnds; tot.deadSpots += r.deadEndSpots;
    }
    if (DUMP) console.log(['', ...lines, `SUMME ${tot.cases} Garagen · ${tot.spots} Plätze · unerreichbar ${tot.unreachable} · Rampe×Gasse ${tot.ramp} · Mündung zu ${tot.mouth} · Sackgassen ${tot.dead} (${tot.deadSpots} Pl.) · Plätze hinter ${DEAD_END_MAX_M} m: ${tot.far}`].join('\n'));
    expect(tot.cases).toBeGreaterThan(70);
    // keine Fahrgasse quert eine Rampe, jede Mündung ist angeschlossen
    expect(tot.ramp).toBe(0);
    expect(tot.mouth).toBe(0);
    // Sackgassen höchstens DEAD_END_MAX_M lang (EAR 05): kein Platz weiter hinten
    expect(tot.far).toBe(0);
    // erreichbar: höchstens Einzelfälle (Eckplatz am Gassenende an der Wand, Platz direkt unter der Rampenkante – der Prüfstand misst
    // dort weniger als 1,30 m Abstand); Stand 30.11.2026: 10 von 6657
    expect(tot.unreachable / tot.spots).toBeLessThan(0.003);
    expect(lines.every((l) => !/unerreichbar ([3-9]|\d\d)/.test(l)), lines.filter((l) => /unerreichbar ([3-9]|\d\d)/.test(l)).join('\n')).toBe(true);
  }, 600_000);

  it('Generator mit Tiefgarage und Kellerzone (1. UG und tiefere Ebenen): Bericht', () => {
    const lines: string[] = [];
    for (const [w, h, ratio] of [[80, 60, 1], [120, 40, 1], [60, 90, 1.2], [100, 70, 0.8]] as const) {
      const r = run(rect(w, h), { plannedParking: true, parkingSolution: ['undergroundParking'], targetParkingRatio: ratio, maxUndergroundLevels: 3, setbackRules: { enabled: false } } as never);
      const objs = r.result.plotraObjects;
      for (const p of objs.filter((o): o is Parking => o.type === 'parking' && !!(o as Parking).properties.garage)) {
        const gl = garageLevels(p, objs);
        if (!gl) continue;
        const pr = p.properties;
        const tw = (q: V) => ({ x: q.x * Math.cos(((p.transformation.rotation ?? 0) * Math.PI) / 180) - q.y * Math.sin(((p.transformation.rotation ?? 0) * Math.PI) / 180) + p.transformation.position.x, y: q.x * Math.sin(((p.transformation.rotation ?? 0) * Math.PI) / 180) + q.y * Math.cos(((p.transformation.rotation ?? 0) * Math.PI) / 180) + p.transformation.position.y });
        const outline = (p.footprint as { polygon: V[] }).polygon.map(tw);
        const cores = pr.garage!.cores.map((k) => k.map(tw));
        const ramp = pr.garage!.ramp ? pr.garage!.ramp.map(tw) : null;
        // mit den Maßen der Garage (Maßstufe, Dok. 116) – nicht den festen Prüfmaßen oben
        const gp1 = garagePropsOf(pr);
        const r1 = auditGarage(outline, cores, ramp, gp1, gl.first, gl.obstacles);
        lines.push(fmt(`${w}x${h} UG1`, r1));
        dump(`gen ${w}x${h} UG1`, garageSvg(outline, cores, ramp, gl.first, gl.obstacles, r1.bad));
        // 1. UG mit Kellerzone: jeder Platz erreichbar, Rampe frei
        expect(r1.unreachable, lines.at(-1)).toBe(0);
        expect(r1.rampOnDrive + r1.rampOnSpotAisle, lines.at(-1)).toBe(0);
        expect(garageDeadEnds(outline, cores, ramp, gp1, gl.first, gl.obstacles).far, lines.at(-1)).toBe(0);
        dump(`gen ${w}x${h} UG1`, garageSvg(outline, cores, ramp, gl.first, gl.obstacles, r1.bad));
        if (gl.levels > 1) lines.push(fmt(`${w}x${h} UG2+`, auditGarage(outline, cores, ramp, gp1, gl.rest)));
      }
    }
    if (DUMP) console.log(['', ...lines].join('\n'));
    expect(lines.length).toBeGreaterThan(3);
  }, 600_000);
});
