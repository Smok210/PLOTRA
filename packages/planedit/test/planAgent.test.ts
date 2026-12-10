/**
 * Assistent bearbeitet Grundrisse (Dok. 113, K5): Testsatz aus Anfragen in Nutzersprache, wie das Modell sie in Befehle übersetzt, auf
 * echten Plänen (Neustadt-Zeile, Cotta-Spänner, Gebäudefuge). Geprüft wird, was der Nutzer erwartet: Flächen, Nutzungen, Wohnungs-
 * größen, Begründungen bei Unmöglichem – und dass das Ergebnis im Editor genauso entsteht (Operationen greifen beim Nachrechnen).
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  agentBase, agentPlanRun, applyPlanOps, describePlan, isAiGroup, parseCompass, planActions, planRefMarks, planStateOf, resolveRoom, resolveWall, roomNumber, summarizeChange,
  type AgentPlanState, type FpVariant, type PlanActionWithScope,
} from '../src/index.js';

const FIX = (n: string) => agentBase(JSON.parse(readFileSync(new URL(`../../../apps/web/src/lib/workspace/__fixtures__/${n}.json`, import.meta.url), 'utf8')) as FpVariant);
const NEUSTADT = FIX('planModel-zeile-neustadt');
const COTTA = FIX('planModel-cotta');
const FUGE = FIX('planModel-g3-block3-gebaeudefuge');

function run(base: FpVariant, actions: PlanActionWithScope[], rotationDeg = 0) {
  const before = planStateOf(base, [])!;
  const r = planActions({ base, prior: [], rotationDeg }, actions);
  const after = planStateOf(base, r.ops)!;
  return { r, before, after, sum: summarizeChange(before, after), d: describePlan(after, { rotationDeg }) };
}
/** Raumzeile der Beschreibung: Name, Art, Fläche */
function room(s: AgentPlanState, id: string): { label: string; type: string; area: number } | null {
  for (const u of describePlan(s, { rotationDeg: 0 }).units) for (const line of u.rooms) {
    const m = /^(\S+) (.+?) \[(\w+)\] ([\d.]+) m²/.exec(line);
    if (m && m[1] === id) return { label: m[2]!, type: m[3]!, area: Number(m[4]) };
  }
  return null;
}
const unitArea = (s: AgentPlanState, ref: string) => describePlan(s, { rotationDeg: 0 }).units.find((u) => u.ref === ref)?.livingAreaM2 ?? NaN;

describe('Bezüge und Himmelsrichtungen', () => {
  it('Räume über Kennung, Wohnung + Name, Art und Nummer', () => {
    const s = planStateOf(COTTA, [])!;
    expect(resolveRoom(s, 'r12').id).toBe('r12');
    expect(resolveRoom(s, 'W2.Wohnküche').id).toBe('r12');
    expect(resolveRoom(s, 'W1 Zimmer').id).toBe('r8');
    expect(resolveRoom(s, 'W3.Schlafzimmer').id).toBe('r18'); // Art statt Name
    expect(resolveRoom(s, 'W1.bathroom').id).toBe('r2'); // englisch
    expect(() => resolveRoom(s, 'W9.Bad')).toThrow(/W9 not found/);
  });
  it('Wände über Kennung oder die beiden Räume', () => {
    const s = planStateOf(NEUSTADT, [])!;
    expect(resolveWall(s, 'w28').wall.id).toBe('w28');
    expect(resolveWall(s, 'r1|r4').wall.id).toBe('w28');
    expect(resolveWall(s, 'W1.Bad | W1.Diele').wall.id).toBe('w30');
    // Beschreibungen statt Kennungen (Nutzer 10.12.2026: Wände nicht beschriftet, die KI erkennt sie aus der Beschreibung)
    const bad = resolveRoom(s, 'W1.Bad');
    const no = roomNumber(s.variant, bad.part, bad.id)!;
    expect(no).toMatch(/^1\.\d+$/);
    expect(resolveRoom(s, `R ${no}`).id).toBe(bad.id);
    expect(resolveRoom(s, `R${no}`).id).toBe(bad.id);
    expect(resolveWall(s, `R ${no}|W1.Diele`).wall.id).toBe('w30');
    expect(resolveWall(s, 'W2.Wohnen|outside').wall.kind).toBe('aussen');
    let found = 0;
    for (const [dir, de] of [['N', 'Nord'], ['S', 'Süd'], ['E', 'Ost'], ['W', 'West']] as const) {
      let w;
      try { w = resolveWall(s, `W2.Wohnen ${dir}`).wall; } catch { continue; }
      found++;
      expect(resolveWall(s, `${de}wand W2.Wohnen`).wall.id).toBe(w.id);
      expect(resolveWall(s, `${dir} wall of W2.Wohnen`).wall.id).toBe(w.id);
    }
    expect(found).toBeGreaterThanOrEqual(2);
    expect(() => resolveWall(s, 'die schöne Wand')).toThrow(/Describe it/);
  });
  it('Himmelsrichtungen deutsch und englisch', () => {
    expect(parseCompass('Nordost')).toBe('NE');
    expect(parseCompass('nach Süden')).toBe('S');
    expect(parseCompass('west')).toBe('W');
    expect(parseCompass('SW')).toBe('SW');
  });
  it('Beschreibung nennt Fassaden, Nachbarn, Spielräume; Kurznamen für das Plan-Blatt', () => {
    const s = planStateOf(NEUSTADT, [])!;
    const d = describePlan(s, { rotationDeg: 30 });
    const r4 = d.units[0]!.rooms.find((x) => x.startsWith('r4 '))!;
    expect(r4).toMatch(/facade [NESW]/);
    expect(r4).toMatch(/next to .*r1/);
    const marks = planRefMarks(s.parts);
    expect(marks.filter((m) => m.kind === 'unit').map((m) => m.text).sort()).toEqual(['W1', 'W2', 'W3', 'W4', 'W5', 'W6']);
    expect(marks.some((m) => m.kind === 'wall' && m.id === 'w28')).toBe(true);
  });
});

describe('Anfragen in Nutzersprache', () => {
  // „Tausch in W3 Bad und Abstellraum“
  it('01 Räume tauschen', () => {
    const { r, after } = run(NEUSTADT, [{ do: 'swap_rooms', a: 'W3.Abstellraum', b: 'W3.Bad' }]);
    expect(r.outcomes[0]!.ok).toBe(true);
    expect(room(after, 'r9')!.type).toBe('BAD');
    expect(room(after, 'r10')!.type).toBe('ABSTELL');
  });
  // „Mach das Bad in W1 zum Abstellraum und den HWR zum Bad“ – zu klein → Begründung
  it('02 Tausch abgelehnt, wenn ein Raum zu klein ist (mit force möglich)', () => {
    const { r } = run(COTTA, [{ do: 'swap_rooms', a: 'W1.Abstellraum', b: 'W1.Bad' }]);
    expect(r.outcomes[0]!.ok).toBe(false);
    expect(r.outcomes[0]!.note).toMatch(/too small|minimum/i);
    const f = run(COTTA, [{ do: 'swap_rooms', a: 'W1.Abstellraum', b: 'W1.Bad', force: true }]);
    expect(f.r.outcomes[0]!.ok).toBe(true);
  });
  // „Bad in W1 auf 6 m² vergrößern“
  it('03 Raum auf Zielfläche', () => {
    const { r, after } = run(NEUSTADT, [{ do: 'resize_room', room: 'W1.Bad', area: 6 }]);
    expect(r.outcomes[0]!.ok).toBe(true);
    expect(room(after, 'r1')!.area).toBeCloseTo(6, 0);
  });
  // „Schlafzimmer in W3 (Cotta) um 2 m² größer“
  it('04 Raum um eine Fläche vergrößern', () => {
    const { r, before, after } = run(COTTA, [{ do: 'resize_room', room: 'W3.Schlafen', by: 2 }]);
    expect(r.outcomes[0]!.ok).toBe(true);
    expect(room(after, 'r18')!.area - room(before, 'r18')!.area).toBeGreaterThan(1.5);
  });
  // „Wohnküche in W2 1 m² kleiner“
  it('05 Raum verkleinern', () => {
    const { r, before, after } = run(COTTA, [{ do: 'resize_room', room: 'W2.Wohnküche', by: -1 }]);
    expect(r.outcomes[0]!.ok).toBe(true);
    expect(room(after, 'r12')!.area).toBeLessThan(room(before, 'r12')!.area - 0.5);
  });
  // „Die Wand zwischen Bad und Wohnen in W1 30 cm Richtung Wohnen“
  it('06 Wand zu einem Raum hin verschieben', () => {
    const { r, before, after } = run(NEUSTADT, [{ do: 'move_wall', wall: 'r1|r4', distance: 0.3, towards: 'r4' }]);
    expect(r.outcomes[0]!.ok).toBe(true);
    expect(room(after, 'r1')!.area).toBeGreaterThan(room(before, 'r1')!.area);
    expect(room(after, 'r4')!.area).toBeLessThan(room(before, 'r4')!.area);
  });
  // „w28 50 cm nach Nordwesten“
  it('07 Wand in Himmelsrichtung', () => {
    const { r } = run(NEUSTADT, [{ do: 'move_wall', wall: 'w28', distance: 0.5, towards: 'NW' }]);
    expect(r.outcomes[0]!.ok).toBe(true);
    expect(r.ops[0]).toMatchObject({ op: 'wall.move', id: 'w28' });
  });
  // „Wohnungstrennwand zwischen W1 und W2 einen Meter verschieben – W1 soll größer werden“
  it('08 Wohnungstrennwand: Wohnungsgrößen ändern sich', () => {
    const { r, before, after, sum } = run(NEUSTADT, [{ do: 'move_wall', wall: 'w21', distance: 1, towards: 'r5' }]);
    expect(r.outcomes[0]!.ok).toBe(true);
    expect(unitArea(after, 'W1')).toBeGreaterThan(unitArea(before, 'W1') + 2);
    expect(unitArea(after, 'W2')).toBeLessThan(unitArea(before, 'W2') - 2);
    expect(sum.units.map((u) => u.ref).sort()).toEqual(['W1', 'W2']);
  });
  // „Wand 3 m verschieben“ – weiter als möglich: bis zur Grenze, und das wird gesagt
  it('09 Wand über den Spielraum hinaus: bis zur Grenze, mit Hinweis', () => {
    const { r } = run(NEUSTADT, [{ do: 'move_wall', wall: 'w30', distance: 3, towards: 'SW' }]);
    expect(r.outcomes[0]!.ok).toBe(true);
    expect(r.outcomes[0]!.note).toMatch(/only that much is possible \(asked 3\.00 m\)/);
  });
  // „Diele und HWR in W1 zusammenlegen“
  it('10 Räume zusammenlegen', () => {
    const { r, after } = run(FUGE, [{ do: 'merge_rooms', rooms: ['W1.Diele', 'W1.HWR'] }]);
    expect(r.outcomes[0]!.ok).toBe(true);
    expect(room(after, 'r3')).toBeNull();
    expect(room(after, 'r2')!.area).toBeGreaterThan(18);
  });
  // „Küche und Wohnen in W1 (Cotta) zu einer Wohnküche“
  it('11 Zusammenlegen mit neuer Nutzung', () => {
    const { r, after } = run(COTTA, [{ do: 'merge_rooms', rooms: ['W3.Küche', 'W3.Wohnen'], type: 'WOHNKUECHE', label: 'Wohnküche' }]);
    expect(r.outcomes[0]!.ok).toBe(true);
    const merged = describePlan(after, { rotationDeg: 0 }).units.find((u) => u.ref === 'W3')!.rooms.filter((x) => /\[WOHNKUECHE\]/.test(x));
    expect(merged).toHaveLength(1);
  });
  // „Bad und HWR in W2 zusammenlegen“ – ohne gemeinsame Wand
  it('12 Zusammenlegen ohne gemeinsame Wand: Begründung', () => {
    const { r } = run(NEUSTADT, [{ do: 'merge_rooms', rooms: ['W2.Bad', 'W2.HWR'] }]);
    expect(r.outcomes[0]!.ok).toBe(false);
    expect(r.outcomes[0]!.note).toMatch(/share no removable wall/);
  });
  // „HWR in W6 weg, Fläche zum Wohnen“
  it('13 Raum entfernen, Fläche an einen Nachbarn', () => {
    const { r, after } = run(NEUSTADT, [{ do: 'remove_room', room: 'W6.HWR', into: 'W6.Wohnen' }]);
    expect(r.outcomes[0]!.ok).toBe(true);
    expect(room(after, 'r23')).toBeNull();
    expect(room(after, 'r24')!.area).toBeGreaterThan(32);
  });
  // „Abstellraum in W1 (Cotta) entfernen“ – ohne Ziel: nicht ins Bad
  it('14 Raum entfernen ohne Ziel: nicht ins Bad', () => {
    const { r, after } = run(COTTA, [{ do: 'remove_room', room: 'W1.Abstellraum' }]);
    expect(r.outcomes[0]!.ok).toBe(true);
    expect(room(after, 'r2')!.area).toBeCloseTo(4.01, 1);
  });
  // „Aus dem Wohnen in W4 (Neustadt) ein Schlafzimmer mit 12 m² abtrennen“
  it('15 Raum teilen mit Zielfläche und Nutzung', () => {
    const { r, after } = run(NEUSTADT, [{ do: 'split_room', room: 'W4.Wohnen', type: 'SCHLAFEN', label: 'Schlafen', newArea: 12 }]);
    expect(r.outcomes[0]!.ok).toBe(true);
    const w4 = describePlan(after, { rotationDeg: 0 }).units.find((u) => u.ref === 'W4')!;
    const sl = w4.rooms.find((x) => /\[SCHLAFEN\]/.test(x))!;
    expect(Number(/([\d.]+) m²/.exec(sl)![1])).toBeGreaterThan(10);
    expect(w4.type).toBe('2Zi');
  });
  // „Wohnküche in W2 (Cotta) halbieren“
  it('16 Raum halbieren', () => {
    const { r, after } = run(COTTA, [{ do: 'split_room', room: 'W2.Wohnküche', share: 0.5, type: 'ZIMMER', label: 'Zimmer' }]);
    expect(r.outcomes[0]!.ok).toBe(true);
    expect(room(after, 'r12')!.area).toBeLessThan(18);
  });
  // „Zimmer in W1 (Cotta) heißt jetzt Arbeiten“
  it('17 Raum umbenennen', () => {
    const { r, after } = run(COTTA, [{ do: 'set_room', room: 'W1.Zimmer', label: 'Arbeiten' }]);
    expect(r.outcomes[0]!.ok).toBe(true);
    expect(room(after, 'r8')!.label).toBe('Arbeiten');
  });
  // „HWR in W1 (Fuge) als Abstellraum nutzen“ – deutsch, Art
  it('18 Nutzung ändern mit deutschem Wort', () => {
    const { r, after } = run(FUGE, [{ do: 'set_room', room: 'W2.Abstellraum', type: 'Hauswirtschaftsraum' }]);
    expect(r.outcomes[0]!.ok).toBe(true);
    expect(room(after, 'r7')!.type).toBe('HWR');
  });
  // „In allen Wohnungen das Bad Duschbad nennen“
  it('19 forUnits all', () => {
    const { r, after } = run(NEUSTADT, [{ do: 'set_room', room: 'Bad', label: 'Duschbad', forUnits: 'all' }]);
    expect(r.outcomes).toHaveLength(6);
    expect(r.outcomes.every((o) => o.ok)).toBe(true);
    expect(room(after, 'r21')!.label).toBe('Duschbad');
  });
  // „In W1 und W3 die Tür zum Bad …“ – Liste
  it('20 forUnits Liste', () => {
    const { r } = run(COTTA, [{ do: 'set_room', room: 'Bad', label: 'Duschbad', forUnits: ['W1', 'W3'] }]);
    expect(r.outcomes.map((o) => o.action)).toEqual(['set_room (W1)', 'set_room (W3)']);
  });
  // „In allen 2-Zimmer-Wohnungen …“
  it('21 forUnits nach Wohnungstyp', () => {
    const { r } = run(COTTA, [{ do: 'set_room', room: 'Schlafen', label: 'Eltern', forUnits: '2Zi' }]);
    expect(r.outcomes.map((o) => o.action)).toEqual(['set_room (W2)', 'set_room (W4)']);
  });
  // „wie W2“
  it('22 forUnits like', () => {
    const { r } = run(COTTA, [{ do: 'set_room', room: 'Bad', label: 'Duschbad', forUnits: 'like:W2' }]);
    expect(r.outcomes.map((o) => o.action)).toContain('set_room (W4)');
    expect(r.outcomes.map((o) => o.action)).not.toContain('set_room (W1)');
  });
  // „Tür zwischen Diele und HWR in W1“
  it('23 Tür einsetzen', () => {
    const { r } = run(NEUSTADT, [{ do: 'add_door', between: ['W1.Diele', 'W1.HWR'] }]);
    expect(r.outcomes[0]!.ok).toBe(true);
    expect(r.ops.some((o) => o.op === 'door.add')).toBe(true);
  });
  // „Fenster ins Schlafzimmer W3 (Cotta)“
  it('24 Fenster einsetzen', () => {
    const { r } = run(COTTA, [{ do: 'add_window', room: 'W3.Schlafen' }]);
    expect(r.outcomes[0]!.ok || /no room|no space|outer wall/i.test(r.outcomes[0]!.note)).toBe(true);
  });
  // „HWR in W5 woanders hin“ – Optionen
  it('25 Raum versetzen: Optionen, dann Wahl', () => {
    const first = run(NEUSTADT, [{ do: 'move_room', room: 'W5.HWR' }]);
    const o = first.r.outcomes[0]!;
    if (o.options && o.options.length > 1) {
      expect(o.ok).toBe(false);
      const pick = run(NEUSTADT, [{ do: 'move_room', room: 'W5.HWR', option: 0 }]);
      expect(pick.r.outcomes[0]!.ok).toBe(true);
    } else expect(o.ok || /no spot|cannot/i.test(o.note)).toBe(true);
  });
  // Editor-Operation direkt: „Tür d2 andersherum anschlagen“
  it('26 freie Editor-Operation', () => {
    const { r } = run(NEUSTADT, [{ do: 'op', op: { op: 'door.flip', id: 'd2', hinge: 'b' } }]);
    expect(r.outcomes[0]!.ok).toBe(true);
    expect(r.ops[0]).toMatchObject({ op: 'door.flip', id: 'd2' });
  });
  // mehrere Schritte nacheinander, jeder auf dem Ergebnis des vorigen
  it('27 Folge: tauschen, dann vergrößern, dann umbenennen', () => {
    const { r, after } = run(NEUSTADT, [
      { do: 'swap_rooms', a: 'W3.Abstellraum', b: 'W3.Bad' },
      { do: 'resize_room', room: 'W3.Bad', by: 1 },
      { do: 'set_room', room: 'W3.Bad', label: 'Duschbad' },
    ]);
    expect(r.outcomes.map((o) => o.ok)).toEqual([true, true, true]);
    expect(room(after, 'r9')!.label).toBe('Duschbad');
  });
  // unbekannte Bezüge stoppen nur den einen Befehl
  it('28 Fehler in einem Befehl: die anderen laufen', () => {
    const { r } = run(NEUSTADT, [{ do: 'set_room', room: 'W9.Bad', type: 'WC' }, { do: 'set_room', room: 'W1.Bad', label: 'Duschbad' }]);
    expect(r.outcomes.map((o) => o.ok)).toEqual([false, true]);
  });
  // Kernwand: Treppenhaus verschieben
  it('29 Kernwand verschiebt den Kern', () => {
    const { r } = run(COTTA, [{ do: 'move_wall', wall: 'w9', distance: 0.3, towards: 'NW' }]);
    expect(r.outcomes[0]!.ok).toBe(true);
  });
  // Gebäudefuge: Wohnungstrennwand an der Fuge
  it('30 Gebäudefuge: Trennwand zwischen W3 und W4', () => {
    const { r, before, after } = run(FUGE, [{ do: 'move_wall', wall: 'w11', distance: 0.5, towards: 'r19' }]);
    expect(r.outcomes[0]!.ok).toBe(true);
    expect(unitArea(after, 'W4')).toBeGreaterThan(unitArea(before, 'W4'));
  });
});

describe('Nachrechnen wie im Editor', () => {
  it('jeder Befehl eine KI-Gruppe; alle Operationen greifen beim Nachrechnen', () => {
    const { r } = run(NEUSTADT, [
      { do: 'swap_rooms', a: 'W3.Abstellraum', b: 'W3.Bad' },
      { do: 'resize_room', room: 'W1.Bad', area: 6 },
      { do: 'split_room', room: 'W4.Wohnen', type: 'SCHLAFEN', newArea: 12 },
      { do: 'merge_rooms', rooms: ['W6.HWR', 'W6.Diele'] },
    ]);
    expect(r.ops.every((o) => isAiGroup(o.group))).toBe(true);
    expect(new Set(r.ops.map((o) => o.group)).size).toBe(r.outcomes.filter((o) => o.ok).length);
    expect(applyPlanOps(NEUSTADT, r.ops).skipped).toBe(0);
  });
  it('agentPlanRun: Folgeaufruf hängt an bestehende Operationen an', () => {
    const one = agentPlanRun({ base: NEUSTADT, ops: [], actions: [{ do: 'set_room', room: 'r1', label: 'Duschbad' }], describe: true });
    expect(one.ok).toBe(true);
    const two = agentPlanRun({ base: NEUSTADT, ops: one.newOps, actions: [{ do: 'set_room', room: 'r5', label: 'Duschbad' }], render: true });
    expect(two.newOps[0]!.group).toBe('g2:ai');
    expect(two.render?.before?.parts.length).toBeGreaterThan(0);
    expect(two.summary?.lines.some((l) => /r5/.test(l))).toBe(true);
  });
});
