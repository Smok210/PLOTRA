import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { movedBox, moveTree, project, toScenario, unproject } from './treeArrange';

describe('Bäume im Rendering verschieben (Dok. 115 Stufe C)', () => {
  const cam = new THREE.PerspectiveCamera(40, 4 / 3, 1, 2000);
  cam.position.set(0, 40, 80);
  cam.lookAt(0, 0, 0);
  cam.updateMatrixWorld();
  const vp = new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);

  it('Bildpunkt ↔ Boden', () => {
    const w = new THREE.Vector3(12, 0, -20);
    const p = project(vp, w);
    const back = unproject(vp, p.x, p.y, 0)!;
    expect(back.distanceTo(w)).toBeLessThan(1e-6);
    // Himmel (oben im Bild, Kamera fast waagerecht) trifft den Boden nicht
    const flat = new THREE.PerspectiveCamera(40, 4 / 3, 1, 2000);
    flat.position.set(0, 40, 80);
    flat.lookAt(0, 35, 0);
    flat.updateMatrixWorld();
    expect(unproject(new THREE.Matrix4().multiplyMatrices(flat.projectionMatrix, flat.matrixWorldInverse), 0.5, 0.05, 0)).toBeNull();
  });

  it('nach hinten gezogen wird der Baum kleiner, nach vorn größer', () => {
    const tree = { key: 1, world: { x: 0, y: 0, z: 0 }, height: 10 };
    const f = project(vp, new THREE.Vector3(0, 0, 0));
    const far = moveTree(vp, tree, f.x, f.y - 0.1)!;
    const near = moveTree(vp, tree, f.x, f.y + 0.1)!;
    expect(far.scale).toBeLessThan(1);
    expect(near.scale).toBeGreaterThan(1);
    expect(far.world.z).toBeLessThan(0);
    expect(moveTree(vp, tree, f.x, f.y)!.scale).toBeCloseTo(1, 6);
  });

  it('Rahmen folgt dem Fuß, Szenariokoordinaten', () => {
    const b = movedBox({ bbox: { x: 0.4, y: 0.2, w: 0.1, h: 0.2 }, foot: { x: 0.45, y: 0.4 } }, { x: 0.65, y: 0.5, scale: 2 });
    for (const [k, v] of Object.entries({ x: 0.55, y: 0.1, w: 0.2, h: 0.4 })) expect(b[k as keyof typeof b]).toBeCloseTo(v, 9);
    expect(toScenario({ x: 3, z: -7 })).toEqual({ x: 3, y: 7 });
  });
});

describe('Pflanzen (Dok. 117 E4)', () => {
  it('Klick auf den Boden → Weltfuß und Bildhöhe, über dem Horizont nichts', async () => {
    const THREE = await import('three');
    const { plantAt } = await import('./treeArrange');
    const cam = new THREE.PerspectiveCamera(50, 4 / 3, 0.5, 2000);
    cam.position.set(0, 1.6, 30);
    cam.lookAt(0, 1.6, 0);
    cam.updateMatrixWorld();
    const vp = new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    const near = plantAt(vp, 0.5, 0.8, 0, 10)!;
    const far = plantAt(vp, 0.5, 0.6, 0, 10)!;
    expect(near.world.y).toBeCloseTo(0);
    expect(near.world.z).toBeGreaterThan(far.world.z);
    expect(near.heightFrac).toBeGreaterThan(far.heightFrac);
    expect(plantAt(vp, 0.5, 0.3, 0, 10)).toBeNull();
  });
});
