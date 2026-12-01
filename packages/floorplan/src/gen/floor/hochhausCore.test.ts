import { describe, expect, it } from 'vitest';
import { initData } from '@/host';
import { profileView, resolveProfile } from '@/rules';
import type { BuildingParams } from '@/model';
import { buildCoreBaustein } from './coreBaustein';
import { checkHochhausCore } from './hochhausCore';
import { HOCHHAUS_CHECKS } from '@/rules/checks/hochhaus';

const init = initData();
const view = (state: string) => profileView(resolveProfile(init.rules, init.stateProfiles, { state, funding: state, mode: 'standard' } as never));
const b = (h = 3000): BuildingParams => ({ storeys: 12, storeyHeight: h, slabThickness: 250 }) as BuildingParams;
const area = (r: { x0: number; y0: number; x1: number; y1: number }) => ((r.x1 - r.x0) * (r.y1 - r.y0)) / 1e6;

describe('Dok. 78 G2 – Hochhauskerne K2-F2 / K2-T1', () => {
  const SN = view('SN');

  it('K2-F2 (Geschosshöhe 3,0 m): Maße nach Prüfbericht Dok. 80 zuzüglich Flur', () => {
    const cb = buildCoreBaustein('stairHH-flach', SN, b(), 'standard');
    expect(cb.w).toBe(9400);
    expect(cb.landing.y0).toBe(6375); // Kern ohne Flur 9,40 × 6,375 m (Vorräume 3,00 m tief, Prüfbericht Dok. 80)
    expect(cb.d - cb.landing.y0).toBe(1500);
    expect(cb.hochhaus?.lobbies).toHaveLength(2);
    expect(cb.hochhaus?.lobbies.every((l) => !(l.stair && l.fireLift))).toBe(true);
    expect(cb.liftCar).toEqual([1100, 2100]);
  });

  it('K2-T1 (Geschosshöhe 3,0 m): Maße nach Prüfbericht Dok. 80 zuzüglich Flur', () => {
    const cb = buildCoreBaustein('stairHH-tief', SN, b(), 'standard');
    expect(cb.landing.x0).toBe(8250); // Kern ohne Flur 8,25 × 8,225 m (Türen 1,20 m, lichte Türabstände)
    expect(cb.d).toBe(8225);
    expect(cb.hochhaus?.lobbies).toHaveLength(1);
    expect(area(cb.hochhaus!.lobbies[0]!.rect)).toBeCloseTo(15.5, 2);
  });

  for (const h of [2800, 3000, 3200, 3400]) {
    for (const kind of ['stairHH-flach', 'stairHH-tief'] as const) {
      it(`${kind}, Geschosshöhe ${h / 1000} m: alle Kernregeln erfüllt (Sachsen)`, () => {
        const cb = buildCoreBaustein(kind, SN, b(h), 'standard');
        const f = checkHochhausCore(cb, SN);
        expect(f.filter((x) => !x.ok)).toEqual([]);
        const rules = new Set(f.map((x) => x.rule));
        for (const r of ['HH-VORRAUM', 'HH-TUERABSTAND', 'HH-FWA', 'HH-FWA-KABINE', 'HH-FWA-VORRAUM', 'HH-AUFZUG-2', 'HH-AUFZUG-VORRAUM', 'HH-AUFZUG-TR', 'HH-VORRAUM-GEMEINSAM']) expect(rules.has(r)).toBe(true);
        // Räume überlappen nicht und liegen im Kern
        const hh = cb.hochhaus!;
        const rooms = [cb.stair, cb.lift!, hh.lift2!, cb.landing, ...cb.shafts, ...hh.technik, ...hh.lobbies.map((l) => l.rect)];
        for (const r of rooms) {
          expect(r.x0).toBeGreaterThanOrEqual(0);
          expect(r.y0).toBeGreaterThanOrEqual(0);
          expect(r.x1).toBeLessThanOrEqual(cb.w);
          expect(r.y1).toBeLessThanOrEqual(cb.d);
        }
        for (let i = 0; i < rooms.length; i++) for (let j = i + 1; j < rooms.length; j++) {
          const p = rooms[i]!;
          const q = rooms[j]!;
          expect(p.x0 < q.x1 && q.x0 < p.x1 && p.y0 < q.y1 && q.y0 < p.y1, `${i}/${j}`).toBe(false);
        }
      });
    }
  }

  it('Muster-Richtlinie: K2-F2 zulässig, gemeinsamer Vorraum K2-T1 nicht', () => {
    const MBO = view('HE');
    expect(checkHochhausCore(buildCoreBaustein('stairHH-flach', MBO, b(), 'standard'), MBO).filter((x) => !x.ok)).toEqual([]);
    const bad = checkHochhausCore(buildCoreBaustein('stairHH-tief', MBO, b(), 'standard'), MBO).filter((x) => !x.ok);
    expect(bad.map((x) => x.rule)).toEqual(['HH-VORRAUM-GEMEINSAM']);
  });

  it('Regelprüfung: mit Hochhauskern geprüft, ohne ihn „nicht prüfbar“', () => {
    const cb = buildCoreBaustein('stairHH-flach', SN, b(), 'standard');
    const ri = (cores: unknown[]) => ({ precheck: { hochhaus: { route: 'B', tier: 'bis60', requested: 'auto' } }, floor: { cores }, input: { state: 'SN', building: b() } }) as never;
    const withCore = HOCHHAUS_CHECKS['HH-TUERABSTAND']!(ri([{ id: 'core:0', placement: { baustein: cb } }]), SN);
    expect(withCore.length).toBeGreaterThan(0);
    expect(withCore.every((o) => o.status === 'pass')).toBe(true);
    expect(HOCHHAUS_CHECKS['HH-TUERABSTAND']!(ri([]), SN).map((o) => o.status)).toEqual(['notCheckable']);
  });
});
