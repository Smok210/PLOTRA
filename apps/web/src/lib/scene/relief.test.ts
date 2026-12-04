import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import { baseHeight } from './relief';

/** a 20 × 10 m box, 12 m high, standing with its base on y = 0, centred 100 m east of the origin */
function building(withEdges: boolean) {
  const grp = new THREE.Group();
  const geo = new THREE.BoxGeometry(20, 12, 10);
  geo.translate(100, 6, 0);
  grp.add(new THREE.Mesh(geo, new THREE.MeshBasicMaterial()));
  if (withEdges) {
    const lg = new LineSegmentsGeometry();
    lg.setPositions([90, 0, -5, 110, 0, -5, 90, 12, -5, 110, 12, -5]);
    grp.add(new LineSegments2(lg, new LineMaterial()));
  }
  return grp;
}

describe('relief base height', () => {
  // terrain rising 10 % towards the east: 0 at the origin, 9 m at the low edge of the building, 11 m at the high edge
  const slope = (x: number) => x * 0.1;

  it('stands on the lowest terrain point under the footprint', () => {
    expect(baseHeight(building(false), slope)).toBeCloseTo(9, 5);
  });

  it('ignores the unit quad of fat edge lines (they sit at the origin, not at the building)', () => {
    // before the fix this returned the terrain height at the group origin (0), so the building hung 9 m in the ground
    // on this slope and floated on a falling one
    expect(baseHeight(building(true), slope)).toBeCloseTo(9, 5);
    expect(baseHeight(building(true), (x) => -x * 0.1)).toBeCloseTo(-11, 5);
  });

  it('finds a dip between the corners', () => {
    const dip = (x: number, y: number) => -Math.max(0, 3 - Math.hypot(x - 100, y));
    expect(baseHeight(building(false), dip)).toBeLessThan(-2);
  });
});

import { blurHeights } from './relief';
describe('blurHeights', () => {
  it('lässt eine Ebene und eine schiefe Ebene unverändert (außer am Rand)', () => {
    const w = 20, ht = 20;
    const h = new Float32Array(w * ht);
    for (let j = 0; j < ht; j++) for (let i = 0; i < w; i++) h[j * w + i] = 3 + 0.5 * i;
    const b = blurHeights(h, w, ht, 2);
    expect(b[10 * w + 10]).toBeCloseTo(8, 4);
  });
  it('dämpft einen einzelnen Ausreißer stark', () => {
    const w = 21, ht = 21;
    const h = new Float32Array(w * ht);
    h[10 * w + 10] = 10;
    const b = blurHeights(h, w, ht, 2.5);
    expect(b[10 * w + 10]).toBeLessThan(0.5);
    let s = 0;
    for (const v of b) s += v;
    expect(s).toBeCloseTo(10, 3); // Masse bleibt erhalten
  });
});
