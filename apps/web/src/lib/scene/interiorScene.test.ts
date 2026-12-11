import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import fixture from '../workspace/__fixtures__/planModel-cotta.json';
import { parseFpModel } from '../workspace/floorPlanDto';
import { buildInterior, compassWord, furnitureBoxes, interiorCamera, interiorViews, modelToWorld, type InteriorTarget } from './interiorScene';

const part = parseFpModel(fixture as never)![0]!;
const target = (roomId: string, rotation = 0): InteriorTarget => ({
  buildingId: 'b1',
  title: 'Test',
  roomType: 'WOHNEN',
  roomLabel: 'Wohnen',
  areaM2: 20,
  part,
  roomId,
  floorY: 3,
  storeyH: 2.9,
  floorIndex: 1,
  transformation: { position: { x: 100, y: 50 }, rotation },
});

describe('Innenansicht (Dok. 115 Stufe D)', () => {
  it('Standpunkte im Wohnraum: im Raum, beste mit Fenstern im Blick', () => {
    const views = interiorViews(part, 'r4');
    expect(views.length).toBeGreaterThan(1);
    expect(views[0]!.score).toBeGreaterThanOrEqual(views.at(-1)!.score);
  });

  it('baut Wände, Glas, Boden, Decke und Möbel des Geschosses', () => {
    const b = buildInterior(target('r4'));
    const parts = new Map<string, number>();
    b.scene.traverse((o) => {
      const p = (o as THREE.Mesh).isMesh ? (o.userData.part as string) : undefined;
      if (p) parts.set(p, (parts.get(p) ?? 0) + 1);
    });
    expect(parts.get('walls')).toBeGreaterThan(20);
    expect(b.glass.length).toBe(part.windows.length);
    expect(parts.get('floor')).toBe(parts.get('ceiling'));
    expect(b.furniture.length).toBeGreaterThan(30);
    expect(b.H).toBeCloseTo(2.65);
    // alles auf Geschosshöhe: Boden 3 m, Decke 5,65 m
    const box = new THREE.Box3().setFromObject(b.scene);
    expect(box.min.y).toBeCloseTo(3, 3);
    expect(box.max.y).toBeCloseTo(5.65, 3);
  });

  it('Kamera auf Augenhöhe, waagerecht, Weltlage folgt Drehung des Gebäudes', () => {
    const t = target('r4', 90);
    const v = interiorViews(part, 'r4')[0]!;
    const cam = interiorCamera(t, v, 4 / 3);
    expect(cam.position.y).toBeCloseTo(4.5);
    const dir = cam.getWorldDirection(new THREE.Vector3());
    expect(Math.abs(dir.y)).toBeLessThan(1e-6);
    // 90° gedreht = Szenariovektor (a, b) → (−b, a); Welt (x, −y)
    const vec = (tt: InteriorTarget) => modelToWorld(tt, [1, 0], 0).sub(modelToWorld(tt, [0, 0], 0));
    const d0 = vec(target('r4', 0));
    const d90 = vec(t);
    expect(d90.x).toBeCloseTo(d0.z, 9);
    expect(d90.z).toBeCloseTo(-d0.x, 9);
    expect(compassWord(0)).toBe('north');
    expect(compassWord(200)).toBe('south');
  });

  it('Möbelkörper bleiben unter der Decke', () => {
    for (const ty of ['kleiderschrank', 'einbauschrank', 'kuechenzeile', 'bett-doppel', 'sofa', 'esstisch', 'xyz'])
      for (const b of furnitureBoxes(ty, 1.6, 0.8, 2.4)) expect(b[5]).toBeLessThanOrEqual(2.4);
  });
});
