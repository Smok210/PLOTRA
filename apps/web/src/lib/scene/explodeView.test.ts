import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { ExplodeView } from './explodeView';
import { levelsFrom } from './explode';

/** Gebäudegruppe: durchgehender Baukörper (2 Geschosse), Wohnung im OG, Dach, Kontaktschatten */
function building() {
  const scene = new THREE.Scene();
  const grp = new THREE.Group();
  grp.userData = { isBuilding: true, objectId: 'b' };
  const body = new THREE.Mesh(new THREE.BoxGeometry(10, 6, 10).translate(0, 3, 0), new THREE.MeshBasicMaterial());
  body.userData = { category: 'building', objectId: 'b' };
  const unit = new THREE.Mesh(new THREE.BoxGeometry(5, 3, 5).translate(0, 4.5, 0), new THREE.MeshBasicMaterial());
  unit.userData = { category: 'building-unit', objectId: 'b' };
  const roof = new THREE.Mesh(new THREE.ConeGeometry(6, 3).translate(0, 7.5, 0), new THREE.MeshBasicMaterial());
  roof.userData = { category: 'building-roof', objectId: 'b' };
  const shadow = new THREE.Mesh(new THREE.PlaneGeometry(12, 12), new THREE.MeshBasicMaterial());
  shadow.userData = { category: 'contact-shadow' };
  grp.add(body, unit, roof, shadow);
  scene.add(grp);
  return { grp, body, unit, roof, shadow };
}

describe('ExplodeView', () => {
  it('hebt Geschosse an, schneidet durchgehende Körper und stellt beim Ausschalten zurück', () => {
    const { grp, body, unit, roof, shadow } = building();
    const ev = new ExplodeView(() => new Map([[-1, levelsFrom(0, [3, 3])]]));
    ev.set(4);
    let t = 0;
    for (let i = 0; i < 300; i++) ev.step([grp], (t += 16));
    // Wohnung im 1. OG und Dach auf dem obersten Geschoss: als Ganzes um 1 × 4 m
    expect(unit.position.y).toBe(4);
    expect(roof.position.y).toBe(4);
    expect(shadow.position.y).toBe(0);
    // Baukörper: zwei Stücke als Kinder, Original zeichnet nichts
    const slices = body.children.filter((c) => c.userData.explodeSlice);
    expect(slices.map((s) => s.position.y).sort()).toEqual([0, 4]);
    expect(slices.every((s) => s.userData.objectId === 'b')).toBe(true);
    expect(body.geometry.drawRange.count).toBe(0);
    // Auswahl trifft das angehobene Stück
    grp.updateMatrixWorld(true);
    const rc = new THREE.Raycaster(new THREE.Vector3(0, 8, 20), new THREE.Vector3(0, 0, -1));
    const hits = rc.intersectObject(grp, true).filter((h) => h.object.userData.category === 'building');
    expect(hits[0]?.object.userData.explodeSlice).toBe(true);

    ev.set(0);
    for (let i = 0; i < 300; i++) ev.step([grp], (t += 16));
    expect(unit.position.y).toBe(0);
    expect(roof.position.y).toBe(0);
    expect(body.children.length).toBe(0);
    expect(body.geometry.drawRange.count).toBe(Infinity);
    expect(ev.active).toBe(false);
  });
});
