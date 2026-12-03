'use client';

import { memo, type ReactNode } from 'react';
import { BAUTEIL, GESCHOSS, KERNE, type Raum, type Strich } from './grundriss-daten';
import { BLOCKRAND, bisZurWand, glatt, imVieleck, linie, pfad, type P } from './geometrie';
import { Haken, Karte, Zeiger, ein, seg } from './Nahaufnahmen';
import { MARKE } from '../marke.gen';
import { useRaum, useT, useZahl } from '../sprache';

/*
 * Szenen des Grundriss-Kapitels, alle aus echten Daten der App (grundriss-daten.ts):
 * 1 das ganze 1. OG als Schema, Wohnungen nach Zimmerzahl, Rettungswege bis zum Treppenraum zeichnen sich;
 * 2 der Detailgrundriss von Bauteil 1 entsteht wie aus dem Plotter: Wände, Räume, Türen und Fenster, Möbel, Beschriftung;
 * 3 eine Wohnung wird gewählt, Typ und Größe erscheinen, „Bearbeiten“;
 * 4 im Editor wird die Tür des HWR per Drag & Drop von der Diele an die Wand zur Wohnküche gezogen; danach zeigt das gewählte Bett
 *   seine Bewegungsflächen (Regeln der App: Seiten und Fußende mind. 0,70 m), zu nah an der Wand wird die Fläche rot.
 * Plan um 180° gedreht (startdaten.py DREHEN=1): Norden oben, Balkone nach Süden unten.
 */

const mitte = (p: P[]): P => {
  const xs = p.map((a) => a[0]), ys = p.map((a) => a[1]);
  return [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
};

/* ---------- 1 Geschoss mit Rettungswegen ---------- */

const ZI_FARBE = ['', MARKE.apt1, MARKE.apt2, MARKE.apt3, MARKE.apt4]; // Wohnungen nach Zimmerzahl: Blau-Rampe der App (apt1–apt4), seit 29.11.2026
const GESCHOSS_VB = '-40 -46 84 96';
// Zellen je Wohnung und Kern, bis an die Außenwand (auch die schräge Fuge zwischen zwei Abschnitten) gezogen
const ZELLEN = GESCHOSS.map((w) => w.r.map((r) => bisZurWand(r, BLOCKRAND[w.b].fp)));
const KERN_ZELLEN = KERNE.map((k, i) => bisZurWand(k, BLOCKRAND[i].fp));
/*
 * Füllschicht unter den Zellen: Reste des Bauteils, die keine Zelle deckt (Keile an der schiefen Fuge zwischen zwei Abschnitten),
 * bekommt die angrenzende Zelle. Jede Kante, vor der an einer von drei Stellen 8 cm oder 30 cm außerhalb noch freie Fläche liegt,
 * rückt weit nach außen; der Umriss schneidet zu, die eigentlichen Zellen liegen darüber.
 */
const frei = (q: P, b: number) => imVieleck(q, BLOCKRAND[b].fp) && !imVieleck(q, KERN_ZELLEN[b])
  && !GESCHOSS.some((w, i) => w.b === b && ZELLEN[i].some((r) => imVieleck(q, r)));
const fuellen = (r: P[], b: number): P[] => {
  const n = r.length;
  const c = r.reduce<P>((s0, [x, y]) => [s0[0] + x / n, s0[1] + y / n], [0, 0]);
  const neu = r.map((q) => [...q] as P);
  for (let i = 0; i < n; i++) {
    const a = r[i], e = r[(i + 1) % n];
    const dx = e[0] - a[0], dy = e[1] - a[1], l = Math.hypot(dx, dy) || 1;
    let nx = -dy / l, ny = dx / l;
    const m: P = [(a[0] + e[0]) / 2, (a[1] + e[1]) / 2];
    if ((m[0] - c[0]) * nx + (m[1] - c[1]) * ny < 0) { nx = -nx; ny = -ny; }
    const offen = [0.1, 0.5, 0.9].some((t) => [0.08, 0.3].some((o) => frei([a[0] + dx * t + nx * o, a[1] + dy * t + ny * o], b)));
    if (offen) for (const k of [i, (i + 1) % n]) neu[k] = [neu[k][0] + nx * 8, neu[k][1] + ny * 8];
  }
  return neu;
};
const FUELL_ZELLEN = GESCHOSS.map((w, i) => ZELLEN[i].map((r) => fuellen(r, w.b)));
const FUELL_KERNE = KERN_ZELLEN.map((k, b) => fuellen(k, b));
/*
 * Trennlinien genau dort, wo die sichtbare Farbe wechselt. „Sichtbar“ heißt in der Malreihenfolge der Zeichnung:
 * Treppenraum oben, dann die bis zur Wand gezogenen Zellen (spätere über früheren), darunter die Füllschicht.
 * Geprüft wird stückweise (25 cm) entlang aller Zellkanten, je 15 cm links und rechts der Kante.
 */
const zuletzt = (f: (w: (typeof GESCHOSS)[number], j: number) => boolean): number => {
  for (let j = GESCHOSS.length - 1; j >= 0; j--) if (f(GESCHOSS[j], j)) return j;
  return -1;
};
const sichtbar = (p: P, b: number): number => {
  if (!imVieleck(p, BLOCKRAND[b].fp)) return -2;
  if (imVieleck(p, KERN_ZELLEN[b])) return -1;
  const i = zuletzt((w, j) => w.b === b && ZELLEN[j].some((r) => imVieleck(p, r)));
  if (i >= 0) return i;
  if (imVieleck(p, FUELL_KERNE[b])) return -1;
  return zuletzt((w, j) => w.b === b && FUELL_ZELLEN[j].some((r) => imVieleck(p, r)));
};
const trennstuecke = (a: P, c: P, b: number): P[][] => {
  const dx = c[0] - a[0], dy = c[1] - a[1], l = Math.hypot(dx, dy) || 1;
  const nx = -dy / l, ny = dx / l, n = Math.max(1, Math.ceil(l / 0.25));
  const teile: P[][] = [];
  let start = -1;
  for (let i = 0; i <= n; i++) {
    let an = false;
    if (i < n) {
      const t = (i + 0.5) / n, m: P = [a[0] + dx * t, a[1] + dy * t];
      const z1 = sichtbar([m[0] + nx * 0.15, m[1] + ny * 0.15], b), z2 = sichtbar([m[0] - nx * 0.15, m[1] - ny * 0.15], b);
      an = z1 !== z2 && z1 !== -2 && z2 !== -2;
    }
    if (an && start < 0) start = i;
    if (!an && start >= 0) { teile.push([[a[0] + dx * (start / n), a[1] + dy * (start / n)], [a[0] + dx * (i / n), a[1] + dy * (i / n)]]); start = -1; }
  }
  return teile;
};
const kanten = (r: P[]): [P, P][] => r.map((a, i) => [a, r[(i + 1) % r.length]]);
/** gleiche Stücke (aus deckungsgleichen Kanten zweier Zellen) nur einmal zeichnen */
const einmal = (stuecke: P[][]): P[][] => {
  const gesehen = new Set<string>();
  return stuecke.filter((s) => {
    // Stummel an Ecken (unter 0,5 m) sind Rechenreste, keine Wand
    if (Math.hypot(s[1][0] - s[0][0], s[1][1] - s[0][1]) < 0.5) return false;
    const k = s.map(([x, y]) => `${x.toFixed(2)},${y.toFixed(2)}`).sort().join('|');
    if (gesehen.has(k)) return false;
    gesehen.add(k);
    return true;
  });
};
const schwer = (p: P[]): P => p.reduce<P>((s, [x, y]) => [s[0] + x / p.length, s[1] + y / p.length], [0, 0]);
const MAX_WEG = Math.max(...GESCHOSS.map((w) => w.l));
const MIX = [1, 2, 3, 4].map((zi) => GESCHOSS.filter((w) => w.zi === zi).length);

/* Trennlinien je Abschnitt, damit jeder Abschnitt für sich bewegt werden kann (Lage wie im Detailplan) */
const TRENN_JE: P[][][] = BLOCKRAND.map((_, b) => einmal([
  ...GESCHOSS.flatMap((w, i) => (w.b !== b ? [] : ZELLEN[i].flatMap((r) => kanten(r).flatMap(([a, c]) => trennstuecke(a, c, b))))),
  ...kanten(KERN_ZELLEN[b]).flatMap(([a, c]) => trennstuecke(a, c, b)),
]));

/** Lage der Abschnitte: matrizen je Abschnitt (wie GesamtPlan anlegt) und Ausschnitt; ohne Angabe die Studie wie sie ist */
export type GeschossLage = { matrizen: number[][]; rahmen: string; umrisse: P[][] };

function Geschoss({ q, lage }: { q: number; lage?: GeschossLage }) {
  const fmt = useZahl();
  const t = useT();
  const wege = glatt(seg(q, 0.42, 0.78));
  const fazit = ein(q, 0.84, 0.95);
  const id = lage ? 'gl' : 'g';
  return (
    <>
      <Karte className="nh-geschoss">
        <svg viewBox={lage?.rahmen ?? GESCHOSS_VB} aria-hidden="true">
          {BLOCKRAND.map((blk, b) => (
            <g key={b} transform={lage ? `matrix(${lage.matrizen[b].join(' ')})` : undefined}>
              {/* mit Lage: Umriss des Generators (wie der Detailplan), sonst der Studie */}
              <defs><clipPath id={`${id}-umriss-${b}`}><path d={pfad(lage?.umrisse[b] ?? blk.fp)} /></clipPath></defs>
              <path d={pfad(lage?.umrisse[b] ?? blk.fp)} className="nh-g-block" style={{ opacity: ein(q, 0, 0.08) }} />
              {GESCHOSS.map((w, i) => w.b !== b ? null : (
                <g key={`f${i}`} style={{ opacity: ein(q, 0.02 + i * 0.012, 0.14 + i * 0.012) }} clipPath={`url(#${id}-umriss-${b})`}>
                  {FUELL_ZELLEN[i].map((r, j) => <path key={j} d={pfad(r)} style={{ fill: ZI_FARBE[w.zi] }} />)}
                </g>
              ))}
              <path d={pfad(FUELL_KERNE[b])} className="nh-g-kern" clipPath={`url(#${id}-umriss-${b})`} style={{ opacity: ein(q, 0.3, 0.4) }} />
              {GESCHOSS.map((w, i) => w.b !== b ? null : (
                // Wohnungen über Eck: die Teilung arbeitet mit Rechtecken, am schiefen Eck bis an die Außenwand gezogen und beschnitten
                <g key={i} style={{ opacity: ein(q, 0.02 + i * 0.012, 0.14 + i * 0.012) }} clipPath={`url(#${id}-umriss-${b})`}>
                  {ZELLEN[i].map((r, j) => <path key={j} d={pfad(r)} className="nh-g-wohnung" style={{ fill: ZI_FARBE[w.zi], stroke: ZI_FARBE[w.zi] }} />)}
                </g>
              ))}
              <path d={pfad(KERN_ZELLEN[b])} className="nh-g-kern" clipPath={`url(#${id}-umriss-${b})`} style={{ opacity: ein(q, 0.3, 0.4) }} />
              <g style={{ opacity: ein(q, 0.3, 0.4) }}>{TRENN_JE[b].map((k, i) => <path key={i} d={linie(k)} className="nh-g-trenn" />)}</g>
              {GESCHOSS.map((w, i) => {
                if (w.b !== b) return null;
                const tw = seg(wege, (i % 6) * 0.06, (i % 6) * 0.06 + 0.6);
                if (tw <= 0) return null;
                // Schema: von der Wohnung (zwischen Schwerpunkt und entferntestem Punkt) zum Treppenraum
                const [cx, cy] = schwer(w.r.flat());
                const a: P = [cx + (w.weg[0][0] - cx) * 0.55, cy + (w.weg[0][1] - cy) * 0.55];
                return (
                  <g key={`w${i}`}>
                    <path d={linie([a, w.weg[1]])} className="nh-g-weg" pathLength={1} strokeDasharray="1" strokeDashoffset={1 - tw} />
                    {/* fertig gezeichnet: Striche laufen von der Wohnung zum Treppenraum */}
                    {tw >= 1 && <path d={linie([a, w.weg[1]])} className="nh-g-fluss" />}
                    <circle cx={a[0]} cy={a[1]} r={0.38} className="nh-g-start" style={{ opacity: tw }} />
                  </g>
                );
              })}
              {GESCHOSS.filter((w) => w.b === b && w.l === MAX_WEG).map((w, i) => {
                const [cx, cy] = schwer(w.r.flat());
                return <text key={`m${i}`} x={cx} y={cy - 2} className="nh-g-mass" textAnchor="middle" style={{ opacity: ein(q, 0.72, 0.82) }}>{fmt(w.l)} m</text>;
              })}
            </g>
          ))}
        </svg>
      </Karte>
      <Karte className="nh-legende">
        <p className="nh-klein">{t('1. Obergeschoss · 24 Wohnungen', 'First floor · 24 units')}</p>
        <ul>{MIX.map((n, i) => <li key={i}><i style={{ background: ZI_FARBE[i + 1] }} />{i + 1} {t('Zimmer', i === 0 ? 'room' : 'rooms')}<b>{n}</b></li>)}</ul>
        <p className="nh-legende-weg" style={{ opacity: ein(q, 0.42, 0.55) }}><i />{t('Rettungsweg bis zum Treppenraum', 'Escape route to the staircase')}</p>
      </Karte>
      <span className="nh-pruefung" style={{ opacity: fazit, transform: `translateY(${(1 - fazit) * 10}px)` }}>
        <Haken />{t('Längster Rettungsweg', 'Longest escape route')} {fmt(MAX_WEG)} m · {t('zulässig', 'permitted')} 35 m (SächsBO)
      </span>
    </>
  );
}

/* ---------- Plan von Bauteil 1 ---------- */

const RAUM_FARBE: Record<string, string> = { WOHNKUECHE: '#DCE6E2', WOHNEN: '#DCE6E2', SCHLAFEN: '#EEF2F0', ZIMMER: '#EEF2F0', BAD: '#CBDAD4', DIELE: '#F8F9F9', ABSTELL: '#F1F3F2' };
type VB = { x: number; y: number; w: number };
const VOLL: VB = { x: -1, y: -1.1, w: 27.4 };
const SEITE = 17 / 27.4; // Höhe : Breite der Planbühne
const PLAN_POS = { l: 4, t: 9, b: 66 }; // Karte in Prozent der Bühne (16 : 10,5)
const auf = (v: VB, [x, y]: P): P => [PLAN_POS.l + ((x - v.x) / v.w) * PLAN_POS.b, PLAN_POS.t + ((y - v.y) / (v.w * SEITE)) * PLAN_POS.b * SEITE * (16 / 10.5)];
const misch = (a: VB, b: VB, k: number): VB => ({ x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k, w: a.w + (b.w - a.w) * k });

const zuPunkte = (p: number[]): P[] => Array.from({ length: p.length / 2 }, (_, i) => [p[i * 2], p[i * 2 + 1]]);
const ORDNUNG: Record<string, number> = { wallOuter: 0, wallParty: 0, wallCore: 0, wallInner: 0, core: 1, window: 2, door: 2, doorSwing: 2, furniture: 3 };

type PlanProps = {
  v: VB;
  /** Aufbau 0 … 1 (Plotter): Wände, Räume, Türen/Fenster, Möbel, Text */
  bau?: number;
  hervor?: number | null;
  leise?: boolean;
  extra?: ReactNode;
  /** Elemente der Zeichnung (Kennung e), die ausgeblendet werden, weil die Szene sie selbst zeichnet */
  ohne?: Set<string>;
  /** Verschiebung des Betts in x (Meter) */
  bettDx?: number;
};

const Strichzug = memo(function Strichzug({ s, bau, bettDx = 0 }: { s: Strich; bau: number; bettDx?: number }) {
  if (s.s.startsWith('wall') && s.k === 'l') return null;
  let pts = zuPunkte(s.p);
  if (s.e === BETT.e && bettDx) pts = pts.map(([x, y]) => [x + bettDx, y]);
  const x0 = Math.min(...pts.map((p) => p[0]));
  const stufe = ORDNUNG[s.s] ?? 3;
  const o = bau >= 1 ? 1 : ein(bau, 0.04 + stufe * 0.18 + (x0 / 26) * 0.14, 0.12 + stufe * 0.18 + (x0 / 26) * 0.14);
  if (o <= 0) return null;
  const cls = s.s.startsWith('wall') ? 'pl-wand' : `pl-${s.s}`;
  const d = s.k === 'p' ? pfad(pts) : linie(pts);
  return <path d={d} className={`${cls} ${s.k === 'l' ? 'pl-linie' : ''} ${s.e === BETT.e && bettDx !== undefined && bettDx !== 0 ? 'pl-bett' : ''}`} opacity={o} />;
});

function Plan({ v, bau = 1, hervor = null, leise = false, extra, ohne, bettDx = 0 }: PlanProps) {
  const fmt = useZahl();
  const raum = useRaum();
  const vb = `${v.x} ${v.y} ${v.w} ${v.w * SEITE}`;
  const raumO = (r: Raum) => (bau >= 1 ? 1 : ein(bau, 0.2 + (mitte(r.p)[0] / 26) * 0.14, 0.32 + (mitte(r.p)[0] / 26) * 0.14));
  const textO = bau >= 1 ? 1 : ein(bau, 0.82, 0.96);
  const fs = Math.max(v.w / 70, 0.23); // Schrift im Planmaßstab, in der Nahansicht etwas größer
  return (
    <svg viewBox={vb} aria-hidden="true" className="nh-planbild">
      {BAUTEIL.raeume.map((r, i) => {
        const aus = leise && hervor !== null && r.w !== hervor;
        return <path key={i} d={pfad(r.p)} fill={RAUM_FARBE[r.t] ?? '#F4F6F5'} opacity={raumO(r) * (aus ? 0.35 : 1)} />;
      })}
      {BAUTEIL.balkone.map((b, i) => <path key={i} d={pfad(b.p)} className="pl-balkon" opacity={bau >= 1 ? 1 : ein(bau, 0.5, 0.64)} />)}
      {BAUTEIL.zeichnung.map((s, i) => (s.e && ohne?.has(s.e) ? null : <Strichzug key={i} s={s} bau={bau} bettDx={s.e === BETT.e ? bettDx : 0} />))}
      {hervor !== null && <path d={pfad(BAUTEIL.wohnungen.find((w) => w.w === hervor)!.p)} className="pl-wahl" />}
      {extra}
      <g style={{ opacity: textO }}>
        {BAUTEIL.raeume.filter((r) => r.p.length >= 4 && r.m2 > 3).map((r, i) => {
          const [cx, cy] = r.n === 'Wohnküche' ? mitte(r.p.slice(0, 4)) : mitte(r.p);
          const m2 = r.m2;
          const aus = leise && hervor !== null && r.w !== hervor;
          return (
            <text key={i} x={cx} y={cy} className="pl-text" textAnchor="middle" style={{ fontSize: fs, opacity: aus ? 0.3 : 1 }}>
              {raum(r.n)}<tspan x={cx} dy={fs * 1.25} className="pl-m2">{fmt(m2)} m²</tspan>
            </text>
          );
        })}
      </g>
    </svg>
  );
}

/* ---------- 2 Grundrisse rechnen ---------- */

function Generieren({ q }: { q: number }) {
  const fmt = useZahl();
  const t = useT();
  const bau = seg(q, 0.02, 0.86);
  const scan = seg(q, 0.02, 0.6);
  const fazit = ein(q, 0.86, 0.96);
  return (
    <>
      <Karte className="nh-planbuehne" style={{ left: `${PLAN_POS.l}%`, top: `${PLAN_POS.t}%`, width: `${PLAN_POS.b}%` }}>
        <Plan v={VOLL} bau={bau} />
        {scan > 0 && scan < 1 && <i className="nh-scan nh-scan--x" style={{ left: `${scan * 100}%` }} />}
      </Karte>
      <Karte className="nh-legende nh-legende--plan">
        <p className="nh-klein">{t('Bauteil 1 · 1. Obergeschoss', 'Section 1 · first floor')}</p>
        <ul>
          {BAUTEIL.wohnungen.map((w, i) => (
            <li key={w.w} style={{ opacity: ein(q, 0.3 + i * 0.1, 0.4 + i * 0.1) }}><i style={{ background: ZI_FARBE[Math.min(4, w.zi)] }} />{w.zi} {t('Zimmer', w.zi === 1 ? 'room' : 'rooms')}<b>{fmt(w.m2)} m²</b></li>
          ))}
        </ul>
      </Karte>
      <span className="nh-pruefung" style={{ opacity: fazit, transform: `translateY(${(1 - fazit) * 10}px)` }}>
        <Haken />{t('Möbliert und geprüft nach SächsBO', 'Furnished and checked against SächsBO')}
      </span>
    </>
  );
}

/* ---------- 3 Wohnung wählen ---------- */

const W1 = BAUTEIL.wohnungen.find((w) => w.w === 1)!;
function Wohnung({ q }: { q: number }) {
  const fmt = useZahl();
  const t = useT();
  const raum = useRaum();
  const ueber = q > 0.2;
  const gewaehlt = q > 0.34;
  const karte = ein(q, 0.36, 0.5);
  const klick = q > 0.82;
  const ziel = auf(VOLL, [23, 9]);
  const knopf: P = [87.5, 77];
  return (
    <>
      <Karte className="nh-planbuehne" style={{ left: `${PLAN_POS.l}%`, top: `${PLAN_POS.t}%`, width: `${PLAN_POS.b}%` }}>
        <Plan v={VOLL} hervor={ueber ? 1 : null} leise={gewaehlt} />
      </Karte>
      <Karte className="nh-wohnkarte" style={{ opacity: karte, transform: `translateY(${(1 - karte) * 12}px)` }}>
        <p className="nh-klein">{t('Wohnung 1 · Bauteil 1 · 1. OG', 'Unit 1 · section 1 · first floor')}</p>
        <p className="nh-wk-typ">{W1.zi} {t('Zimmer', 'rooms')}</p>
        <p className="nh-wk-groesse"><b>{fmt(W1.m2)} m²</b> {t('Wohnfläche', 'living area')} · {W1.pers} {t('Personen', 'persons')}</p>
        <ul>
          {BAUTEIL.raeume.filter((r) => r.w === 1).map((r) => <li key={r.n}>{raum(r.n)}<span>{fmt(r.m2)} m²</span></li>)}
        </ul>
        <span className={`nh-knopf ${klick ? 'ist-an' : ''}`}>
          <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M10.5 2.5l3 3L6 13l-3.5.5L3 10z" /></svg>{t('Bearbeiten', 'Edit')}
        </span>
      </Karte>
      <Zeiger q={q} klicks={[0.32, 0.8]} sichtbar={[0, 0.95]}
        wege={[{ t: 0, x: 60, y: 96 }, { t: 0.18, x: ziel[0], y: ziel[1] }, { t: 0.5, x: ziel[0] + 3, y: ziel[1] + 4 }, { t: 0.78, x: knopf[0], y: knopf[1] }]} />
    </>
  );
}

/* ---------- 4 Bearbeiten: Tür des HWR von der Diele an die Wohnküche ziehen ---------- */

const NAH: VB = { x: 15.6, y: 2.4, w: 10.6 };
const HWR = BAUTEIL.raeume.find((r) => r.w === 1 && r.n === 'HWR')!;
const DIELE = BAUTEIL.raeume.find((r) => r.w === 1 && r.n === 'Diele')!;
const KUECHE = BAUTEIL.raeume.find((r) => r.w === 1 && r.n === 'Wohnküche')!;
// Wände um das HWR (aus der Zeichnung): West zur Diele x 22,57 … 22,68, Süd zur Wohnküche y 5,80 … 5,90.
// Alte Tür d3 in der Westwand (Öffnung y 3,93 … 4,82), neue Tür in der Südwand, Öffnung 0,89 m, Anschlag am Ostende, schlägt ins HWR.
const WEST = { x0: 22.57, x1: 22.68, y0: 3.72, y1: 5.9 };
const SUED = { x0: 22.57, x1: 25.07, y0: 5.8, y1: 5.9 };
const OEFF = 0.89;
const START: P = [(WEST.x0 + WEST.x1) / 2, (3.93 + 4.82) / 2];
const ECKE: P = [START[0], (SUED.y0 + SUED.y1) / 2];
const ZIEL: P = [24.87 - OEFF / 2, ECKE[1]];
const BEIN1 = ECKE[1] - START[1], BEIN2 = ZIEL[0] - ECKE[0];
const OHNE = new Set(['d3', 'w20', 'w15']);

/** Lage der Öffnung auf dem Weg Westwand → Ecke → Südwand, t 0 … 1 */
const lage = (t: number): { p: P; senkrecht: boolean } => {
  const s = t * (BEIN1 + BEIN2);
  return s <= BEIN1 ? { p: [START[0], START[1] + s], senkrecht: true } : { p: [ECKE[0] + (s - BEIN1), ECKE[1]], senkrecht: false };
};

function TuerZug({ t, fertig }: { t: number; fertig: number }) {
  const { p, senkrecht } = lage(t);
  const h = OEFF / 2;
  // Westwand und Südwand, jeweils ohne die Öffnung, wenn sie gerade darin liegt
  const west = senkrecht ? [[WEST.y0, p[1] - h], [p[1] + h, WEST.y1]] : [[WEST.y0, WEST.y1]];
  const sued = senkrecht ? [[SUED.x0, SUED.x1]] : [[SUED.x0, p[0] - h], [p[0] + h, SUED.x1]];
  const angeschlagen = t >= 1;
  const scharnier: P = [ZIEL[0] + h - 0.02, SUED.y0];
  const blatt = 0.8;
  return (
    <g>
      {west.filter(([a, b]) => b > a).map(([a, b], i) => <rect key={`w${i}`} x={WEST.x0} y={a} width={WEST.x1 - WEST.x0} height={b - a} className="pl-wand" />)}
      {sued.filter(([a, b]) => b > a).map(([a, b], i) => <rect key={`s${i}`} x={a} y={SUED.y0} width={b - a} height={SUED.y1 - SUED.y0} className="pl-wand" />)}
      {!angeschlagen && (
        <rect x={senkrecht ? WEST.x0 - 0.05 : p[0] - h} y={senkrecht ? p[1] - h : SUED.y0 - 0.05}
          width={senkrecht ? WEST.x1 - WEST.x0 + 0.1 : OEFF} height={senkrecht ? OEFF : SUED.y1 - SUED.y0 + 0.1} className="pl-oeffnung" />
      )}
      <g style={{ opacity: fertig }}>
        <line x1={scharnier[0]} y1={scharnier[1]} x2={scharnier[0]} y2={scharnier[1] - blatt} className="pl-door" />
        <path d={`M${scharnier[0]} ${scharnier[1] - blatt} A${blatt} ${blatt} 0 0 0 ${scharnier[0] - blatt} ${scharnier[1]}`} className="pl-doorSwing" />
      </g>
    </g>
  );
}

// Bett m5 im Raum Schlafen (x 20,55 … 25,02, y 0,35 … 3,72): 1,80 × 2,04 m, Kopf an der Wand zur Diele (y 3,72), rechts die Außenwand
const BETT = { e: 'm5', x0: 22.43, x1: 24.23, y0: 1.68, y1: 3.72, wandRechts: 25.02 };
const NAH_BETT: VB = { x: 19.6, y: -0.4, w: 7.4 };

/** Bewegungsflächen am Bett (Regeln der App: an den Seiten und am Fußende mind. 0,70 m); rot, wo es fehlt */
function Bewegungsflaechen({ bdx, an }: { bdx: number; an: number }) {
  const fmt = useZahl();
  const t = useT();
  if (an <= 0) return null;
  const x0 = BETT.x0 + bdx, x1 = BETT.x1 + bdx;
  const rechts = BETT.wandRechts - x1;
  const fehlt = Math.max(0, 0.7 - rechts);
  const rot = fehlt > 0.005;
  const fs = 0.2;
  const zone = (ax: number, ay: number, bx: number, by: number, cls: string) => <rect x={Math.min(ax, bx)} y={Math.min(ay, by)} width={Math.abs(bx - ax)} height={Math.abs(by - ay)} className={cls} />;
  const ym = (BETT.y0 + BETT.y1) / 2;
  return (
    <g style={{ opacity: an }}>
      {zone(x0, BETT.y0 - 0.7, x1, BETT.y0, 'pl-zone')}
      {zone(x0 - 0.7, BETT.y0, x0, BETT.y1, 'pl-zone')}
      {zone(x1, BETT.y0, Math.min(x1 + 0.7, BETT.wandRechts), BETT.y1, rot ? 'pl-zone pl-zone--rot' : 'pl-zone')}
      <text x={(x0 + x1) / 2} y={BETT.y0 - 0.3} className="pl-zone-text" textAnchor="middle" style={{ fontSize: fs }}>{fmt(0.7, 2)} m</text>
      <text x={x0 - 0.35} y={ym} className="pl-zone-text" textAnchor="middle" style={{ fontSize: fs }} transform={`rotate(-90 ${x0 - 0.35} ${ym})`}>{fmt(0.7, 2)} m</text>
      <text x={x1 + Math.min(0.35, rechts / 2)} y={ym} className={`pl-zone-text ${rot ? 'ist-rot' : ''}`} textAnchor="middle" style={{ fontSize: fs }} transform={`rotate(-90 ${x1 + Math.min(0.35, rechts / 2)} ${ym})`}>
        {rot ? t(`fehlen ${Math.round(fehlt * 100)} cm`, `${Math.round(fehlt * 100)} cm missing`) : `${fmt(rechts, 2)} m`}
      </text>
    </g>
  );
}

function Bearbeiten({ q }: { q: number }) {
  const fmt = useZahl();
  const t = useT();
  const raum = useRaum();
  const zoom = glatt(seg(q, 0, 0.12));
  const schwenk = glatt(seg(q, 0.56, 0.64));
  const v = misch(misch(VOLL, NAH, zoom), NAH_BETT, schwenk);
  const zug = glatt(seg(q, 0.2, 0.46));
  const gezogen = q > 0.2;
  const verschoben = q > 0.48;
  const fertig = ein(q, 0.48, 0.54);
  // Bett wählen, Bewegungsflächen; 15 cm zur Außenwand schieben (rechts zu knapp) und zurück
  const bettWahl = q > 0.66;
  const hin = glatt(seg(q, 0.74, 0.8)), zurueck = glatt(seg(q, 0.86, 0.92));
  const bdx = 0.15 * hin - 0.15 * zurueck;
  const greif = auf(NAH, START);
  const ziel = auf(NAH, ZIEL);
  const bm: P = [(BETT.x0 + BETT.x1) / 2, (BETT.y0 + BETT.y1) / 2];
  const bett0 = auf(NAH_BETT, bm), bett1 = auf(NAH_BETT, [bm[0] + 0.15, bm[1]]);
  // Der Zeiger hält die Öffnung: Stützpunkte entlang desselben Wegs und derselben Kurve wie die Öffnung
  const zugWeg = Array.from({ length: 9 }, (_, k) => {
    const t = 0.2 + (0.26 * (k + 1)) / 10;
    const [x, y] = auf(NAH, lage(glatt(seg(t, 0.2, 0.46))).p);
    return { t, x, y };
  });
  return (
    <>
      <Karte className="nh-planbuehne nh-editor" style={{ left: `${PLAN_POS.l}%`, top: `${PLAN_POS.t}%`, width: `${PLAN_POS.b}%` }}>
        <Plan v={v} hervor={1} ohne={gezogen ? OHNE : undefined} bettDx={bdx}
          extra={<>
            {gezogen && <TuerZug t={zug} fertig={fertig} />}
            {q > 0.12 && q < 0.6 && <path d={pfad(HWR.p)} className={`pl-hinweis ${verschoben ? 'pl-hinweis--ok' : 'pl-hinweis--hinweis'}`} />}
            <Bewegungsflaechen bdx={bdx} an={bettWahl ? ein(q, 0.66, 0.72) : 0} />
          </>} />
        <div className="nh-werkzeugleiste" aria-hidden="true"><i className={q > 0.14 && q < 0.5 ? 'ist-an' : ''} /><i /><i /><i /></div>
      </Karte>
      <Karte className={`nh-hinweise ${verschoben ? 'ist-ok' : ''}`} style={{ opacity: ein(q, 0.1, 0.18) }}>
        <p className="nh-klein">{t('Wohnung 1 · Bearbeiten', 'Unit 1 · edit')}</p>
        <p className="nh-hinweis-zeile">
          <Haken />
          <span>{raum('HWR')} <b>{fmt(HWR.m2, 2)} m²</b> · {t('Tür zur', 'door to the')} {raum(verschoben ? 'Wohnküche' : 'Diele')}</span>
        </p>
        <p className="nh-hinweis-zeile" style={{ opacity: verschoben ? 1 : 0.4 }}>
          <Haken />
          <span>{raum('Wohnküche')} <b>{fmt(KUECHE.m2, 2)} m²</b> · {raum('Diele')} <b>{fmt(DIELE.m2, 2)} m²</b></span>
        </p>
        <p className="nh-hinweis-zeile" style={{ opacity: bettWahl ? 1 : 0.35 }}>
          {bettWahl && bdx > 0.1 ? <i className="nh-warn nh-warn--rot" /> : <Haken />}
          <span>{t('Bett: Bewegungsfläche an jeder Seite mind. 0,70 m', 'Bed: clearance of at least 0.70 m on each side')}</span>
        </p>
        <p className="nh-aenderung" style={{ opacity: ein(q, 0.94, 0.99) }}>{t('1 Änderung · Tür verschoben', '1 change · door moved')} <u>{t('Rückgängig', 'Undo')}</u></p>
      </Karte>
      <Zeiger q={q} klicks={[0.17, 0.66]} sichtbar={[0.12, 0.97]} greift={[[0.2, 0.46], [0.74, 0.92]]}
        wege={[{ t: 0.12, x: 52, y: 92 }, { t: 0.17, x: greif[0], y: greif[1] }, { t: 0.2, x: greif[0], y: greif[1] },
          ...zugWeg, { t: 0.46, x: ziel[0], y: ziel[1] }, { t: 0.56, x: ziel[0] + 3, y: ziel[1] + 5 },
          { t: 0.66, x: bett0[0], y: bett0[1] }, { t: 0.74, x: bett0[0], y: bett0[1] }, { t: 0.8, x: bett1[0], y: bett1[1] },
          { t: 0.86, x: bett1[0], y: bett1[1] }, { t: 0.92, x: bett0[0], y: bett0[1] }, { t: 0.97, x: bett0[0] + 3, y: bett0[1] + 5 }]} />
    </>
  );
}

type SzenenProps = { q: number; still: boolean; lage?: GeschossLage };
const SZENEN: ((p: SzenenProps) => ReactNode)[] = [Geschoss, Generieren, Wohnung, Bearbeiten];

export function GrundrissSzene({ i, q, still, lage }: { i: number; q: number; still: boolean; lage?: GeschossLage }) {
  const S = SZENEN[i] ?? Geschoss;
  return <S q={q} still={still} lage={lage} />;
}

/* Nur der möblierte Plan von Bauteil 1, ohne Karten und Zeiger (Nutzen-Kachel der Startseite) */
export function GrundrissPlan() {
  return <Plan v={VOLL} />;
}
