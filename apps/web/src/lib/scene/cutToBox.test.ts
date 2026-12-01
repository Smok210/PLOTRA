import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { crossesBox, cutToBox } from './cutToBox';

/** Volumen einer geschlossenen Dreiecksfläche (Divergenzsatz) */
function volume(g: THREE.BufferGeometry) {
  const p = g.getAttribute('position');
  let v = 0;
  for (let i = 0; i < p.count; i += 3) {
    const a = new THREE.Vector3().fromBufferAttribute(p, i);
    const b = new THREE.Vector3().fromBufferAttribute(p, i + 1);
    const c = new THREE.Vector3().fromBufferAttribute(p, i + 2);
    v += a.dot(b.clone().cross(c)) / 6;
  }
  return v;
}

describe('cutToBox: Umgebungsgebäude am Ausschnitt', () => {
  // Quader 20 × 10 × 30 (x × y × z), Mitte bei x = 0
  const box = () => new THREE.BoxGeometry(20, 10, 30).translate(0, 5, 0);

  it('lässt Gebäude innerhalb unverändert erkennbar', () => {
    expect(crossesBox(box(), { xMin: -50, xMax: 50, zMin: -50, zMax: 50 })).toBe(false);
  });

  it('schneidet an einer Kante und schließt den Schnitt (geschlossenes Volumen)', () => {
    const g = cutToBox(box(), { xMin: -50, xMax: 5, zMin: -50, zMax: 50 })!;
    g.computeBoundingBox();
    expect(g.boundingBox!.max.x).toBeCloseTo(5);
    // 15 × 10 × 30 = 4500 – nur mit Deckel ergibt sich das volle Volumen
    expect(volume(g)).toBeCloseTo(4500, 3);
  });

  it('schneidet an einer Ecke (zwei Ebenen)', () => {
    const g = cutToBox(box(), { xMin: -50, xMax: 5, zMin: -50, zMax: 10 })!;
    expect(volume(g)).toBeCloseTo(15 * 10 * 25, 3);
  });

  it('liefert null, wenn das Gebäude ganz außerhalb liegt', () => {
    expect(cutToBox(box(), { xMin: 20, xMax: 50, zMin: -50, zMax: 50 })).toBeNull();
  });
});

describe('cutToBox: LoD2 ohne Bodenfläche', () => {
  it('schließt den Schnitt auch, wenn das Modell unten offen ist', () => {
    const b = new THREE.BoxGeometry(20, 10, 30).translate(0, 5, 0).toNonIndexed();
    // Bodenfläche (nach unten zeigende Dreiecke) entfernen
    const p = b.getAttribute('position');
    const keep: number[] = [];
    for (let i = 0; i < p.count; i += 3) {
      const ys = [p.getY(i), p.getY(i + 1), p.getY(i + 2)];
      if (ys.every((y) => Math.abs(y) < 1e-6)) continue;
      for (let k = 0; k < 3; k++) keep.push(p.getX(i + k), p.getY(i + k), p.getZ(i + k));
    }
    const open = new THREE.BufferGeometry();
    open.setAttribute('position', new THREE.Float32BufferAttribute(keep, 3));
    const g = cutToBox(open, { xMin: -50, xMax: 5, zMin: -50, zMax: 50 })!;
    // Deckel vorhanden: Fläche in der Schnittebene x = 5 entspricht 10 × 30
    const q = g.getAttribute('position');
    let area = 0;
    for (let i = 0; i < q.count; i += 3) {
      const a = new THREE.Vector3().fromBufferAttribute(q, i);
      const c1 = new THREE.Vector3().fromBufferAttribute(q, i + 1);
      const c2 = new THREE.Vector3().fromBufferAttribute(q, i + 2);
      if ([a, c1, c2].every((v) => Math.abs(v.x - 5) < 1e-6)) area += c1.sub(a).cross(c2.sub(a)).length() / 2;
    }
    expect(area).toBeCloseTo(300, 3);
  });
});
