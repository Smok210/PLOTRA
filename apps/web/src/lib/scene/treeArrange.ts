/**
 * Bäume im Rendering verschieben (Dok. 115 Stufe C): Bildpunkt ↔ Boden über die Projektion der Aufnahme. Ein Baum, der nach hinten
 * gezogen wird, wird kleiner – so viel, wie er im Modell an dieser Stelle wäre. Bildkoordinaten 0…1, Welt = three (y oben).
 */
import * as THREE from 'three';

export interface TreeLayerView {
  key: number;
  id: string | null;
  kind: 'scenario' | 'context' | 'furniture' | 'street' | 'person' | 'car' | 'object';
  type?: string;
  foot: { x: number; y: number };
  top: { x: number; y: number };
  world: { x: number; y: number; z: number };
  height: number;
  bbox: { x: number; y: number; w: number; h: number };
  url: string;
  /** Dok. 117: false = neu gepflanzt, kommt erst beim Speichern ins Bild */
  placed?: boolean;
}

/**
 * Pflanzstelle (Dok. 117 E4): Klick im Bild → Weltfuß auf der Bodenhöhe der vorhandenen Objekte und Bildhöhe eines Baums von `height` m;
 * null über dem Horizont.
 */
export function plantAt(vp: THREE.Matrix4, x: number, y: number, groundY: number, height: number): { world: { x: number; y: number; z: number }; heightFrac: number } | null {
  const w = unproject(vp, x, y, groundY);
  if (!w) return null;
  const heightFrac = pixelHeight(vp, w, height);
  if (!(heightFrac > 0.005)) return null;
  return { world: { x: w.x, y: w.y, z: w.z }, heightFrac: Math.min(1.4, heightFrac) };
}

export interface TreeMove {
  key: number;
  x: number;
  y: number;
  scale: number;
  world: { x: number; y: number; z: number };
}

export function project(vp: THREE.Matrix4, v: THREE.Vector3): { x: number; y: number } {
  const p = v.clone().applyMatrix4(vp);
  return { x: (p.x + 1) / 2, y: (1 - p.y) / 2 };
}

/** Sehstrahl durch den Bildpunkt mit der waagerechten Ebene y = planeY schneiden; null, wenn der Strahl sie nicht trifft (Himmel) */
export function unproject(vp: THREE.Matrix4, x: number, y: number, planeY: number): THREE.Vector3 | null {
  const inv = vp.clone().invert();
  const ndc = (z: number) => new THREE.Vector3(x * 2 - 1, 1 - y * 2, z).applyMatrix4(inv);
  const a = ndc(-1);
  const b = ndc(1);
  const dy = b.y - a.y;
  if (Math.abs(dy) < 1e-9) return null;
  const t = (planeY - a.y) / dy;
  if (t < 0) return null;
  return a.lerp(b, t);
}

/** Bildhöhe eines Baums der Höhe h mit Fuß in `w` (Anteil der Bildhöhe) */
export const pixelHeight = (vp: THREE.Matrix4, w: THREE.Vector3, h: number) => Math.abs(project(vp, w).y - project(vp, w.clone().setY(w.y + h)).y);

/** Baum mit dem Fuß an den Bildpunkt (x, y) ziehen: neuer Weltfuß und Maßstab gegenüber dem Ausgangsbild; null über dem Horizont */
export function moveTree(vp: THREE.Matrix4, t: Pick<TreeLayerView, 'key' | 'world' | 'height'>, x: number, y: number): TreeMove | null {
  const w = unproject(vp, x, y, t.world.y);
  if (!w) return null;
  const h0 = pixelHeight(vp, new THREE.Vector3(t.world.x, t.world.y, t.world.z), t.height);
  const h1 = pixelHeight(vp, w, t.height);
  if (!(h0 > 0) || !(h1 > 0)) return null;
  const scale = Math.min(6, Math.max(0.15, h1 / h0));
  return { key: t.key, x, y, scale, world: { x: w.x, y: w.y, z: w.z } };
}

/** Rahmen eines verschobenen Baums (wie der Server: Fuß bleibt an derselben Stelle im Rahmen) */
export function movedBox(t: Pick<TreeLayerView, 'bbox' | 'foot'>, m: { x: number; y: number; scale: number }) {
  return { x: m.x + (t.bbox.x - t.foot.x) * m.scale, y: m.y + (t.bbox.y - t.foot.y) * m.scale, w: t.bbox.w * m.scale, h: t.bbox.h * m.scale };
}

/** Weltfuß (three) → Szenariokoordinaten (toV3(x, y, z) = (x, z, −y)) */
export const toScenario = (w: { x: number; z: number }) => ({ x: w.x, y: -w.z });
