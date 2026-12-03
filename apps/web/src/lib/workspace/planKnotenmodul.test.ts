// Knotenmodul „Kern im Keil“ (Nutzer 30.11.2026, Winkelbau mit 102° Innenwinkel: Grundriss in der Winkel-Ecke fehlerhaft und nicht
// bearbeitbar). Eckwohnung im Keil und Fugenwohnung A tragen ihr Bauteilmodell jetzt im Gebäuderahmen (wie Stufe 3): der Editor nimmt
// sie an, der Wandgraph gibt die Räume wieder, Innenwände lassen sich verschieben.

import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { applyPlanOps } from './planEdit';
import { graphMismatches } from './planGraphOps';
import { drawFromModel } from './planModelDraw';
import { parseFpModel, type FpVariant } from './floorPlanDto';
import { planEditor, rectifiedBase } from './planEditor.svelte';

const load = (name: string): FpVariant => JSON.parse(readFileSync(new URL(`./__fixtures__/${name}.json`, import.meta.url), 'utf8')) as FpVariant;

for (const [name, what] of [['planModel-knoten-keil-102', 'Eckwohnung im Keil'], ['planModel-knoten-fuge-102', 'Fugenwohnung A']] as const)
  describe(`Knotenmodul 102°: ${what}`, () => {
    const v = load(name);
    const part = parseFpModel(v)![0]!;

    it('Modell im Gebäuderahmen, Zeichnung aus dem Modell, Wandgraph gibt alle Räume wieder', () => {
      expect(part.skew?.rectified).toBe(false);
      expect(rectifiedBase(v)).toBe(false);
      expect(drawFromModel(v)).not.toBeNull();
      expect(graphMismatches(part, v.units).filter((m) => m.why !== 'area')).toEqual([]);
    });

    it('der Editor nimmt Operationen an; Innenwände lassen sich verschieben', () => {
      planEditor.begin(`b-${name}`, 0, v);
      const inner = part.walls.filter((w) => w.kind === 'innen' && w.thickness > 0);
      expect(inner.length).toBeGreaterThan(2);
      const movable = inner.filter((w) => [0.1, -0.1].some((delta) => applyPlanOps(v, [{ op: 'wall.move', id: w.id, delta }]).skipped === 0));
      expect(movable.length / inner.length, movable.map((w) => w.id).join(',')).toBeGreaterThan(0.6);
      expect(planEditor.push(`b-${name}`, 0, { op: 'wall.move', id: movable[0]!.id, delta: 0.1 })).toBe(true);
    });
  });
