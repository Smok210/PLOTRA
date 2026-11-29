// Brückendecks als Körper für die 3D-Szene (Prototyp 29.11.2026, API: lib/bridges.ts).
// Jedes Deck: Oberseite nach dem Höhenprofil entlang der Achse, Unterseite um die Konstruktionshöhe tiefer, Seitenflächen
// und eine Brüstung an den Längsseiten. Höhen absolut (m ü. NHN) minus dem Datum der Szene (Höhe am Bezugspunkt), also
// im selben System wie das Relief aus dem amtlichen DGM. Ohne Relief gibt es keine Decks (sie hingen sonst in der Luft).
import * as THREE from 'three';
import { lonLatToLocal } from '../util/geo';
import { subdivideFlat } from './relief';

export interface BridgeDeck {
  id: string;
  kind: 'rail' | 'road' | 'path';
  name?: string;
  ring: [number, number][];
  axis: { origin: [number, number]; dir: [number, number] };
  profile: [number, number][];
  thickness: number;
  parapet: number;
  clearance: number;
  source: string;
}

type P = { x: number; y: number };

const TOP: Record<BridgeDeck['kind'], number> = { rail: 0x8c8780, road: 0x9a9a98, path: 0xb9b4aa };
const SIDE = 0xd9d6cf;
const PARAPET = 0xc9c5bd;

/** Höhe der Oberkante bei Achsenkoordinate s (linear, an den Enden fortgesetzt) */
function profileAt(prof: [number, number][], s: number): number {
  if (s <= prof[0][0]) return prof[0][1];
  for (let i = 1; i < prof.length; i++) if (s <= prof[i][0]) {
    const [s0, z0] = prof[i - 1];
    const [s1, z1] = prof[i];
    return z0 + ((z1 - z0) * (s - s0)) / Math.max(1e-6, s1 - s0);
  }
  return prof[prof.length - 1][1];
}

function inside(p: P, r: P[]): boolean {
  let c = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++)
    if (r[i].y > p.y !== r[j].y > p.y && p.x < ((r[j].x - r[i].x) * (p.y - r[i].y)) / (r[j].y - r[i].y) + r[i].x) c = !c;
  return c;
}

/** Körper aller Decks; `ref` Bezugspunkt der Szene [lon, lat], `datum` Höhe (m ü. NHN) bei Szenenhöhe 0 */
export function buildBridgeDecks(decks: BridgeDeck[], ref: [number, number], datum: number, clipping: THREE.Plane[] = []): THREE.Group {
  const grp = new THREE.Group();
  grp.userData.category = 'bridges';
  const pos: number[] = [];
  const col: number[] = [];
  const topPos: number[] = [];
  const c = new THREE.Color();
  const tri = (a: number[], b: number[], d: number[], color: number) => {
    pos.push(...a, ...b, ...d);
    c.setHex(color);
    for (let k = 0; k < 3; k++) col.push(c.r, c.g, c.b);
  };
  const quad = (a: number[], b: number[], d: number[], e: number[], color: number) => {
    tri(a, b, d, color);
    tri(a, d, e, color);
  };
  const rings = decks.map((d) => d.ring.map(([lon, lat]) => lonLatToLocal(lon, lat, ref)));
  // Nachbardeck direkt neben einer Längsseite (parallele Teilbrücken je Gleis): dort keine Brüstung
  const besideOther = (self: number, p: P) => rings.some((r, k) => k !== self && r.length >= 3 && inside(p, r));
  for (const [di, dk] of decks.entries()) {
    if (dk.ring.length < 3 || dk.profile.length < 2) continue;
    const o = lonLatToLocal(dk.axis.origin[0], dk.axis.origin[1], ref);
    const [dx, dy] = dk.axis.dir;
    const ring: P[] = rings[di];
    const zTop = (p: P) => profileAt(dk.profile, (p.x - o.x) * dx + (p.y - o.y) * dy) - datum;
    // Szene: x Ost, y oben, z = −Nord
    const V = (p: P, z: number) => [p.x, z, -p.y];
    // Oberseite: Umriss triangulieren, fein unterteilen, Höhe je Punkt aus dem Profil
    const shape = new THREE.Shape(ring.map((p) => new THREE.Vector2(p.x, p.y)));
    let g: THREE.BufferGeometry = new THREE.ShapeGeometry(shape);
    g = subdivideFlat(g, 2);
    const gp = g.getAttribute('position');
    for (let i = 0; i + 2 < gp.count; i += 3) {
      const A = { x: gp.getX(i), y: gp.getY(i) };
      const B = { x: gp.getX(i + 1), y: gp.getY(i + 1) };
      const C = { x: gp.getX(i + 2), y: gp.getY(i + 2) };
      // ShapeGeometry liegt in XY mit Normale +Z; in der Szene wird daraus oben, die Drehrichtung bleibt
      topPos.push(...V(A, zTop(A)), ...V(B, zTop(B)), ...V(C, zTop(C)));
      tri(V(A, zTop(A) - dk.thickness), V(C, zTop(C) - dk.thickness), V(B, zTop(B) - dk.thickness), SIDE);
    }
    g.dispose();
    // Seiten und Brüstung, Kanten in Stücke ≤ 2 m
    const n = ring.length;
    for (let i = 0; i < n; i++) {
      const a = ring[i];
      const b = ring[(i + 1) % n];
      const len = Math.hypot(b.x - a.x, b.y - a.y);
      if (len < 1e-3) continue;
      const ex = (b.x - a.x) / len;
      const ey = (b.y - a.y) / len;
      // Längsseite: Kante fast parallel zur Achse → Brüstung
      const inX = -ey; // Ring gegen den Uhrzeigersinn: innen links
      const inY = ex;
      const midOut = { x: (a.x + b.x) / 2 - inX * 1.5, y: (a.y + b.y) / 2 - inY * 1.5 };
      const along = Math.abs(ex * dx + ey * dy) > 0.82 && len > 2 && !besideOther(di, midOut);
      const steps = Math.max(1, Math.ceil(len / 2));
      for (let k = 0; k < steps; k++) {
        const p = { x: a.x + (b.x - a.x) * (k / steps), y: a.y + (b.y - a.y) * (k / steps) };
        const q = { x: a.x + (b.x - a.x) * ((k + 1) / steps), y: a.y + (b.y - a.y) * ((k + 1) / steps) };
        const tp = zTop(p);
        const tq = zTop(q);
        const up = along ? dk.parapet : 0;
        // außen (Normale nach außen = rechts der Kante): von unten bis Brüstungsoberkante
        quad(V(p, tp - dk.thickness), V(q, tq - dk.thickness), V(q, tq + up), V(p, tp + up), along ? PARAPET : SIDE);
        if (along) {
          const w = 0.3;
          const pi = { x: p.x + inX * w, y: p.y + inY * w };
          const qi = { x: q.x + inX * w, y: q.y + inY * w };
          // Abdeckung und Innenseite der Brüstung
          quad(V(p, tp + up), V(q, tq + up), V(qi, tq + up), V(pi, tp + up), PARAPET);
          quad(V(pi, tp + up), V(qi, tq + up), V(qi, tq), V(pi, tp), PARAPET);
        }
      }
    }
  }
  if (topPos.length) {
    // Oberseite eigenes Netz: bekommt in der Szene das Kartenbild/Luftbild des Bodens (SceneView.texturizeBridges)
    const tg = new THREE.BufferGeometry();
    tg.setAttribute('position', new THREE.Float32BufferAttribute(topPos, 3));
    tg.computeVertexNormals();
    const tm = new THREE.Mesh(tg, new THREE.MeshLambertMaterial({ color: TOP[decks[0]?.kind ?? 'road'], side: THREE.DoubleSide, clippingPlanes: clipping }));
    tm.receiveShadow = true;
    tm.castShadow = true;
    tm.userData.category = 'bridges';
    tm.userData.deckTop = true;
    grp.add(tm);
  }
  if (!pos.length) return grp;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.computeVertexNormals();
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide, clippingPlanes: clipping });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.userData.category = 'bridges';
  grp.add(mesh);
  return grp;
}
