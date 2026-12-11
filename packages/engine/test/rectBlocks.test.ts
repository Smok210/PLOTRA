/**
 * rectBlocks (Zerlegung je Komponente, Performance 09.12.2026) muss genau dieselben Rechtecke in derselben Reihenfolge liefern wie der
 * volle Histogrammdurchlauf (rectBlocksRef) – sonst ändern sich Nebenraumzonen im UG.
 */
import { describe, expect, it } from 'vitest';
import { rectBlocks, rectBlocksRef, rectBoxes, type ZoneGrid } from '../src/garageZone.js';

/** einfacher deterministischer Zufall */
const rng = (seed: number) => () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);

function grid(r: () => number, nu: number, nv: number, uniform: boolean): ZoneGrid {
  const us = [0], vs = [0];
  // gleich breite Spalten erzeugen viele Gleichstände (Reihenfolge der Auswahl), ungleiche die üblichen Rasterlinien
  for (let i = 0; i < nu; i++) us.push(us[i]! + (uniform ? 0.5 : 0.1 + Math.round(r() * 8) / 10));
  for (let j = 0; j < nv; j++) vs.push(vs[j]! + (uniform ? 0.5 : 0.1 + Math.round(r() * 8) / 10));
  return { frame: 0, us, vs, nu, nv, cls: new Uint8Array(nu * nv), spot: new Int32Array(nu * nv) };
}

describe('rectBlocks', () => {
  it('liefert dieselben Rechtecke wie der volle Durchlauf', () => {
    for (let seed = 1; seed <= 400; seed++) {
      const r = rng(seed);
      const nu = 1 + Math.floor(r() * 40), nv = 1 + Math.floor(r() * 40);
      const g = grid(r, nu, nv, seed % 3 === 0);
      const free = new Uint8Array(nu * nv), wild = new Uint8Array(nu * nv);
      const density = 0.3 + r() * 0.7;
      // Blöcke und Rauschen: zusammenhängende Flächen mit Löchern wie echte Zonen
      for (let k = 0; k < nu * nv; k++) free[k] = r() < density ? 1 : 0;
      for (let b = 0; b < 4; b++) {
        const i0 = Math.floor(r() * nu), j0 = Math.floor(r() * nv), i1 = Math.min(nu - 1, i0 + Math.floor(r() * 12)), j1 = Math.min(nv - 1, j0 + Math.floor(r() * 12));
        const v = r() < 0.7 ? 1 : 0;
        for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) free[i * nv + j] = v;
      }
      if (seed % 4 === 0) for (let k = 0; k < nu * nv; k++) if (!free[k] && r() < 0.2) wild[k] = 1;
      const ref = rectBlocksRef(g, free, wild);
      expect(rectBlocks(g, free, wild), `seed ${seed}`).toEqual(ref);
      // zweiter Aufruf aus dem Speicher je Komponente (Performance 11.12.2026), dazu nur die Lage
      expect(rectBlocks(g, free, wild), `seed ${seed} gemerkt`).toEqual(ref);
      if (!wild.some((w) => w)) expect(rectBoxes(g, free).map((b) => [b.i0, b.i1, b.j0, b.j1]), `seed ${seed} Lage`).toEqual(ref.map((b) => [b.i0, b.i1, b.j0, b.j1]));
      // eine Zelle weniger: die übrigen Komponenten kommen aus dem Speicher, die geänderte wird neu zerlegt
      const k1 = free.indexOf(1);
      if (k1 >= 0) {
        const f2 = free.slice();
        f2[k1] = 0;
        expect(rectBlocks(g, f2, wild), `seed ${seed} geändert`).toEqual(rectBlocksRef(g, f2, wild));
      }
    }
  });
});
