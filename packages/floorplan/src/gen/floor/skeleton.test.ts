import { describe, expect, it } from 'vitest';
import { makeGenInput, makeProfileView } from '../../../test/fixtures/builders';
import type { GoldenId, StateId } from '@/model';
import { resolveBudget } from '@/core';
import { applyD4Rect, containsRect, intersects, polygonBBox } from '@/geom';
import { FLOOR_PRODUCTIONS } from './floorGrammar';
import { analysePlate } from './plate';
import { precheck } from './precheck';
import { enumerateSkeletons } from './skeleton';

function skeletonsOf(id: GoldenId, state: StateId = 'SN') {
  // Aufzugsregel aus (Büro: Aufzug ab 4 Geschossen): die Tests prüfen die Skelette ohne Aufzug (Schlüssel …|stair2|…)
  const base = makeGenInput(id, state);
  const input = { ...base, options: { ...base.options, liftFromStoreys: null } };
  const P = makeProfileView(state);
  const plate = analysePlate(input, P);
  const pre = precheck(plate, input, P);
  return { plate, pre, ...enumerateSkeletons(plate, pre, P, input, resolveBudget('normal')) };
}

describe('FLOOR_PRODUCTIONS', () => {
  it('every production carries refs and a German reason', () => {
    expect(new Set(FLOOR_PRODUCTIONS.map((p) => p.id)).size).toBe(FLOOR_PRODUCTIONS.length);
    for (const p of FLOOR_PRODUCTIONS) {
      expect(p.refs.length).toBeGreaterThan(0);
      expect(p.why_de.length).toBeGreaterThan(10);
    }
  });
});

describe('enumerateSkeletons', () => {
  it('G1: Zweispänner and Dreispänner, core at the (noisy) north facade, sorted and within budget', () => {
    const { skeletons, plate } = skeletonsOf('G1-Z2-25x13');
    expect(skeletons.length).toBeGreaterThan(0);
    expect(skeletons.length).toBeLessThanOrEqual(12);
    const keys = skeletons.map((s) => s.key);
    expect(keys).toContain('Zweispaenner|facadeNorth|stair2|splitBoth');
    expect(keys).toContain('Dreispaenner|facadeNorth|stair2|middleUnit');
    expect(keys.some((k) => k.startsWith('Zweispaenner|facadeNorth,facadeNorth'))).toBe(true); // Doppel-Z2
    for (let i = 1; i < skeletons.length; i++) {
      const a = skeletons[i - 1]!;
      const b = skeletons[i]!;
      expect(a.upperBound > b.upperBound || (a.upperBound === b.upperBound && a.key < b.key)).toBe(true);
    }
    const z2 = skeletons.find((s) => s.key === 'Zweispaenner|facadeNorth|stair2|splitBoth')!;
    const core = z2.cores[0]!;
    expect(core.position).toBe('facadeNorth');
    expect(core.rect.y1).toBe(plate.arms[0]!.rect.y1);
    expect(core.rect.x1 - core.rect.x0).toBe(2750);
    expect(applyD4Rect(core.transform, { x0: 0, y0: 0, x1: core.baustein.w, y1: core.baustein.d })).toEqual(core.rect);
    expect(applyD4Rect(core.transform, core.baustein.landing)).toEqual(core.landing);
    expect(core.landing.y0).toBe(core.rect.y0); // landing on the interior side
    expect(z2.circulation).toEqual([{ id: 'circ:landing:0', kind: 'LANDING', rect: core.landing, coreId: core.id }]);
    expect(z2.floorGraphTemplate.coreDegrees[core.id]).toBe(2);
    expect(z2.typologyByArm).toEqual({ 'arm:0': 'Zweispaenner' });
    expect(z2.trace.map((t) => t.code)).toEqual(expect.arrayContaining(['TYPOLOGY_BY_DEPTH', 'CORE_POSITION', 'BEHIND_CORE']));
    // Z3 with the middle unit facing north is rejected (D-04): no Dreispänner with the core on the south side
    expect(keys.some((k) => k.startsWith('Dreispaenner|facadeOther@S'))).toBe(false);
  });

  it('G3: the 1-core Laubengang is kept in SN and BY (15 m only towards a Sicherheitstreppenraum, RFC 008)', () => {
    const sn = skeletonsOf('G3-LG-40x11', 'SN');
    const by = skeletonsOf('G3-LG-40x11', 'BY');
    const oneCore = (k: string) => k === 'Laubengang|facadeNorth|stairLaubengang|splitBoth' || k === 'Laubengang|facadeNorth|stairLaubengang|toLeft';
    expect(sn.skeletons.some((s) => oneCore(s.key))).toBe(true);
    expect(by.skeletons.some((s) => oneCore(s.key))).toBe(true);
    expect(sn.rejections.some((r) => r.ruleId === 'LBO-LAUBENGANG-STICH')).toBe(false);
    for (const s of [...sn.skeletons, ...by.skeletons]) {
      expect(s.typologyByArm['arm:0']).toBe('Laubengang');
      expect(s.circulation.some((c) => c.kind === 'GALLERY')).toBe(true);
    }
    expect(sn.skeletons.some((s) => s.cores.length === 2)).toBe(true);
  });

  it('G4: L-shape ⇒ joint merged into one arm or an Eckkern in the joint, both arms served by cores', () => {
    const { skeletons, plate } = skeletonsOf('G4-L-30x32.5');
    expect(skeletons.length).toBeGreaterThan(0);
    // RFC 018 §4 Schritt 2: Eckkern skeletons keep the joint free and put a core without arm into it
    expect(skeletons.some((s) => s.key.startsWith('corner:'))).toBe(true);
    for (const s of skeletons) {
      const arms = Object.keys(s.typologyByArm);
      const corner = s.key.startsWith('corner:');
      expect(arms).toHaveLength(2);
      expect(arms.filter((a) => a.includes('+joint:0'))).toHaveLength(corner ? 0 : 1);
      if (corner) {
        const ek = s.cores.filter((c) => c.armId === null);
        expect(ek).toHaveLength(1);
        expect(containsRect(plate.joints[0]!.rect, ek[0]!.rect)).toBe(true);
        expect(s.trace.some((t) => t.code === 'CORNER_CORE')).toBe(true);
      }
      // a Laubengang fed by the Eckkern (Nutzerskizze 03.11.2026) has no core of its own, its gallery belongs to the corner core
      for (const a of arms) {
        if (corner && s.key.includes(`${a}:Laubengang|ab Eckkern`)) expect(s.circulation.some((c) => c.kind === 'GALLERY' && s.cores.some((k) => k.id === c.coreId && k.armId === null))).toBe(true);
        else expect(s.cores.some((c) => c.armId === a)).toBe(true);
      }
      // cores inside the inner face (an open Außentreppe stands beyond the gable, RFC 018 §4.6), no overlap
      const bb = polygonBBox(plate.innerLocal);
      for (const c of s.cores) expect(containsRect(bb, c.rect) || c.baustein.kind === 'stairOutside').toBe(true);
      for (let i = 0; i < s.cores.length; i++) for (let j = i + 1; j < s.cores.length; j++) expect(intersects(s.cores[i]!.rect, s.cores[j]!.rect)).toBe(false);
      if (!corner) expect(s.trace.some((t) => t.code === 'JOINT_ROLE')).toBe(true);
    }
  });

  it('G5: Punkthaus with central core incl. lift, 4 corner units', () => {
    const { skeletons } = skeletonsOf('G5-PH-22x22', 'BY');
    expect(skeletons.map((s) => s.key)).toEqual(['Punkthaus|centre@y|stairPunkthaus|none', 'Punkthaus|centre@x|stairPunkthaus|none']);
    const s = skeletons[0]!;
    expect(s.cores[0]!.baustein.lift).toBeDefined();
    expect(s.cores[0]!.position).toBe('centre');
    expect(s.floorGraphTemplate.coreDegrees['core:0']).toBe(4);
    expect(s.floorGraphTemplate.nodes.filter((n) => n.type === 'UNIT')).toHaveLength(4);
  });

  it('G6: precheck fatal ⇒ no skeletons, explained', () => {
    const { skeletons, rejections } = skeletonsOf('G6-IMPOSSIBLE');
    expect(skeletons).toEqual([]);
    expect(rejections[0]!.ruleId).toBe('LBO-HOCHHAUS');
  });

  it('fixed core: position and side are taken from the input', () => {
    const base = makeGenInput('G1-Z2-25x13');
    const input = {
      ...base,
      fixedCores: [{ id: 'fix:1', kind: 'stair' as const, polygon: { outer: [{ x: 6000, y: 8000 }, { x: 8750, y: 8000 }, { x: 8750, y: 12650 }, { x: 6000, y: 12650 }] } }],
    };
    const P = makeProfileView('SN');
    const plate = analysePlate(input, P);
    const pre = precheck(plate, input, P);
    const { skeletons } = enumerateSkeletons(plate, pre, P, input, resolveBudget('normal'));
    expect(skeletons.length).toBeGreaterThan(0);
    for (const s of skeletons) {
      expect(s.cores).toHaveLength(1);
      expect(s.cores[0]!.fixed).toBe(true);
      expect(s.cores[0]!.position).toBe('fixed');
      expect(s.cores[0]!.rect.x0).toBe(6000);
      expect(s.cores[0]!.rect.y1).toBe(12650);
    }
  });

  it('Kerne wie im Geschoss darunter (fixedCoreLayouts, Nutzer 13.12.2026): nur Skelette mit der Treppe an derselben Stelle', () => {
    const base = makeGenInput('G1-Z2-25x13');
    const P = makeProfileView('SN');
    const fixed = { ...base, fixedCores: [{ id: 'fix:1', kind: 'stair' as const, polygon: { outer: [{ x: 6000, y: 8000 }, { x: 8750, y: 8000 }, { x: 8750, y: 12650 }, { x: 6000, y: 12650 }] } }] };
    const run = (input: typeof fixed) => { const plate = analysePlate(input, P); return { plate, ...enumerateSkeletons(plate, precheck(plate, input, P), P, input, resolveBudget('normal')) }; };
    const free = run(fixed);
    const mid = (q: { x0: number; y0: number; x1: number; y1: number }) => `${Math.round((q.x0 + q.x1) / 2)}/${Math.round((q.y0 + q.y1) / 2)}`;
    const stairs = [...new Set(free.skeletons.map((s) => mid(applyD4Rect(s.cores[0]!.transform, s.cores[0]!.baustein.stair))))];
    // ohne Vorgabe: Treppe an mehr als einer Stelle (gespiegelte Kerne)
    expect(stairs.length).toBeGreaterThan(1);
    // Vorgabe: die Treppe des letzten Skeletts – zurück in Planmaße (LOCAL → Plan über den Rahmen der Platte)
    const last = free.skeletons[free.skeletons.length - 1]!;
    const st = applyD4Rect(last.cores[0]!.transform, last.cores[0]!.baustein.stair);
    const want = mid(st);
    const rot = (free.plate.frameRotationDeg * Math.PI) / 180;
    const o = free.plate.frameOrigin;
    const toPlan = (x: number, y: number) => ({ x: o.x + x * Math.cos(rot) - y * Math.sin(rot), y: o.y + x * Math.sin(rot) + y * Math.cos(rot) });
    const poly = { outer: [toPlan(st.x0, st.y0), toPlan(st.x1, st.y0), toPlan(st.x1, st.y1), toPlan(st.x0, st.y1)] };
    const hinted = run({ ...fixed, fixedCoreLayouts: [{ stair: poly }] } as typeof fixed);
    expect(hinted.skeletons.length).toBeGreaterThan(0);
    expect(hinted.skeletons.length).toBeLessThan(free.skeletons.length);
    for (const s of hinted.skeletons) expect(mid(applyD4Rect(s.cores[0]!.transform, s.cores[0]!.baustein.stair))).toBe(want);
    expect(hinted.rejections.some((r) => r.ruleId === 'KERN-GLEICH')).toBe(true);
  });

  it('respects a smaller budget and is deterministic', () => {
    const input = makeGenInput('G1-Z2-25x13');
    const P = makeProfileView('SN');
    const plate = analysePlate(input, P);
    const pre = precheck(plate, input, P);
    const a = enumerateSkeletons(plate, pre, P, input, resolveBudget('fast'));
    const b = enumerateSkeletons(plate, pre, P, input, resolveBudget('fast'));
    expect(a.skeletons.length).toBeLessThanOrEqual(6);
    expect(a).toEqual(b);
    // diversity: the typologies survive the cut (RFC 023: the Laubengang joins Zwei-/Dreispänner on 12,3 m)
    expect(new Set(a.skeletons.map((s) => s.typologyByArm['arm:0'])).size).toBeGreaterThanOrEqual(2);
  });
});
