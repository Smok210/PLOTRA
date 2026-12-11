// Raum per Ziehen tauschen bzw. versetzen (Nutzerwunsch 20.11., Cotta Haus 1, Wohnung u4): „Fläche des Abstellraums gedrückt halten
// und an das Stirnende des Flurs bzw. an das Bad verschieben; der Raum passt sich den Fluchten an und übernimmt annähernd seine Größe“.
//   - Kandidaten: @plotra/planedit planRoomMove.ts roomMoveCandidates (rein, deterministisch)
//   - Operationen samt Einrichtung: planRoomDrag.ts roomDragOps (Gruppe g<n>:roommove bzw. g<n>:roomswap, ein Rückgängig-Schritt)
//   - der Server rechnet nur bestehende Operationen nach (parityDiff)

import { describe, expect, it } from 'vitest';
import { fixture } from './__fixtures__/fixture';
import { loadServer, parityDiff } from './__fixtures__/serverParity';
import { applyPlanOps, checkPlanEdit, furnitureRect, reachableRooms, rectsOverlap, type PlanOp } from './planEdit';
import { furnitureErrors, roomDragOps, roomDragPlan, roomDragStep, roomMoveCandidates, type RoomMoveCand, type RoomMoveCandidates } from './planRoomDrag';
import type { RoomMoveCandidate } from './planRoomMove';
import type { FpModel, FpVariant } from './floorPlanDto';

const server = await loadServer();
const base: FpVariant = fixture('planModel-cotta');
/** Wohnung u4: Abstellraum r20, Bad r21, Diele r22 (Wohnungstür), Wohnküche r23, Schlafen r24 */
const U = 'u4';
/** Stand mit kleinerem Abstellraum (3,66 m², wie im Screenshot des Nutzers): die Diele reicht bis an den Abstellraum */
const SMALL: PlanOp[] = [{ op: 'wall.move', id: 'w43', delta: -1 }];

const run = (ops: readonly PlanOp[]) => { const r = applyPlanOps(base, ops); return { r, part: r.parts![0]!, units: r.variant.units }; };
const ids = (k: string) => (kind: 'wall' | 'furniture', n: number) => `${k}${kind === 'wall' ? 'w' : 'f'}${n}`;
const area = (part: FpModel, id: string) => part.rooms.find((x) => x.id === id)?.areaM2 ?? 0;
/** Innenwände mit demselben Raum auf beiden Seiten */
const rests = (part: FpModel) => part.walls.filter((w) => w.kind === 'innen' && w.roomLeft && w.roomLeft === w.roomRight).map((w) => w.id).sort();
const parity = (ops: readonly PlanOp[]) => expect(parityDiff(server.mod, base, ops).diff).toBeNull();
const moves = (c: RoomMoveCandidates) => c.candidates.filter((x): x is RoomMoveCandidate => x.kind === 'move');
/** Schritt anwenden wie die Oberfläche: Operationen mit Gruppe */
function step(pre: readonly PlanOp[], plan: RoomMoveCandidates, cand: RoomMoveCand, group: string) {
  const { part, units } = run(pre);
  const ops = roomDragOps(base, pre, part, units, plan, cand, ids('t')).map((o) => ({ ...o, group }));
  return { ops, ...run([...pre, ...ops]) };
}
/** Rechteck berührt die Gerade x = X bzw. y = Y (Modellrahmen) */
const touchesX = (c: RoomMoveCandidate, x: number) => c.rect.some((p) => Math.abs(p[0] - x) < 1e-3);
const touchesY = (c: RoomMoveCandidate, y: number) => c.rect.some((p) => Math.abs(p[1] - y) < 1e-3);

describe('Raum versetzen (Cotta, Abstellraum)', () => {
  it('ans Stirnende der Diele: ein Rechteck über die ganze Breite, eine neue Wand; die Tür zum alten Abstellraum entfällt', () => {
    const { part, units } = run(SMALL);
    expect(area(part, 'r20')).toBeCloseTo(3.66, 1);
    const plan = roomMoveCandidates(part, units, 'r20');
    expect(plan.removal).toEqual({ into: 'r23', walls: ['w46'] });
    const c = moves(plan).find((x) => x.target === 'r22')!;
    expect(c).toBeDefined();
    // über die lichte Breite der Diele (1,575 m), am Stirnende (Wand w43, y = 2,725 + 0,05)
    expect(c.walls.length).toBe(1);
    expect(Math.min(c.a, c.b)).toBeCloseTo(1.575, 3);
    expect(touchesY(c, 2.775)).toBe(true);
    expect(c.dropDoors).toEqual(['d23']);
    // nach dem Nachrechnen: Konfliktlage – der Einbauschrank m63 der Diele stünde vor der neuen Tür (Nutzerentscheidung 20.11.: trotzdem
    // anbieten, markiert); ohne ihn (der Nutzer hatte ihn entfernt, gespeicherte Bearbeitung) frei
    const same = (x: RoomMoveCandidate) => JSON.stringify(x.rect) === JSON.stringify(c.rect);
    const offered = moves(roomDragPlan(base, SMALL, part, units, 'r20')).find(same)!;
    expect(offered.conflict).toEqual([{ id: 'm63', type: 'einbauschrank', why: 'door' }]);
    const NO_SHELF: PlanOp[] = [...SMALL, { op: 'furniture.remove', id: 'm63' }];
    const s2 = run(NO_SHELF);
    expect(moves(roomDragPlan(base, NO_SHELF, s2.part, s2.units, 'r20')).find(same)?.conflict).toBeUndefined();
    // ausgeführt: nichts entfällt, der Einbauschrank meldet einen Befund
    const rc = step(SMALL, plan, offered, 'g2:roommove');
    expect(rc.r.skipped).toBe(0);
    expect(rc.part.furniture.map((f) => f.id).sort()).toEqual(part.furniture.map((f) => f.id).sort());
    expect(checkPlanEdit(rc.r, [...SMALL, ...rc.ops]).some((i) => i.id === 'm63' || i.other === 'm63')).toBe(true);
    parity([...SMALL, ...rc.ops]);
    const res = step(SMALL, plan, c, 'g2:roommove');
    expect(res.r.skipped).toBe(0);
    const fresh = res.part.rooms.find((x) => x.id === 'tw0.r')!;
    expect(fresh.type).toBe('ABSTELL');
    // ±10 % der bisherigen Fläche
    expect(Math.abs(fresh.areaM2 - 3.663) / 3.663).toBeLessThan(0.1);
    expect(res.part.rooms.some((x) => x.id === 'r20')).toBe(false);
    // die Wohnküche bekommt die alte Fläche, die Diele wird kürzer und bleibt Diele mit Wohnungstür
    expect(area(res.part, 'r23')).toBeGreaterThan(area(part, 'r23') + 3.5);
    expect(res.part.rooms.find((x) => x.id === 'r22')!.type).toBe('DIELE');
    expect(res.part.doors.find((d) => d.kind === 'wohnungseingang' && d.rooms.includes('r22'))).toBeDefined();
    // Tür des neuen Raums zur Diele; alle Räume erreichbar
    expect(res.part.doors.find((d) => d.rooms.includes('tw0.r') && d.rooms.includes('r22'))).toBeDefined();
    const reach = reachableRooms(res.part)!;
    for (const r of res.part.rooms.filter((x) => x.unitId === U)) expect(reach.has(r.id), r.id).toBe(true);
    expect(rests(res.part)).toEqual(rests(part));
    expect(checkPlanEdit(res.r, res.ops).filter((i) => i.code === 'RAUM-ZUGANG')).toEqual([]);
    const dto = res.r.variant.units.find((u) => u.index === 4)!;
    expect(dto.rooms.map((x) => x.type).sort()).toEqual(['ABSTELL', 'BAD', 'DIELE', 'SCHLAFEN', 'WOHNKUECHE']);
    parity([...SMALL, ...res.ops]);
  });
  it('ans Bad: Ecke im Schlafen an der Badwand, die freie Kante in der Flucht der Wand Bad/Diele', () => {
    const { part, units } = run([]);
    const plan = roomMoveCandidates(part, units, 'r20');
    // Ecke an der Wand Bad/Schlafen (w47, Fläche x = 14,675) und an der Außenwand; Kante bei y = 8,775 = Fläche von w45
    const c = moves(plan).find((x) => x.target === 'r24' && touchesX(x, 14.675) && touchesY(x, 8.775))!;
    expect(c).toBeDefined();
    expect(c.walls.length).toBe(2);
    // Beschriftung „in der Ecke neben Bad“
    expect(c.next).toBe('r21');
    // nach dem Nachrechnen Konfliktlage: das Doppelbett m56 passt im kleineren Schlafen nicht mehr (bleibt stehen, ragt in die neue Wand)
    const offered = moves(roomDragPlan(base, [], part, units, 'r20')).find((x) => JSON.stringify(x.rect) === JSON.stringify(c.rect))!;
    expect(offered.conflict?.[0]).toEqual({ id: 'm56', type: 'bett-doppel', why: 'noroom' });
    const rc = step([], plan, offered, 'g3:roommove');
    expect(rc.r.skipped).toBe(0);
    expect(rc.part.furniture.map((f) => f.id).sort()).toEqual(part.furniture.map((f) => f.id).sort());
    expect(checkPlanEdit(rc.r, rc.ops).some((i) => i.id === 'm56' || i.other === 'm56')).toBe(true);
    parity(rc.ops);
    const res = step([], plan, c, 'g1:roommove');
    expect(res.r.skipped).toBe(0);
    const fresh = res.part.rooms.find((x) => x.type === 'ABSTELL' && x.unitId === U)!;
    expect(Math.abs(fresh.areaM2 - area(part, 'r20')) / area(part, 'r20')).toBeLessThan(0.1);
    // neue Wand quer zum Schlafen in der Flucht von w45 (Achse y = 8,725)
    const flucht = res.part.walls.filter((w) => w.id.startsWith('tw') && Math.abs(w.a[1] - 8.725) < 1e-3 && Math.abs(w.b[1] - 8.725) < 1e-3);
    expect(flucht.length).toBe(1);
    expect(res.part.rooms.find((x) => x.id === 'r24')!.type).toBe('SCHLAFEN');
    expect(area(res.part, 'r24')).toBeGreaterThan(8);
    expect(rests(res.part)).toEqual([]);
    parity(res.ops);
  });
  it('alle angebotenen Lagen greifen: Fläche ±10 %, keine neuen Wandreste, alle Räume erreichbar (drei Stände)', () => {
    for (const pre of [[], SMALL, [{ op: 'wall.move', id: 'w48', delta: 0.5, line: true }]] as PlanOp[][]) {
      const { part, units } = run(pre);
      const plan = roomMoveCandidates(part, units, 'r20');
      const A0 = area(part, 'r20');
      expect(moves(plan).length).toBeGreaterThan(0);
      for (const c of moves(plan)) {
        const res = step(pre, plan, c, 'g9:roommove');
        const tag = JSON.stringify({ pre, target: c.target, rect: c.rect });
        expect(res.r.skipped, tag).toBe(0);
        const fresh = res.part.rooms.filter((x) => x.unitId === U && x.type === 'ABSTELL');
        expect(fresh.length, tag).toBe(1);
        expect(Math.abs(fresh[0]!.areaM2 - A0) / A0, tag).toBeLessThanOrEqual(0.1 + 0.01);
        expect(rests(res.part), tag).toEqual(rests(part));
        const reach = reachableRooms(res.part)!;
        for (const r of res.part.rooms.filter((x) => x.unitId === U)) expect(reach.has(r.id), `${tag} ${r.id}`).toBe(true);
      }
    }
  });
});

describe('ungültige Ziele werden nicht angeboten', () => {
  const { part, units } = run([]);
  it('nur Räume derselben Wohnung; kein Treppenhaus; Mindestmaße und keine verdeckten Türen', () => {
    const plan = roomMoveCandidates(part, units, 'r20');
    const own = new Set(part.rooms.filter((r) => r.unitId === U).map((r) => r.id));
    for (const c of plan.candidates) expect(own.has(c.target)).toBe(true);
    for (const c of moves(plan)) {
      expect(Math.min(c.a, c.b)).toBeGreaterThanOrEqual(0.6);
      // an der Diele liegen an beiden Enden Türen (Bad, Abstellraum/Wohnküche): dort keine Lage
      expect(c.target).not.toBe('r22');
    }
  });
  it('Diele mit der Wohnungstür: nicht versetzbar, nur mit Wohn- bzw. Verkehrsräumen tauschbar', () => {
    const plan = roomMoveCandidates(part, units, 'r22');
    expect(plan.reason).toBe('entrance');
    expect(moves(plan)).toEqual([]);
    expect(plan.candidates.map((c) => c.target)).toEqual([]);
  });
  it('Schlafen ↔ Abstellraum: nicht angeboten (Abstellraum ohne Fenster, zu klein)', () => {
    expect(roomMoveCandidates(part, units, 'r24').candidates.some((c) => c.kind === 'swap' && c.target === 'r20')).toBe(false);
  });
  // seit 22.11. (planSharedRooms.ts): der Flur r5 teilt sein Polygon mit der Diele r3 und ist im Modell Teil der Diele – sie trägt die
  // Wohnungstür und lässt sich nicht versetzen; der Abstellraum dort weiterhin
  it('Flur der Wohnung u1 gehört zur Diele (gemeinsames Polygon): nicht versetzbar; Abstellraum dort versetzbar', () => {
    expect(part.rooms.some((r) => r.id === 'r5')).toBe(false);
    expect(moves(roomDragPlan(base, [], part, units, 'r3'))).toEqual([]);
    expect(moves(roomDragPlan(base, [], part, units, 'r1')).length).toBeGreaterThan(0);
  });
  it('Treppenhaus und fremde Wohnung: keine Kandidaten', () => {
    const core = part.rooms.find((r) => !r.unitId)!;
    expect(roomMoveCandidates(part, units, core.id)).toMatchObject({ candidates: [], reason: 'nounit' });
  });
});

describe('Räume tauschen (Cotta)', () => {
  it('Abstellraum ↔ Bad: angeboten mit Hinweis (fern vom bisherigen Nassraum); Art, Name und Sanitärmöbel wechseln', () => {
    const { part, units } = run([]);
    const plan = roomMoveCandidates(part, units, 'r20');
    const c = plan.candidates.find((x) => x.kind === 'swap' && x.target === 'r21')!;
    expect(c).toBeDefined();
    expect(c.notes).toEqual(['shaft']);
    const res = step([], plan, c, 'g1:roomswap');
    expect(res.r.skipped).toBe(0);
    expect(res.part.rooms.find((x) => x.id === 'r20')!.type).toBe('BAD');
    expect(res.part.rooms.find((x) => x.id === 'r21')!.type).toBe('ABSTELL');
    const dto = res.r.variant.units.find((u) => u.index === 4)!;
    expect(dto.rooms.map((x) => x.label).sort()).toEqual([...base.units.find((u) => u.index === 4)!.rooms.map((x) => x.label)].sort());
    // Wände unverändert
    expect(res.part.walls.map((w) => [w.id, w.a, w.b])).toEqual(part.walls.map((w) => [w.id, w.a, w.b]));
    // Dusche, WC und Handwaschbecken stehen jetzt im neuen Bad (dieselben Möbel, verschoben), im Abstellraum keine mehr
    const types = (room: string) => res.part.furniture.filter((f) => f.roomId === room).map((f) => f.type).sort();
    expect(types('r20')).toEqual(['dusche', 'handwaschbecken', 'wc']);
    expect(types('r21')).toEqual([]);
    expect(res.part.furniture.map((f) => f.id).sort()).toEqual(part.furniture.map((f) => f.id).sort());
    expect(res.ops.some((o) => o.op === 'furniture.remove' || o.op === 'furniture.add')).toBe(false);
    parity(res.ops);
  });
  it('Diele ↔ Abstellraum nicht angeboten (Wohnungstür führte in den Abstellraum)', () => {
    const { part, units } = run([]);
    expect(roomMoveCandidates(part, units, 'r20').candidates.some((c) => c.kind === 'swap' && c.target === 'r22')).toBe(false);
  });
});

describe('Oberfläche: ein Rückgängig-Schritt, Änderungsliste', () => {
  const tr = (k: string, v?: Record<string, string | number>) => k.replace(/\{(\w+)\}/g, (m, x) => (v && x in v ? String(v[x]) : m));
  it('Versetzen und Tauschen je als eine Gruppe; Rückgängig nimmt alles zurück', async () => {
    const { planEditor, groupKind } = await import('./planEditor.svelte');
    const { describeChanges, renderOpText } = await import('./planOpLabels');
    await planEditor.connect('prm', 's', null);
    planEditor.begin('bR', 0, base);
    const { part, units } = run([]);
    const plan = roomMoveCandidates(part, units, 'r20');
    const mv = moves(plan).find((x) => x.target === 'r24')!;
    expect(planEditor.pushGroup('bR', 0, roomDragOps(base, [], part, units, plan, mv, ids('u')), 'roommove')).toBe(true);
    const ops = planEditor.entry('bR', 0)!.ops;
    expect(new Set(ops.map((o) => o.group))).toEqual(new Set(['g1:roommove']));
    expect(groupKind(ops[0]!.group)).toBe('roommove');
    expect(describeChanges(base, ops).length).toBe(1);
    expect(renderOpText(describeChanges(base, ops)[0]!.text, tr)).toBe('Moved a room (Abstellraum)');
    // danach tauschen (neuer Stand)
    const s1 = run(ops);
    const plan2 = roomMoveCandidates(s1.part, s1.units, 'r21');
    const sw = plan2.candidates.find((x) => x.kind === 'swap' && s1.part.rooms.find((r) => r.id === x.target)?.type === 'ABSTELL')!;
    expect(sw).toBeDefined();
    expect(planEditor.pushGroup('bR', 0, roomDragOps(base, ops, s1.part, s1.units, plan2, sw, ids('v')), 'roomswap')).toBe(true);
    const ops2 = planEditor.entry('bR', 0)!.ops;
    expect(describeChanges(base, ops2).length).toBe(2);
    expect(renderOpText(describeChanges(base, ops2)[1]!.text, tr)).toBe('Swapped Bad and Abstellraum');
    parity(ops2);
    planEditor.undo('bR', 0);
    expect(planEditor.entry('bR', 0)!.ops).toEqual(ops);
    planEditor.undo('bR', 0);
    expect(planEditor.entry('bR', 0)!.ops).toEqual([]);
  });
});

describe('Einrichtung: nichts entfällt, Gruppen bleiben vollständig', () => {
  const pose = (f: FpModel['furniture'][number]) => JSON.stringify([f.refWallId, f.t, f.offset, f.rotation]);
  for (const name of ['planModel-cotta', 'planModel-zeile-neustadt'] as const) {
    it(`${name}: jeder Kandidat jedes Raums – Möbelzahl gleich, Gruppen vollständig in einem Raum, Nicht-Mitgenommenes an alter Stelle`, () => {
      const v = fixture(name);
      const r0 = applyPlanOps(v, []);
      let checked = 0, movedGroups = 0;
      for (const part of r0.parts!) for (const room of part.rooms.filter((x) => x.unitId)) {
        const plan = roomDragPlan(v, [], part, r0.variant.units, room.id);
        for (const c of plan.candidates) {
          const st = roomDragStep(v, [], part, r0.variant.units, plan, c, ids('z'));
          const ops = st.ops.map((o) => ({ ...o, group: `g1:${c.kind === 'swap' ? 'roomswap' : 'roommove'}` }));
          const res = applyPlanOps(v, ops);
          const tag = `${name} ${room.id} → ${c.target} (${c.kind})`;
          expect(res.skipped, tag).toBe(0);
          // gelockerter Tausch („zu klein“, 11.12.2026): was auch kleiner keinen Platz findet, entfällt (st.removed) – sonst nie
          if (c.kind === 'swap' && c.notes.includes('small')) continue;
          expect(ops.some((o) => o.op === 'furniture.remove' || o.op === 'furniture.add'), tag).toBe(false);
          const p1 = res.parts!.find((p) => p.walls[0]?.id === part.walls[0]?.id)!;
          expect(p1.furniture.map((f) => f.id).sort(), tag).toEqual(part.furniture.map((f) => f.id).sort());
          // mitgenommen: verschoben bzw. angepasst (kürzer/kleiner, furniture.swap – Raumtausch, Nutzer 11.12.2026)
          const movedIds = new Set(ops.filter((o) => o.op === 'furniture.move' || o.op === 'furniture.swap').map((o) => o.id));
          // Gruppen: verschobene Gruppen stehen vollständig in einem Raum, wenn es vorher so war
          for (const f of p1.furniture) {
            if (f.group === undefined || f.group === f.id) continue;
            const m1 = p1.furniture.find((x) => x.id === f.group), m0 = part.furniture.find((x) => x.id === f.group), f0 = part.furniture.find((x) => x.id === f.id)!;
            expect(m1, tag).toBeDefined();
            // (eine Gruppe, die stehen blieb, kann vom neuen Raum geteilt sein – sie zählt dann zu `left`)
            const allMoved = [f.group, ...part.furniture.filter((x) => x.group === f.group).map((x) => x.id)].every((id) => movedIds.has(id!));
            if (m0 && m0.roomId === f0.roomId && allMoved) expect(f.roomId, `${tag} ${f.id}`).toBe(m1!.roomId);
          }
          // beim Tausch: wer nicht verschoben wurde, steht wie vorher, und das sind genau die gemeldeten
          if (c.kind === 'swap') {
            const src = new Set([room.id, c.target]);
            const affected = part.furniture.filter((f) => src.has(f.roomId) || (f.group && part.furniture.find((x) => x.id === f.group && src.has(x.roomId))));
            const stayed = affected.filter((f) => !movedIds.has(f.id));
            expect(stayed.length, tag).toBe(st.left);
            // (Tausch mit Größe: die Wand rückt – Stehengebliebenes an ihr wandert mit)
            if (!c.push) for (const f of stayed) expect(pose(p1.furniture.find((x) => x.id === f.id)!), `${tag} ${f.id}`).toBe(pose(f));
          }
          movedGroups += movedIds.size ? 1 : 0;
          checked++;
        }
      }
      expect(checked).toBeGreaterThan(5);
      expect(movedGroups).toBeGreaterThan(0);
      parity([]);
    }, 240_000);
  }
});

describe('Lagen über Möbeln des Ziels (Browserbefund 20.11., Zeile Neustadt Wohnung 2: HWR über der Küchenzeile)', () => {
  const v = fixture('planModel-zeile-neustadt');
  const r0 = applyPlanOps(v, []);
  const part = r0.parts![0]!, units = r0.variant.units;
  it('HWR r7: die Lage über der Küchenzeile m15 (festes Objekt an Leitungen) – auch nicht als Konfliktlage angeboten', () => {
    const raw = moves(roomMoveCandidates(part, units, 'r7'));
    const k = part.furniture.find((f) => f.id === 'm15')!;
    const over = raw.filter((c) => { const r = furnitureRect(part, k)!; return rectsOverlap(r, c.rect, -0.1); });
    expect(over.length).toBeGreaterThan(0);
    const plan = roomDragPlan(v, [], part, units, 'r7');
    for (const c of over) expect(moves(plan).some((x) => JSON.stringify(x.rect) === JSON.stringify(c.rect))).toBe(false);
    expect(plan.reason).toBe('nospot');
  });
  for (const name of ['planModel-cotta', 'planModel-zeile-neustadt'] as const) {
    it(`${name}: freie Lagen ohne neue Möbelfehler; Konfliktlagen nennen ihre Möbel, nie feste Objekte in der neuen Wand; Möbelzahl gleich`, () => {
      const b = fixture(name);
      const r = applyPlanOps(b, []);
      let offered = 0, conflicts = 0;
      for (const p of r.parts!) for (const room of p.rooms.filter((x) => x.unitId)) {
        const plan = roomDragPlan(b, [], p, r.variant.units, room.id);
        const before = furnitureErrors(p, r.variant.units, room.unitId);
        for (const c of moves(plan)) {
          const st = roomDragStep(b, [], p, r.variant.units, plan, c, ids('q'));
          const res = applyPlanOps(b, st.ops.map((o) => ({ ...o, group: 'g1:roommove' })));
          const p1 = res.parts!.find((x) => x.walls[0]?.id === p.walls[0]?.id)!;
          const tag = `${name} ${room.id} → ${c.target} ${JSON.stringify(c.rect)}`;
          expect(res.skipped, tag).toBe(0);
          expect(p1.furniture.map((f) => f.id).sort(), tag).toEqual(p.furniture.map((f) => f.id).sort());
          const fresh = [...furnitureErrors(p1, res.variant.units, room.unitId)].filter((k) => !before.has(k));
          if (!c.conflict?.length) {
            expect(st.stranded ?? [], tag).toEqual([]);
            expect(fresh, tag).toEqual([]);
          } else {
            const fixed = new Set(['kuechenzeile', 'kochinsel', 'wc', 'waschtisch', 'handwaschbecken', 'dusche', 'badewanne']);
            for (const x of c.conflict) expect(fixed.has(x.type) && (x.why === 'wall' || x.why === 'noroom'), `${tag} ${x.id}`).toBe(false);
            conflicts++;
          }
          offered++;
        }
      }
      expect(offered).toBeGreaterThan(0);
      if (name === 'planModel-cotta') expect(conflicts).toBeGreaterThan(0);
    }, 240_000);
  }
});
