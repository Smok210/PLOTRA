/**
 * Windmühle (Dok. 69 §13): Vieleck-Punkthäuser mit vier Wohnungen um einen Mittelkern. Ende-zu-Ende wie der Server: Engine
 * (regenerateBuilding → Fächerteilung 'pinwheel') → ein Block je Wohnung → Generator (v2) → Setzen auf das Vieleck.
 * Jede Wohnung hat einen regelkonformen Grundriss, ihr Umriss ist die Wohnung der Teilung, die Wohnungstür liegt an der Kernseite.
 */
import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
// @ts-ignore – Workspace-Paket ohne Typ-Abhängigkeit in diesem Paket
import { DEFAULT_UNIT_DISTRIBUTION, regenerateBuilding } from '@plotra/engine';
// @ts-ignore – Workspace-Paket ohne Typ-Abhängigkeit in diesem Paket
import { applyPlanOps, checkPlanEdit, parseFpModel } from '@plotra/planedit';
import { modelToBuilding } from '@/host/model';
import { blockToGenInputs, blocksOfBuilding, generate, IDENTITY_FRAME, newCaches, placeDTO, resetDeriveMemo, resultToDTO, type FloorPlanDTO } from '@/host';

const oct = (a: number) => Array.from({ length: 8 }, (_, i) => { const t = (Math.PI / 8) * (2 * i + 1); const r = a / Math.cos(Math.PI / 8); return { x: r * Math.cos(t), y: r * Math.sin(t) }; });
function tower(id: string, polygon: { x: number; y: number }[]) {
  return { id, type: 'building', footprint: { type: 'polygon', polygon }, detailing: { type: 'basic', floors: Array.from({ length: 6 }, (_, i) => ({ height: i === 0 ? 3.5 : 3, functionId: 'apartments' })), niaToGfaRatio: 0.8 }, transformation: { position: { x: 0, y: 0 }, rotation: 0 }, targets: { targetUnitDistribution: structuredClone(DEFAULT_UNIT_DISTRIBUTION) }, properties: { isLocked: false, isVisible: true } };
}
const ringArea = (p: { x: number; y: number }[]) => Math.abs(p.reduce((s, q, i) => s + q.x * p[(i + 1) % p.length]!.y - p[(i + 1) % p.length]!.x * q.y, 0)) / 2;

/** einfache Zeichnung: Wände gefüllt, Möbel und Türen als Linien, Räume mit Bezeichnung und Fläche */
function svgOf(vs: FloorPlanDTO['variants'], poly: { x: number; y: number }[]): string {
  const S = 30;
  const xs = poly.map((p) => p.x);
  const ys = poly.map((p) => p.y);
  const x0 = Math.min(...xs) - 1;
  const y1 = Math.max(...ys) + 1;
  const W = (Math.max(...xs) + 1 - x0) * S;
  const H = (y1 - Math.min(...ys) + 1) * S;
  const P = (p: { x: number; y: number }) => `${((p.x - x0) * S).toFixed(1)},${((y1 - p.y) * S).toFixed(1)}`;
  const fill: Record<string, string> = { wallOuter: '#222', wallParty: '#555', wallInner: '#888', wallCore: '#333', core: '#e8d9c0' };
  const out: string[] = [`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="560" height="${Math.round((560 * H) / W)}" style="background:#fff">`];
  out.push(`<polygon points="${poly.map(P).join(' ')}" fill="none" stroke="#c00" stroke-width="1" stroke-dasharray="4 3"/>`);
  for (const v of vs) {
    for (const u of v.units) for (const r of u.rooms) out.push(`<polygon points="${r.polygon.map(P).join(' ')}" fill="#f4f1ea" stroke="none"/>`);
    for (const d of v.drawing) {
      if (!d.p.length) continue;
      const f = fill[d.s];
      if (d.k === 'poly') out.push(`<polygon points="${d.p.map(P).join(' ')}" fill="${f ?? 'none'}" stroke="${f ? 'none' : '#999'}" stroke-width="0.6"/>`);
      else out.push(`<polyline points="${d.p.map(P).join(' ')}" fill="none" stroke="${d.s === 'window' ? '#39f' : '#999'}" stroke-width="${d.s === 'window' ? 2 : 0.6}"/>`);
    }
    for (const w of v.windows ?? []) out.push(`<line x1="${P(w.a).split(',')[0]}" y1="${P(w.a).split(',')[1]}" x2="${P(w.b).split(',')[0]}" y2="${P(w.b).split(',')[1]}" stroke="#39f" stroke-width="3"/>`);
    for (const u of v.units)
      for (const r of u.rooms) {
        const c = r.polygon.reduce((m, q) => ({ x: m.x + q.x / r.polygon.length, y: m.y + q.y / r.polygon.length }), { x: 0, y: 0 });
        const [cx, cy] = P(c).split(',');
        out.push(`<text x="${cx}" y="${cy}" font-size="10" text-anchor="middle" font-family="sans-serif">${r.label ?? r.type}</text><text x="${cx}" y="${Number(cy) + 11}" font-size="9" text-anchor="middle" fill="#666" font-family="sans-serif">${(r.areaM2 ?? ringArea(r.polygon)).toFixed(1)}</text>`);
      }
  }
  out.push('</svg>');
  return out.join('\n');
}

describe('Windmühle (Dok. 69 §13)', () => {
  const cases: [string, { x: number; y: number }[]][] = [
    ['Achteck Ø 22 m', oct(11)],
    ['Achteck Ø 23 m, 20° gedreht', oct(11.5).map((p) => ({ x: p.x * Math.cos(0.35) - p.y * Math.sin(0.35), y: p.x * Math.sin(0.35) + p.y * Math.cos(0.35) }))],
    ['Unregelmäßiger Turm', [{ x: -10, y: -9 }, { x: 9, y: -10 }, { x: 12, y: 0 }, { x: 7, y: 10 }, { x: -6, y: 11 }, { x: -12, y: 2 }]],
    ['Zwölfeck Ø 22 m', Array.from({ length: 12 }, (_, i) => { const t = (Math.PI / 6) * i; return { x: 11.4 * Math.cos(t), y: 11.4 * Math.sin(t) }; })],
    // das Trapez 26/18 m (Darmstadt, Haus 2) ist seit 1c572667 eine Linie mit schrägen Giebeln (Punkthaus mit vier Rechteckfeldern),
    // kein Fächer mehr – es steht im Prüfstand Freiformen (corpus.ts, weiter Satz)
  ];
  for (const [name, poly] of cases) {
    it(`${name}: vier Wohnungen, jede regelkonform auf ihr Vieleck gesetzt`, () => {
      const b = (regenerateBuilding({ building: tower(name, poly), blockPlanGenerationParamsList: [], options: { changedParameter: 'unit_mix' } } as never) as any).plotraObjects[0];
      expect(['pinwheel', 'cross']).toContain(b.detailing.fan?.layout);
      if (process.env.WINDMUEHLE_NOTES) console.log(`[windmühle] ${name}: Teilung ${b.detailing.fan?.layout}`);
      const geoms = blocksOfBuilding(b);
      expect(geoms).toHaveLength(4);
      const fails: string[] = [];
      const shown: FloorPlanDTO['variants'] = [];
      geoms.forEach((geom0, i) => {
        // Kette wie die Rückfallkette des Servers (fanArm.alt): erster Versuch mit regelkonformem Grundriss
        let spec: any = geom0.fanArm;
        let tried = 0;
        let hit: { dto: FloorPlanDTO; raw: FloorPlanDTO; spec: any } | null = null;
        const notes: string[] = [];
        while (spec && !hit) {
          tried++;
          const gi = blockToGenInputs({ ...geom0, fanArm: spec }, { state: 'SN', effort: 'normal' });
          if (gi.ok) {
            const part = gi.parts[0]!;
            resetDeriveMemo();
            const r = generate(part.input, { caches: newCaches() });
            const raw = resultToDTO(r, IDENTITY_FRAME, { buildingId: 'b', blockIndex: i, attribution: null });
            const dto = placeDTO<FloorPlanDTO>(raw, part.frame, part.skew);
            if (dto.variants.some((v) => v.conform)) hit = { dto, raw, spec };
            else notes.push(dto.notice_de ?? `${r.variants.length} Varianten`);
          } else notes.push(gi.reason_de);
          spec = spec.alt;
        }
        if (!hit) {
          fails.push(`Wohnung ${i + 1}: ${notes.join(' / ').slice(0, 300)}`);
          return;
        }
        const { dto, raw } = hit;
        // Fenster wachsen beim Setzen mit (Dok. 69 §18): kein Rückfall auf einen kleineren Wohnungstyp
        expect(hit.spec.unitType, `Wohnung ${i + 1}: ${notes.join(' / ').slice(0, 300)}`).toBe((geom0.fanArm as any).unitType);
        if (process.env.WINDMUEHLE_NOTES && notes.length) console.log(`[windmühle] ${name} W${i + 1} verworfen: ${notes.join(' / ')}`);
        const v = dto.variants.find((x) => x.conform)!;
        shown.push(v);
        expect(v.units).toHaveLength(1);
        // Umriss = Wohnung der Teilung; Räume nach dem Setzen höchstens 10 % kleiner (nur der Fassadenrand rückt aus bzw. ein) – mit der
        // Eck-Platte (plateMode 'fit', Dok. 69 §16) verliert der Wohnraum die Plattenecke jenseits der Polygonecke: dann zählt, dass die
        // Räume mindestens 80 % der echten Wohnung füllen
        expect(ringArea(v.outline)).toBeCloseTo(ringArea(b.detailing.fan.units[i].polygon), 1);
        const pre = raw.variants.find((x) => x.key === v.key)!;
        const sum = (rs: { polygon: { x: number; y: number }[] }[]) => rs.reduce((s, x) => s + ringArea(x.polygon), 0);
        if (hit.spec.plateMode === 'fit') expect(sum(v.units[0]!.rooms)).toBeGreaterThan(0.8 * ringArea(v.outline));
        else expect(sum(v.units[0]!.rooms)).toBeGreaterThan(0.9 * sum(pre.units[0]!.rooms));
        // keine spitzen Raumecken (Dok. 69 §19): an Vielecksecken knicken die Wände ab, gefaltete Umrisse sind aufgelöst
        for (const r of v.units[0]!.rooms) {
          const p = r.polygon;
          const n = p.length;
          const sgn = Math.sign(p.reduce((s, q, k) => s + q.x * p[(k + 1) % n]!.y - p[(k + 1) % n]!.x * q.y, 0));
          for (let k = 0; k < n; k++) {
            const a = p[(k + n - 1) % n]!;
            const o = p[k]!;
            const c = p[(k + 1) % n]!;
            const u = { x: a.x - o.x, y: a.y - o.y };
            const w = { x: c.x - o.x, y: c.y - o.y };
            if (Math.hypot(u.x, u.y) < 0.05 || Math.hypot(w.x, w.y) < 0.05) continue;
            const cr = (w.x * u.y - w.y * u.x) * sgn;
            const ang = cr < 0 ? 360 - (Math.atan2(-cr, u.x * w.x + u.y * w.y) * 180) / Math.PI : (Math.atan2(cr, u.x * w.x + u.y * w.y) * 180) / Math.PI;
            expect(ang, `Wohnung ${i + 1}, ${r.label ?? r.type}: Ecke bei (${o.x.toFixed(1)}, ${o.y.toFixed(1)})`).toBeGreaterThan(70);
          }
        }
        // Bauteilmodell im Gebäuderahmen (Nutzer 11.12.2026: Grundriss-Editor auch für Punkthäuser) – nicht mehr rechtwinklig/Stufe 3
        const models = ((v as any).model ?? []) as { skew?: { rectified?: boolean } }[];
        if (process.env.WINDMUEHLE_MODEL) console.log(`[windmühle] ${name} W${i + 1}: Modell ${models.map((m) => (m.skew?.rectified ? 'rechtwinklig' : 'Gebäuderahmen')).join(', ')}`);
        else {
          expect(models.length).toBeGreaterThan(0);
          expect(models.every((m) => !m.skew?.rectified), `Wohnung ${i + 1}: Modell rechtwinklig`).toBe(true);
          // der Editor kann Innenwände verschieben: mindestens eine Innenwand je Wohnung lässt sich um 25 cm versetzen, ohne Fehler
          const parts = parseFpModel(v as any) as { walls: { id: string; kind: string }[] }[] | null;
          expect(parts, `Wohnung ${i + 1}: Modell nicht lesbar`).not.toBeNull();
          const inner = parts!.flatMap((pt) => pt.walls.filter((w) => w.kind === 'innen').map((w) => w.id));
          const movable = inner.filter((id) => [0.25, -0.25].some((delta) => {
            const r = applyPlanOps(v as any, [{ op: 'wall.move', id, delta }]);
            return r.skipped === 0 && !checkPlanEdit(r, [{ op: 'wall.move', id, delta }]).some((x: { severity: string }) => x.severity === 'error');
          }));
          if (process.env.WINDMUEHLE_NOTES) console.log(`[windmühle] ${name} W${i + 1}: ${movable.length}/${inner.length} Innenwände verschiebbar`);
          expect(movable.length, `Wohnung ${i + 1}: keine Innenwand verschiebbar`).toBeGreaterThan(0);
        }
        // Kern nur am ersten Arm gezeichnet
        expect(v.drawing.some((d) => d.s === 'core')).toBe(i === 0);
        console.log(`[windmühle] ${name} W${i + 1}: Versuch ${tried} (${hit.spec.unitType}, Platte ${hit.spec.plateAreaF}), Wohnfläche ${v.units[0]!.woflvM2 ?? '?'} m² auf ${Math.round(ringArea(v.outline))} m² brutto`);
      });
      // Aufzugswände schließen an die Kernwände an (Nutzer 12.12.2026): jedes Ende einer Schachtwand liegt in einer Kern-/Trennwand
      // des Modells (irgendeiner Wohnung) oder an einer anderen Schachtwand
      {
        const axes = shown.flatMap((v) => (((v as any).model ?? []) as any[]).flatMap((md) => md.walls.filter((w: any) => w.thickness > 0 && (w.kind === 'kern' || w.kind === 'aussen')).map((w: any) => [modelToBuilding(md.frame, w.a), modelToBuilding(md.frame, w.b)])));
        const lift = shown.flatMap((v) => v.drawing.filter((d: any) => d.s === 'wallCore' && d.k === 'poly' && !d.e)) as { p: { x: number; y: number }[] }[];
        const dSeg = (q: { x: number; y: number }, A: { x: number; y: number }, B: { x: number; y: number }): number => {
          const vx = B.x - A.x, vy = B.y - A.y;
          const t = Math.max(0, Math.min(1, ((q.x - A.x) * vx + (q.y - A.y) * vy) / (vx * vx + vy * vy || 1)));
          return Math.hypot(q.x - A.x - t * vx, q.y - A.y - t * vy);
        };
        for (const w of lift) {
          for (let k = 0; k < w.p.length; k++) {
            const p = w.p[k]!, q = w.p[(k + 1) % w.p.length]!;
            const L = Math.hypot(q.x - p.x, q.y - p.y);
            const longest = Math.max(...w.p.map((a, j) => Math.hypot(w.p[(j + 1) % w.p.length]!.x - a.x, w.p[(j + 1) % w.p.length]!.y - a.y)));
            if (L > 0.26 || longest < 1) continue;
            const m = { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 };
            const atWall = axes.some(([A, B]) => dSeg(m, A, B) < 0.14);
            const atLift = lift.some((o) => o !== w && o.p.some((c, j) => dSeg(m, c, o.p[(j + 1) % o.p.length]!) < 0.14));
            expect(atWall || atLift, `Aufzugswand endet frei bei (${m.x.toFixed(2)}, ${m.y.toFixed(2)})`).toBe(true);
          }
        }
      }
      // Zeichnung zum Ansehen (WINDMUEHLE_SVG=Ordner)
      if (process.env.WINDMUEHLE_SVG) fs.writeFileSync(`${process.env.WINDMUEHLE_SVG}/${name.replace(/[^\w]+/g, '_')}.svg`, svgOf(shown, poly));
      expect(fails, fails.join('\n')).toEqual([]);
    }, 900_000);
  }
});
