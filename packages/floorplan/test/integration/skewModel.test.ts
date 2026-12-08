/**
 * Dok. 53, Etappe E3: Rückdrehen auf dem Bauteilmodell (host/skewModel.ts, Stufe 4 zwischen Stufe 2 und 3).
 *
 * Fälle (Eingaben wie der Server je Block, mit Knickdaten):
 *  - Eck-Matrix a-O-84-70x70 Block 3 (96°-Ecke, Kern im spitzen Innenwinkel; vor E3 nur Stufe 3) – eckMatrix/a-O-84-70x70-b3
 *  - Eck-Matrix a-O-96-70x70 Block 6 (96°-Ecke, Kern quer; vor E3 nur Stufe 3) – eckMatrix/a-O-96-70x70-b6
 *  - Mickten B0 k1 (Δ −7,4°, Nutzer-Bild 9; vor E3 Stufe 3)
 *
 * Geprüft wird je ausgelieferter Variante aus Stufe 4: Prüfregeln auf dem DTO ohne Verstoß (Türen kreisrund und senkrecht, Wände nur in
 * den Richtungen beider Schenkel und ohne Knick, keine Streifen, Möbel/Balkone rechtwinklig, Bad/WC/Abstell rechtwinklig; Diele/Flur
 * nur mit Befund trapezförmig),
 * Regelwerk nach dem Zurückdrehen (höchstens 15 % Flächenverlust je Aufenthaltsraum, Mindestflächen), starre Nebenräume unverändert,
 * Modell im Gebäuderahmen (Einheitsrahmen, `skew.rectified` false) und deckungsgleich mit der Zeichnung (Wände, Türen auf ihrer Achse).
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  checkPlanDTO, checkSkewVariant, generate, IDENTITY_FRAME, modelToBuilding, newCaches, placeDTO, resetDeriveMemo, resultToDTO, skewAcceptor, skewRulesOf,
  type BlockFrame, type FloorPlanDTO, type FloorPlanVariantDTO, type PtM, type SkewBend,
} from '@/host';

type Fx = { input: Record<string, unknown>; frame: BlockFrame; skew: SkewBend[] };
const fx = (p: string): Fx => JSON.parse(readFileSync(fileURLToPath(new URL(`../fixtures/${p}`, import.meta.url)), 'utf8'));

const memo = new Map<string, { rect: FloorPlanDTO; placed: FloorPlanDTO; f: Fx }>();
function plan(file: string): { rect: FloorPlanDTO; placed: FloorPlanDTO; f: Fx } {
  const hit = memo.get(file);
  if (hit) return hit;
  const f = fx(file);
  resetDeriveMemo();
  const accept = skewAcceptor(f.frame, f.skew);
  const res = generate({ ...f.input, pipeline: 'v2' } as never, { caches: newCaches(), ...(accept ? { accept } : {}) } as never);
  const raw = resultToDTO(res, IDENTITY_FRAME, { buildingId: '', blockIndex: 0, attribution: null, maxVariants: 4 });
  const out = { rect: placeDTO<FloorPlanDTO>(raw, f.frame), placed: placeDTO<FloorPlanDTO>(raw, f.frame, f.skew), f };
  memo.set(file, out);
  return out;
}

const area = (r: readonly PtM[]): number => Math.abs(r.reduce((s, p, i) => s + p.x * r[(i + 1) % r.length]!.y - r[(i + 1) % r.length]!.x * p.y, 0)) / 2;
const dirMod90 = (a: PtM, b: PtM): number => ((((Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI) % 90) + 90) % 90;
const angDiff90 = (x: number, y: number): number => Math.min(Math.abs(x - y), 90 - Math.abs(x - y));
const RIGID = new Set(['BAD', 'WC', 'ABSTELL']);

/** Eigenschaften einer Variante aus Stufe 4 gegen ihre rechtwinklige Fassung */
function checkModelVariant(name: string, before: FloorPlanVariantDTO, after: FloorPlanVariantDTO, skew: SkewBend[]): string[] {
  const bad: string[] = [];
  // Diele/Flur dürfen als letzte Ausgleichsräume trapezförmig werden – dann mit Befund im Bericht
  const all = checkPlanDTO(after);
  const trapezDF = all.filter((x) => x.rule === 'TRAPEZ' && (x.code === 'DIELE' || x.code === 'FLUR'));
  const viol = all.filter((x) => !trapezDF.includes(x));
  if (viol.length) bad.push(`${name}: Prüfregeln ${viol.map((x) => `${x.rule}/${x.code} ${x.detail}`).join('; ')}`);
  if (trapezDF.length && !after.findings.some((f) => f.message.includes('trapezförmige Diele'))) bad.push(`${name}: trapezförmige Diele ohne Befund`);
  const chk = checkSkewVariant(before, after, skew, skewRulesOf(skew), 0.15);
  if (!chk.ok) bad.push(`${name}: Regelwerk ${chk.violations.join('; ')}`);
  // Wände nur in den Richtungen der beiden Schenkel (A: rechtwinklige Fassung, B: um Δ gedreht)
  const dA = dirMod90(before.walls[0]!.a, before.walls[0]!.b);
  const dB = (((dA + (skew[0]!.delta * 180) / Math.PI) % 90) + 90) % 90;
  for (const w of after.walls) {
    if (Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y) < 0.2) continue;
    const d = dirMod90(w.a, w.b);
    if (Math.min(angDiff90(d, dA), angDiff90(d, dB)) > 0.1) bad.push(`${name}: Wand ${w.kind} in Richtung ${d.toFixed(2)}° (Schenkel ${dA.toFixed(2)}°/${dB.toFixed(2)}°)`);
  }
  // starre Nebenräume: Fläche unverändert
  after.units.forEach((u, k) => u.rooms.forEach((r, j) => {
    const r0 = before.units[k]?.rooms[j];
    if (!r0 || !RIGID.has(r.type)) return;
    if (Math.abs(area(r.polygon) - area(r0.polygon)) > 0.01) bad.push(`${name}: ${r.label} W${u.index} Fläche ${area(r0.polygon).toFixed(2)} → ${area(r.polygon).toFixed(2)} m²`);
  }));
  // Modell im Gebäuderahmen: Einheitsrahmen, rectified false, Wände deckungsgleich mit den DTO-Wänden, Türen auf ihrer Achse
  const md = after.model?.[0];
  if (!md) bad.push(`${name}: kein Modell`);
  else {
    if (md.skew?.rectified !== false || md.skew?.stage !== 4) bad.push(`${name}: Modell skew ${JSON.stringify(md.skew)}`);
    if (md.frame.o.x !== 0 || md.frame.ox.x !== 100 || md.frame.oy.y !== 100) bad.push(`${name}: Rahmen ${JSON.stringify(md.frame)}`);
    const real = md.walls.filter((w) => w.kind !== 'virtuell');
    for (const w of after.walls) {
      const hit = real.some((m) => {
        const a = modelToBuilding(md.frame, m.a);
        const b = modelToBuilding(md.frame, m.b);
        return (Math.hypot(a.x - w.a.x, a.y - w.a.y) < 0.005 && Math.hypot(b.x - w.b.x, b.y - w.b.y) < 0.005) || (Math.hypot(a.x - w.b.x, a.y - w.b.y) < 0.005 && Math.hypot(b.x - w.a.x, b.y - w.a.y) < 0.005);
      });
      if (!hit) bad.push(`${name}: DTO-Wand ohne Modellwand (${w.a.x},${w.a.y})–(${w.b.x},${w.b.y})`);
    }
    for (const d of md.doors) {
      const w = md.walls.find((x) => x.id === d.wallId)!;
      const L = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]);
      if (d.t - d.width / 2 < -0.01 || d.t + d.width / 2 > L + 0.01) bad.push(`${name}: Tür ${d.id} ragt aus Wand ${w.id} (t ${d.t}, Breite ${d.width}, Wand ${L.toFixed(3)} m)`);
    }
  }
  return bad;
}

describe('Bauteilmodell an schiefen Ecken (Dok. 53 E3, Stufe 4)', () => {
  for (const [file, minModel] of [['eckMatrix/a-O-84-70x70-b3.skew.json', 2], ['eckMatrix/a-O-96-70x70-b6.skew.json', 2], ['mickten/mickten-b0-k1.skew.json', 1]] as const) {
    it(`${file}: Varianten über das Bauteilmodell statt Stufe 3, ohne Verstoß`, () => {
      const { rect, placed, f } = plan(file);
      expect(placed.variants.length, placed.notice_de ?? '').toBeGreaterThan(0);
      const stages = placed.variants.map((v) => v.skewStage);
      expect(stages.filter((s) => s === 4).length, `Stufen ${stages.join(',')}`).toBeGreaterThanOrEqual(minModel);
      expect(placed.variants[0]!.skewStage, `Stufen ${stages.join(',')}`).toBe(4);
      const bad: string[] = [];
      placed.variants.forEach((v, i) => {
        if (v.skewStage !== 4) return;
        const before = rect.variants.find((x) => x.key === v.key)!;
        bad.push(...checkModelVariant(`${file}#${i}`, before, v, f.skew));
        expect(v.findings.some((x) => x.title === 'Schiefe Ecke: Ausgleich über das Bauteilmodell')).toBe(true);
      });
      expect(bad, bad.slice(0, 30).join('\n')).toEqual([]);
    }, 900_000);
  }

  // Dok. 53 E5 (17.11.2026): an der Außenecke glitten Fenster und Fenstertür ineinander (Mickten B0 k1: 6,7 cm Überlappung,
  // 96°-Ecke: 9,6 cm) – die Pfeiler des rechtwinkligen Plans bleiben, höchstens 0,36 m werden verlangt
  for (const file of ['mickten/mickten-b0-k1.skew.json', 'eckMatrix/a-O-96-70x70-b6.skew.json', 'eckMatrix/a-O-84-70x70-b3.skew.json']) {
    it(`${file}: Pfeiler zwischen den Öffnungen einer Wand bleiben, Möbeldrehung im Gebäuderahmen`, () => {
      const { rect, placed } = plan(file);
      const piersOf = (v: FloorPlanVariantDTO): Map<string, number> => {
        const out = new Map<string, number>();
        for (const md of v.model ?? []) {
          const byWall = new Map<string, { id: string; t: number; w: number }[]>();
          for (const o of [...md.doors, ...md.windows]) byWall.set(o.wallId, [...(byWall.get(o.wallId) ?? []), { id: o.id, t: o.t, w: o.width }]);
          for (const os of byWall.values()) {
            os.sort((x, y) => x.t - y.t);
            for (let i = 0; i + 1 < os.length; i++) {
              const a = os[i]!, b = os[i + 1]!;
              if (Math.abs(a.t - b.t) < 0.002 && Math.abs(a.w - b.w) < 0.002) continue;
              out.set(`${a.id}|${b.id}`, b.t - b.w / 2 - (a.t + a.w / 2));
            }
          }
        }
        return out;
      };
      const bad: string[] = [];
      let n = 0;
      placed.variants.forEach((v, i) => {
        if (v.skewStage !== 4) return;
        const before = piersOf(rect.variants.find((x) => x.key === v.key)!);
        for (const [k, pier] of piersOf(v)) {
          n++;
          const need = Math.min(before.get(k) ?? 0.36, 0.36);
          if (pier < need - 0.005) bad.push(`#${i} ${k}: Pfeiler ${pier.toFixed(3)} m statt mindestens ${need.toFixed(3)} m`);
        }
        // Möbel: Richtung der Länge im Modell = Richtung einer Kante des gezeichneten Umrisses (modulo 90°)
        const md = v.model![0]!;
        for (const fu of md.furniture) {
          const poly = v.drawing!.find((d) => d.s === 'furniture' && d.e === fu.id && d.k === 'poly' && d.p.length === 4);
          if (!poly) continue;
          const dev = angDiff90(dirMod90(poly.p[0]!, poly.p[1]!), ((fu.rotation % 90) + 90) % 90);
          if (dev > 0.5) bad.push(`#${i} ${fu.id} ${fu.type}: Drehung ${fu.rotation}° weicht ${dev.toFixed(1)}° vom gezeichneten Umriss ab`);
        }
      });
      expect(n).toBeGreaterThan(0);
      expect(bad, bad.slice(0, 20).join('\n')).toEqual([]);
    }, 900_000);
  }

  it('skewModelVariant direkt: Wohnfläche der Wohnungen und des Plans nachgeführt', async () => {
    const { rect, f } = plan('eckMatrix/a-O-84-70x70-b3.skew.json');
    const { skewModelVariant } = await import('@/host/skewModel');
    const r = skewModelVariant(rect.variants[0]!, f.skew, { rules: skewRulesOf(f.skew), maxRoomLoss: 0.15 });
    expect('after' in r).toBe(true);
    if (!('after' in r)) return;
    const wf = r.after.units.reduce((s, u) => s + u.woflvM2, 0);
    const wf0 = rect.variants[0]!.units.reduce((s, u) => s + u.woflvM2, 0);
    expect(Math.abs(r.after.metrics.wohnflaecheM2 - rect.variants[0]!.metrics.wohnflaecheM2 - (wf - wf0))).toBeLessThan(0.05);
  }, 900_000);
});
