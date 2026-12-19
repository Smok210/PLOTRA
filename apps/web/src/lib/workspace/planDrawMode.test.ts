// Zeichenmodus (Dok. 57 E3): Ablauf mit Fang, Prüfung und Maßeingabe am Neustadt-Plan.

import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { DrawMode, type DrawEnv } from './planDrawMode.svelte';
import { snapGeometry } from './planSnapBind';
import { applyPlanOps } from './planEdit';
import type { FpModel, FpVariant } from './floorPlanDto';

const neustadt = JSON.parse(readFileSync(new URL('./__fixtures__/planModel-zeile-neustadt.json', import.meta.url), 'utf8')) as FpVariant;
const part = (neustadt.model as FpModel[])[0]!;
const env: DrawEnv = { blockIndex: 0, part, base: neustadt, ops: [], geom: snapGeometry(part, neustadt.units), view: { a: 1, b: 0, c: 0, d: 1 }, idOf: (k) => `nwm${k}` };
const free = { kinds: new Set<never>(), scale: 0.02, free: true };

describe('DrawMode', () => {
  it('Rechteck: Kante per Klick, Tiefe per Maßeingabe → vier Seiten, Teile auf Wänden entfallen, ein Schritt', () => {
    const d = new DrawMode();
    d.setTool('rect');
    d.door = false;
    expect(d.click(env, [0.175, 0.175], free)).toBeNull();
    expect(d.click(env, [2, 0.175], free)).toBeNull();
    d.pointer(env, [2, 1], free);
    expect(d.fields()[0]!.key).toBe('distance');
    const p = d.pointFromDims([1.6]);
    expect(p![1]).toBeCloseTo(1.775, 6);
    const c = d.place(p!);
    expect(c).not.toBeNull();
    expect(c!.ops).toHaveLength(2);
    expect(applyPlanOps(neustadt, c!.ops).skipped).toBe(0);
  });
  it('Polylinie: abgelehnter Abschnitt (kreuzt die Trennwand) wird nicht gesetzt, mit Grund; Rücktaste und Enter', () => {
    const d = new DrawMode();
    d.setTool('wall');
    d.click(env, [3, 0.175], free);
    d.pointer(env, [7, 3], free);
    expect(d.reason).toBe('cross');
    expect(d.pieces.some((x) => x.reason === 'cross')).toBe(true);
    expect(d.click(env, [7, 3], free)).toBeNull();
    expect(d.state!.pts).toHaveLength(1);
    d.click(env, [3, 3.2], free);
    d.click(env, [5, 3.2], free);
    expect(d.state!.pts).toHaveLength(3);
    d.back();
    expect(d.state!.pts).toHaveLength(2);
    // endet auf der Trennwand: der Zug ist fertig (Nutzer 18.12.2026), ohne Enter
    const c = d.click(env, [6.25, 3.2], free);
    expect(c!.ops).toHaveLength(2);
    expect(d.busy).toBe(false);
    expect(applyPlanOps(neustadt, c!.ops).variant.units.find((u) => u.index === 1)!.unitType).toBe('2Zi');
  });
  it('Polylinie frei im Raum: läuft weiter; Esc (keep) behält die gesetzten Abschnitte, ohne den Abschnitt zum Zeiger', () => {
    const d = new DrawMode();
    d.setTool('wall');
    d.door = false;
    d.click(env, [3, 0.175], free);
    expect(d.click(env, [3, 2.4], free)).toBeNull();
    d.pointer(env, [4.5, 2.4], free);
    const c = d.keep();
    expect(c!.ops).toHaveLength(1);
    expect(applyPlanOps(neustadt, c!.ops).skipped).toBe(0);
    expect(d.busy).toBe(false);
    expect(d.tool).toBe('wall');
    // ohne gesetzten Abschnitt verwirft keep() nur
    d.click(env, [3, 0.175], free);
    expect(d.keep()).toBeNull();
  });
  it('Hilfslinie und Messen speichern nichts', () => {
    const d = new DrawMode();
    d.setTool('guide');
    d.click(env, [1, 1], free);
    expect(d.click(env, [2, 2], free)).toBeNull();
    expect(d.guides).toHaveLength(1);
    d.setTool('measure');
    d.click(env, [1, 1], free);
    d.click(env, [4, 5], free);
    expect(d.measure!.length).toBeCloseTo(5, 6);
  });
});
