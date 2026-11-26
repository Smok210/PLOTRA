import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { GRAIN, ballTreeDims, ballTreeGeometry, ensureGrainAxis, principalAxis, spongeCrownGeometry, spongeRadius, treeShapeFor, valueNoise3, woodGrainField, withWoodGrain } from './modelMaterial';
import { paperFibreField, paperGrainParams } from './modelPlate';

const stats = (f: Float32Array) => {
  let mean = 0, min = Infinity, max = -Infinity;
  for (const v of f) {
    mean += v;
    min = Math.min(min, v);
    max = Math.max(max, v);
  }
  return { mean: mean / f.length, min, max };
};

describe('Holzmaserung: Feld', () => {
  it('Mittel 0, Werte in −1…1, deterministisch', () => {
    const f = woodGrainField(64, 64, 8, 7);
    const s = stats(f);
    expect(Math.abs(s.mean)).toBeLessThan(1e-6);
    expect(s.min).toBeGreaterThanOrEqual(-1 - 1e-6);
    expect(s.max).toBeLessThanOrEqual(1 + 1e-6);
    expect(Math.max(Math.abs(s.min), Math.abs(s.max))).toBeCloseTo(1, 5);
    expect(woodGrainField(64, 64, 8, 7)).toEqual(f);
    expect(woodGrainField(64, 64, 8, 8)).not.toEqual(f);
  });

  it('Faser läuft entlang der Zeilen: quer zur Faser deutlich mehr Wechsel als entlang', () => {
    const w = 128, h = 128;
    const f = woodGrainField(w, h, 16, 3);
    let across = 0, along = 0;
    for (let y = 0; y < h - 1; y++)
      for (let x = 0; x < w - 1; x++) {
        across += Math.abs(f[y * w + x + 1] - f[y * w + x]);
        along += Math.abs(f[(y + 1) * w + x] - f[y * w + x]);
      }
    expect(across).toBeGreaterThan(along * 1.3);
  });

  it('Maße: Linienabstand in Weltmaß 0,3–0,6 m, Kontrast klein', () => {
    const spacing = GRAIN.acrossM / GRAIN.lines;
    expect(spacing).toBeGreaterThanOrEqual(0.3);
    expect(spacing).toBeLessThanOrEqual(0.6);
    expect(GRAIN.amplitude).toBeLessThanOrEqual(0.12);
  });
});

describe('Holzmaserung: Längsachse', () => {
  // Quader 20 × 6 m (lang in x), als nicht indizierte Dreiecke
  const box = (sx: number, sz: number, rot = 0) => {
    const g = new THREE.BoxGeometry(sx, 3, sz).toNonIndexed();
    g.rotateY(rot);
    return g;
  };
  it('Rechteck: lange Seite', () => {
    const [x, z] = principalAxis(box(20, 6).getAttribute('position').array as Float32Array);
    expect(Math.abs(x)).toBeCloseTo(1, 3);
    expect(Math.abs(z)).toBeCloseTo(0, 3);
    const [x2, z2] = principalAxis(box(6, 20).getAttribute('position').array as Float32Array);
    expect(Math.abs(x2)).toBeCloseTo(0, 3);
    expect(Math.abs(z2)).toBeCloseTo(1, 3);
  });
  it('gedreht: folgt der Kante (30°)', () => {
    const [x, z] = principalAxis(box(20, 6, Math.PI / 6).getAttribute('position').array as Float32Array);
    // rotateY(+30°) dreht x nach −z: Richtung (cos 30°, −sin 30°) bis auf Vorzeichen
    expect(Math.abs(x * Math.sin(Math.PI / 6) + z * Math.cos(Math.PI / 6))).toBeLessThan(0.03);
  });
  it('Quadrat: entlang einer Kante, nicht diagonal', () => {
    const [x, z] = principalAxis(box(10, 10).getAttribute('position').array as Float32Array);
    expect(Math.min(Math.abs(x), Math.abs(z))).toBeLessThan(1e-6);
  });
  it('indizierte Geometrie und Attribut', () => {
    const g = new THREE.BoxGeometry(4, 3, 12);
    ensureGrainAxis(g);
    const a = g.getAttribute('grainAxis');
    expect(a.itemSize).toBe(2);
    expect(a.count).toBe(g.getAttribute('position').count);
    expect(Math.abs(a.getY(0))).toBeCloseTo(1, 3);
    // vorhandenes Attribut bleibt
    ensureGrainAxis(g);
    expect(g.getAttribute('grainAxis')).toBe(a);
  });
  it('leer → [1, 0]', () => {
    expect(principalAxis([])).toEqual([1, 0]);
  });
});

describe('Holzmaserung: Material', () => {
  it('erweitert den Lambert-Shader (Maserung nach der Grundfarbe)', () => {
    const m = withWoodGrain(new THREE.MeshLambertMaterial({ color: 0xc5ab84 }));
    expect(m.userData.woodGrain).toBe(true);
    const shader = { uniforms: {} as Record<string, { value: unknown }>, vertexShader: THREE.ShaderLib.lambert.vertexShader, fragmentShader: THREE.ShaderLib.lambert.fragmentShader };
    (m.onBeforeCompile as unknown as (s: typeof shader) => void)(shader);
    expect(shader.vertexShader).toContain('vGrainPos = ( modelMatrix');
    expect(shader.fragmentShader).toContain('diffuseColor.rgb *= woodGrain();');
    expect(shader.uniforms.grainAmp.value).toBe(GRAIN.amplitude);
    expect(m.customProgramCacheKey()).toContain('wood-grain');
  });
});

describe('Bäume der Modelle', () => {
  it('Form je Modellart und Schalter', () => {
    expect(treeShapeFor('map', true)).toBe('leafy');
    expect(treeShapeFor('white', true)).toBe('ball');
    expect(treeShapeFor('wood', true)).toBe('ball');
    expect(treeShapeFor('concept', true)).toBe('sponge');
    for (const s of ['map', 'white', 'wood', 'concept'] as const) expect(treeShapeFor(s, false)).toBe('leafy');
  });

  it('Kugelbaum: Kugel oben bündig, höchstens 3/4 der Höhe, Stab bis zur Mitte', () => {
    const a = ballTreeDims(12, 7);
    expect(a.D).toBe(7);
    expect(a.crownY + a.D / 2).toBeCloseTo(12);
    expect(a.stickH).toBe(a.crownY);
    const b = ballTreeDims(8, 10);
    expect(b.D).toBeCloseTo(6);
    expect(b.crownY + b.D / 2).toBeCloseTo(8);
    expect(ballTreeDims(10, 2).stickR).toBeCloseTo(0.15);
    // Geometrie: Einheitskugel Ø 1 um den Ursprung, Stab von 0 bis 1
    const { crown, trunk } = ballTreeGeometry();
    crown.computeBoundingBox();
    trunk.computeBoundingBox();
    expect(crown.boundingBox!.max.y).toBeCloseTo(0.5);
    expect(trunk.boundingBox!.min.y).toBeCloseTo(0);
    expect(trunk.boundingBox!.max.y).toBeCloseTo(1);
  });

  it('Schwammkrone: beulig, im Einheitsmaß, deterministisch', () => {
    expect(valueNoise3(0.3, 1.7, 2.2, 1)).toBe(valueNoise3(0.3, 1.7, 2.2, 1));
    for (let i = 0; i < 200; i++) {
      const v = valueNoise3(i * 0.37, i * 0.11, i * 0.73, 2);
      expect(v).toBeGreaterThanOrEqual(-1);
      expect(v).toBeLessThanOrEqual(1);
    }
    const rs = Array.from({ length: 100 }, (_, i) => {
      const t = (i / 100) * Math.PI * 2;
      return spongeRadius(Math.cos(t), 0, Math.sin(t));
    });
    expect(Math.min(...rs)).toBeGreaterThan(0.65);
    expect(Math.max(...rs)).toBeLessThan(1.35);
    expect(Math.max(...rs) - Math.min(...rs)).toBeGreaterThan(0.08); // sichtbar beulig
    const g = spongeCrownGeometry();
    g.computeBoundingBox();
    const bb = g.boundingBox!;
    expect(bb.min.y).toBeGreaterThan(0.15);
    expect(bb.max.y).toBeLessThan(1.1);
    expect(bb.max.x - bb.min.x).toBeGreaterThan(0.75);
    expect(bb.max.x - bb.min.x).toBeLessThan(1.25);
    expect(g.getAttribute('normal')).toBeTruthy();
    expect(g.index).toBeTruthy(); // verschweißt: glatte Normalen
    expect(spongeCrownGeometry().getAttribute('position').array).toEqual(g.getAttribute('position').array);
  });
});

describe('Plattenstruktur', () => {
  it('Stärke je Modellart: Holz kräftiger als Weiß/Konzept, Karte ohne', () => {
    expect(paperGrainParams('map')).toBeNull();
    const wood = paperGrainParams('wood')!;
    const white = paperGrainParams('white')!;
    const concept = paperGrainParams('concept')!;
    expect(wood.amp).toBeGreaterThan(white.amp);
    expect(wood.amp).toBeGreaterThan(concept.amp);
    for (const p of [wood, white, concept]) expect(p.amp).toBeLessThanOrEqual(0.08);
  });
  it('Faserfeld: Mittel 0, normiert, deterministisch', () => {
    const f = paperFibreField(64, 0.6, 11);
    const s = stats(f);
    expect(Math.abs(s.mean)).toBeLessThan(1e-6);
    expect(Math.max(Math.abs(s.min), Math.abs(s.max))).toBeCloseTo(1, 5);
    expect(paperFibreField(64, 0.6, 11)).toEqual(f);
  });
});
