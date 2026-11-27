// Weiche Eckverschattung (Modellarten Stufe 2, 26.11.2026): Bildschirm-Umgebungsverdeckung (GTAO aus three/examples) wie auf
// Studiofotos von Architekturmodellen – Ecken, Gebäudefüße, Innenhöfe werden sanft dunkler.
//
// Aufbau: die Szene wird wie bisher direkt ins Canvas gezeichnet (MSAA, Farbraum, dicke Linien, durchsichtige Ebenen bleiben
// unverändert). Danach rechnet GTAOPass aus einem eigenen Normalen-/Tiefenbild (halbe Auflösung) die Verdeckung, entrauscht sie
// und das Ergebnis wird multiplikativ über das fertige Bild gelegt. Linien, Sprites, durchsichtige Flächen, Schattenebenen und
// die Außenkarte kommen nicht ins Normalenbild (sie würfen sonst falsche Verdeckung); Schattenkarten werden dafür nicht neu
// gezeichnet.
import * as THREE from 'three';
import { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass.js';
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';
import { GTAOBlendShader } from 'three/examples/jsm/shaders/GTAOShader.js';
import type { ModelStyle } from '../mapPalette';

/** Stärke der Verdeckung je Modellart (0 = aus); dunkle Karte schwächer (auf dunklem Grund wirkt sie sonst schmutzig) */
export function aoIntensity(style: ModelStyle, dark: boolean): number {
  if (style === 'map') return dark ? 0.4 : 0.6;
  // Darstellungsarten (displayStyles.ts): Minimal ohne Verschattung, Illustrativ nur ein Hauch, Präsentation voll
  if (style === 'minimal') return 0;
  if (style === 'illustrative') return 0.45;
  return style === 'concept' ? 0.95 : 1;
}

/**
 * Wirkradius in Metern aus dem Kameraabstand (≈ 3 % davon): nah 2,5 m (Ecken, Sockel), bei 160 m Abstand ≈ 5 m, weit weg
 * bis 14 m (sonst verschwindet die Verdeckung im Pixelraster). Dicke = Radius.
 */
export function aoRadius(cameraDistance: number): number {
  return Math.min(14, Math.max(2.5, cameraDistance * 0.032));
}

/** Auflösung des Verdeckungsbilds: halbe Zeichenfläche (gerundet, mind. 1 px) */
export function aoSize(drawW: number, drawH: number, scale = 0.5): [number, number] {
  return [Math.max(1, Math.round(drawW * scale)), Math.max(1, Math.round(drawH * scale))];
}

type Mat = THREE.Material & { isLineMaterial?: boolean; isShadowMaterial?: boolean };

/** gehört das Objekt ins Normalenbild? */
function occludes(o: THREE.Object3D): boolean {
  if (o.userData.noAO || o.userData.category === 'contact-shadow') return false;
  if ((o as THREE.Points).isPoints || (o as THREE.Line).isLine || (o as THREE.Sprite).isSprite) return false;
  const mesh = o as THREE.Mesh;
  if (!mesh.isMesh) return true; // Gruppen: Kinder entscheiden
  // Farbmodi (Nutzer 26.11.): die Wohnungs- und Geschossblöcke liegen aufeinander – ihre Fugen erschienen in der Verschattung als
  // Geschosslinien. Statt ihrer zählt das geschlossene Volumen des Baukörpers (unsichtbarer Schattenwerfer, category 'building').
  if (o.userData.category === 'building-unit') return false;
  if (o.userData.category === 'building') return true;
  const ms = (Array.isArray(mesh.material) ? mesh.material : [mesh.material]) as Mat[];
  // dicke Linien (LineSegments2 sind Meshes mit Linienmaterial), Schattenebenen, durchsichtige Flächen
  return !ms.some((m) => !m || m.isLineMaterial || m.isShadowMaterial || (m.transparent && m.opacity < 0.98) || m.colorWrite === false || !m.depthWrite);
}

/**
 * Überlagerung mit Ausnahmen (Nutzer 27.11.): Objekte mit `userData.aoMask` (Bäume) stehen nicht im Normalenbild – sie
 * verdecken ihre Umgebung nicht. Ohne Maske läge dann aber die Verdeckung dessen, was hinter ihnen ist (Gebäudekanten, Sockel),
 * als dunkle Schliere auf den Kronen. Die Maske hält ihre Tiefe fest; wo sie vor der Szene liegen, bleibt das Bild unverdeckt.
 */
const MASKED_BLEND = `
  #include <packing>
  uniform float intensity;
  uniform sampler2D tDiffuse;
  uniform sampler2D tMask;
  uniform sampler2D tDepth;
  uniform bool useMask;
  varying vec2 vUv;
  void main() {
    vec4 texel = texture2D(tDiffuse, vUv);
    float ao = texel.r;
    if (useMask) {
      float md = unpackRGBAToDepth(texture2D(tMask, vUv));
      if (md < 0.99999 && md <= texture2D(tDepth, vUv).x + 1e-6) ao = 1.0;
    }
    gl_FragColor = vec4(mix(vec3(1.0), vec3(ao), intensity), texel.a);
  }`;

export class SceneAO {
  readonly pass: GTAOPass;
  private quad: FullScreenQuad;
  private blend: THREE.ShaderMaterial;
  private maskRT = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: true, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
  private maskMat = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, side: THREE.DoubleSide });
  private hidden: THREE.Object3D[] = [];
  private masked: THREE.Object3D[] = [];
  private perspective = true;

  constructor(scene: THREE.Scene, camera: THREE.Camera) {
    this.pass = new GTAOPass(scene, camera, 2, 2);
    this.pass.output = GTAOPass.OUTPUT.Off; // nur rechnen; überlagert wird hier selbst (multiplikativ auf das Canvas)
    // Rückseiten (doppelseitige Sockel, offene Dächer) gehören ins Normalenbild
    this.pass.normalMaterial.side = THREE.DoubleSide;
    // Flächennormalen: die Baukörper sind flach schattiert (gemeinsame Eckpunkte hätten gemittelte Normalen → dunkle Schlieren
    // an den Wänden)
    this.pass.normalMaterial.flatShading = true;
    this.pass.updateGtaoMaterial({ radius: 2, thickness: 2, distanceExponent: 1.4, distanceFallOff: 1, scale: 1.15, samples: 16 });
    this.pass.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 6, rings: 2, samples: 16 });
    const b = this.pass.blendMaterial;
    this.blend = new THREE.ShaderMaterial({
      uniforms: { ...THREE.UniformsUtils.clone(GTAOBlendShader.uniforms), tMask: { value: this.maskRT.texture }, tDepth: { value: null }, useMask: { value: false } },
      vertexShader: GTAOBlendShader.vertexShader,
      fragmentShader: MASKED_BLEND,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      blending: b.blending,
      blendSrc: b.blendSrc,
      blendDst: b.blendDst,
      blendEquation: b.blendEquation,
      blendSrcAlpha: b.blendSrcAlpha ?? undefined,
      blendDstAlpha: b.blendDstAlpha ?? undefined,
      blendEquationAlpha: b.blendEquationAlpha ?? undefined
    });
    this.quad = new FullScreenQuad(this.blend);
    this.perspective = (camera as THREE.PerspectiveCamera).isPerspectiveCamera === true;
  }

  private setCamera(cam: THREE.Camera) {
    if (this.pass.camera === cam) return;
    this.pass.camera = cam;
    const persp = (cam as THREE.PerspectiveCamera).isPerspectiveCamera === true;
    if (persp !== this.perspective) {
      this.perspective = persp;
      const v = persp ? 1 : 0;
      this.pass.gtaoMaterial.defines.PERSPECTIVE_CAMERA = v;
      this.pass.gtaoMaterial.needsUpdate = true;
      this.pass.depthRenderMaterial.defines.PERSPECTIVE_CAMERA = v;
      this.pass.depthRenderMaterial.needsUpdate = true;
    }
  }

  /**
   * Verdeckung über das gerade gezeichnete Bild legen (Zeichenziel: Canvas). `clip`: Schnittebenen der Platte – Umgebungs-
   * gebäude jenseits davon sind unsichtbar und dürfen nicht verdecken.
   */
  apply(renderer: THREE.WebGLRenderer, scene: THREE.Scene, cam: THREE.Camera, opts: { intensity: number; radius: number; clip: THREE.Plane[] | null; scale?: number }) {
    if (opts.intensity <= 0) return;
    const size = renderer.getDrawingBufferSize(new THREE.Vector2());
    const [w, h] = aoSize(size.x, size.y, opts.scale ?? 0.5);
    if (this.pass.width !== w || this.pass.height !== h) this.pass.setSize(w, h);
    this.setCamera(cam);
    this.pass.updateGtaoMaterial({ radius: opts.radius, thickness: opts.radius });
    this.pass.normalMaterial.clippingPlanes = opts.clip;
    this.pass.blendIntensity = opts.intensity;
    // Normalenbild: nur deckende Flächen, ohne Himmel, ohne neue Schattenkarten
    scene.traverse((o) => {
      if (o.visible && !occludes(o)) {
        o.visible = false;
        this.hidden.push(o);
        if (o.userData.aoMask) this.masked.push(o);
      }
    });
    const bg = scene.background;
    const shadowAuto = renderer.shadowMap.autoUpdate;
    const autoClear = renderer.autoClear;
    scene.background = null;
    renderer.shadowMap.autoUpdate = false;
    try {
      this.pass.render(renderer, null as unknown as THREE.WebGLRenderTarget, null as unknown as THREE.WebGLRenderTarget, 0, false);
      if (this.masked.length) this.renderMask(renderer, scene, cam, w, h, opts.clip);
    } finally {
      for (const o of this.hidden) o.visible = true;
      this.hidden.length = 0;
      this.masked.length = 0;
      scene.background = bg;
      renderer.shadowMap.autoUpdate = shadowAuto;
    }
    // multiplikativ aufs Canvas (blendMaterial: DstColor × AO)
    this.blend.uniforms.intensity.value = opts.intensity;
    this.blend.uniforms.tDiffuse.value = this.pass.pdRenderTarget.texture;
    this.blend.uniforms.tDepth.value = this.pass.depthTexture;
    this.blend.uniforms.useMask.value = this.maskUsed;
    this.maskUsed = false;
    renderer.setRenderTarget(null);
    renderer.autoClear = false;
    this.quad.render(renderer);
    renderer.autoClear = autoClear;
  }

  private maskUsed = false;

  /** Tiefe der Masken-Objekte (allein, ohne die übrige Szene) ins Maskenbild; Löschwert Weiß = fern */
  private renderMask(renderer: THREE.WebGLRenderer, scene: THREE.Scene, cam: THREE.Camera, w: number, h: number, clip: THREE.Plane[] | null) {
    if (this.maskRT.width !== w || this.maskRT.height !== h) this.maskRT.setSize(w, h);
    const others: THREE.Object3D[] = [];
    scene.traverse((o) => {
      if (o.visible && ((o as THREE.Mesh).isMesh || (o as THREE.Line).isLine || (o as THREE.Points).isPoints || (o as THREE.Sprite).isSprite)) {
        o.visible = false;
        others.push(o);
      }
    });
    for (const o of this.masked) o.visible = true;
    const override = scene.overrideMaterial;
    const clearColor = renderer.getClearColor(new THREE.Color());
    const clearAlpha = renderer.getClearAlpha();
    this.maskMat.clippingPlanes = clip;
    scene.overrideMaterial = this.maskMat;
    try {
      renderer.setRenderTarget(this.maskRT);
      renderer.setClearColor(0xffffff, 1);
      renderer.clear(true, true, false);
      renderer.render(scene, cam);
      this.maskUsed = true;
    } finally {
      scene.overrideMaterial = override;
      renderer.setClearColor(clearColor, clearAlpha);
      renderer.setRenderTarget(null);
      for (const o of this.masked) o.visible = false;
      for (const o of others) o.visible = true;
    }
  }

  dispose() {
    this.pass.dispose();
    this.quad.dispose();
    this.blend.dispose();
    this.maskRT.dispose();
    this.maskMat.dispose();
  }
}
