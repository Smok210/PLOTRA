import { describe, expect, it } from 'vitest';
import type { Program } from '@plotra/engine/program';
import { programBuildings } from './programPlan';

const prog = (nutzung: string) => ({ nutzung, quelle: 'test', rooms: [], edges: [] }) as unknown as Program;
const detailed = (id: string, uses: string[]) => ({ id, type: 'building', properties: { isVisible: true }, detailing: { type: 'detailed', blocks: [{ floorFunctionIds: uses }], meshDatas: [] } });
const basic = (id: string, use: string) => ({ id, type: 'building', properties: { isVisible: true }, detailing: { type: 'basic', floors: [{ functionId: use }, { functionId: use }] } });
const ids = (objs: object[], n: string) => programBuildings(objs as never, prog(n)).map((b) => b.id);

describe('programBuildings (Raumprogramm nur in Häuser seiner Nutzung)', () => {
  it('gerechnete Häuser der Programmnutzung zählen', () => {
    expect(ids([detailed('h', ['retail', 'hotel']), detailed('b', ['office'])], 'hotel')).toEqual(['h']);
  });
  it('Baukörper der Programmnutzung zählen', () => {
    expect(ids([basic('h', 'hotel'), basic('w', 'apartments')], 'hotel')).toEqual(['h']);
  });
  it('Hotelprogramm nie in Bürohäuser (15.12.2026)', () => {
    expect(ids([detailed('b1', ['office']), detailed('b2', ['office'])], 'hotel')).toEqual([]);
  });
  it('ohne passendes Haus: nur Häuser ohne eigene andere Nutzung', () => {
    expect(ids([detailed('w', ['commercial', 'apartments']), detailed('b', ['office'])], 'office')).toEqual(['b']);
    expect(ids([detailed('w', ['commercial', 'apartments']), detailed('s', ['student'])], 'hotel')).toEqual(['w']);
  });
  it('unsichtbare Häuser bleiben außen vor', () => {
    const h = detailed('h', ['hotel']);
    (h.properties as { isVisible: boolean }).isVisible = false;
    expect(ids([h], 'hotel')).toEqual([]);
  });
});
