// Google Photorealistic 3D Tiles – Map Tiles API with the user's own key (VITE_GOOGLE_MAPS_API_KEY).
// The tiles are re-centred on the project's reference point (ReorientationPlugin: +Y up, Z north, X west) and turned by
// 180° about Y into the scene frame (X east, −Z north). Their ground height is matched to the scene's 0 by a ray down at
// the reference point while the tiles load. Tiles are streamed only (no caching beyond the session, Google terms); the
// attribution from the tiles has to stay visible.
import * as THREE from 'three';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { TilesRenderer } from '3d-tiles-renderer';
import { GLTFExtensionsPlugin, GoogleCloudAuthPlugin, ReorientationPlugin, TilesFadePlugin } from '3d-tiles-renderer/plugins';

const DEG = Math.PI / 180;
/** fade time of a tile plus a margin: the scene keeps rendering this long after the last load/visibility change */
const FADE_MS = 350;

export class GoogleTiles {
  readonly root = new THREE.Group();
  private tiles: TilesRenderer;
  private draco = new DRACOLoader().setDecoderPath('https://www.gstatic.com/draco/versioned/decoders/1.5.7/');
  private calibrations = 0;
  error: string | null = null;

  constructor(
    key: string,
    ref: [number, number],
    private onChange: () => void,
  ) {
    const tiles = new TilesRenderer();
    tiles.registerPlugin(new GoogleCloudAuthPlugin({ apiToken: key, autoRefreshToken: true }));
    tiles.registerPlugin(new GLTFExtensionsPlugin({ dracoLoader: this.draco }));
    tiles.registerPlugin(new TilesFadePlugin({ fadeDuration: FADE_MS - 100 }));
    tiles.registerPlugin(new ReorientationPlugin({ lat: ref[1] * DEG, lon: ref[0] * DEG, height: 0, recenter: true }));
    tiles.errorTarget = 8;
    this.tiles = tiles;
    this.root.name = 'google-3d-tiles';
    this.root.rotation.y = Math.PI;
    this.root.add(tiles.group);
    tiles.addEventListener('load-model', () => {
      this.calibrate();
      this.onChange();
    });
    tiles.addEventListener('tiles-load-end', () => this.onChange());
    // a tile shown or hidden starts a fade → keep rendering until it is done
    tiles.addEventListener('tile-visibility-change', () => (this.busyUntil = performance.now() + FADE_MS));
    tiles.addEventListener('load-error', (e: { error?: Error }) => {
      const m = e?.error?.message ?? '';
      this.error = /403/.test(m)
        ? 'Google 3D: access denied (403) – enable the Map Tiles API for this key in the Google Cloud Console and check its restrictions.'
        : /401|400/.test(m)
          ? 'Google 3D: the API key is invalid.'
          : 'Google 3D tiles could not be loaded.';
      this.onChange();
    });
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
    // stats exists at runtime (TilesRendererBase) but is missing from the typings
    const stats = (this.tiles as unknown as { stats?: { downloading?: number; parsing?: number } }).stats ?? {};
    if ((stats.downloading ?? 0) > 0 || (stats.parsing ?? 0) > 0) this.busyUntil = performance.now() + FADE_MS;
    return performance.now() < this.busyUntil;
  }
  private camera: THREE.Camera | null = null;
  private busyUntil = 0;
  /** true while tiles are still downloading, parsing or fading in (set by update()) */
  get loading(): boolean {
    return performance.now() < this.busyUntil;
  }

  /** ground height at the reference point → scene height 0 (repeated while finer tiles come in) */
  private calibrate() {
    if (this.calibrations > 40) return;
    this.root.updateMatrixWorld(true);
    const ray = new THREE.Raycaster(new THREE.Vector3(0, 2000, 0), new THREE.Vector3(0, -1, 0), 0, 6000);
    const hit = ray.intersectObject(this.tiles.group, true)[0];
    if (!hit) return;
    this.root.position.y -= hit.point.y;
    this.calibrations++;
  }

  /** attribution text required by Google (copyright strings of the visible tiles) */
  attributions(): string {
    const list = this.tiles.getAttributions();
    return list
      .filter((a) => a.type === 'string')
      .map((a) => String(a.value))
      .join('; ');
  }

  dispose() {
    this.tiles.dispose();
    this.draco.dispose();
    this.root.removeFromParent();
  }
}
