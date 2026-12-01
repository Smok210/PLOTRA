// Nutzer 29.11.2026 (Punkthaus-Hochhaus, 1-Zi mit Kochnische): „Die Kochnische lässt sich nicht mit einem anderen Raum zusammenlegen …
// löscht man sie, wird das Bad bis an die Fassade verlängert, statt die Wohnküche zu vergrößern.“ Die Kochnische grenzt ans Wohnen nur über
// eine offene (virtuelle) Grenze, ans Bad über eine Wand – entfernt wurde bisher nur über Wände.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { applyPlanOps, parseFpModel, type FpVariant } from '../src/index.js';
import { isOpenBoundary, roomRemoval } from '../src/planGraphOps.js';
import { WET_TYPES } from '../src/planRoomMove.js';

const V = JSON.parse(readFileSync(new URL('../../../apps/web/src/lib/workspace/__fixtures__/planModel-hochhaus-kochnische.json', import.meta.url), 'utf8')) as FpVariant;
const P = parseFpModel(V)![0]!;
const koch = P.rooms.find((r) => r.type === 'KOCHNISCHE')!;
const wohnen = P.walls.filter((w) => w.kind === 'virtuell' && (w.roomLeft === koch.id || w.roomRight === koch.id)).map((w) => (w.roomLeft === koch.id ? w.roomRight : w.roomLeft))[0]!;

describe('Räume zusammenlegen über offene Grenzen', () => {
  it('die offene Grenze Kochnische | Wohnen ist entfernbar', () => {
    const w = P.walls.find((x) => x.kind === 'virtuell' && (x.roomLeft === koch.id || x.roomRight === koch.id))!;
    expect(isOpenBoundary(P, w.id)).toBe(true);
  });
  it('Kochnische löschen: Ziele Wohnen und Bad, gewählt das Wohnen (kein Nassraum, solange es einen anderen Nachbarn gibt)', () => {
    const r = roomRemoval(P, koch.id, { partial: true, avoid: WET_TYPES });
    expect('into' in r && r.into).toBe(wohnen);
    expect('options' in r && r.options?.map((o) => P.rooms.find((x) => x.id === o.into)?.type)).toEqual(['WOHNEN', 'BAD']);
  });
  it('angewendet: ein Raum Wohnen mit der Fläche beider, das Bad bleibt', () => {
    const r = roomRemoval(P, koch.id, { partial: true, avoid: WET_TYPES });
    if (!('ops' in r) || !r.ops) throw new Error('keine Operationen');
    const ui = V.units.findIndex((u) => u.rooms.some((x) => x.type === 'KOCHNISCHE' && Math.abs(x.areaM2 - koch.areaM2) < 0.2));
    const area = (rooms: FpVariant['units'][number]['rooms'], t: string) => rooms.filter((x) => x.type === t).reduce((a, x) => a + x.areaM2, 0);
    const b = V.units[ui]!.rooms;
    const res = applyPlanOps(V, r.ops.map((o) => ({ ...o, part: 0 }) as never));
    expect(res.skipped).toBe(0);
    const a = res.variant.units[ui]!.rooms;
    expect(a.some((x) => x.type === 'KOCHNISCHE')).toBe(false);
    // Wohnen + Kochnische = Wohnküche
    expect(a.some((x) => x.type === 'WOHNEN')).toBe(false);
    expect(a.find((x) => x.type === 'WOHNKUECHE')?.label).toBe('Wohnküche');
    expect(area(a, 'WOHNKUECHE')).toBeCloseTo(area(b, 'WOHNEN') + area(b, 'KOCHNISCHE'), 0);
    expect(area(a, 'BAD')).toBeCloseTo(area(b, 'BAD'), 1);
  });
});
