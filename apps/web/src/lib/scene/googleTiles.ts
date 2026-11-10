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
    tiles.registerPlugin(new TilesFadePlugin());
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

  /** per frame: camera, resolution and the tile traversal */
  update(camera: THREE.Camera, renderer: THREE.WebGLRenderer) {
    this.tiles.setCamera(camera);
    this.tiles.setResolutionFromRenderer(camera, renderer);
    camera.updateMatrixWorld();
    this.root.updateMatrixWorld(true);
    this.tiles.update();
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
