// 3D-Modelle importieren: Achse oben aus den waagrechten Flächen raten (Nutzer 03.12.2026: OBJ mit Z oben lag gekippt)
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { guessUpAxis } from './modelImport';

/** Gebäude als Quaderstapel: Grundfläche 60 × 14 m, 5 Geschosse à 3 m, Decken als flache Quader; `zUp` dreht nach Z oben */
function building(zUp: boolean) {
  const parts: THREE.BufferGeometry[] = [];
  for (let f = 0; f <= 5; f++) parts.push(new THREE.BoxGeometry(60, 0.3, 14).translate(0, f * 3, 0));
  // Außenwände (dünn, hoch)
  parts.push(new THREE.BoxGeometry(60, 15, 0.3).translate(0, 7.5, 7), new THREE.BoxGeometry(60, 15, 0.3).translate(0, 7.5, -7));
  parts.push(new THREE.BoxGeometry(0.3, 15, 14).translate(30, 7.5, 0), new THREE.BoxGeometry(0.3, 15, 14).translate(-30, 7.5, 0));
  if (zUp) parts.forEach((g) => g.rotateX(Math.PI / 2));
  return parts.map((g) => ({ positions: g.attributes.position.array, index: g.index?.array ?? null }));
}

describe('guessUpAxis', () => {
  it('erkennt Y oben', () => expect(guessUpAxis(building(false))).toBe('y'));
  it('erkennt Z oben (Rhino, Vectorworks, SketchUp)', () => expect(guessUpAxis(building(true))).toBe('z'));
  it('ohne Geometrie: Y oben', () => expect(guessUpAxis([])).toBe('y'));
});

describe('Lageplan über dem Modell', () => {
  it('losgelöste Teile hoch über dem Gebäude zählen nicht zur Ausdehnung', async () => {
    const { normalizeForTest } = await import('./modelImport');
    const root = new THREE.Group();
    root.add(new THREE.Mesh(new THREE.BoxGeometry(60, 15, 14).translate(0, 7.5, 0)));
    // 2D-Plan (flach) 130 m darüber und seitlich versetzt
    root.add(new THREE.Mesh(new THREE.PlaneGeometry(200, 200).rotateX(-Math.PI / 2).translate(50, 130, 0)));
    // Geländestück des Plans, nicht ganz flach
    root.add(new THREE.Mesh(new THREE.BoxGeometry(30, 2.5, 30).translate(-40, 128, 0)));
    // Dachaufbau berührt das Gebäude: bleibt
    root.add(new THREE.Mesh(new THREE.BoxGeometry(4, 3, 4).translate(0, 16.5, 0)));
    const m = normalizeForTest(root);
    expect(m.size.y).toBeCloseTo(18, 3);
    expect(m.size.x).toBeCloseTo(60, 3);
  });
});
