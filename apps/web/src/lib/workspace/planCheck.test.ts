import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseFpModel, type FpVariant } from './floorPlanDto';
import { groupFindings, isEditFinding, opsSignature, selectableOf, type PlanFinding } from './planCheck';

const base = JSON.parse(readFileSync(new URL('./__fixtures__/planModel-zeile-neustadt.json', import.meta.url), 'utf8')) as FpVariant;
const f = (category: 'law' | 'design', severity: 'error' | 'warning', ids: string[] = [], fromEdit?: boolean): PlanFinding => ({ code: 'X', rule: 'X', category, severity, message_de: 'x', ids, ...(fromEdit !== undefined ? { fromEdit } : {}) });

describe('Server-Befunde im Editor', () => {
  it('Gruppen: Gesetz vor Hausregel, Fehler vor Warnung, leere entfallen', () => {
    const g = groupFindings([f('design', 'warning'), f('law', 'error'), f('design', 'error'), f('design', 'warning')]);
    expect(g.map((x) => `${x.category}/${x.severity}/${x.items.length}`)).toEqual(['law/error/1', 'design/error/1', 'design/warning/2']);
  });
  it('durch Bearbeitung entstanden: fromEdit true oder (ohne Vergleich) unbekannt', () => {
    expect([f('law', 'error', [], true), f('law', 'error', [], false), f('law', 'error')].map(isEditFinding)).toEqual([true, false, true]);
  });
  it('Auswahl: erstes wählbares Bauteil (Tür, Möbel, Raum, verschiebbare Innenwand); Fenster und Außenwände nicht', () => {
    const parts = parseFpModel(base)!;
    const p = parts[0]!;
    const outer = p.walls.find((w) => w.kind === 'aussen')!.id;
    const win = p.windows[0]!.id;
    expect(selectableOf(parts, [win, outer, 'w28'])).toEqual({ kind: 'wall', id: 'w28' });
    expect(selectableOf(parts, [win, p.doors[0]!.id])).toEqual({ kind: 'door', id: p.doors[0]!.id });
    expect(selectableOf(parts, ['r1'])).toEqual({ kind: 'room', id: 'r1' });
    expect(selectableOf(parts, [p.furniture[0]!.id])).toEqual({ kind: 'furniture', id: p.furniture[0]!.id });
    expect(selectableOf(parts, [win, outer])).toBeNull();
    expect(selectableOf(null, ['r1'])).toBeNull();
  });
  it('Signatur der Operationen: gleich bei gleichem Inhalt, verschieden sonst', () => {
    const a = [{ op: 'wall.move', id: 'w28', delta: -0.5 }];
    expect(opsSignature(a)).toBe(opsSignature(JSON.parse(JSON.stringify(a))));
    expect(opsSignature(a)).not.toBe(opsSignature([{ op: 'wall.move', id: 'w28', delta: -0.4 }]));
  });
});
