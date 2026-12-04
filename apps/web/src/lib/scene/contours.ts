// Höhenlinien auf dem 3D-Gelände (04.12.2026, nach Hektars „interactive contour lines“): statt Linien als Geometrie zu
// erzeugen, zeichnet der Fragment-Shader des Geländebodens sie aus der Höhe jedes Bildpunkts. Damit sind sie immer genau
// auf der Oberfläche, gleich dünn in jeder Zoomstufe (fwidth) und folgen einer Geländemodellierung ohne Neuberechnung.
//  · Linie alle `interval` m (absolut über NN, über den Bezugspunkt `datum`), jede `indexEvery`-te kräftiger
//  · liegen die Linien enger als wenige Pixel (steiler Hang, weit herausgezoomt), blenden sie aus statt zu verschmieren
//  · `hover`: eine Höhe hervorheben (die Linie unter dem Mauszeiger)
import * as THREE from 'three';

export interface ContourUniforms {
  uContourOn: { value: number };
  uContourDatum: { value: number };
  uContourInterval: { value: number };
  uContourIndexEvery: { value: number };
  uContourColor: { value: THREE.Color };
  uContourOpacity: { value: number };
  uContourHover: { value: number };
}

export function contourUniforms(): ContourUniforms {
  return {
    uContourOn: { value: 1 },
    uContourDatum: { value: 0 },
    uContourInterval: { value: 1 },
    uContourIndexEvery: { value: 5 },
    uContourColor: { value: new THREE.Color(0x2f3a36) },
    uContourOpacity: { value: 0.32 },
    uContourHover: { value: -1e9 },
  };
}

/**
 * Abstand der Höhenlinien aus dem Höhenunterschied im Ausschnitt (wie Hektar: in flachem Gelände jeder Meter). Haupt-
 * linien jede fünfte.
 */
export function contourStep(rangeM: number): number {
  if (!(rangeM >= 0)) return 1;
  if (rangeM < 40) return 1;
  if (rangeM < 120) return 2;
  return 5;
}

/** nächste Höhenlinie (absolute Höhe) zu einer Höhe */
export function nearestContour(h: number, interval: number): number {
  return Math.round(h / interval) * interval;
}

/**
 * Höhenlinien in ein Boden-Material einsetzen. Erwartet eine PlaneGeometry vor der −90°-Drehung (lokales z = Höhe über dem
 * Bezugspunkt), wie SceneView.setGround sie baut.
 */
export function installContours(mat: THREE.MeshBasicMaterial | THREE.MeshLambertMaterial, u: ContourUniforms) {
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, u);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying float vContourH;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvContourH = position.z;');
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
varying float vContourH;
uniform float uContourOn, uContourDatum, uContourInterval, uContourIndexEvery, uContourOpacity, uContourHover;
uniform vec3 uContourColor;
float contourLine(float f, float widthPx) {
  float w = fwidth(f);
  float d = abs(fract(f - 0.5) - 0.5) / max(w, 1e-6);
  // dichter als ~4 px: ausblenden statt Grauschleier
  float fade = 1.0 - smoothstep(0.12, 0.3, w);
  return (1.0 - smoothstep(widthPx * 0.5, widthPx * 0.5 + 1.0, d)) * fade;
}`,
      )
      .replace(
        '#include <opaque_fragment>',
        `if (uContourOn > 0.5) {
  float H = vContourH + uContourDatum;
  float f = H / uContourInterval;
  float minor = contourLine(f, 0.9);
  float major = contourLine(f / uContourIndexEvery, 1.5);
  float a = max(minor * 0.62, major) * uContourOpacity;
  float dh = abs(H - uContourHover) / max(fwidth(H), 1e-6);
  float hov = 1.0 - smoothstep(1.0, 2.2, dh);
  a = max(a, hov * 0.85);
  outgoingLight = mix(outgoingLight, uContourColor, a);
}
#include <opaque_fragment>`,
      );
  };
  mat.customProgramCacheKey = () => 'plotra-contours';
  mat.needsUpdate = true;
}
