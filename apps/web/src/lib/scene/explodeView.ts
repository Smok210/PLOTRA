// Explosionsaxonometrie in der Szene (27.11.2026): Nachbearbeitung der fertig aufgebauten Gebäude, kein Neuaufbau.
//
// Je eigenem Gebäude (Gruppen mit userData.isBuilding in `objects`, Wandschicht-Gruppen mit userData.solidOf in `facades`):
// - Meshes und Linien, die ganz in einem Geschoss liegen (Wohnungen, Nutzungs-/Geschossblöcke, Dach über dem obersten
//   Geschoss), werden als Ganzes angehoben (position.y);
// - geschossübergreifende (Baukörper-Volumen, Treppenhauskern, unsichtbare Schattenwerfer, Wandschicht, Kantenzüge) werden
//   einmal an den Geschossgrenzen geschnitten (explode.ts). Die Stücke hängen als Kinder am Original, teilen dessen Material
//   und userData (Auswahl, Abschnittswahl und Sichtbarkeit wirken weiter); das Original zeichnet nichts (drawRange 0) und
//   trifft keine Strahlen.
// Der Schieberegler bewegt danach nur noch position.y – ohne neue Geometrie. Aus: Stücke entfernen, Originale zurücksetzen.
// Kontaktschatten, Boden und Umgebung bleiben, wie sie sind.
import * as THREE from 'three';
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js';
import { easeSpacing, singleStorey, sliceByStorey, splitSegmentsByStorey, storeyLift, type StoreyLevels } from './explode';

interface Prep {
  /** Abschnittsgrenzen, nach denen das Objekt eingeteilt ist */
  lv: StoreyLevels;
  /** ganzes Objekt in einem Geschoss: dessen Index; sonst null (Stücke) */
  whole: number | null;
  baseY: number;
  raycast: THREE.Object3D['raycast'];
  drawCount: number;
}

const noRaycast: THREE.Object3D['raycast'] = () => {};
/** hängt das Objekt noch in einer Szene? (nach einem Neuaufbau nicht mehr) */
function attached(o: THREE.Object3D): boolean {
  let r = o;
  while (r.parent) r = r.parent;
  return (r as THREE.Scene).isScene === true;
}

export class ExplodeView {
  /** Ebenenabstand (m je Geschoss), auf den hingeglitten wird; 0 = aus */
  target = 0;
  private current = 0;
  private last = 0;
  private prepared = new Set<THREE.Object3D>();
  private needsPrep = true;

  /** `levels(id)`: Geschossgrenzen des Gebäudes (Schlüssel blockIndex, −1 = ganzes Gebäude) */
  constructor(private levels: (id: string) => Map<number, StoreyLevels> | undefined) {}

  get active(): boolean {
    return this.target > 0 || this.current > 0;
  }

  /** Ebenenabstand setzen (0 = Explosion aus) */
  set(spacing: number) {
    this.target = Math.max(0, spacing);
    this.needsPrep = true;
  }

  /** Gebäude oder Wandschicht neu aufgebaut: beim nächsten Bild neue Objekte einteilen */
  invalidate() {
    this.needsPrep = true;
  }

  /**
   * Je Bild: Abstand angleichen, neue Objekte einteilen, Anhebungen setzen. Liefert true, wenn neu gezeichnet werden muss.
   * `roots`: die Gruppen der Gebäude und der Wandschicht.
   */
  step(roots: Iterable<THREE.Object3D>, now = performance.now()): boolean {
    const dt = this.last ? Math.min(100, now - this.last) : 16;
    this.last = now;
    if (!this.active && !this.prepared.size) return false;
    const before = this.current;
    this.current = easeSpacing(this.current, this.target, dt);
    const moved = before !== this.current;
    if (!moved && !this.needsPrep) return false;
    if (this.current === 0 && this.target === 0) {
      this.restoreAll();
      return true;
    }
    if (this.needsPrep) {
      this.needsPrep = false;
      // entsorgte Objekte (Neuaufbau) vergessen
      for (const o of this.prepared) if (!attached(o)) this.prepared.delete(o);
      for (const r of roots) this.prepRoot(r);
    }
    for (const o of this.prepared) this.place(o);
    return true;
  }

  /** alle Stücke entfernen, Originale zurücksetzen */
  restoreAll() {
    for (const o of this.prepared) this.restore(o);
    this.prepared.clear();
    this.current = 0;
  }

  private prepRoot(root: THREE.Object3D) {
    const id = (root.userData.isBuilding ? root.userData.objectId : root.userData.solidOf) as string | undefined;
    if (!id) return;
    const lvs = this.levels(id);
    if (!lvs) return;
    const isFacade = !root.userData.isBuilding;
    const list: THREE.Object3D[] = [];
    root.traverse((o) => {
      if (o === root || o.userData.explodeSlice || o.userData.explode || !(o as THREE.Mesh).isMesh) return;
      if (o.userData.category === 'contact-shadow') return;
      list.push(o);
    });
    for (const o of list) this.prep(o, lvs.get(o.userData.blockIndex ?? -1) ?? lvs.get(-1)!, isFacade);
  }

  private prep(o: THREE.Object3D, lv: StoreyLevels, isFacade: boolean) {
    const mesh = o as THREE.Mesh;
    const isLine = !!(o as LineSegments2).isLineSegments2;
    const g = mesh.geometry as THREE.BufferGeometry;
    let yMin = Infinity;
    let yMax = -Infinity;
    let segs: Float32Array | null = null;
    let pos: ArrayLike<number> | null = null;
    if (isLine) {
      const start = g.getAttribute('instanceStart') as THREE.InterleavedBufferAttribute | undefined;
      if (!start) return;
      segs = new Float32Array(start.data.array as ArrayLike<number>);
      for (let i = 1; i < segs.length; i += 3) (yMin = Math.min(yMin, segs[i]!)), (yMax = Math.max(yMax, segs[i]!));
    } else {
      const geo = g.index ? g.toNonIndexed() : g;
      const pa = geo.getAttribute('position');
      if (!pa) return;
      pos = Float32Array.from(pa.array as ArrayLike<number>);
      if (geo !== g) geo.dispose();
      for (let i = 1; i < pos.length; i += 3) (yMin = Math.min(yMin, pos[i]!)), (yMax = Math.max(yMax, pos[i]!));
    }
    if (!Number.isFinite(yMin)) return;
    // Dach (über dem obersten Geschoss) und Geschossteile: als Ganzes
    const whole = o.userData.category === 'building-roof' ? singleStorey(lv, Math.max(yMin, lv.z[lv.z.length - 1]!), yMax + 1) : singleStorey(lv, yMin, yMax);
    const p: Prep = { lv, whole, baseY: o.position.y, raycast: o.raycast, drawCount: g.drawRange.count };
    o.userData.explode = p;
    this.prepared.add(o);
    if (whole !== null) return;
    // geschossübergreifend: Stücke je Geschoss als Kinder
    const slices: [number, THREE.Object3D][] = [];
    if (isLine && segs) {
      for (const [k, s] of splitSegmentsByStorey(segs, lv)) {
        const lg = new LineSegmentsGeometry();
        lg.setPositions(s);
        slices.push([k, new LineSegments2(lg, (o as LineSegments2).material)]);
      }
    } else if (pos) {
      // geschlossene Körper mit Deckeln; Wandschicht (offene Flächen) ohne
      const caps = !isFacade && String(o.userData.category ?? '').startsWith('building');
      for (const [k, arr] of sliceByStorey(pos, lv, caps)) {
        const sg = new THREE.BufferGeometry();
        sg.setAttribute('position', new THREE.BufferAttribute(arr, 3));
        sg.computeVertexNormals();
        // Holzmaserung u. ä.: Zusatzattribute fehlen den Stücken; das Material kommt ohne sie aus (Standardwert)
        const m = new THREE.Mesh(sg, mesh.material);
        m.castShadow = mesh.castShadow;
        m.receiveShadow = mesh.receiveShadow;
        slices.push([k, m]);
      }
    }
    for (const [k, s] of slices) {
      s.userData = { ...o.userData, explode: undefined, explodeSlice: true, explodeStorey: k };
      s.renderOrder = o.renderOrder;
      // Linien treffen nie (Auswahl über die Flächen); eigene Ausnahmen des Originals (Wandschicht) übernehmen
      if (isLine) s.raycast = noRaycast;
      else if (Object.prototype.hasOwnProperty.call(o, 'raycast')) s.raycast = o.raycast;
      o.add(s);
    }
    g.setDrawRange(0, 0);
    o.raycast = noRaycast;
  }

  private place(o: THREE.Object3D) {
    const p = o.userData.explode as Prep | undefined;
    if (!p) return;
    if (p.whole !== null) {
      o.position.y = p.baseY + storeyLift(p.lv, p.whole, this.current);
      return;
    }
    for (const c of o.children) {
      if (!c.userData.explodeSlice) continue;
      c.position.y = storeyLift(p.lv, c.userData.explodeStorey as number, this.current);
      // Material folgt dem Original (Auswahl, Modellart tauschen Materialien aus)
      (c as THREE.Mesh).material = (o as THREE.Mesh).material;
    }
  }

  private restore(o: THREE.Object3D) {
    const p = o.userData.explode as Prep | undefined;
    if (!p) return;
    delete o.userData.explode;
    if (p.whole !== null) {
      o.position.y = p.baseY;
      return;
    }
    for (const c of [...o.children]) {
      if (!c.userData.explodeSlice) continue;
      o.remove(c);
      (c as THREE.Mesh).geometry?.dispose();
    }
    (o as THREE.Mesh).geometry.setDrawRange(0, p.drawCount);
    o.raycast = p.raycast;
  }
}
