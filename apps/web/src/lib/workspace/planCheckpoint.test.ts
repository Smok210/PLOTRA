// Zwischenstände von applyPlanOps (Nutzer 11.12.2026, Geschwindigkeit): Weiterrechnen ab einem gemerkten Stand ergibt dasselbe wie das
// Nachrechnen ab der Ausgangsfassung – je Fixture für jeden Anfang der Bearbeitung, mit Gruppen und einer Fortsetzung mitten in einer
// Gruppe (darf nicht weiterrechnen).
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { applyPlanOps, checkPlanEdit, clearPlanCheckpoints, type PlanEditResult, type PlanOp } from './planEdit';
import { roomRemoval } from '@plotra/planedit/planGraphOps';
import { autoFinish } from '@plotra/planedit/planComplete';
import type { FpVariant } from './floorPlanDto';

const load = (name: string) => JSON.parse(readFileSync(new URL(`./__fixtures__/${name}.json`, import.meta.url), 'utf8')) as { base: FpVariant; ops: PlanOp[] };
const sig = (r: PlanEditResult): string => JSON.stringify({
  parts: r.parts, units: r.variant.units, skipped: r.skipped, at: r.skippedAt, adj: r.adjusted ?? [], based: r.based ?? [],
  tw: [...r.touchedWalls].sort(), rm: [...r.removed].sort(), cat: [...r.catalog].sort(), nr: [...r.newRooms].sort()
});
/** Ergebnis samt Befunden der Prüfung (sie liest Nebentabellen des Nachrechnens, z. B. Räume mit geänderter Belichtung) */
const full = (base: FpVariant, ops: readonly PlanOp[]): string => { const r = applyPlanOps(base, ops); return sig(r) + JSON.stringify(checkPlanEdit(r, [...ops]).map((i) => `${i.code}:${i.id}`)); };
const fresh = (base: FpVariant, ops: readonly PlanOp[]): string => { clearPlanCheckpoints(base); const s = full(base, ops); clearPlanCheckpoints(base); return s; };

describe('applyPlanOps mit Zwischenständen', () => {
  for (const name of ['planEdit-848a-abstell-stich', 'planEdit-848a-block5-ecke', 'planEdit-848a-diele-flur', 'planEdit-kuechenzeile-gleiten']) {
    it(name, () => {
      const { base, ops } = load(name);
      const ref = ops.map((_, k) => fresh(base, ops.slice(0, k + 1)));
      // Schritt für Schritt (jeder Aufruf setzt am vorigen an), dann zweimal derselbe Stand (ganz aus dem Speicher)
      for (let k = 0; k < ops.length; k++) expect(full(base, ops.slice(0, k + 1)), `${name} bis ${k + 1}`).toBe(ref[k]);
      expect(full(base, ops)).toBe(ref[ops.length - 1]);
      // Rückgängig: kürzere Liste nach längerer
      expect(full(base, ops.slice(0, 3))).toBe(ref[2]);
      // das Ergebnis ist eine Kopie: Ändern verfälscht den Speicher nicht
      const r = applyPlanOps(base, ops);
      r.parts![0]!.walls.length = 0;
      expect(full(base, ops)).toBe(ref[ops.length - 1]);
    }, 120000);
  }
  it('Fensterschritte: Befund Belichtung bleibt beim zweiten Aufruf (Zeile Neustadt)', () => {
    const base = JSON.parse(readFileSync(new URL('./__fixtures__/planModel-zeile-neustadt.json', import.meta.url), 'utf8')) as FpVariant;
    const ops: PlanOp[] = [{ op: 'window.resize', id: 'f5', width: 0.5 }, { op: 'window.remove', id: 'f6' }, { op: 'window.remove', id: 'f7' }];
    const ref = fresh(base, ops);
    expect(ref).toContain('RAUM-BELICHTUNG:r8');
    full(base, ops.slice(0, 1));
    expect(full(base, ops)).toBe(ref);
    expect(full(base, ops)).toBe(ref);
  });
  it('Gruppe über die Grenze des Zwischenstands: rechnet ab der Ausgangsfassung', () => {
    const { base, ops } = load('planEdit-848a-diele-flur');
    const part = applyPlanOps(base, ops).parts![0]!;
    const rooms = part.rooms.filter((r) => r.unitId);
    let checked = 0;
    for (const room of rooms) {
      const rm = roomRemoval(part, room.id, { partial: true });
      if (!('into' in rm)) continue;
      const step = ((rm.ops ?? rm.walls.map((id) => ({ op: 'wall.remove', id, clean: true }))) as PlanOp[]).map((o) => ({ ...o, group: 'g99:room' }) as PlanOp);
      if (step.length < 2) continue;
      clearPlanCheckpoints(base);
      applyPlanOps(base, [...ops, step[0]!]);
      expect(full(base, [...ops, ...step])).toBe(fresh(base, [...ops, ...step]));
      if (++checked >= 3) break;
    }
    expect(checked).toBeGreaterThan(0);
  }, 120000);
  it('Automatik nach Raum löschen: dasselbe Ergebnis, deutlich schneller', () => {
    const { base, ops } = load('planEdit-848a-diele-flur');
    const part = applyPlanOps(base, ops).parts![0]!;
    const jobs: PlanOp[][] = [];
    for (const room of part.rooms.filter((r) => r.unitId)) {
      const rm = roomRemoval(part, room.id, { partial: true });
      if ('into' in rm) jobs.push((rm.ops ?? rm.walls.map((id) => ({ op: 'wall.remove', id, clean: true }))) as PlanOp[]);
    }
    const run = (clear: boolean): { out: string; ms: number } => {
      const t = performance.now();
      const out = jobs.map((next) => { if (clear) clearPlanCheckpoints(base); return JSON.stringify(autoFinish(base, ops, next, { newId: (p, s) => `${p}${s}`, labelOf: (x) => x, retypeNew: true })); }).join('\n');
      return { out, ms: performance.now() - t };
    };
    const slow = run(true);
    applyPlanOps(base, ops);
    const quick = run(false);
    expect(quick.out).toBe(slow.out);
    expect(quick.ms).toBeLessThan(slow.ms / 2);
  }, 120000);
});
