import { describe, expect, it } from 'vitest';
import type { CutVar, DoorIntent, GuillotineTree } from '@/model';
import { makeProfileView } from '../../../../test/fixtures/builders';
import { ctxZ2 } from '../__tests__/helpers';
import { buildConstraints } from './constraints';

/**
 * Schacht im Bad (Zweig dielen, seatInteriorShaft): ein Schacht im Inneren des Felds, den ein Tageslichtbad bis auf
 * höchstens einen Rasterschritt (125 mm) überdeckt und dessen Rest in Diele/Zimmer stünde, wird ganz in das Bad gezogen.
 * Ein WC oder innenliegendes Bad zieht nie, ein Schacht weiter neben dem Bad auch nicht – so verlangen nie zwei Räume,
 * denselben Schacht zu umschließen. ctxZ2: innerer Schacht x 8200–8800, y 5200–6200, Fassaden bei y = 0 und y = D.
 */
const P = makeProfileView('SN');
const ctx = ctxZ2('3Zi');
const W = 10800;
const D = 12300;

function tree(cx: number, rightTop: string, cy = 6200): { tree: GuillotineTree; cuts: CutVar[] } {
  return {
    tree: {
      rootId: 'n0',
      nodes: {
        n0: { id: 'n0', kind: 'cut', rect: { x0: 0, y0: 0, x1: W, y1: D }, axis: 'x', cutVarId: 'c0', children: ['n1', 'n2'] },
        n1: { id: 'n1', kind: 'cut', rect: { x0: 0, y0: 0, x1: cx, y1: D }, axis: 'y', cutVarId: 'c1', children: ['n3', 'n4'] },
        n2: { id: 'n2', kind: 'cut', rect: { x0: cx, y0: 0, x1: W, y1: D }, axis: 'y', cutVarId: 'c2', children: ['n5', 'n6'] },
        n3: { id: 'n3', kind: 'leaf', rect: { x0: 0, y0: 0, x1: cx, y1: cy }, tag: 'b' },
        n4: { id: 'n4', kind: 'leaf', rect: { x0: 0, y0: cy, x1: cx, y1: D }, tag: 'd' },
        n5: { id: 'n5', kind: 'leaf', rect: { x0: cx, y0: 0, x1: W, y1: 5700 }, tag: rightTop },
        n6: { id: 'n6', kind: 'leaf', rect: { x0: cx, y0: 5700, x1: W, y1: D }, tag: 'z1' },
      },
    },
    cuts: [
      { id: 'c0', axis: 'x', value: cx, lo: 7000, hi: 9500, depth: 0 },
      { id: 'c1', axis: 'y', value: cy, lo: 4000, hi: 8000, depth: 1 },
      { id: 'c2', axis: 'y', value: 5700, lo: 4000, hi: 8000, depth: 1 },
    ],
  };
}
const intents: DoorIntent[] = ['b', 'b2', 'wc'].map((a) => ({ a, b: 'SHAFT', kind: 'adjShaft' }));
const shaftCons = (t: { tree: GuillotineTree; cuts: CutVar[] }) =>
  buildConstraints(t.tree, t.cuts, intents, ctx, P).filter((c) => c.group === 'shaft' && c.ruleId === 'C-H8');
const pulls = (cx: number, rightTop: string) => shaftCons(tree(cx, rightTop));
/** links Diele (Fassade) – Bad (innen, um den Schacht) – Schlafen (Fassade), rechts Zimmer/Zimmer */
function innerBath(): { tree: GuillotineTree; cuts: CutVar[] } {
  const cx = 8675;
  return {
    tree: {
      rootId: 'n0',
      nodes: {
        n0: { id: 'n0', kind: 'cut', rect: { x0: 0, y0: 0, x1: W, y1: D }, axis: 'x', cutVarId: 'c0', children: ['n1', 'n2'] },
        n1: { id: 'n1', kind: 'cut', rect: { x0: 0, y0: 0, x1: cx, y1: D }, axis: 'y', cutVarId: 'c1', children: ['n3', 'n7'] },
        n7: { id: 'n7', kind: 'cut', rect: { x0: 0, y0: 4000, x1: cx, y1: D }, axis: 'y', cutVarId: 'c3', children: ['n4', 'n8'] },
        n2: { id: 'n2', kind: 'cut', rect: { x0: cx, y0: 0, x1: W, y1: D }, axis: 'y', cutVarId: 'c2', children: ['n5', 'n6'] },
        n3: { id: 'n3', kind: 'leaf', rect: { x0: 0, y0: 0, x1: cx, y1: 4000 }, tag: 'd' },
        n4: { id: 'n4', kind: 'leaf', rect: { x0: 0, y0: 4000, x1: cx, y1: 7000 }, tag: 'b' },
        n8: { id: 'n8', kind: 'leaf', rect: { x0: 0, y0: 7000, x1: cx, y1: D }, tag: 's' },
        n5: { id: 'n5', kind: 'leaf', rect: { x0: cx, y0: 0, x1: W, y1: 5700 }, tag: 'z2' },
        n6: { id: 'n6', kind: 'leaf', rect: { x0: cx, y0: 5700, x1: W, y1: D }, tag: 'z1' },
      },
    },
    cuts: [
      { id: 'c0', axis: 'x', value: cx, lo: 7000, hi: 9500, depth: 0 },
      { id: 'c1', axis: 'y', value: 4000, lo: 3000, hi: 5000, depth: 1 },
      { id: 'c3', axis: 'y', value: 7000, lo: 6500, hi: 8000, depth: 2 },
      { id: 'c2', axis: 'y', value: 5700, lo: 4000, hi: 8000, depth: 1 },
    ],
  };
}

describe('seatInteriorShaft: Schacht ganz in ein Tageslichtbad', () => {
  it('Tageslichtbad verfehlt den Schacht um einen Rasterschritt, der Rest stünde im Schlafraum ⇒ vier Bedingungen für das Bad', () => {
    const cs = pulls(8675, 's');
    expect(cs).toHaveLength(4);
    expect(cs.every((c) => c.tags.length === 1 && c.tags[0] === 'b')).toBe(true);
  });
  it('Bad und WC überdecken denselben Schacht ⇒ nur das Bad zieht ihn (WC nie), kein Widerspruch', () => {
    const cs = pulls(8675, 'wc');
    expect(cs).toHaveLength(4);
    expect(cs.every((c) => c.tags[0] === 'b')).toBe(true);
  });
  it('Schacht weiter neben dem Bad (250 mm) ⇒ kein Zug, Verhalten wie vor dem Zweig', () => {
    expect(pulls(8550, 's')).toHaveLength(0);
  });
  it('innenliegendes Bad (ohne Fassade) ⇒ kein Zug, Verhalten wie vor dem Zweig', () => {
    expect(shaftCons(innerBath())).toHaveLength(0);
  });
});
