// Shader-Bausteine des Render-Captures (Dok. 115 Stufe A): Strukturmuster in der Materialfarbe und Kennfarben der Bauteilkarte.
// Eigenes Modul, damit sie ohne SceneView im Browser geprüft werden können.
import * as THREE from 'three';
import type { SurfacePattern } from './renderParts';

/**
 * Kopie eines Lambert-Materials mit Strukturmuster (Dok. 115 §3.1.5): auf senkrechten Flächen dunklere Fugen in festen Abständen
 * (Weltmaße, waagerecht entlang der Wand). Linien sind etwa 1 px breit und blenden aus, sobald ihr Abstand unter 4–8 px fällt –
 * aus der Luft bleibt die Fläche ruhig, in der Fußgängerperspektive erscheinen Fugen, Bretter oder Falze.
 */
export function patternMaterial(base: THREE.MeshLambertMaterial, p: SurfacePattern): THREE.MeshLambertMaterial {
  const m = base.clone();
  m.onBeforeCompile = (shader) => {
    shader.uniforms.patU = { value: p.u };
    shader.uniforms.patV = { value: p.v };
    shader.uniforms.patS = { value: p.s };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vPatW;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvPatW = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vPatW;
uniform float patU; uniform float patV; uniform float patS;
float patLine(float x, float gap) {
  if (gap <= 0.0) return 0.0;
  float w = max(fwidth(x), 1e-5);
  float d = abs(fract(x / gap + 0.5) - 0.5) * gap;
  return (1.0 - smoothstep(0.0, w * 1.2, d)) * clamp((gap / w - 4.0) / 4.0, 0.0, 1.0);
}`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
{
  vec3 pn = normalize(cross(dFdx(vPatW), dFdy(vPatW)));
  if (abs(pn.y) < 0.5) {
    vec2 t = normalize(vec2(-pn.z, pn.x));
    float u = dot(vPatW.xz, t);
    float line = max(patLine(u, patU), patLine(vPatW.y, patV));
    diffuseColor.rgb *= 1.0 - patS * line;
  }
}`,
      );
  };
  m.customProgramCacheKey = () => 'renderPattern';
  return m;
}

/**
 * Baukörper in der Bauteilkarte: senkrechte Flächen in der Kennfarbe der Wand, waagerechte (|n.y| > 0,7) in der des Dachs. Die
 * Normale kommt aus der Ableitung der Weltposition (das Mesh braucht keine Normalen). Farben linear, ohne Licht und Tonwerte –
 * ins Ziel ohne Farbraumumrechnung gerendert stehen genau diese Bytes im Bild.
 */
export function bodyPartMaterial(wall: THREE.Color, roof: THREE.Color): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { wallColour: { value: wall }, roofColour: { value: roof } },
    vertexShader: `varying vec3 vWorld;
void main() {
  vec4 w = modelMatrix * vec4(position, 1.0);
  vWorld = w.xyz;
  gl_Position = projectionMatrix * viewMatrix * w;
}`,
    fragmentShader: `uniform vec3 wallColour; uniform vec3 roofColour; varying vec3 vWorld;
void main() {
  vec3 n = normalize(cross(dFdx(vWorld), dFdy(vWorld)));
  gl_FragColor = vec4(abs(n.y) > 0.7 ? roofColour : wallColour, 1.0);
}`,
    side: THREE.DoubleSide,
  });
}

/** Farbe aus Hex so, dass sie linear genau diese Bytes ergibt (Kennfarben der Bauteilkarte) */
export function exactColour(hex: string): THREE.Color {
  const v = parseInt(hex.slice(1), 16);
  return new THREE.Color().setRGB(((v >> 16) & 255) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255, THREE.LinearSRGBColorSpace);
}
