// Materialstruktur der Modellarten (Stufe 3, 26.11.2026) – alles hinter dem Schalter „Materialstruktur“ (ws.modelDetail):
//  · Holzmaserung auf Ahorn-Baukörpern (Karte: Neubau, Holzmodell: Bestand): feine, gerade Faser mit geringem Kontrast,
//    an Welt-Koordinaten verankert (Box-Mapping im Shader – die extrudierten Baukörper haben keine brauchbaren UVs). An Wänden
//    läuft die Faser senkrecht, auf Dächern entlang der Längsachse des Dachs (Attribut grainAxis je Geometrie).
//  · Bäume der Modelle: Holzkugel auf dünnem Stab (Weiß, Holz) und Schaumstoff-Wolke (Konzept).
// Die Rechenteile (Maserungsfeld, Längsachse, Baum-Geometrien und -Maße) sind ohne DOM testbar.
import * as THREE from 'three';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/**
 * Maße der Maserung: Kachel 256 × 256 px über 12,8 m quer zur Faser × 25,6 m entlang der Faser; 30 Jahreslinien je Kachel
 * (≈ 0,43 m Abstand in Weltmaß, im Modellfoto die feinen Streifen auf den Blockflächen). Kontrast ±10 % linear ≈ ±4–5 % im
 * sichtbaren (sRGB-)Helligkeitswert.
 */
export const GRAIN = { px: 256, acrossM: 12.8, alongM: 25.6, lines: 30, amplitude: 0.1 };

/** kleiner deterministischer Zufallsgenerator (mulberry32) */
export function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Maserungsfeld w × h (Zeilen entlang der Faser, Spalten quer dazu), Werte −1…1 mit Mittel 0, in beiden Richtungen nahtlos
 * kachelbar. Dunkle schmale Spätholzlinien in unregelmäßigem Abstand, leicht gewellt, dazu breite, ganz schwache Bänder und
 * feines Rauschen.
 */
export function woodGrainField(w = GRAIN.px, h = GRAIN.px, lines = GRAIN.lines, seed = 7): Float32Array {
  const r = rng(seed);
  // Linienlagen: gleichmäßig verteilt, je ±35 % Abstand verschoben; Stärke und Breite je Linie
  const step = w / lines;
  const L = Array.from({ length: lines }, (_, i) => ({ x: (i + 0.5 + (r() - 0.5) * 0.7) * step, s: 0.55 + 0.45 * r(), wd: 0.7 + 0.9 * r(), ph: r() * Math.PI * 2 }));
  // Wellen entlang der Faser (ganzzahlige Perioden je Kachel → nahtlos)
  const k1 = 2, k2 = 5, p1 = r() * Math.PI * 2, p2 = r() * Math.PI * 2;
  const band = [1 + Math.floor(r() * 2), 3 + Math.floor(r() * 3)].map((k) => ({ k, ph: r() * Math.PI * 2 }));
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const ty = (y / h) * Math.PI * 2;
    const wob = 1.4 * Math.sin(k1 * ty + p1) + 0.6 * Math.sin(k2 * ty + p2);
    for (let x = 0; x < w; x++) {
      const xx = x + wob;
      let v = 0;
      for (const l of L) {
        let d = Math.abs(xx - l.x) % w;
        if (d > w / 2) d = w - d;
        if (d > 4) continue;
        // Stärke schwankt entlang der Faser (Linie läuft aus und setzt wieder ein)
        const s = l.s * (0.75 + 0.25 * Math.sin(ty * 3 + l.ph));
        v -= s * Math.exp(-(d * d) / (2 * l.wd * l.wd));
      }
      const tx = (x / w) * Math.PI * 2;
      for (const b of band) v += 0.22 * Math.sin(b.k * tx + b.ph);
      v += (r() - 0.5) * 0.22;
      out[y * w + x] = v;
    }
  }
  let mean = 0;
  for (let i = 0; i < out.length; i++) mean += out[i];
  mean /= out.length;
  let max = 1e-6;
  for (let i = 0; i < out.length; i++) max = Math.max(max, Math.abs((out[i] -= mean)));
  for (let i = 0; i < out.length; i++) out[i] /= max;
  return out;
}

let grainTexture: THREE.DataTexture | null = null;
/** Maserung als Textur (R8, 128 = neutral), einmal erzeugt und von allen Holzmaterialien geteilt */
export function woodGrainTexture(): THREE.DataTexture {
  if (grainTexture) return grainTexture;
  const f = woodGrainField();
  const data = new Uint8Array(f.length);
  for (let i = 0; i < f.length; i++) data[i] = Math.max(0, Math.min(255, Math.round(127.5 + f[i] * 127.5)));
  const t = new THREE.DataTexture(data, GRAIN.px, GRAIN.px, THREE.RedFormat, THREE.UnsignedByteType);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 8;
  t.colorSpace = THREE.NoColorSpace;
  t.needsUpdate = true;
  grainTexture = t;
  return t;
}

/**
 * Längsachse einer Geometrie in x/z: Richtung, in der die waagrechten Kanten zusammen am längsten sind (Winkel auf 1° gerundet,
 * Gegenrichtungen zusammengefasst) – bei Rechtecken die lange Seite, bei fast quadratischen Dächern immer eine Kante (die
 * Hauptachse der Eckpunkte läge dort diagonal). Ohne waagrechte Kante: Hauptachse der Eckpunkte. Einheitsvektor [x, z].
 * `pos`: Dreiecke (nicht indiziert) oder mit `index`.
 */
export function principalAxis(pos: ArrayLike<number>, stride = 3, index?: ArrayLike<number> | null): [number, number] {
  const n = Math.floor(pos.length / stride);
  if (n < 2) return [1, 0];
  const bins = new Float64Array(180);
  const vi = (k: number) => (index ? index[k] : k);
  const tris = Math.floor((index ? index.length : n) / 3);
  for (let t = 0; t < tris; t++)
    for (let e = 0; e < 3; e++) {
      const a = vi(t * 3 + e) * stride;
      const b = vi(t * 3 + ((e + 1) % 3)) * stride;
      const dx = pos[b] - pos[a];
      const dy = pos[b + 1] - pos[a + 1];
      const dz = pos[b + 2] - pos[a + 2];
      const len = Math.hypot(dx, dz);
      if (len < 1e-6 || Math.abs(dy) > 0.02 * len) continue;
      let deg = Math.round((Math.atan2(dz, dx) * 180) / Math.PI);
      deg = ((deg % 180) + 180) % 180;
      bins[deg] += len;
    }
  let best = -1;
  let bestLen = 0;
  for (let d = 0; d < 180; d++) {
    // Nachbarwinkel mitzählen (Rundung an der Gradgrenze)
    const l = bins[d] + 0.5 * (bins[(d + 1) % 180] + bins[(d + 179) % 180]);
    if (l > bestLen + 1e-9) {
      bestLen = l;
      best = d;
    }
  }
  if (best >= 0) {
    const r = (best * Math.PI) / 180;
    return [Math.cos(r), Math.sin(r)];
  }
  let mx = 0, mz = 0;
  for (let i = 0; i < n; i++) {
    mx += pos[i * stride];
    mz += pos[i * stride + 2];
  }
  mx /= n;
  mz /= n;
  let cxx = 0, czz = 0, cxz = 0;
  for (let i = 0; i < n; i++) {
    const dx = pos[i * stride] - mx;
    const dz = pos[i * stride + 2] - mz;
    cxx += dx * dx;
    czz += dz * dz;
    cxz += dx * dz;
  }
  if (cxx + czz < 1e-12) return [1, 0];
  const a = 0.5 * Math.atan2(2 * cxz, cxx - czz);
  return [Math.cos(a), Math.sin(a)];
}

/** Längsachse als Attribut grainAxis (konstant je Geometrie) setzen, falls noch nicht vorhanden */
export function ensureGrainAxis(g: THREE.BufferGeometry) {
  if (g.getAttribute('grainAxis')) return;
  const p = g.getAttribute('position');
  if (!p || (p as THREE.InterleavedBufferAttribute).isInterleavedBufferAttribute) return;
  const [ax, az] = principalAxis(p.array as ArrayLike<number>, p.itemSize, g.index?.array ?? null);
  const a = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) {
    a[i * 2] = ax;
    a[i * 2 + 1] = az;
  }
  g.setAttribute('grainAxis', new THREE.BufferAttribute(a, 2));
}

/**
 * Lambert-Material um die Holzmaserung erweitern (Faktor auf die Grundfarbe, Mittel 1). Flächennormale aus den Ableitungen der
 * Weltposition (die Baukörper sind flach schattiert); |n.y| < 0,6 → Wand: Faser senkrecht, sonst Dach: Faser entlang grainAxis.
 */
export function withWoodGrain<T extends THREE.MeshLambertMaterial>(mat: T, amplitude = GRAIN.amplitude): T {
  const tex = woodGrainTexture();
  mat.userData.woodGrain = true;
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.grainMap = { value: tex };
    shader.uniforms.grainScale = { value: new THREE.Vector2(1 / GRAIN.acrossM, 1 / GRAIN.alongM) };
    shader.uniforms.grainAmp = { value: amplitude };
    shader.vertexShader =
      'attribute vec2 grainAxis;\nvarying vec3 vGrainPos;\nvarying vec2 vGrainAxis;\n' +
      shader.vertexShader.replace(
        '#include <project_vertex>',
        `#include <project_vertex>
        vGrainPos = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;
        vGrainAxis = ( mat3( modelMatrix ) * vec3( grainAxis.x, 0.0, grainAxis.y ) ).xz;`
      );
    shader.fragmentShader =
      `uniform sampler2D grainMap;
      uniform vec2 grainScale;
      uniform float grainAmp;
      varying vec3 vGrainPos;
      varying vec2 vGrainAxis;
      float woodGrain() {
        vec3 fn = normalize( cross( dFdx( vGrainPos ), dFdy( vGrainPos ) ) );
        vec2 uv;
        if ( abs( fn.y ) < 0.6 ) {
          vec2 t = normalize( vec2( -fn.z, fn.x ) + vec2( 1e-6, 0.0 ) );
          uv = vec2( dot( vGrainPos.xz, t ), vGrainPos.y );
        } else {
          vec2 a = dot( vGrainAxis, vGrainAxis ) > 0.25 ? normalize( vGrainAxis ) : vec2( 1.0, 0.0 );
          uv = vec2( dot( vGrainPos.xz, vec2( -a.y, a.x ) ), dot( vGrainPos.xz, a ) );
        }
        return 1.0 + grainAmp * ( texture2D( grainMap, uv * grainScale ).r * 2.0 - 1.0 );
      }
      ` +
      shader.fragmentShader.replace('#include <color_fragment>', '#include <color_fragment>\n\tdiffuseColor.rgb *= woodGrain();');
  };
  mat.customProgramCacheKey = () => `wood-grain-${amplitude}`;
  mat.needsUpdate = true;
  return mat;
}

// ---------------- Bäume der Modelle ----------------

/** Baumform je Modellart: Karte = heutiges Laubmodell, Kugel = Holz-/Weißkugel auf Stab, Schwamm = Schaumstoff-Wolke */
export type TreeShape = 'leafy' | 'ball' | 'sponge';

export function treeShapeFor(style: 'map' | 'white' | 'wood' | 'concept' | 'illustrative' | 'minimal' | 'presentation', detail: boolean): TreeShape {
  if (!detail || style === 'map') return 'leafy';
  // Illustrativ: weiche Wolkenkronen wie das Konzeptmodell
  return style === 'concept' || style === 'illustrative' ? 'sponge' : 'ball';
}

/**
 * Maße eines Kugelbaums aus Baumhöhe h und Kronendurchmesser d (m): Kugel höchstens 3/4 der Höhe, oben bündig mit der
 * Baumhöhe; der Stab reicht bis in die Kugelmitte, Stärke 5 % der Kugel (mind. 0,15 m).
 */
export function ballTreeDims(h: number, d: number) {
  const D = Math.max(1, Math.min(d, h * 0.75));
  const crownY = h - D / 2;
  return { D, crownY, stickH: crownY, stickR: Math.max(0.15, D * 0.05) };
}

/** Kugelkrone (Einheitskugel Ø 1 um den Ursprung, glatt) und Stab (Zylinder Ø 1, Höhe 1, auf y = 0 stehend) */
export function ballTreeGeometry() {
  const crown = new THREE.SphereGeometry(0.5, 24, 16);
  const trunk = new THREE.CylinderGeometry(0.5, 0.5, 1, 8, 1, true);
  trunk.translate(0, 0.5, 0);
  return { crown, trunk };
}

/** glattes 3D-Wertrauschen (−1…1), deterministisch */
export function valueNoise3(x: number, y: number, z: number, seed = 1): number {
  const h = (i: number, j: number, k: number) => {
    let n = Math.imul(i, 374761393) ^ Math.imul(j, 668265263) ^ Math.imul(k, 1274126177) ^ Math.imul(seed, 1442695041);
    n = Math.imul(n ^ (n >>> 13), 1274126177);
    return (((n ^ (n >>> 16)) >>> 0) / 4294967295) * 2 - 1;
  };
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
  const fx = x - xi, fy = y - yi, fz = z - zi;
  const s = (t: number) => t * t * (3 - 2 * t);
  const u = s(fx), v = s(fy), w = s(fz);
  const l = (a: number, b: number, t: number) => a + (b - a) * t;
  return l(
    l(l(h(xi, yi, zi), h(xi + 1, yi, zi), u), l(h(xi, yi + 1, zi), h(xi + 1, yi + 1, zi), u), v),
    l(l(h(xi, yi, zi + 1), h(xi + 1, yi, zi + 1), u), l(h(xi, yi + 1, zi + 1), h(xi + 1, yi + 1, zi + 1), u), v),
    w
  );
}

/** Radiusfaktor der Schwammkrone in Richtung (x, y, z) (Einheitsvektor): große Beulen + kleine Poren, ≈ 0,7…1,3 */
export function spongeRadius(x: number, y: number, z: number, seed = 3): number {
  return 1 + 0.2 * valueNoise3(x * 2.2 + 7, y * 2.2, z * 2.2, seed) + 0.07 * valueNoise3(x * 5, y * 5 + 3, z * 5, seed + 1) + 0.03 * valueNoise3(x * 11, y * 11, z * 11 + 5, seed + 2);
}

/**
 * Schwammkrone im Einheitsmaß des Laubbaums (Höhe 1, Krone Ø ≈ 1, Krone zwischen ≈ 0,3 und 1,0 der Höhe): beulige Kugel aus
 * einem Ikosaeder (Stufe 3) mit Rauschen, glatt schattiert.
 */
export function spongeCrownGeometry(seed = 3): THREE.BufferGeometry {
  let g: THREE.BufferGeometry = new THREE.IcosahedronGeometry(1, 3);
  g.deleteAttribute('uv');
  g.deleteAttribute('normal');
  g = mergeVertices(g);
  const p = g.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const len = Math.hypot(x, y, z) || 1;
    const r = spongeRadius(x / len, y / len, z / len, seed);
    // Ellipsoid: halbe Breite 0,48, halbe Höhe 0,34, Mitte auf 0,64
    p.setXYZ(i, (x / len) * r * 0.48, (y / len) * r * 0.34 + 0.64, (z / len) * r * 0.48);
  }
  g.computeVertexNormals();
  return g;
}
