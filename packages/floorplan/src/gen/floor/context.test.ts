import { describe, expect, it } from 'vitest';
import { makeGenInput, makeProfileView } from '../../../test/fixtures/builders';
import type { GoldenId, Rect, SlotContext, StateId } from '@/model';
import { deriveSeed, resolveBudget } from '@/core';
import { applyD4Rect, composeT, containsRect, intersects } from '@/geom';
import { buildSlotContexts, canonicalizeContext } from './context';
import { analysePlate } from './plate';
import { precheck } from './precheck';
import { partitionSkeleton } from './segmentDP';
import { planShafts } from './shafts';
import { enumerateSkeletons } from './skeleton';

function setup(id: GoldenId, state: StateId = 'SN') {
  // Aufzugsregel aus (Büro: Aufzug ab 4 Geschossen): die Tests prüfen die Skelette ohne Aufzug (Schlüssel …|stair2|…)
  const input = { ...makeGenInput(id, state), options: { liftFromStoreys: null } };
  const P = makeProfileView(state);
  const plate = analysePlate(input, P);
  const pre = precheck(plate, input, P);
  const { skeletons } = enumerateSkeletons(plate, pre, P, input, resolveBudget('normal'));
  return { input, P, plate, skeletons };
}

function contexts(id: GoldenId, key: string | ((k: string) => boolean), state: StateId = 'SN', pick = (ps: ReturnType<typeof partitionSkeleton>['partitions']) => ps[0]!) {
  const { input, P, plate, skeletons } = setup(id, state);
  const sk = skeletons.find((s) => (typeof key === 'string' ? s.key === key : key(s.key)))!;
  const part = pick(partitionSkeleton(sk, plate, P, input.mix, { K: 6, pass: 1 }).partitions);
  const sp = planShafts(part, sk, plate, P);
  return { sk, part, sp, plate, input, P, ctxs: buildSlotContexts(part, sk, sp, plate, P.track('slotContext'), input.seed) };
}

describe('planShafts', () => {
  it('G1 Z2: one pair shaft on the party wall serves both units; axis grid on 1,25 m', () => {
    const { sp, part, sk } = contexts('G1-Z2-25x13', 'Zweispaenner|facadeNorth|stair2|splitBoth');
    expect(sp.partitionId).toBe(part.id);
    expect(sp.shafts).toHaveLength(1);
    const s = sp.shafts[0]!;
    expect(s.kind).toBe('pair');
    expect(s.servesSlotIds).toEqual(part.slots.map((x) => x.id).sort());
    expect((s.rect.x0 + s.rect.x1) / 2).toBe(12500);
    for (const c of sk.cores) expect(intersects(c.rect, s.rect)).toBe(false);
    expect(sp.axisPhase['arm:0']).toBe(0);
    expect(sp.facadeAxisGrid['arm:0']![0]).toBe(1250);
    expect(sp.trace[0]!.code).toBe('SHAFT_PLAN');
  });

  it('every slot of every partition is served, shafts never overlap cores/circulation', () => {
    for (const id of ['G1-Z2-25x13', 'G2-Z3-30x12.5', 'G3-LG-40x11', 'G4-L-30x32.5', 'G5-PH-22x22'] as GoldenId[]) {
      const { input, P, plate, skeletons } = setup(id);
      for (const sk of skeletons.slice(0, 4)) {
        for (const part of partitionSkeleton(sk, plate, P, input.mix, { K: 2, pass: 1 }).partitions) {
          const sp = planShafts(part, sk, plate, P);
          const served = new Set(sp.shafts.flatMap((s) => s.servesSlotIds));
          for (const s of part.slots) expect(served.has(s.id)).toBe(true);
          for (const sh of sp.shafts) {
            for (const o of [...sk.cores.map((c) => c.rect), ...sk.circulation.map((c) => c.rect)]) expect(intersects(o, sh.rect)).toBe(false);
          }
          expect(new Set(sp.shafts.map((s) => s.stackKey)).size).toBe(sp.shafts.length);
        }
      }
    }
  });
});

describe('buildSlotContexts', () => {
  it('G1 Z2: labels like the builder fixture (facades, party, core, landing, entry, shaft)', () => {
    const { ctxs, input } = contexts('G1-Z2-25x13', 'Zweispaenner|facadeNorth|stair2|splitBoth');
    expect(ctxs).toHaveLength(2);
    const c = ctxs[0]!;
    expect(c.box).toEqual({ x0: 0, y0: 0, x1: 12150, y1: 12300 });
    expect(c.toFloor).toEqual({ d4: 0, tx: 350, ty: 350 });
    expect(c.typology).toBe('Zweispaenner');
    expect(c.kind).toBe('dual');
    expect(c.daySide).toBe('S');
    expect(c.nightSide).toBe('W'); // north is noisy
    const kinds = (k: string) => c.labels.filter((l) => l.kind === k);
    expect(kinds('FACADE').map((l) => [l.side, l.interval, l.best])).toEqual([
      ['S', { lo: 0, hi: 12150 }, true],
      ['W', { lo: 0, hi: 12300 }, false],
      ['N', { lo: 0, hi: 10775 }, false],
    ]);
    expect(kinds('FACADE').find((l) => l.side === 'N')!.tags).toEqual(['noisy']);
    expect(kinds('ENTRY').map((l) => [l.side, l.interval])).toEqual([['E', { lo: 7300, hi: 8800 }]]);
    expect(kinds('CORE_STAIR').map((l) => [l.side, l.interval, l.acousticWeight])).toEqual([['E', { lo: 8800, hi: 12300 }, 1.5]]);
    expect(kinds('PARTY').map((l) => [l.side, l.interval, l.neighbourSlotId])).toEqual([['E', { lo: 0, hi: 7300 }, 'slot:1']]);
    expect(kinds('LANDING').length).toBe(2);
    expect(kinds('SHAFT')).toHaveLength(1);
    expect(c.voids).toContainEqual({ x0: 10775, y0: 7300, x1: 12150, y1: 12300 });
    expect(c.seed).toBe(deriveSeed(input.seed, c.cacheKey));
    expect(c.facadeAxisGrid.find((g) => g.side === 'S')!.positions[0]).toBe(900);
    // labels sorted by kind, side, interval.lo
    const order = c.labels.map((l) => l.kind);
    expect([...order].sort()).toEqual(order);
  });

  it('mirrored Zweispänner halves share the cacheKey (D4 canon, E/W gable class)', () => {
    const { ctxs, part } = contexts('G1-Z2-25x13', 'Zweispaenner|facadeNorth|stair2|splitBoth', 'SN', (ps) => ps.find((p) => p.slots[0]!.unitType === p.slots[1]!.unitType)!);
    expect(part.slots[1]!.mirrorOfSlotId).toBe(part.slots[0]!.id);
    expect(ctxs[0]!.cacheKey).toBe(ctxs[1]!.cacheKey);
    expect(ctxs[0]!.seed).toBe(ctxs[1]!.seed);
    // the canonical contexts are identical except for floor transforms and ids of the source objects
    const strip = (c: SlotContext) => ({ ...c, slotId: '', toFloor: null, labels: c.labels.map((l) => ({ ...l, facadeId: '', neighbourSlotId: '' })) });
    expect(strip(canonicalizeContext(ctxs[0]!))).toEqual(strip(canonicalizeContext(ctxs[1]!)));
  });

  it('UMW-B8 mit Sonnenrechnung: West- und Osthälfte gleicher Stunden/VSC haben verschiedene Schlüssel (westFacing), kanonisch erhalten', () => {
    const key = 'Zweispaenner|facadeNorth|stair2|splitBoth';
    const pick = (ps: ReturnType<typeof partitionSkeleton>['partitions']) => ps.find((p) => p.slots[0]!.unitType === p.slots[1]!.unitType)!;
    const { input, P, plate: plate0 } = setup('G1-Z2-25x13');
    // gleiche gemessene Werte an allen Kanten: nur der Azimut unterscheidet die Hälften
    const sunInput = { ...input, environment: { ...(input.environment ?? {}), facadeSun: plate0.facades.map((f) => ({ edgeIndex: f.sourceEdgeIndex, hours21Mar: 4, vscPct: 30 })) } };
    const plate = analysePlate(sunInput, P);
    const pre = precheck(plate, sunInput, P);
    const sk = enumerateSkeletons(plate, pre, P, sunInput, resolveBudget('normal')).skeletons.find((s) => s.key === key)!;
    const part = pick(partitionSkeleton(sk, plate, P, sunInput.mix, { K: 6, pass: 1 }).partitions);
    const ctxs = buildSlotContexts(part, sk, planShafts(part, sk, plate, P), plate, P.track('slotContext'), sunInput.seed);
    const west = (c: SlotContext) => c.labels.filter((l) => l.kind === 'FACADE' && l.westFacing).length;
    const westOf = (c: SlotContext) => c.labels.some((l) => l.kind === 'FACADE' && l.sector === 'W');
    expect(ctxs).toHaveLength(2);
    for (const c of ctxs) for (const l of c.labels) if (l.kind === 'FACADE') expect(l.sunMeasured).toBe(true);
    const [w, e] = westOf(ctxs[0]!) ? [ctxs[0]!, ctxs[1]!] : [ctxs[1]!, ctxs[0]!];
    expect(westOf(w) && !westOf(e)).toBe(true);
    expect(west(w)).toBeGreaterThan(0);
    expect(west(e)).toBe(0);
    expect(w.cacheKey).not.toBe(e.cacheKey);
    // canonicalizeContext setzt azimuth/sector auf den Klassenvertreter (W→E), das Kennzeichen bleibt
    expect(west(canonicalizeContext(w))).toBe(west(w));
    expect(canonicalizeContext(w).labels.filter((l) => l.kind === 'FACADE' && l.sector === 'W')).toHaveLength(0);
  });

  it('cache keys are deterministic and change with the profile subset (SN → BY roomMin)', () => {
    const a = contexts('G1-Z2-25x13', 'Zweispaenner|facadeNorth|stair2|splitBoth').ctxs;
    const b = contexts('G1-Z2-25x13', 'Zweispaenner|facadeNorth|stair2|splitBoth').ctxs;
    expect(a).toEqual(b);
    const by = contexts('G1-Z2-25x13', 'Zweispaenner|facadeNorth|stair2|splitBoth', 'BY').ctxs;
    expect(by[0]!.cacheKey).not.toBe(a[0]!.cacheKey);
  });

  it('canonicalizeContext: entry on S, box at the origin, toFloor maps canonical → floor', () => {
    for (const id of ['G1-Z2-25x13', 'G2-Z3-30x12.5', 'G3-LG-40x11', 'G4-L-30x32.5', 'G5-PH-22x22'] as GoldenId[]) {
      const { input, P, plate, skeletons } = setup(id);
      // the first skeleton with a partition (a Vierspänner skeleton of RFC 018 may have none on a shallow plate)
      const sk = skeletons.find((s) => partitionSkeleton(s, plate, P, input.mix, { K: 1, pass: 1 }).partitions.length)!;
      const part = partitionSkeleton(sk, plate, P, input.mix, { K: 1, pass: 1 }).partitions[0]!;
      const sp = planShafts(part, sk, plate, P);
      for (const c of buildSlotContexts(part, sk, sp, plate, P.track('slotContext'), input.seed)) {
        const k = canonicalizeContext(c);
        expect(k.entry.side).toBe('S');
        expect(k.box.x0).toBe(0);
        expect(k.box.y0).toBe(0);
        expect(k.toCanonical).toEqual({ d4: 0, tx: 0, ty: 0 });
        expect(k.cacheKey).toBe(c.cacheKey);
        // the canonical box maps back onto the slot bbox in LOCAL
        const slot = part.slots.find((s) => s.id === c.slotId)!;
        expect(applyD4Rect(k.toFloor, k.box)).toEqual(slot.bbox);
        // voids map back consistently
        const back = k.voids.map((v) => applyD4Rect(k.toFloor, v));
        const direct = c.voids.map((v) => applyD4Rect(c.toFloor, v));
        const srt = (rs: Rect[]) => [...rs].sort((a, b) => a.y0 - b.y0 || a.x0 - b.x0 || a.x1 - b.x1);
        expect(srt(back)).toEqual(srt(direct));
        // canonicalising twice is the identity
        expect(canonicalizeContext(k)).toEqual(k);
        // composition consistency
        expect(composeT(c.toFloor, { d4: 0, tx: 0, ty: 0 })).toEqual(c.toFloor);
        for (const l of k.labels) if (l.rect) expect(containsRect(k.box, l.rect)).toBe(true);
      }
    }
  });

  it('G3 Laubengang: gallery side labelled, no FACADE "best" on the gallery', () => {
    const { ctxs } = contexts('G3-LG-40x11', (k) => k.startsWith('Laubengang'));
    for (const c of ctxs) {
      expect(c.typology).toBe('Laubengang');
      expect(c.galleryFacadeSide).toBe('N');
      expect(c.labels.some((l) => l.kind === 'GALLERY' || (l.kind === 'LANDING' && l.side === 'N'))).toBe(true);
      expect(c.labels.filter((l) => l.best).every((l) => !(l.tags ?? []).includes('gallery'))).toBe(true);
      expect(c.labels.filter((l) => l.kind === 'ENTRY')).toHaveLength(1);
    }
  });

  it('Laubengang mit Garten nach Norden: eine Brandwand (noWindows) ist nie Tag- oder Nachtseite einer Laubengangwohnung', () => {
    // Prüfung 15.11.2026 (Laubengang-Blockrand bei 11,5 m, Nordflügel): der Garten hat 0 Sonnenstunden, die fensterlose Stirnwand am
    // Stoß zum Nachbarabschnitt wurde Tagseite, der Rahmen drehte und die Suche legte das Schlafen an Galerie und Brandwand
    const base = makeGenInput('G3-LG-40x11');
    const input = { ...base, northDeg: 180, facadeTags: [...(base.facadeTags ?? []), { edgeIndex: 1, tags: ['noWindows' as const] }, { edgeIndex: 3, tags: ['noWindows' as const] }], options: { liftFromStoreys: null } };
    const P = makeProfileView('SN');
    const plate = analysePlate(input, P);
    const pre = precheck(plate, input, P);
    const { skeletons } = enumerateSkeletons(plate, pre, P, input, resolveBudget('normal'));
    const sk = skeletons.find((s) => s.key.startsWith('Laubengang'))!;
    expect(sk).toBeTruthy();
    const part = partitionSkeleton(sk, plate, P, input.mix, { K: 6, pass: 1 }).partitions[0]!;
    const ctxs = buildSlotContexts(part, sk, planShafts(part, sk, plate, P), plate, P.track('slotContext'), input.seed);
    const blind = (c: SlotContext, side: string) => c.labels.some((l) => l.kind === 'FACADE' && l.side === side && (l.tags ?? []).includes('noWindows'));
    let ends = 0;
    for (const c of ctxs) {
      if (c.labels.some((l) => l.kind === 'FACADE' && (l.tags ?? []).includes('noWindows'))) ends++;
      expect(c.labels.filter((l) => l.best).every((l) => !(l.tags ?? []).includes('noWindows'))).toBe(true);
      expect(blind(c, c.daySide)).toBe(false);
      expect(c.daySide).toBe('S');
      if (c.nightSide !== c.daySide) expect(blind(c, c.nightSide)).toBe(false);
    }
    // die Endwohnungen liegen an den Brandwänden
    expect(ends).toBeGreaterThanOrEqual(2);
  });

  it('G5 Punkthaus: four corner contexts with two facades each, lift labelled', () => {
    const { ctxs } = contexts('G5-PH-22x22', 'Punkthaus|centre@y|stairPunkthaus|none', 'BY');
    expect(ctxs).toHaveLength(4);
    for (const c of ctxs) {
      expect(c.kind).toBe('corner');
      expect(new Set(c.labels.filter((l) => l.kind === 'FACADE').map((l) => l.side)).size).toBe(2);
      expect(c.labels.filter((l) => l.kind === 'ENTRY')).toHaveLength(1);
    }
    expect(ctxs.some((c) => c.labels.some((l) => l.kind === 'CORE_LIFT' && l.acousticWeight === 2))).toBe(true);
  });
});

describe('Regelwerk Umweltfaktoren UMW-L2: Tagseite zur lauteren Seite', () => {
  const dayOf = (environment: unknown) => {
    const input = { ...makeGenInput('G1-Z2-25x13'), options: { liftFromStoreys: null }, environment } as ReturnType<typeof makeGenInput>;
    const P = makeProfileView('SN');
    const plate = analysePlate(input, P);
    const pre = precheck(plate, input, P);
    const sk = enumerateSkeletons(plate, pre, P, input, resolveBudget('normal')).skeletons.find((s) => s.key.startsWith('Zweispaenner'))!;
    const part = partitionSkeleton(sk, plate, P, input.mix, { K: 6, pass: 1 }).partitions[0]!;
    const c = buildSlotContexts(part, sk, planShafts(part, sk, plate, P), plate, P.track('slotContext'), input.seed)[0]!;
    const fac = (cls: string) => c.labels.find((l) => l.kind === 'FACADE' && l.noise === cls);
    return { c, fac };
  };

  it('mäßig (Lärmpegelbereich III) gegenüber ruhig: die mäßige Seite wird Tagseite, die ruhige Nachtseite', () => {
    // Kante 2 = Nord (vorher Tag noisy), Kante 0 = Süd (sonnig)
    const { c, fac } = dayOf({ facadeNoise: [{ edgeIndex: 2, levelDbA: 63 }, { edgeIndex: 0, lpb: 'I' }] });
    expect(fac('moderate')!.side).toBe(c.daySide);
    expect(fac('quiet')!.side).toBe(c.nightSide);
  });

  it('mäßig ohne ruhige Gegenseite: Tagseite nach der Besonnung (Süd)', () => {
    const { c, fac } = dayOf({ facadeNoise: [{ edgeIndex: 2, levelDbA: 63 }] });
    expect(fac('moderate')!.side).not.toBe(c.daySide);
    expect(c.labels.find((l) => l.kind === 'FACADE' && l.best)!.side).toBe(c.daySide);
  });
});
