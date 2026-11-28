'use client';

import { memo, useMemo } from 'react';
import { BAUTEIL } from './grundriss-daten';
import { BLOCKRAND, GESCHOSS, MITTE, linie, pfad, type Blick, type P } from './geometrie';

/*
 * Detailgrundriss von Bauteil 1 (1. OG) als aufgeschnittenes 3D-Modell für den Einstieg der Startseite:
 * Böden nach Raumart, Wände bis 1,20 m über dem Fußboden als Körper, Brüstungen unter den Fenstern, Möbel als niedrige Körper,
 * Türen und Schwenkbereiche am Boden. Daten wie das Grundriss-Kapitel (grundriss-daten.ts, Generator der App).
 *
 * Lage: Der Plan ist um 180° gedreht gespeichert (startdaten.py DREHEN=1). Zurückgedreht (B − x, H − y) liegt sein Ursprung an der
 * ersten Ecke von Bauteil 1, x entlang der ersten Kante, y in das Haus hinein (geprüft an den Balkonen in fassade-daten.ts).
 */

const FB = GESCHOSS; // Fußboden 1. OG
const WAND = 1.2; // Schnitthöhe über dem Fußboden
const BRUESTUNG = 0.9;

const [A, B, , D] = BLOCKRAND[0].fp;
const PB = Math.max(...BAUTEIL.umriss.map((p) => p[0]));
const PH = Math.max(...BAUTEIL.umriss.map((p) => p[1]));
const einheit = (a: P, b: P): P => { const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [(b[0] - a[0]) / l, (b[1] - a[1]) / l]; };
const U = einheit(A, B), V = einheit(A, D);
/** Plankoordinate (gedreht gespeichert) → Weltkoordinate der Studie */
export const welt = (x: number, y: number): P => {
  const X = PB - x, Y = PH - y;
  return [A[0] + X * U[0] + Y * V[0], A[1] + X * U[1] + Y * V[1]];
};

const RAUM_FARBE: Record<string, string> = { WOHNKUECHE: '#E3EBE8', WOHNEN: '#E3EBE8', SCHLAFEN: '#F1F4F3', ZIMMER: '#F1F4F3', BAD: '#D3E0DB', DIELE: '#FAFBFB', ABSTELL: '#EEF1F0' };

type Koerper3 = { p: P[]; z0: number; z1: number; art: 'wand' | 'bruestung' | 'moebel' };

const zuWelt = (p: number[]): P[] => Array.from({ length: p.length / 2 }, (_, i) => welt(p[i * 2], p[i * 2 + 1]));
const umlauf = (p: P[]) => Math.sign(p.reduce((s, a, i) => { const b = p[(i + 1) % p.length]; return s + a[0] * b[1] - b[0] * a[1]; }, 0)) || 1;

/** Möbelhöhe aus der Grundfläche: Bett, Zeile (Küche, Schrank), Stuhl, sonst Tisch */
function moebelHoehe(p: P[]): number {
  const kanten = p.map((a, i) => Math.hypot(p[(i + 1) % p.length][0] - a[0], p[(i + 1) % p.length][1] - a[1]));
  const lang = Math.max(...kanten), kurz = Math.min(...kanten.filter((k) => k > 0.05));
  if (lang >= 1.85 && kurz >= 0.85) return 0.5;
  if (kurz <= 0.66 && lang >= 1.2) return 0.9;
  if (lang * kurz < 0.3) return 0.45;
  return 0.72;
}

const KOERPER: Koerper3[] = [];
const BODENLINIEN: { d: number[]; s: string }[] = [];
const MOEBEL_LINIEN: number[][] = [];
for (const s of BAUTEIL.zeichnung) {
  if (s.k === 'p') {
    const p = zuWelt(s.p);
    if (s.s.startsWith('wall')) KOERPER.push({ p, z0: FB, z1: FB + WAND, art: 'wand' });
    else if (s.s === 'window') KOERPER.push({ p, z0: FB, z1: FB + BRUESTUNG, art: 'bruestung' });
    else if (s.s === 'furniture') KOERPER.push({ p, z0: FB, z1: FB + moebelHoehe(p), art: 'moebel' });
  } else if (s.s === 'door' || s.s === 'doorSwing' || s.s === 'core' || s.s === 'shaft') {
    BODENLINIEN.push({ d: s.p, s: s.s });
  } else if (s.s === 'furniture') {
    MOEBEL_LINIEN.push(s.p);
  }
}
const KERNFLAECHEN = BAUTEIL.zeichnung.filter((s) => s.k === 'p' && (s.s === 'core' || s.s === 'shaft'));

function Grundriss3dRoh({ blick, an }: { blick: Blick; an: number }) {
  const { iso, dreh } = blick;
  const teile = useMemo(() => {
    const tiefe = (p: P[]) => p.reduce((s, [x, y]) => { const [u, v] = dreh(x, y); return s + u + v; }, 0) / p.length;
    const sicht = (nx: number, ny: number) => { const [ux, uy] = dreh(MITTE[0] + nx, MITTE[1] + ny); return ux - MITTE[0] + uy - MITTE[1] > 0.01; };
    const boden = (p: P[], z = FB) => pfad(p.map(([x, y]) => iso(x, y, z)));
    const flaechen = BAUTEIL.raeume.map((r) => ({ d: boden(r.p.map(([x, y]) => welt(x, y))), f: RAUM_FARBE[r.t] ?? '#F4F6F5' }));
    const kern = KERNFLAECHEN.map((s) => ({ d: boden(zuWelt(s.p)), weiss: s.s === 'shaft' }));
    const linien = BODENLINIEN.map((l) => ({ d: linie(zuWelt(l.d).map(([x, y]) => iso(x, y, FB + 0.01))), s: l.s }));
    // Körper von hinten nach vorn; je Körper die sichtbaren Seiten, dann die Deckfläche
    const koerper = [...KOERPER].sort((a, b) => tiefe(a.p) - tiefe(b.p)).map((k) => {
      const o = umlauf(k.p);
      const seiten = k.p.map((a, i) => {
        const b = k.p[(i + 1) % k.p.length];
        const dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1;
        const [nx, ny] = o > 0 ? [dy / l, -dx / l] : [-dy / l, dx / l];
        if (l < 0.02 || !sicht(nx, ny)) return null;
        return { d: pfad([iso(...a, k.z0), iso(...b, k.z0), iso(...b, k.z1), iso(...a, k.z1)]), hell: nx - ny > 0 };
      }).filter((x): x is { d: string; hell: boolean } => x !== null);
      return { art: k.art, seiten, deckel: boden(k.p, k.z1) };
    });
    const moebelLinien = MOEBEL_LINIEN.map((p) => linie(zuWelt(p).map(([x, y]) => iso(x, y, FB + 0.51))));
    const texte = BAUTEIL.raeume.filter((r) => r.m2 > 3.5).map((r) => {
      const xs = r.p.map((q) => q[0]), ys = r.p.map((q) => q[1]);
      const [x, y] = welt((Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2);
      const [sx, sy] = iso(x, y, FB);
      return { x: sx, y: sy, n: r.n, m2: r.m2 };
    });
    return { flaechen, kern, linien, koerper, moebelLinien, texte };
  }, [iso, dreh]);
  if (an <= 0) return null;
  return (
    <g className="g3" style={{ opacity: an }} pointerEvents="none">
      <path d={pfad(BAUTEIL.umriss.map(([x, y]) => iso(...welt(x, y), FB)))} className="g3-platte" />
      {teile.flaechen.map((f, i) => <path key={i} d={f.d} fill={f.f} />)}
      {teile.kern.map((k, i) => <path key={i} d={k.d} className={k.weiss ? 'g3-schacht' : 'g3-kern'} />)}
      {teile.linien.map((l, i) => <path key={i} d={l.d} className={`g3-${l.s}`} />)}
      {teile.koerper.map((k, i) => (
        <g key={i} className={`g3-${k.art}`}>
          {k.seiten.map((s, j) => <path key={j} d={s.d} className={s.hell ? 'g3-seite g3-seite--hell' : 'g3-seite'} />)}
          <path d={k.deckel} className="g3-deckel" />
        </g>
      ))}
      {teile.moebelLinien.map((d, i) => <path key={i} d={d} className="g3-moebellinie" />)}
      {teile.texte.map((t, i) => (
        <text key={i} x={t.x} y={t.y} className="g3-text" textAnchor="middle">
          {t.n}<tspan x={t.x} dy={0.75} className="g3-m2">{t.m2.toLocaleString('de-DE', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} m²</tspan>
        </text>
      ))}
    </g>
  );
}

export const Grundriss3d = memo(Grundriss3dRoh);

/** Ausschnitt (viewBox), der Bauteil 1 im geöffneten Zustand füllt, im Seitenverhältnis b : h */
export function ausschnittBauteil1(blick: Blick, b: number, h: number): { x: number; y: number; b: number; h: number } {
  const pts = BLOCKRAND[0].fp.flatMap(([x, y]) => [blick.iso(x, y, 0), blick.iso(x, y, FB + WAND)]);
  const xs = pts.map((q) => q[0]), ys = pts.map((q) => q[1]);
  let x0 = Math.min(...xs) - 3, x1 = Math.max(...xs) + 3, y0 = Math.min(...ys) - 3, y1 = Math.max(...ys) + 3;
  const sb = x1 - x0, sh = y1 - y0;
  if (sb / sh > b / h) { const nh = (sb * h) / b; y0 -= (nh - sh) / 2; y1 = y0 + nh; } else { const nb = (sh * b) / h; x0 -= (nb - sb) / 2; x1 = x0 + nb; }
  return { x: x0, y: y0, b: x1 - x0, h: y1 - y0 };
}
