'use client';

import { useT, useZahl } from '../sprache';
import { memo, useId, useMemo } from 'react';
import type { GBauteil } from './gebaeude-daten';
import { BLOCKRAND, GESCHOSS, MITTE, linie, pfad, type Blick, type P } from './geometrie';

/*
 * Detailgrundriss des 1. OG eines Bauteils als aufgeschnittenes 3D-Modell für das geöffnete Haus im Einstieg:
 * Böden nach Raumart, Wände bis 1,20 m über dem Fußboden als Körper, Brüstungen unter den Fenstern, Möbel als niedrige Körper,
 * Türen und Schwenkbereiche am Boden; ohne Beschriftung. Über jeder Wohnung liegt eine unsichtbare Fläche für das Überfahren:
 * die Wohnung wird markiert, Zimmerzahl und Wohnfläche erscheinen. Daten: gebaeude-daten.ts (Generator der App, Weltkoordinaten).
 * Bodenplatte und Außenwände folgen dem echten Umriss des Bauteils (fp, auch die schiefe Ecke unter 90°); der Plan des Generators
 * rechnet rechtwinklig und wird auf diesen Umriss zugeschnitten.
 */

export const FB = GESCHOSS; // Fußboden 1. OG
const WAND = 1.2; // Schnitthöhe über dem Fußboden
const BRUESTUNG = 0.9;

const RAUM_FARBE: Record<string, string> = { WOHNKUECHE: '#E3EBE8', WOHNEN: '#E3EBE8', SCHLAFEN: '#F1F4F3', ZIMMER: '#F1F4F3', BAD: '#D3E0DB', DIELE: '#FAFBFB', ABSTELL: '#EEF1F0' };

type Koerper3 = { p: P[]; z0: number; z1: number; art: 'wand' | 'bruestung' | 'moebel' };

const zuPunkte = (p: number[]): P[] => Array.from({ length: p.length / 2 }, (_, i) => [p[i * 2], p[i * 2 + 1]]);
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

/** Körper und Bodenlinien eines Bauteils (einmal je Datensatz) */
function zerlegen(bt: GBauteil) {
  const koerper: Koerper3[] = [];
  const boden: { d: P[]; s: string }[] = [];
  const moebelLinien: P[][] = [];
  const kern: { p: P[]; weiss: boolean }[] = [];
  for (const s of bt.zeichnung) {
    const p = zuPunkte(s.p);
    if (s.k === 'p') {
      if (s.s.startsWith('wall')) koerper.push({ p, z0: FB, z1: FB + WAND, art: 'wand' });
      else if (s.s === 'window') koerper.push({ p, z0: FB, z1: FB + BRUESTUNG, art: 'bruestung' });
      else if (s.s === 'furniture') koerper.push({ p, z0: FB, z1: FB + moebelHoehe(p), art: 'moebel' });
      else if (s.s === 'core' || s.s === 'shaft') kern.push({ p, weiss: s.s === 'shaft' });
    } else if (s.s === 'door' || s.s === 'doorSwing' || s.s === 'core' || s.s === 'shaft') {
      boden.push({ d: p, s: s.s });
    } else if (s.s === 'furniture') {
      moebelLinien.push(p);
    }
  }
  return { koerper, boden, moebelLinien, kern };
}
const ZERLEGT = new WeakMap<GBauteil, ReturnType<typeof zerlegen>>();
const zerlegt = (bt: GBauteil) => { let z = ZERLEGT.get(bt); if (!z) { z = zerlegen(bt); ZERLEGT.set(bt, z); } return z; };

type Props = {
  blick: Blick;
  an: number;
  bauteil: GBauteil;
  nr: number;
  /** echter Umriss des Bauteils (Lageplan) */
  fp: P[];
  /** gerade überfahrene Wohnung (Index im Bauteil) */
  wahl: number | null;
  onWahl?: (w: number | null) => void;
};

function Geschoss3dRoh({ blick, an, bauteil, nr, fp, wahl, onWahl }: Props) {
  const { iso, dreh } = blick;
  const clip = `g3-clip-${useId().replace(/:/g, '')}`;
  const teile = useMemo(() => {
    const z = zerlegt(bauteil);
    const tiefe = (p: P[]) => p.reduce((s, [x, y]) => { const [u, v] = dreh(x, y); return s + u + v; }, 0) / p.length;
    const sicht = (nx: number, ny: number) => { const [ux, uy] = dreh(MITTE[0] + nx, MITTE[1] + ny); return ux - MITTE[0] + uy - MITTE[1] > 0.01; };
    const flaeche = (p: P[], h = FB) => pfad(p.map(([x, y]) => iso(x, y, h)));
    const koerper = [...z.koerper].sort((a, b) => tiefe(a.p) - tiefe(b.p)).map((k) => {
      const o = umlauf(k.p);
      const seiten = k.p.map((a, i) => {
        const b = k.p[(i + 1) % k.p.length];
        const dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1;
        const [nx, ny] = o > 0 ? [dy / l, -dx / l] : [-dy / l, dx / l];
        if (l < 0.02 || !sicht(nx, ny)) return null;
        return { d: pfad([iso(...a, k.z0), iso(...b, k.z0), iso(...b, k.z1), iso(...a, k.z1)]), hell: nx - ny > 0 };
      }).filter((x): x is { d: string; hell: boolean } => x !== null);
      return { art: k.art, seiten, deckel: flaeche(k.p, k.z1) };
    });
    // Außenwände des echten Umrisses: die zum Betrachter zeigenden Flächen bis zur Schnitthöhe, oben die Schnittkante
    const o = umlauf(fp);
    const fassade = fp.map((a, i) => {
      const b = fp[(i + 1) % fp.length];
      const dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1;
      const [nx, ny] = o > 0 ? [dy / l, -dx / l] : [-dy / l, dx / l];
      return sicht(nx, ny) ? { d: pfad([iso(...a, FB), iso(...b, FB), iso(...b, FB + WAND), iso(...a, FB + WAND)]), hell: nx - ny > 0 } : null;
    }).filter((x): x is { d: string; hell: boolean } => x !== null);
    return {
      platte: flaeche(fp),
      zuschnitt: `${flaeche(fp)} ${flaeche(fp, FB + WAND)}`,
      fassade,
      kante: flaeche(fp, FB + WAND),
      raeume: bauteil.raeume.map((r) => ({ d: flaeche(r.p), f: RAUM_FARBE[r.t] ?? '#F4F6F5' })),
      kern: z.kern.map((k) => ({ d: flaeche(k.p), weiss: k.weiss })),
      boden: z.boden.map((l) => ({ d: linie(l.d.map(([x, y]) => iso(x, y, FB + 0.01))), s: l.s })),
      koerper,
      moebelLinien: z.moebelLinien.map((p) => linie(p.map(([x, y]) => iso(x, y, FB + 0.51)))),
      // Fläche für das Überfahren: Wohnung in Höhe der Wandoberkante, damit sie auch über den Wänden greift
      wohnungen: bauteil.wohnungen.map((w) => {
        const c = mitteVon(w.p);
        return { d: flaeche(w.p, FB + WAND), boden: flaeche(w.p), c };
      }),
    };
  }, [iso, dreh, bauteil, fp]);
  if (an <= 0) return null;
  const w = wahl !== null ? teile.wohnungen[wahl] : null;
  return (
    <g className="g3" style={{ opacity: an }}>
      <defs><clipPath id={clip}><path d={teile.zuschnitt} /></clipPath></defs>
      <path d={teile.platte} className="g3-platte" pointerEvents="none" />
      <g pointerEvents="none" clipPath={`url(#${clip})`}>
        {teile.raeume.map((r, i) => <path key={i} d={r.d} fill={r.f} />)}
        {w && <path d={w.boden} className="g3-wahl-boden" />}
        {teile.kern.map((k, i) => <path key={i} d={k.d} className={k.weiss ? 'g3-schacht' : 'g3-kern'} />)}
        {teile.boden.map((l, i) => <path key={i} d={l.d} className={`g3-${l.s}`} />)}
        {teile.koerper.map((k, i) => (
          <g key={i} className={`g3-${k.art}`}>
            {k.seiten.map((s, j) => <path key={j} d={s.d} className={s.hell ? 'g3-seite g3-seite--hell' : 'g3-seite'} />)}
            <path d={k.deckel} className="g3-deckel" />
          </g>
        ))}
        {teile.moebelLinien.map((d, i) => <path key={i} d={d} className="g3-moebellinie" />)}
      </g>
      <g pointerEvents="none" className="g3-wand">
        {teile.fassade.map((f, i) => <path key={i} d={f.d} className={f.hell ? 'g3-seite g3-seite--hell' : 'g3-seite'} />)}
        <path d={teile.kante} className="g3-schnittkante" fill="none" />
      </g>
      {an >= 1 && teile.wohnungen.map((u, i) => (
        <path key={i} d={u.d} className={i === wahl ? 'g3-treffer ist-an' : 'g3-treffer'}
          onPointerEnter={onWahl ? () => onWahl(i) : undefined} onPointerLeave={onWahl ? () => onWahl(null) : undefined}
          data-bauteil={nr + 1} />
      ))}
    </g>
  );
}

export const Geschoss3d = memo(Geschoss3dRoh);

/** Mitte des umschreibenden Rechtecks */
export const mitteVon = (p: P[]): P => {
  const xs = p.map((q) => q[0]), ys = p.map((q) => q[1]);
  return [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
};

/** Markierung der überfahrenen Wohnung, als oberste Ebene der Szene: Umriss am Boden und Wandoberkante, Marke mit Zimmerzahl und Fläche */
export function WohnungsMarke({ blick, bauteil, w, fs }: { blick: Blick; bauteil: GBauteil; w: number; fs: number }) {
  const t = useT(), zahl = useZahl();
  const u = bauteil.wohnungen[w];
  if (!u) return null;
  const { iso } = blick;
  const [cx, cy] = mitteVon(u.p);
  const [mx, my] = iso(cx, cy, FB + WAND);
  const h = fs * 5;
  return (
    <g className="g3-marke" pointerEvents="none">
      <path d={pfad(u.p.map(([x, y]) => iso(x, y, FB + WAND)))} className="g3-marke-umriss" />
      <path d={`M${mx} ${my}V${my - h}`} />
      <circle cx={mx} cy={my} r={fs * 0.3} />
      <text x={mx} y={my - h - fs * 1.35} textAnchor="middle" style={{ fontSize: fs }}>{u.zi} {t('Zimmer', u.zi === 1 ? 'room' : 'rooms')}</text>
      <text x={mx} y={my - h - fs * 0.2} textAnchor="middle" className="g3-marke-wert" style={{ fontSize: fs * 0.85 }}>
        {zahl(u.m2)} m² {t('Wohnfläche', 'living area')}
      </text>
    </g>
  );
}

/** Ausschnitt (viewBox), der das geöffnete Haus füllt, im Seitenverhältnis b : h */
export function ausschnittHaus(blick: Blick, b: number, h: number): { x: number; y: number; b: number; h: number } {
  const pts = BLOCKRAND.flatMap((k) => k.fp.flatMap(([x, y]) => [blick.iso(x, y, 0), blick.iso(x, y, FB + WAND + 7)]));
  const xs = pts.map((q) => q[0]), ys = pts.map((q) => q[1]);
  let x0 = Math.min(...xs) - 4, x1 = Math.max(...xs) + 4, y0 = Math.min(...ys) - 2, y1 = Math.max(...ys) + 4;
  const sb = x1 - x0, sh = y1 - y0;
  if (sb / sh > b / h) { const nh = (sb * h) / b; y0 -= (nh - sh) / 2; y1 = y0 + nh; } else { const nb = (sh * b) / h; x0 -= (nb - sb) / 2; x1 = x0 + nb; }
  return { x: x0, y: y0, b: x1 - x0, h: y1 - y0 };
}
