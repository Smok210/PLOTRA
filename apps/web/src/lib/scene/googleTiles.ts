// Google Photorealistic 3D Tiles – über Cesium ion (VITE_CESIUM_ION_TOKEN, Nutzer 1.12.2026) oder direkt von der Map Tiles API
// mit eigenem Schlüssel (VITE_GOOGLE_MAPS_API_KEY; im EWR gesperrt).
// The tiles are re-centred on the project's reference point (ReorientationPlugin: +Y up, Z north, X west) and turned by
// 180° about Y into the scene frame (X east, −Z north). Their ground height is matched to the scene's ground by rays
// down around the reference point while the tiles load (see calibrate). Tiles are streamed only (no caching beyond the
// session, Google terms); the attribution from the tiles has to stay visible.
//
// Ausschneiden (Nutzer 20.11.2026): Das Fotogrammetrie-Mesh enthält den heutigen Bestand. Steht ein Neubau auf dem
// Grundstück, ragte der Altbau aus dem Mesh vor bzw. durch den Neubau. setClip() bekommt drei Listen: `cut` (Zonen mit
// Neubau), `keep` (eingeblendete Bestandsgebäude darin – bleiben stehen) und `over` (eigene Gebäude, ausgeblendete
// Bestandsgebäude – immer weg). Maske = cut − keep + over; sie wird im Shader oberhalb von CLIP_MIN_Y verworfen und mit
// einer ebenen Bodenfläche geschlossen.
import * as THREE from 'three';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { TilesRenderer } from '3d-tiles-renderer';
import { CesiumIonAuthPlugin, GLTFExtensionsPlugin, GoogleCloudAuthPlugin, ReorientationPlugin, TilesFadePlugin } from '3d-tiles-renderer/plugins';
import type { Point2 } from '../types';

/**
 * Woher die fotorealistischen Kacheln kommen: direkt von der Map Tiles API (eigener Google-Schlüssel – für Projekte mit
 * Rechnungsadresse im EWR seit 8.7.2025 gesperrt, 403) oder über Cesium ion (Google-Asset 2275207 mit Cesiums Zugang).
 */
export type PhotorealSource = { kind: 'google'; key: string } | { kind: 'cesium'; token: string; assetId: number };

import { PAL, PALN } from '../palette.gen';
const DEG = Math.PI / 180;
/** fade time of a tile plus a margin: the scene keeps rendering this long after the last load/visibility change */
const FADE_MS = 350;
/** mesh parts in the clip areas are cut above this height (m over the scene ground) */
const CLIP_MIN_Y = 0.35;
/** clip areas are widened by this much: photogrammetry edges are soft and lean outwards */
const CLIP_BUFFER = 1.2;
/**
 * kept existing buildings are widened by this much, so their mesh stays whole. Must clearly exceed CLIP_BUFFER: a building
 * on the street line had its street facade cut by the zone's outer rim (1.2 m) – photogrammetry facades also stand up to
 * ~2 m off the cadastral outline (Nutzer 20.11.2026, Neustadt).
 */
const KEEP_BUFFER = 3;

export interface ClipAreas {
  /** cut out (generative zones with a new building) */
  cut: Point2[][];
  /** spared inside `cut` (existing buildings that stay) */
  keep?: Point2[][];
  /** always cut out, also over `keep` (own buildings, hidden existing buildings) */
  over?: Point2[][];
}
/** height calibration: rays on a grid of ±CAL_R m around the reference point, ground = this percentile of the hits */
const CAL_R = 45;
const CAL_N = 9;
const CAL_PCT = 0.2;

/** shader uniforms shared by all tile materials */
const clipUniforms = {
  clipMask: { value: null as THREE.Texture | null },
  clipRect: { value: new THREE.Vector4(0, 0, 1, 1) },
  clipOn: { value: 0 },
  clipMinY: { value: CLIP_MIN_Y },
};
const CLIPPED = Symbol('plotraClip');

/** Ausschnitt der Kacheln (Abriss, Grundstück, Ausblendflächen) auch auf ein Ersatzmaterial übertragen – sonst verdecken
 * abgerissene Gebäude des Google-Meshes in Karten-Durchgängen (Bauteil-, Geschoss-, Baumkarte), die die Materialien tauschen */
export function clipLikeTiles<T extends THREE.Material>(m: T): T {
  patchMaterial(m);
  return m;
}

function patchMaterial(m: THREE.Material) {
  const mm = m as THREE.Material & { [CLIPPED]?: boolean };
  if (mm[CLIPPED]) return;
  mm[CLIPPED] = true;
  // Leerraum zwischen den Klammern erlauben: das Fade-Plugin schreibt den Fragment-Shader zu `void main(\n\t\t\t) {` um –
  // mit `main()` griff der Ausschnitt dort nie (20.11.2026, im Browser gemessen)
  const prev = m.onBeforeCompile;
  m.onBeforeCompile = (shader, renderer) => {
    prev?.call(m, shader, renderer);
    Object.assign(shader.uniforms, clipUniforms);
    shader.vertexShader = shader.vertexShader
      .replace(/void\s+main\s*\(\s*\)\s*\{/, (v) => `varying vec3 vClipW;\n${v}`)
      .replace('#include <project_vertex>', '#include <project_vertex>\n  vClipW = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader.replace(
      /void\s+main\s*\(\s*\)\s*\{/,
      (v) => `varying vec3 vClipW;
uniform sampler2D clipMask;
uniform vec4 clipRect;
uniform float clipOn;
uniform float clipMinY;
${v}
  if (clipOn > 0.5 && vClipW.y > clipMinY) {
    vec2 cuv = (vClipW.xz - clipRect.xy) / clipRect.zw;
    if (cuv.x > 0.0 && cuv.x < 1.0 && cuv.y > 0.0 && cuv.y < 1.0 && texture2D(clipMask, cuv).r > 0.5) discard;
  }
`,
    );
  };
  m.needsUpdate = true;
}

export class GoogleTiles {
  readonly root = new THREE.Group();
  /** ebene Bodenflächen in den ausgeschnittenen Bereichen (Weltkoordinaten, nicht mit den Kacheln verschoben) */
  readonly fill = new THREE.Group();
  private tiles: TilesRenderer;
  private draco = new DRACOLoader().setDecoderPath('https://www.gstatic.com/draco/versioned/decoders/1.5.7/');
  private calibrations = 0;
  private calTimer: ReturnType<typeof setTimeout> | null = null;
  private clip: Required<ClipAreas> = { cut: [], keep: [], over: [] };
  error: string | null = null;

  constructor(
    private source: PhotorealSource,
    ref: [number, number],
    private onChange: () => void,
    /** scene ground height at local (x, y) – the 3D terrain if on, else 0 */
    private groundAt: (x: number, y: number) => number = () => 0,
  ) {
    const tiles = new TilesRenderer();
    // Cesium ion löst das Google-Asset in die Map-Tiles-URL mit Cesiums eigenem Schlüssel auf und hängt das
    // GoogleCloudAuthPlugin selbst an – unser Google-Schlüssel wird dann nicht gebraucht
    if (source.kind === 'cesium') tiles.registerPlugin(new CesiumIonAuthPlugin({ apiToken: source.token, assetId: String(source.assetId), autoRefreshToken: true }));
    else tiles.registerPlugin(new GoogleCloudAuthPlugin({ apiToken: source.key, autoRefreshToken: true }));
    tiles.registerPlugin(new GLTFExtensionsPlugin({ dracoLoader: this.draco }));
    tiles.registerPlugin(new TilesFadePlugin({ fadeDuration: FADE_MS - 100 }));
    tiles.registerPlugin(new ReorientationPlugin({ lat: ref[1] * DEG, lon: ref[0] * DEG, height: 0, recenter: true }));
    tiles.errorTarget = 8;
    // Über Cesium ion hängt das Google-Plugin sich erst beim Laden des Root-Tilesets an und setzt dabei seine empfohlene
    // Detailstufe (errorTarget 20) – danach wieder auf unsere setzen
    tiles.addEventListener('load-root-tileset', () => (tiles.errorTarget = 8));
    this.tiles = tiles;
    this.root.name = 'google-3d-tiles';
    this.root.rotation.y = Math.PI;
    this.root.add(tiles.group);
    this.fill.name = 'google-3d-clip-fill';
    tiles.addEventListener('load-model', (e: { scene?: THREE.Object3D }) => {
      this.loadedModels++;
      // eine zuvor gemeldete Störung einzelner Kacheln ist vorbei, sobald wieder Kacheln kommen
      if (this.error && this.tileErrorOnly) {
        this.error = null;
        this.tileErrorOnly = false;
      }
      e.scene?.traverse((o) => {
        const mat = (o as THREE.Mesh).material;
        if (Array.isArray(mat)) mat.forEach(patchMaterial);
        else if (mat) patchMaterial(mat);
      });
      this.scheduleCalibration();
      this.onChange();
    });
    tiles.addEventListener('tiles-load-end', () => this.onChange());
    // a tile shown or hidden starts a fade → keep rendering until it is done
    tiles.addEventListener('tile-visibility-change', () => (this.busyUntil = performance.now() + FADE_MS));
    // Die Bibliothek meldet selbst, wann ein neues Bild nötig ist (Fade-Beginn, jeder Fade-Schritt, Fade-Ende). Ohne das blieb
    // das letzte Bild beim Einschalten mitten im Einblenden stehen: Kacheln geladen, aber unsichtbar bis zur nächsten
    // Kamerabewegung bzw. bis 3D → 2D → 3D (Nutzer 01.12.2026)
    tiles.addEventListener('needs-render', () => (this.busyUntil = Math.max(this.busyUntil, performance.now() + 50)));
    tiles.addEventListener('load-error', (e: { tile?: unknown; error?: Error; url?: string | URL }) => {
      const m = e?.error?.message ?? '';
      const where = String(e?.url ?? '').replace(/(key|access_token|session)=[^&]+/g, '$1=…');
      console.warn('[Google 3D] Laden fehlgeschlagen', where, m);
      // Einzelne Kachel (tile gesetzt, nicht die Wurzel): Netzaussetzer, abgelaufene Sitzung oder defekte Datei. Das ist kein
      // Ausfall der ganzen Ebene (Nutzer 01.12.2026: „Google-3D-Kacheln konnten nicht geladen werden.“, obwohl sie luden) –
      // erst wenn noch gar keine Kachel kam und mehrere scheitern
      if (e?.tile && e.tile !== this.tiles.root) {
        this.tileErrors++;
        if (this.loadedModels > 0 || this.tileErrors < 5) return;
        this.tileErrorOnly = true;
      }
      // Cesium ion: Token ungültig, abgelaufen oder ohne Zugriff auf das Asset
      if (source.kind === 'cesium' && /api\.cesium\.com/.test(String(e?.url ?? '')) && /40[0-4]/.test(m)) {
        this.error = 'Google 3D: the Cesium ion token is invalid or has no access to the asset.';
        this.onChange();
        return;
      }
      // 403 seit Ende 2026 meist: Google liefert 3D-Kacheln an Konten im EWR nicht mehr aus (Map Tiles API, EEA-Regeln)
      this.error = /403/.test(m)
        ? 'Google 3D: access denied (403) – Google currently does not offer 3D tiles for accounts in the EEA. Context buildings are shown instead.'
        : /401|400/.test(m)
          ? 'Google 3D: the API key is invalid.'
          : 'Google 3D tiles could not be loaded.';
      this.onChange();
    });
  }

  /** Ausschnitt: Maske = cut − keep + over (lokale Meter, Szene x/y). Leere Listen schalten das Ausschneiden ab. */
  setClip(areas: ClipAreas) {
    const ok = (l?: Point2[][]) => (l ?? []).filter((p) => p.length >= 3);
    const next = { cut: ok(areas.cut), keep: ok(areas.keep), over: ok(areas.over) };
    if (JSON.stringify(next) === JSON.stringify(this.clip)) return;
    this.clip = next;
    for (const c of [...this.fill.children]) {
      const m = c as THREE.Mesh;
      m.geometry.dispose();
      (m.material as THREE.Material).dispose();
      this.fill.remove(c);
    }
    clipUniforms.clipMask.value?.dispose();
    clipUniforms.clipMask.value = null;
    clipUniforms.clipOn.value = 0;
    const filled = [...next.cut, ...next.over];
    if (filled.length) {
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (const p of filled.flat()) {
        minX = Math.min(minX, p.x);
        minY = Math.min(minY, p.y);
        maxX = Math.max(maxX, p.x);
        maxY = Math.max(maxY, p.y);
      }
      const m = CLIP_BUFFER + 2;
      minX -= m;
      minY -= m;
      maxX += m;
      maxY += m;
      const W = maxX - minX;
      const H = maxY - minY;
      const ppm = Math.min(5, 2048 / Math.max(W, H));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(2, Math.ceil(W * ppm));
      canvas.height = Math.max(2, Math.ceil(H * ppm));
      const ctx = canvas.getContext('2d');
      if (ctx) {
        // Maske in Welt-xz: u = (x − minX)/W, v = (z − zMin)/H mit z = −y → Zeile 0 = Norden (größtes y)
        ctx.lineJoin = 'round';
        const draw = (list: Point2[][], color: string, buffer: number) => {
          ctx.fillStyle = color;
          ctx.strokeStyle = color;
          ctx.lineWidth = 2 * buffer * ppm;
          for (const poly of list) {
            ctx.beginPath();
            poly.forEach((p, i) => {
              const px = (p.x - minX) * ppm;
              const py = (maxY - p.y) * ppm;
              if (i) ctx.lineTo(px, py);
              else ctx.moveTo(px, py);
            });
            ctx.closePath();
            ctx.fill();
            if (buffer > 0) ctx.stroke();
          }
        };
        draw(next.cut, '#fff', CLIP_BUFFER); // Maske (Funktionswert, keine Gestaltungsfarbe)
        draw(next.keep, '#000', KEEP_BUFFER);
        draw(next.over, '#fff', CLIP_BUFFER);
        const tex = new THREE.CanvasTexture(canvas);
        tex.flipY = false;
        tex.minFilter = THREE.LinearFilter;
        tex.magFilter = THREE.LinearFilter;
        tex.generateMipmaps = false;
        clipUniforms.clipMask.value = tex;
        clipUniforms.clipRect.value.set(minX, -maxY, W, H);
        clipUniforms.clipOn.value = 1;
      }
      // ebener Boden in den Bereichen: unter einem weggeschnittenen Dach hat das Mesh keinen Boden. Stehen bleibender
      // Bestand bekommt ein Loch, sonst läge die Fläche über seinem Sockel.
      const mat = new THREE.MeshLambertMaterial({ color: PALN.fog75 });
      const shape = (poly: Point2[], holes: Point2[][]) => {
        const sh = new THREE.Shape(poly.map((p) => new THREE.Vector2(p.x, p.y)));
        for (const h of holes) sh.holes.push(new THREE.Path(h.map((p) => new THREE.Vector2(p.x, p.y))));
        return sh;
      };
      const pieces: THREE.Shape[] = [
        ...next.cut.map((poly) => shape(poly, next.keep.filter((k) => k.every((p) => inside(p, poly)) && !next.over.some((o) => overlaps(o, k))))),
        ...next.over.map((poly) => shape(poly, [])),
      ];
      for (const sh of pieces) {
        const g = new THREE.ShapeGeometry(sh);
        g.rotateX(-Math.PI / 2);
        const pos = g.getAttribute('position');
        // Höhe je Ecke vom Szenenboden (3D-Gelände), knapp unter der Schnitthöhe
        for (let i = 0; i < pos.count; i++) pos.setY(i, this.groundAt(pos.getX(i), -pos.getZ(i)) + CLIP_MIN_Y - 0.1);
        pos.needsUpdate = true;
        g.computeVertexNormals();
        const mesh = new THREE.Mesh(g, mat);
        mesh.receiveShadow = true;
        mesh.raycast = () => {};
        this.fill.add(mesh);
      }
    }
    this.onChange();
  }

  /** liegt (x, y) im ausgeschnittenen Bereich (ohne Puffer)? */
  private clipped(p: Point2): boolean {
    const c = this.clip;
    if (c.over.some((q) => inside(p, q))) return true;
    return c.cut.some((q) => inside(p, q)) && !c.keep.some((q) => inside(p, q));
  }

  /**
   * per frame: camera, resolution and the tile traversal. Returns true while the scene has to be redrawn: tiles fade
   * in/out over FADE_MS inside tiles.update() without any event, and the scene only renders on demand – without this
   * the frame stayed at the start of the fade (tiles invisible in 3D until the view was switched).
   */
  update(camera: THREE.Camera, renderer: THREE.WebGLRenderer): boolean {
    // only the active camera: a camera left over from the other view (2D/3D) would keep loading tiles for that view
    if (this.camera !== camera) {
      if (this.camera) this.tiles.deleteCamera(this.camera);
      this.camera = camera;
      this.busyUntil = performance.now() + FADE_MS;
    }
    this.tiles.setCamera(camera);
    this.tiles.setResolutionFromRenderer(camera, renderer);
    camera.updateMatrixWorld();
    this.root.updateMatrixWorld(true);
    this.tiles.update();
    // noch nie kalibriert (z. B. alle Kacheln geladen, aber zu wenige Treffer): weiter versuchen, nicht erst bei der nächsten Kachel
    if (this.calibrations === 0) this.scheduleCalibration();
    // stats exists at runtime (TilesRendererBase) but is missing from the typings
    const stats = (this.tiles as unknown as { stats?: { downloading?: number; parsing?: number } }).stats ?? {};
    if ((stats.downloading ?? 0) > 0 || (stats.parsing ?? 0) > 0) this.busyUntil = performance.now() + FADE_MS;
    return performance.now() < this.busyUntil;
  }
  private camera: THREE.Camera | null = null;
  private busyUntil = 0;
  /** geladene Kachelmodelle und fehlgeschlagene einzelne Kacheln (für die Fehlermeldung, siehe 'load-error') */
  private loadedModels = 0;
  private tileErrors = 0;
  private tileErrorOnly = false;
  /** true while tiles are still downloading, parsing or fading in (set by update()) */
  get loading(): boolean {
    return performance.now() < this.busyUntil;
  }

  private scheduleCalibration() {
    if (this.calibrations > 30 || this.calTimer) return;
    this.calTimer = setTimeout(() => {
      this.calTimer = null;
      this.calibrate();
    }, 250);
  }

  /**
   * Bodenhöhe des Meshes → Szenenboden. Vorher ein einziger Strahl genau am Bezugspunkt: lag dort ein Dach oder ein
   * Baum, sank die ganze Google-Umgebung um diese Höhe ab und der Neubau schwebte (Nutzer 20.11.2026). Jetzt ein Raster
   * von Strahlen um den Bezugspunkt (ohne die ausgeschnittenen Bereiche); der Boden ist ein niedriges Perzentil der
   * Treffer (Straßen und Höfe statt Dächer und Kronen), jeweils gegen den Szenenboden an dieser Stelle gerechnet.
   */
  private calibrate() {
    this.root.updateMatrixWorld(true);
    const ray = new THREE.Raycaster();
    (ray as THREE.Raycaster & { firstHitOnly?: boolean }).firstHitOnly = true;
    const free: number[] = [];
    const all: number[] = [];
    // Raster ±CAL_R und ein zweiter Ring ±2·CAL_R: große Zonen decken das innere Raster sonst fast ganz ab
    for (const R of [CAL_R, 2 * CAL_R])
      for (let i = 0; i < CAL_N; i++)
        for (let j = 0; j < CAL_N; j++) {
          if (R > CAL_R && i > 0 && i < CAL_N - 1 && j > 0 && j < CAL_N - 1) continue; // äußerer Ring: nur der Rand
          const x = -R + (2 * R * i) / (CAL_N - 1);
          const y = -R + (2 * R * j) / (CAL_N - 1);
          ray.set(new THREE.Vector3(x, 2000, -y), new THREE.Vector3(0, -1, 0));
          ray.far = 6000;
          const hit = ray.intersectObject(this.tiles.group, true)[0];
          if (!hit) continue;
          const h = hit.point.y - this.groundAt(x, y);
          all.push(h);
          if (!this.clipped({ x, y })) free.push(h);
        }
    // Messpunkte außerhalb der Ausschnitte bevorzugt; reichen sie nicht, alle Treffer (sonst blieben die Kacheln bei
    // großen Zonen unkalibriert ~150 m über der Szene – von oben unsichtbar, Nutzer 20.11.2026 Mickten)
    const d = free.length >= 5 ? free : all;
    if (d.length < 3) return; // too few tiles yet – the next load tries again
    d.sort((a, b) => a - b);
    const ground = d[Math.floor(CAL_PCT * (d.length - 1))];
    this.root.position.y -= ground;
    this.calibrations++;
    this.onChange();
  }

  /** attribution text required by Google (copyright strings of the visible tiles) */
  attributions(): string {
    const list = this.tiles.getAttributions();
    const parts = list.filter((a) => a.type === 'string').map((a) => String(a.value));
    // Cesium ion verlangt, als Quelle genannt zu werden; seine Attributionen kommen als HTML (Logo, Links)
    if (this.source.kind === 'cesium' && parts.length) parts.push('Cesium ion');
    return [...new Set(parts)].join('; ');
  }

  dispose() {
    if (this.calTimer) clearTimeout(this.calTimer);
    this.setClip({ cut: [] });
    this.tiles.dispose();
    this.draco.dispose();
    this.root.removeFromParent();
    this.fill.removeFromParent();
  }
}

/** grob: teilen sich zwei Polygone Fläche (eine Ecke im anderen)? */
function overlaps(a: Point2[], b: Point2[]): boolean {
  return a.some((p) => inside(p, b)) || b.some((p) => inside(p, a));
}

function inside(p: Point2, poly: Point2[]): boolean {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i];
    const b = poly[j];
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) c = !c;
  }
  return c;
}
