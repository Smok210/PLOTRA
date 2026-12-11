/**
 * Aufnahme der Innenansicht (Dok. 115 Stufe D): Lehmbild des Raums mit dem echten Ausblick hinter den Fenstern, Linienzeichnung,
 * Möbelkarte und Ansicht ohne Möbel (verschiebbare Möbel wie die Bäume der Stufe C), Projektion der Kamera und Angaben für den Prompt.
 */
import * as THREE from 'three';
import { buildInterior, compassOf, compassWord, interiorCamera, interiorViews, modelToWorld, objectColour, roomFace, type InteriorObject, type InteriorTarget } from './interiorScene';
import { fpWallPoint } from '../workspace/floorPlanDto';

export interface InteriorShot {
  image: string;
  lines: string;
  treeMap?: string;
  withoutTrees?: string;
  trees?: InteriorObject[];
  viewProj: number[];
  /** Angaben für den Prompt */
  interior: {
    roomType: string;
    roomLabel: string;
    areaM2: number;
    clearHeightM: number;
    floorIndex: number;
    viewDirection: string;
    windowFacings: string[];
    furniture: string[];
    hasView: boolean;
  };
  views: number;
}

const toUrl = (px: Uint8ClampedArray, w: number, h: number) => {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  c.getContext('2d')!.putImageData(new ImageData(px, w, h), 0, 0);
  return c.toDataURL('image/png');
};

/**
 * `renderer` = der WebGLRenderer der Szene; `outlook(cam)` zeichnet die Außenszene mit dieser Kamera (ohne das eigene Gebäude) in ein
 * Canvas der Größe width × height, oder null (dann heller Himmel).
 */
export function captureInterior(
  renderer: THREE.WebGLRenderer,
  t: InteriorTarget,
  viewIndex: number,
  width: number,
  height: number,
  outlook: (cam: THREE.PerspectiveCamera) => HTMLCanvasElement | null,
): InteriorShot | null {
  const views = interiorViews(t.part, t.roomId);
  if (!views.length) return null;
  const v = views[((viewIndex % views.length) + views.length) % views.length]!;
  const cam = interiorCamera(t, v, width / height);
  const b = buildInterior(t);
  const css = new THREE.Vector2();
  renderer.getSize(css);
  const ratio = renderer.getPixelRatio();
  const prevTarget = renderer.getRenderTarget();
  const prevTone = renderer.toneMapping;
  const outside = outlook(cam);
  const tex = outside ? new THREE.CanvasTexture(outside) : null;
  if (tex) tex.colorSpace = THREE.SRGBColorSpace;
  const rt = new THREE.WebGLRenderTarget(width, height, { samples: 0, depthBuffer: true });
  const disposables: { dispose(): void }[] = [rt];
  try {
    renderer.setPixelRatio(1);
    renderer.setSize(width, height, false);
    renderer.toneMapping = THREE.NoToneMapping;
    const shot = () => {
      renderer.setRenderTarget(null);
      renderer.render(b.scene, cam);
      return renderer.domElement.toDataURL('image/png');
    };
    // 1) Lehmbild: Glas aus, dahinter der Ausblick
    for (const g of b.glass) g.visible = false;
    b.scene.background = tex ?? new THREE.Color('#dfe8ee');
    const image = shot();
    // 2) ohne Möbel (Schatten- und Lückenvergleich)
    for (const f of b.furniture) f.visible = false;
    const withoutTrees = shot();
    for (const f of b.furniture) f.visible = true;

    // 3) Linienzeichnung: Flächen weiß, Kanten schwarz
    const white = new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide });
    const ink = new THREE.LineBasicMaterial({ color: 0x000000 });
    disposables.push(white, ink);
    const saved: [THREE.Mesh | THREE.LineSegments, THREE.Material | THREE.Material[]][] = [];
    b.scene.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) saved.push([m, m.material]), (m.material = white);
      else if ((o as THREE.LineSegments).isLineSegments) saved.push([o as THREE.LineSegments, (o as THREE.LineSegments).material]), ((o as THREE.LineSegments).material = ink);
    });
    b.scene.background = new THREE.Color(0xffffff);
    const lines = shot();
    for (const [o, m] of saved.splice(0)) o.material = m as never;

    // 4) Möbelkarte: jedes Möbel in seiner Kennfarbe, alles andere schwarz
    const black = new THREE.MeshBasicMaterial({ color: 0x000000, toneMapped: false, side: THREE.DoubleSide });
    disposables.push(black);
    const keyOf = new Map<THREE.Object3D, number>();
    b.furniture.forEach((f, i) => keyOf.set(f, i + 1));
    const edges: THREE.Object3D[] = [];
    b.scene.traverse((o) => {
      if ((o as THREE.LineSegments).isLineSegments) return void (edges.push(o), (o.visible = false));
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      const k = m.parent ? keyOf.get(m.parent) : undefined;
      const mat = k ? new THREE.MeshBasicMaterial({ color: objectColour(k), toneMapped: false, side: THREE.DoubleSide }) : black;
      if (k) disposables.push(mat);
      saved.push([m, m.material]);
      m.material = mat;
    });
    b.scene.background = new THREE.Color(0, 0, 0);
    renderer.setRenderTarget(rt);
    renderer.render(b.scene, cam);
    const buf = new Uint8Array(width * height * 4);
    renderer.readRenderTargetPixels(rt, 0, 0, width, height, buf);
    for (const [o, m] of saved.splice(0)) o.material = m as never;
    for (const e of edges) e.visible = true;
    const px = new Uint8ClampedArray(buf.length);
    const row = width * 4;
    for (let y = 0; y < height; y++) px.set(buf.subarray((height - 1 - y) * row, (height - y) * row), y * row);
    for (let i = 3; i < px.length; i += 4) px[i] = 255;
    const seen = new Map<number, number>();
    for (let i = 0; i < px.length; i += 4) if (px[i + 2] === 200) seen.set((px[i]! << 8) | px[i + 1]!, (seen.get((px[i]! << 8) | px[i + 1]!) ?? 0) + 1);

    // 5) Möbel mit Bildlage (nur sichtbare: mindestens 0,05 % des Bilds)
    const vp = new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    const toImg = (p: THREE.Vector3) => {
      const q = p.clone().applyMatrix4(vp);
      return { x: (q.x + 1) / 2, y: (1 - q.y) / 2 };
    };
    const trees: InteriorObject[] = [];
    const types: string[] = [];
    b.furniture.forEach((f, i) => {
      const k = i + 1;
      if ((seen.get(k) ?? 0) < width * height * 0.0005) return;
      const c = f.userData.center as [number, number];
      const foot = modelToWorld(t, c, t.floorY);
      const h = f.userData.height as number;
      trees.push({ key: k, id: f.userData.furnitureId, kind: 'furniture', type: f.userData.type, foot: toImg(foot), top: toImg(foot.clone().setY(foot.y + h)), world: { x: foot.x, y: foot.y, z: foot.z }, height: h });
      types.push(f.userData.type);
    });

    // Fenster des Raums: Himmelsrichtung nach außen (vom Raummittelpunkt zum Fenster)
    const face = roomFace(t.part, t.roomId);
    const ring = (face?.clear.length ? face.clear : face?.axis ?? []) as [number, number][];
    const mid = ring.length ? ring.reduce((a, p) => [a[0] + p[0] / ring.length, a[1] + p[1] / ring.length], [0, 0]) : [0, 0];
    const centre = modelToWorld(t, mid as [number, number], 0);
    const facings = new Set<string>();
    const walls = new Map(t.part.walls.map((w) => [w.id, w]));
    for (const w of t.part.windows) {
      const wall = walls.get(w.wallId);
      if (!wall || (w.roomId !== t.roomId && !(w.roomId == null && face?.wallIds.includes(w.wallId)))) continue;
      facings.add(compassWord(compassOf(modelToWorld(t, fpWallPoint(wall, w.t), 0).sub(centre))));
    }
    return {
      image,
      lines,
      ...(trees.length ? { treeMap: toUrl(px, width, height), withoutTrees, trees } : {}),
      viewProj: vp.toArray(),
      interior: {
        roomType: t.roomType,
        roomLabel: t.roomLabel,
        areaM2: Math.round(t.areaM2 * 10) / 10,
        clearHeightM: Math.round(b.H * 100) / 100,
        floorIndex: t.floorIndex,
        viewDirection: compassWord(compassOf(cam.getWorldDirection(new THREE.Vector3()))),
        windowFacings: [...facings],
        furniture: types,
        hasView: !!outside,
      },
      views: views.length,
    };
  } finally {
    renderer.setRenderTarget(prevTarget);
    renderer.toneMapping = prevTone;
    renderer.setPixelRatio(ratio);
    renderer.setSize(css.x, css.y, false);
    tex?.dispose();
    for (const d of disposables) d.dispose();
    b.scene.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh || (o as THREE.LineSegments).isLineSegments) {
        m.geometry.dispose();
        (Array.isArray(m.material) ? m.material : [m.material]).forEach((x) => x.dispose());
      }
    });
  }
}
