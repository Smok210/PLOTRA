'use client';

import { useId, useMemo } from 'react';
import type { GBauteil } from './gebaeude-daten';
import { useSprache } from '../sprache';

/** DXF: der ganze Geschossplan des 1. OG aus den Vektordaten des Generators, hell wie ein CAD-Plan.
 * Der Generator rechnet jeden Bauteil für sich; zwischen den Umrissen bleiben Fugen von 0,3 bis 1,2 m, an der Ecke zwischen
 * Bauteil 2 und 3 sind sie um knapp 6° gegeneinander gedreht. Für die Darstellung wird jeder Bauteil starr an seinen Nachbarn
 * gelegt (vom mittleren Bauteil aus nach außen: drehen, bis die zugewandten Kanten parallel sind, dann bündig schieben).
 * So liegen die Trennwände aufeinander, ohne Fugenflächen oder doppelte Außenkanten. Daten beim ersten Öffnen nachgeladen. */
export type Pt = [number, number];
export type Matrix = [number, number, number, number, number, number]; // x' = a·x + c·y + e, y' = b·x + d·y + f
const EINHEIT: Matrix = [1, 0, 0, 1, 0, 0];
const anwenden = (m: Matrix, [x, y]: Pt): Pt => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
const verketten = (n: Matrix, m: Matrix): Matrix => [
  n[0] * m[0] + n[2] * m[1], n[1] * m[0] + n[3] * m[1],
  n[0] * m[2] + n[2] * m[3], n[1] * m[2] + n[3] * m[3],
  n[0] * m[4] + n[2] * m[5] + n[4], n[1] * m[4] + n[3] * m[5] + n[5],
];
const segAbstand = (q: Pt, a: Pt, b: Pt) => {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const t = Math.max(0, Math.min(1, ((q[0] - a[0]) * dx + (q[1] - a[1]) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(q[0] - a[0] - t * dx, q[1] - a[1] - t * dy);
};
const polyAbstand = (q: Pt, P: Pt[]) => Math.min(...P.map((a, i) => segAbstand(q, a, P[(i + 1) % P.length])));
function zugewandteKante(P: Pt[], Q: Pt[]): [Pt, Pt] {
  let beste: [Pt, Pt] = [P[0], P[1]], d = Infinity;
  P.forEach((a, i) => {
    const b = P[(i + 1) % P.length];
    const dm = polyAbstand([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], Q);
    if (dm < d) { d = dm; beste = [a, b]; }
  });
  return beste;
}
/** Bewegung für B, damit seine zugewandte Kante bündig auf der von A liegt (A schon ausgerichtet) */
function anlegen(A: Pt[], B: Pt[]): Matrix {
  const [a1, a2] = zugewandteKante(A, B), [b1, b2] = zugewandteKante(B, A);
  let w = Math.atan2(a2[1] - a1[1], a2[0] - a1[0]) - Math.atan2(b2[1] - b1[1], b2[0] - b1[0]);
  while (w > Math.PI / 2) w -= Math.PI;
  while (w < -Math.PI / 2) w += Math.PI;
  const m: Pt = [(b1[0] + b2[0]) / 2, (b1[1] + b2[1]) / 2];
  const c = Math.cos(w), sn = Math.sin(w);
  const drehen: Matrix = [c, sn, -sn, c, m[0] - c * m[0] + sn * m[1], m[1] - sn * m[0] - c * m[1]];
  const ux = a2[0] - a1[0], uy = a2[1] - a1[1], l2 = ux * ux + uy * uy || 1;
  // Gleich tiefe Stöße (Regelfall): Kantenmitten aufeinander, damit beide Fassaden ohne Versatz durchlaufen; sonst nur senkrecht anschieben
  const gleichTief = Math.abs(Math.sqrt(l2) - Math.hypot(b2[0] - b1[0], b2[1] - b1[1])) < 1;
  const t = gleichTief ? 0.5 : ((m[0] - a1[0]) * ux + (m[1] - a1[1]) * uy) / l2;
  const p: Pt = [a1[0] + t * ux, a1[1] + t * uy];
  return verketten([1, 0, 0, 1, p[0] - m[0], p[1] - m[1]], drehen);
}
/** Bewegungen aller Bauteile in Reihenfolge der U-Form, vom mittleren aus nach beiden Seiten */
function ausrichten(umrisse: Pt[][]): Matrix[] {
  const n = umrisse.length, anker = Math.floor(n / 2);
  const m: Matrix[] = umrisse.map(() => EINHEIT);
  const lage = (i: number) => umrisse[i].map((q) => anwenden(m[i], q));
  for (let i = anker - 1; i >= 0; i--) m[i] = anlegen(lage(i + 1), umrisse[i]);
  for (let i = anker + 1; i < n; i++) m[i] = anlegen(lage(i - 1), umrisse[i]);
  return m;
}
const zuPunkte = (p: number[]): Pt[] => Array.from({ length: p.length / 2 }, (_, i) => [p[i * 2], p[i * 2 + 1]]);
const zug = (pts: Pt[], zu: boolean) => 'M' + pts.map((q) => `${q[0]} ${q[1]}`).join('L') + (zu ? 'Z' : '');

/** Farben der Wohnungen nach Zimmerzahl wie in der App (packages/marke: apt-1 … apt-5) */
export const WOHNUNG_FARBE = ['#D3E1F4', '#B0C9EB', '#8AADDD', '#6590CC', '#4372B8'];
const mittelpunkt = (pts: Pt[]): Pt => {
  // Flächenschwerpunkt (bei L-förmigen Wohnungen besser als der Mittelwert der Ecken)
  let A = 0, cx = 0, cy = 0;
  pts.forEach((p, i) => { const q = pts[(i + 1) % pts.length]; const k = p[0] * q[1] - q[0] * p[1]; A += k; cx += (p[0] + q[0]) * k; cy += (p[1] + q[1]) * k; });
  return A ? [cx / (3 * A), cy / (3 * A)] : pts[0];
};
const fmtM2 = (v: number, en = false) => Math.round(v).toLocaleString(en ? 'en-GB' : 'de-DE');

/** Ganzer Geschossplan; mit `wohnungen` farbig nach Zimmerzahl und mit Typ und Fläche je Wohnung (Exposé-Blatt Grundriss) */
/* Rangfolge beim Aufbau wie im Generator: erst Wände, dann Öffnungen und Räume, zuletzt Möbel */
const rang = (s: string) => (s.startsWith('wall') ? 0 : s === 'furniture' ? 2 : 1);
const klemmen = (x: number) => Math.min(1, Math.max(0, x));

/** Lage aller Bauteile wie im Plan (angelegt) und der passende Ausschnitt; auch für die Rettungsweg-Zeichnung der Startseite */
export function planLage(liste: GBauteil[]): { matrizen: Matrix[]; rahmen: string; umrisse: Pt[][] } {
  const matrizen = ausrichten(liste.map((b) => b.umriss as Pt[]));
  const alle = liste.flatMap((b, i) => b.umriss.map((q) => anwenden(matrizen[i], q as Pt)));
  const umrisse = liste.map((b) => b.umriss as Pt[]);
  if (!alle.length) return { matrizen, rahmen: '0 0 10 10', umrisse };
  const xs = alle.map((q) => q[0]), ys = alle.map((q) => q[1]), rand = 1.5;
  const x = Math.min(...xs) - rand, y = Math.min(...ys) - rand;
  return { matrizen, rahmen: `${x} ${y} ${Math.max(...xs) - x + rand} ${Math.max(...ys) - y + rand}`, umrisse };
}

/**
 * aufbau (0 … 1, optional): Startseite „Grundrisse generieren“ wie in der App. Zu Beginn nur die Wohnungsumrisse mit Typ und
 * Fläche (Vorschau), dann rechnet ein Bauteil nach dem anderen: Wände, Öffnungen, Möbel; die Flächen werden dabei heller.
 */
export function GesamtPlan({ bauteile, wohnungen = false, aufbau }: { bauteile: (GBauteil | null)[] | null; wohnungen?: boolean; aufbau?: number }) {
  const id = useId().replace(/:/g, '');
  const en = useSprache() === 'en';
  const liste = useMemo(() => (bauteile ?? []).filter((b): b is GBauteil => !!b), [bauteile]);
  const { matrizen: bewegung, rahmen } = useMemo(() => planLage(liste), [liste]);
  if (!liste.length) return <svg viewBox="0 0 10 10" aria-hidden="true" className="ex-plan" />;
  // Fortschritt je Bauteil (gestaffelt) und Zeichnung in Aufbau-Reihenfolge
  const lokal = (i: number) => (aufbau === undefined ? 1 : klemmen((aufbau - i * 0.09) / 0.5));
  const zeichnung = (bt: GBauteil) => (aufbau === undefined ? bt.zeichnung : [...bt.zeichnung].sort((a, b) => rang(a.s) - rang(b.s)));
  return (
    <svg viewBox={rahmen} preserveAspectRatio="xMidYMid meet" aria-hidden="true" className={`ex-plan ${wohnungen || aufbau !== undefined ? 'ex-plan--wohnungen' : ''} ${aufbau !== undefined ? 'ex-plan--aufbau' : ''}`}>
      <defs>{liste.map((bt, i) => <clipPath key={i} id={`${id}-bt${i}`}><path d={zug(bt.umriss as Pt[], true)} /></clipPath>)}</defs>
      {liste.map((bt, i) => (
        <g key={bt.key ?? i} transform={`matrix(${bewegung[i].join(' ')})`}>
          <path d={zug(bt.umriss as Pt[], true)} className="ex-plan-grund" />
          <g clipPath={`url(#${id}-bt${i})`}>
            {(wohnungen || aufbau !== undefined) && bt.wohnungen.map((w) => <path key={`w${w.w}`} d={zug(w.p, true)} fill={WOHNUNG_FARBE[Math.min(4, Math.max(0, w.zi - 1))]} fillOpacity={aufbau === undefined ? 0.75 : 0.75 - 0.45 * lokal(i)} className={aufbau === undefined ? undefined : 'ex-plan-umriss'} />)}
            {zeichnung(bt).map((st, j, alle) => {
              if (st.s.startsWith('wall') && st.k === 'l') return null;
              if (wohnungen && st.s === 'furniture') return null;
              const cls = st.s.startsWith('wall') ? 'pl-wand' : `pl-${st.s}`;
              if (aufbau === undefined) return <path key={j} d={zug(zuPunkte(st.p), st.k === 'p')} className={`${cls} ${st.k === 'l' ? 'pl-linie' : ''}`} />;
              // Linie läuft durch den Grundriss (Strich zeichnet sich), danach füllt sich die Wand
              // jede Linie braucht 15 % des Bauteil-Fortschritts, so laufen viele gleichzeitig
              const e = klemmen((lokal(i) * 1.15 - j / alle.length) / 0.15);
              if (e <= 0) return null;
              return <path key={j} d={zug(zuPunkte(st.p), st.k === 'p')} className={`${cls} ${st.k === 'l' ? 'pl-linie' : ''} ex-plan-lauf`}
                pathLength={1} strokeDasharray="1" strokeDashoffset={1 - e} style={e < 1 ? { fillOpacity: e * e } : undefined} />;
            })}
          </g>
        </g>
      ))}
      {(wohnungen || aufbau !== undefined) && liste.flatMap((bt, i) => bt.wohnungen.map((w) => {
        const [x, y] = anwenden(bewegung[i], mittelpunkt(w.p));
        return (
          <g key={`${i}-${w.w}`} className="ex-plan-wohnung" style={aufbau === undefined ? undefined : { opacity: 1 - klemmen(lokal(i) * 3 - 0.4) }}>
            <text x={x} y={y - 0.1} textAnchor="middle">{en ? `${w.zi}-room` : `${w.zi}-Zi.`}</text>
            <text x={x} y={y + 0.8} textAnchor="middle" className="ex-plan-m2">{fmtM2(w.m2, en)} m²</text>
          </g>
        );
      }))}
    </svg>
  );
}
