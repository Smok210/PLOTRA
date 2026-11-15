/**
 * G5-U3 Punkthaus-Checkliste (RFC 014 U3, Nutzerkritik vom 31.10.2026 an app/out/PhaseD-G5-Punkthaus-BY-4Zi.png):
 * in den Top-3-Varianten von G5-PH-22x22 (SN und BY) muss jede 4-Zimmer-Eckwohnung
 *  (a) EV-PASSAGE erfüllen – lichte Durchgangsbreite ≥ 0,90 m vom Eingang zu jeder Tür, gemessen am freien
 *      Erschließungspolygon (circulation.ts),
 *  (b) EV-FLUR-STICH erfüllen – kein Flur über die letzte Tür hinaus (≤ rules.json circulation.stich.maxOvershoot),
 *      außer mit Zweck (Fenster am Flurende),
 *  (c) Verkehrsfläche (DIELE + FLUR) / Netto ≤ 0,15,
 *  (d) BF/R: mindestens `metrics.barrierFreeUnitsRequired` Wohnungen je Variante mit Durchgang ≥ 1,20 m (alle Wohnungen).
 * Bis WP-E2/E3 umgesetzt sind, sind die Punkte bekannte Lücken (Warnung; BKG_STRICT_GOLDEN=1 erzwingt sie); die
 * Messwerte werden ausgegeben. Die Prüfer selbst sind oben an eigener Geometrie getestet („WC und Abstell schnüren
 * die Diele ein“).
 */
import { describe, expect, it } from 'vitest';
import type { Door, GenResult, Opening, Polygon, Unit, Window, WorkerInitData } from '@/model';
import { makeGenInput, makeRulesJson, makeStateProfiles } from '../fixtures/builders';
import { PIPELINE_READY } from '../integration/ready';
import { type Link, type PassageInput, checkPassage, checkStich, circulationShare, isCornerUnit, maxPassageWidth, passageInputOf } from './circulation';
import { GOLDEN_TIMEOUT_MS } from './timeout';

const STRICT = process.env.BKG_STRICT_GOLDEN === '1';
const INIT: WorkerInitData = { rules: makeRulesJson(), stateProfiles: makeStateProfiles() };
const CIRC_SHARE_MAX = 0.15;
const PASSAGE_MM = 900;

const rect = (x0: number, y0: number, x1: number, y1: number): Polygon => ({ outer: [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }] });

/**
 * Diele 3,00 × 1,50 m mit Hals (Breite `neck`) zwischen WC (links) und Abstell (rechts) zum Flur 6,00 × 1,20 m;
 * Eingang unten, Öffnung Diele–Flur am Halsende, Schlafraumtür am Flurende.
 */
function dieleNeck(neck: number): PassageInput {
  const x0 = 1500 - neck / 2;
  const x1 = 1500 + neck / 2;
  const diele: Polygon = { outer: [{ x: 0, y: 0 }, { x: 3000, y: 0 }, { x: 3000, y: 1500 }, { x: x1, y: 1500 }, { x: x1, y: 2500 }, { x: x0, y: 2500 }, { x: x0, y: 1500 }, { x: 0, y: 1500 }] };
  const links: Link[] = [
    { id: 'ent', between: ['diele', 'EXT:u'], center: { x: 1500, y: -150 }, vertical: false, thickness: 300, kind: 'entrance' },
    { id: 'o-df', between: ['diele', 'flur'], center: { x: 1500, y: 2562 }, vertical: false, thickness: 125, kind: 'opening' },
    { id: 'd-s', between: ['flur', 'schlafen'], center: { x: 5000, y: 3887 }, vertical: false, thickness: 125, kind: 'door' },
  ];
  return {
    rooms: [
      { id: 'diele', type: 'DIELE', polygon: diele },
      { id: 'flur', type: 'FLUR', polygon: rect(0, 2625, 6000, 3825) },
      { id: 'wc', type: 'WC', polygon: rect(0, 1625, x0 - 125, 2500) },
      { id: 'abst', type: 'ABSTELL', polygon: rect(x1 + 125, 1625, 3000, 2500) },
      { id: 'schlafen', type: 'SCHLAFEN', polygon: rect(3000, 3950, 7000, 7000) },
    ],
    links,
    entranceId: 'ent',
  };
}

describe('EV-PASSAGE / EV-FLUR-STICH – Prüfer (eigene Geometrie)', () => {
  it('WC und Abstell schnüren die Diele ein: 0,70 m Hals verletzt 0,90 m, 1,00 m Hals erfüllt', () => {
    const narrow = checkPassage(dieleNeck(700), PASSAGE_MM);
    expect(narrow.ok).toBe(false);
    expect(narrow.unreachable.map((x) => x.id)).toContain('o-df');
    expect(narrow.unreachable.map((x) => x.id)).toContain('d-s');
    expect(checkPassage(dieleNeck(1000), PASSAGE_MM).ok).toBe(true);
    // größte Breite: ≈ Halsbreite (Raster 25 mm, Toleranz eine Zelle)
    expect(maxPassageWidth(dieleNeck(700))).toBeGreaterThanOrEqual(700);
    expect(maxPassageWidth(dieleNeck(700))).toBeLessThanOrEqual(725);
    // BF 1,20 m: 1,00 m Hals reicht nicht
    expect(checkPassage(dieleNeck(1000), 1200).ok).toBe(false);
  });

  it('Stichflur: Überstand hinter der letzten Tür, Fenster am Flurende ist Zweck', () => {
    const door = (id: string, x: number): Door => ({ id, wallId: 'w', between: ['flur', id], center: { x, y: 1200 }, clearWidth: 800, roughWidth: 885, hinge: 'a', swing: 'in', swingInto: id, kind: 'interior', accessEdge: null });
    const opening: Opening = { id: 'o', wallId: null, between: ['diele', 'flur'], seg: { a: { x: 0, y: 0 }, b: { x: 0, y: 1200 } }, width: 1200, accessEdge: null };
    const unit = (windows: Window[]): Unit => ({
      rooms: [{ id: 'flur', type: 'FLUR', polygonNet: rect(0, 0, 6000, 1200) }],
      doors: [door('s1', 1500), door('s2', 3500)],
      openings: [opening],
      windows,
    }) as unknown as Unit;
    const r = checkStich(unit([]), 'flur', 300)!;
    expect(r.overshoot[0]).toBe(0);
    expect(r.overshoot[1]).toBe(6000 - 3900);
    expect(r.ok).toBe(false);
    const win = { id: 'f', wallId: 'w', roomId: 'flur', center: { x: 5900, y: 0 }, roughWidth: 1010, roughHeight: 1260, sill: 900, azimuth: 180, isRescue: false, isFrenchDoor: false, onGallery: false } as Window;
    expect(checkStich(unit([win]), 'flur', 300)!.ok).toBe(true);
    // Flur endet an der letzten Tür
    const short = { ...unit([]), rooms: [{ id: 'flur', type: 'FLUR', polygonNet: rect(0, 0, 4100, 1200) }] } as unknown as Unit;
    expect(checkStich(short, 'flur', 300)!.ok).toBe(true);
  });
});

type U3Key = 'u3Passage' | 'u3NoDeadEnd' | 'u3CircShare' | 'u3PassageBF';
/**
 * Known gaps measured on 2026-10-31 (rules 1.3.0, before WP-E2/E3). Remove an entry as soon as it passes (the test
 * prints a hint). BKG_STRICT_GOLDEN=1 enforces all three.
 */
const BF_GAP = 'Wohnungen ohne BF-Kennzeichnung; lichte Durchgangsbreite 1,20 m (EV-PASSAGE BF/R) in höchstens 1 von 4 Wohnungen je Variante (gemessen 31.10.2026) – Constraint fehlt (WP-E2)';
const CIRC_GAP = 'harte Höchstfläche (05.11.2026): Verkehrsanteil einer 4-Zi-Eckwohnung 15,6 % > 14 % nach dem Merge mit wip/erschliessung-g1';
const U3_GAPS: Partial<Record<`${'SN' | 'BY'}|${U3Key}`, string>> = {
  'SN|u3PassageBF': BF_GAP,
  'BY|u3PassageBF': BF_GAP,
  // Merge 05.11.2026 (harte Höchstfläche × wip/erschliessung-g1): die Fläche, die nicht mehr in die Zimmer darf, landet
  // in Diele/Flur – eine 4-Zi-Eckwohnung 15,6 % > 14 % (auf main grün); Nutzer: „Als Lücken nach main“
  'SN|u3CircShare': CIRC_GAP,
  'BY|u3CircShare': CIRC_GAP,
};

describe.skipIf(!PIPELINE_READY)('G5-U3 Punkthaus-Checkliste (4-Zi-Eckwohnungen, Top 3)', () => {
  for (const state of ['SN', 'BY'] as const) {
    it(`G5-PH-22x22 · ${state}`, async () => {
      const { generateSync } = await import('@/gen/pipeline');
      const r: GenResult = generateSync(makeGenInput('G5-PH-22x22', state), INIT);
      const maxOver = Math.round(((INIT.rules as unknown as { circulation?: { stich?: { maxOvershoot?: number } } }).circulation?.stich?.maxOvershoot ?? 0.3) * 1000);
      const rows: string[] = [];
      const bad: Record<U3Key, string[]> = { u3Passage: [], u3NoDeadEnd: [], u3CircShare: [], u3PassageBF: [] };
      for (const [rank, v] of r.variants.slice(0, 3).entries()) {
        const bf = v.floor.units.filter((u) => checkPassage(passageInputOf(v, u), 1200).ok).length;
        rows.push(`R${rank + 1}: ${bf} von ${v.floor.units.length} Wohnungen mit Durchgang ≥ 1,20 m (verlangt BF: ${v.metrics.barrierFreeUnitsRequired})`);
        if (bf < v.metrics.barrierFreeUnitsRequired) bad.u3PassageBF.push(`R${rank + 1}: ${bf} < ${v.metrics.barrierFreeUnitsRequired}`);
      }
      let n = 0;
      for (const [rank, v] of r.variants.slice(0, 3).entries()) {
        for (const u of v.floor.units) {
          if (u.unitType !== '4Zi' || !isCornerUnit(v, u)) continue;
          n++;
          const inp = passageInputOf(v, u);
          const pass = checkPassage(inp, PASSAGE_MM);
          const wMax = maxPassageWidth(inp);
          const stich = u.rooms.filter((x) => x.type === 'FLUR').map((x) => checkStich(u, x.id, maxOver)).filter((x): x is NonNullable<typeof x> => !!x);
          const share = circulationShare(u);
          const tag = `R${rank + 1}/${u.id}`;
          rows.push(`${tag}: Durchgang max ${wMax} mm${pass.ok ? '' : ` (unerreichbar: ${pass.unreachable.map((x) => `${x.id}@${x.room}`).join(', ')})`}; Flurüberstand ${stich.map((s) => `${s.overshoot.join('/')} mm${s.ok ? '' : ' ✗'}`).join(', ') || '–'}; Verkehrsfläche ${(share * 100).toFixed(1)} %`);
          if (!pass.ok) bad.u3Passage.push(`${tag} max ${wMax} mm`);
          for (const s of stich) if (!s.ok) bad.u3NoDeadEnd.push(`${tag}/${s.roomId} ${s.overshoot.join('/')} mm`);
          if (share > CIRC_SHARE_MAX) bad.u3CircShare.push(`${tag} ${(share * 100).toFixed(1)} %`);
        }
      }
      console.info(`[G5-U3] ${state}: ${n} 4-Zi-Eckwohnungen in den Top 3\n  ${rows.join('\n  ')}`);
      expect(n, `${state}: keine 4-Zi-Eckwohnung in den Top 3`).toBeGreaterThan(0);
      for (const key of ['u3Passage', 'u3NoDeadEnd', 'u3CircShare', 'u3PassageBF'] as const) {
        const gap = U3_GAPS[`${state}|${key}`];
        const fn = () => expect(bad[key], `${state}: ${key}`).toEqual([]);
        if (!gap || STRICT) fn();
        else {
          try {
            fn();
            console.info(`[G5-U3] ${state}: bekannte Lücke '${key}' ist erfüllt – Eintrag in g5-u3.test.ts entfernen`);
          } catch (err) {
            console.warn(`[G5-U3] ${state}: BEKANNTE LÜCKE '${key}' – ${gap} (${(err as Error).message.split('\n')[0]})`);
          }
        }
      }
    }, GOLDEN_TIMEOUT_MS);
  }
});
