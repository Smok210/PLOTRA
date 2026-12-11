/**
 * Stadtmöbel für die Fußgängerperspektive (Dok. 115 Stufe D, §6.1): Laternen, Bänke, Fahrradbügel und Pflanzkübel auf dem Gehweg
 * vor den Straßenkanten der Grundstücke (`streetHalfWidths`), nur nahe der Kamera. Sie stehen nur für die Aufnahme in der Szene
 * und werden im Bild wie die Bäume der Stufe C verschiebbare Ebenen (kind 'street').
 *
 * Gehweg: zwischen Grundstückskante und Fahrbahn; Breite aus der halben Straßenbreite (Fahrbahn je Richtung ≥ 3,25 m), 1,5…3,5 m.
 */
import * as THREE from 'three';
import type { Point2 } from '../types';

export type StreetItemType = 'lamp' | 'bench' | 'bikeRack' | 'planter';
export interface StreetItem {
  id: string;
  type: StreetItemType;
  /** Fußpunkt (Szenario, m) und Blickrichtung (rad, Szenario: 0 = +x) – Bänke schauen zur Straße */
  at: Point2;
  angle: number;
}
/** Straßenkante: Ring-Kante a → b einer Zone und halbe Straßenbreite; `outward` zeigt zur Straße */
export interface StreetEdgeIn {
  a: Point2;
  b: Point2;
  half: number;
  outward: Point2;
}

export const ITEM_HEIGHT: Record<StreetItemType, number> = { lamp: 4.8, bench: 0.85, bikeRack: 0.8, planter: 1.1 };
const LAMP_STEP = 25;
const REACH = 70;

/** Straßenkanten mit Außennormale aus Zonenringen (Szenario) und ihren halben Straßenbreiten */
export function streetEdges(zones: { ring: Point2[]; halves: number[] }[]): StreetEdgeIn[] {
  const out: StreetEdgeIn[] = [];
  for (const { ring, halves } of zones) {
    let area = 0;
    for (let i = 0; i < ring.length; i++) {
      const p = ring[i]!;
      const q = ring[(i + 1) % ring.length]!;
      area += p.x * q.y - q.x * p.y;
    }
    ring.forEach((a, i) => {
      const h = Number(halves[i]) || 0;
      if (h <= 0) return;
      const b = ring[(i + 1) % ring.length]!;
      const l = Math.hypot(b.x - a.x, b.y - a.y);
      if (l < 4) return;
      const dx = (b.x - a.x) / l;
      const dy = (b.y - a.y) / l;
      // gegen den Uhrzeigersinn: außen = rechts der Laufrichtung
      const outward = area > 0 ? { x: dy, y: -dx } : { x: -dy, y: dx };
      out.push({ a, b, half: h, outward });
    });
  }
  return out;
}

/**
 * Stadtmöbel entlang der Straßenkanten im Umkreis `REACH` um den Standpunkt: Laternen an der Bordkante alle 25 m; dazwischen im
 * Wechsel Bank, Fahrradbügel (drei Bügel) und Pflanzkübel nahe der Grundstückskante, nur bei Gehwegen ab 2,5 m.
 */
export function placeStreetFurniture(edges: StreetEdgeIn[], eye: Point2, reach = REACH): StreetItem[] {
  const items: StreetItem[] = [];
  let n = 0;
  const near = (p: Point2) => Math.hypot(p.x - eye.x, p.y - eye.y) <= reach;
  edges.forEach((e, ei) => {
    const l = Math.hypot(e.b.x - e.a.x, e.b.y - e.a.y);
    const d = { x: (e.b.x - e.a.x) / l, y: (e.b.y - e.a.y) / l };
    const pave = Math.max(1.5, Math.min(3.5, e.half - 3.25));
    const at = (s: number, off: number): Point2 => ({ x: e.a.x + d.x * s + e.outward.x * off, y: e.a.y + d.y * s + e.outward.y * off });
    const toStreet = Math.atan2(e.outward.y, e.outward.x);
    const along = Math.atan2(d.y, d.x);
    for (let s = 6, k = 0; s < l - 3; s += LAMP_STEP, k++) {
      const lamp = at(s, pave - 0.45);
      if (near(lamp)) items.push({ id: `sf${ei}-${n++}`, type: 'lamp', at: lamp, angle: toStreet });
      if (pave < 2.5) continue;
      const m = s + LAMP_STEP / 2;
      if (m > l - 3) break;
      const kind: StreetItemType = (['bench', 'bikeRack', 'planter'] as const)[(k + ei) % 3]!;
      if (kind === 'bench') {
        const p = at(m, 0.7);
        if (near(p)) items.push({ id: `sf${ei}-${n++}`, type: 'bench', at: p, angle: toStreet });
      } else if (kind === 'bikeRack') {
        for (let j = -1; j <= 1; j++) {
          const p = at(m + j * 0.9, pave - 1.2);
          if (near(p)) items.push({ id: `sf${ei}-${n++}`, type: 'bikeRack', at: p, angle: toStreet });
        }
      } else {
        const p = at(m, 0.8);
        if (near(p)) items.push({ id: `sf${ei}-${n++}`, type: 'planter', at: p, angle: along });
      }
    }
  });
  return items;
}

/** Gehwegpunkte zum Beleben (Dok. 117 E5): Mitte des Gehwegs alle 3 m, im Umkreis `reach` um den Standpunkt */
export function walkPoints(edges: StreetEdgeIn[], eye: Point2, reach = 45): Point2[] {
  const out: Point2[] = [];
  for (const e of edges) {
    const l = Math.hypot(e.b.x - e.a.x, e.b.y - e.a.y);
    const d = { x: (e.b.x - e.a.x) / l, y: (e.b.y - e.a.y) / l };
    const mid = Math.max(1.5, Math.min(3.5, e.half - 3.25)) / 2;
    for (let s = 1.5; s < l - 1; s += 3) {
      const p = { x: e.a.x + d.x * s + e.outward.x * mid, y: e.a.y + d.y * s + e.outward.y * mid };
      if (Math.hypot(p.x - eye.x, p.y - eye.y) <= reach) out.push(p);
    }
  }
  return out;
}

const CLAY = { metal: '#7d7f82', wood: '#b49a78', stone: '#a9a49b', green: '#8fa477' };

/**
 * Körper der Stadtmöbel; je Stück eine Gruppe mit userData { streetItem: id, type, foot: Weltfuß, height } – Lage in Welt (three:
 * x, Höhe, −y) über `heightAt` (Gelände).
 */
export function buildStreetFurniture(items: StreetItem[], heightAt: (p: Point2) => number): THREE.Group[] {
  const mats = new Map<string, THREE.MeshLambertMaterial>();
  const mat = (c: string) => {
    let m = mats.get(c);
    if (!m) mats.set(c, (m = new THREE.MeshLambertMaterial({ color: c })));
    return m;
  };
  const box = (g: THREE.Group, w: number, h: number, d: number, x: number, y: number, z: number, c: string) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat(c));
    m.position.set(x, y + h / 2, z);
    m.castShadow = true;
    g.add(m);
  };
  return items.map((it) => {
    const g = new THREE.Group();
    const y0 = heightAt(it.at);
    g.position.set(it.at.x, y0, -it.at.y);
    // lokal: +x = Blickrichtung (Szenario-Winkel), three dreht um y gegen den Uhrzeigersinn von oben (Szenario y = −z)
    g.rotation.y = it.angle;
    switch (it.type) {
      case 'lamp': {
        const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.08, 4.6, 10), mat(CLAY.metal));
        pole.position.y = 2.3;
        g.add(pole);
        box(g, 0.6, 0.12, 0.25, 0.25, 4.6, 0, CLAY.metal);
        break;
      }
      case 'bench':
        box(g, 0.45, 0.06, 1.8, 0, 0.42, 0, CLAY.wood);
        box(g, 0.06, 0.4, 1.8, -0.22, 0.48, 0, CLAY.wood);
        box(g, 0.4, 0.42, 0.08, 0, 0, -0.8, CLAY.metal);
        box(g, 0.4, 0.42, 0.08, 0, 0, 0.8, CLAY.metal);
        break;
      case 'bikeRack': {
        // Anlehnbügel quer zur Bordkante: zwei Pfosten und Bogen oben
        box(g, 0.05, 0.75, 0.05, -0.35, 0, 0, CLAY.metal);
        box(g, 0.05, 0.75, 0.05, 0.35, 0, 0, CLAY.metal);
        box(g, 0.75, 0.05, 0.05, 0, 0.75, 0, CLAY.metal);
        break;
      }
      case 'planter': {
        box(g, 1.6, 0.5, 0.8, 0, 0, 0, CLAY.stone);
        const bush = new THREE.Mesh(new THREE.SphereGeometry(0.5, 12, 8), mat(CLAY.green));
        bush.scale.set(1.5, 0.75, 0.75);
        bush.position.y = 0.75;
        g.add(bush);
        break;
      }
    }
    g.userData.streetItem = it.id;
    g.userData.type = it.type;
    g.userData.foot = new THREE.Vector3(it.at.x, y0, -it.at.y);
    g.userData.height = ITEM_HEIGHT[it.type];
    g.userData.category = 'street-furniture';
    return g;
  });
}
