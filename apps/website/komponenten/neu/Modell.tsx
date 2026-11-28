'use client';

import { useEffect, useId, useRef, useState, type PointerEvent } from 'react';
import { KENNZAHLEN } from '@/inhalt/beispiel';
import {
  BAEUME, BLOCKRAND, GESCHOSS, MITTE, PARZELLE, RASTER, ROEMISCH, UMGEBUNG, VB, VIEWBOX,
  abschnitt, glatt, hoehe, kurve, licht, linie, pfad, schattenTeile, zahl,
  type Blick, type Koerper, type P,
} from './geometrie';

/*
 * Modellszene: isometrische Zeichnung der Beispielstudie, gemeinsam genutzt vom Einstieg und vom App-Fenster.
 * p steuert den Aufbau (0 leer … 1 fertig). modus „wohnungen“ färbt die Fassaden nach Wohnungsgröße wie der
 * Schritt Auswerten der App (Anteile nach Blatt 02: 22 / 41 / 33 / 4 %).
 */

export type Modus = 'modell' | 'wohnungen';

/* Wohnungsfarben auf Graphit: hell = klein, dunkel = groß. Abfolge deterministisch, Anteile wie der Wohnungsmix. */
/** Umlaufsinn der Parzelle (Shoelace): +1 im Uhrzeigersinn auf dem Bildschirm (y nach Süden) */
const UMLAUF = Math.sign(PARZELLE.reduce((s, a, i) => { const b = PARZELLE[(i + 1) % PARZELLE.length]; return s + a[0] * b[1] - b[0] * a[1]; }, 0)) || 1;

const WOHNUNGSFARBEN = ['#DCE4E1', '#B9C9C4', '#8FA6A0', '#5E7772'];
const MIX_FOLGE = [1, 2, 0, 1, 2, 1, 0, 2, 1, 3, 1, 2, 0, 1, 2, 1, 0, 2, 1, 2, 1, 0];

function Schatten({ p, still, blick }: { p: number; still: boolean; blick: Blick }) {
  // Nachmittagssonne aus Westsüdwest: Schatten nach Ostnordost (−18°), pendelt nach dem Aufbau langsam ±16°.
  const [zeit, setZeit] = useState(0);
  useEffect(() => {
    if (still || p < 1) return;
    let frame = 0;
    let start = 0;
    let letzte = 0;
    const tick = (t: number) => {
      if (!start) start = t;
      if (t - letzte > 33) { letzte = t; setZeit((t - start) / 1000); }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [still, p]);
  const azimut = (-18 + Math.sin(zeit / 7) * 16) * (Math.PI / 180);
  return (
    <g className="hz-schatten" pointerEvents="none" opacity={glatt(abschnitt(p, 0.08, 0.3))}>
      {/* Einzelne Teilflächen statt eines Pfads: gegenläufige Umläufe würden sonst Löcher stanzen. */}
      <g className="hz-schatten-umgebung">{UMGEBUNG.flatMap((k) => schattenTeile(k, hoehe(k, p), azimut, blick.iso)).map((d, i) => <path key={i} d={d} />)}</g>
      <g className="hz-schatten-haus">{BLOCKRAND.flatMap((k) => schattenTeile(k, hoehe(k, p), azimut, blick.iso)).map((d, i) => <path key={i} d={d} />)}</g>
    </g>
  );
}

type BauProps = { k: Koerper; nr: number; p: number; blick: Blick; modus: Modus; aktiv?: boolean; onAktiv?: (an: boolean) => void };
function Baukoerper({ k, nr, p, blick, modus, aktiv = false, onAktiv }: BauProps) {
  const { iso } = blick;
  const t = abschnitt(p, k.ab, k.bis);
  if (t <= 0) return null;
  const h = hoehe(k, p);
  if (h <= 0.02) return null;
  const fp = k.fp;
  const n = fp.length;
  const flaeche = fp.reduce((s, a, i) => { const b = fp[(i + 1) % n]; return s + a[0] * b[1] - b[0] * a[1]; }, 0);
  // Außennormale je Wand; sichtbar ist, was zum Betrachter zeigt. Sichtbarkeit und Tiefe im gedrehten Blick,
  // Licht in der Welt (die Sonne dreht nicht mit).
  const wände = fp.map((a, i) => {
    const b = fp[(i + 1) % n];
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const l = Math.hypot(dx, dy) || 1;
    const [nx, ny] = flaeche > 0 ? [dy / l, -dx / l] : [-dy / l, dx / l];
    const [ux, uy] = blick.dreh(MITTE[0] + nx, MITTE[1] + ny);
    const [ra, rb] = [blick.dreh(...a), blick.dreh(...b)];
    return { a, b, l, i, tiefe: (ra[0] + ra[1] + rb[0] + rb[1]) / 2, sichtbar: ux - MITTE[0] + uy - MITTE[1] > 0.01, licht: licht(nx, ny) };
  }).filter((w) => w.sichtbar).sort((u, v) => u.tiefe - v.tiefe);
  const dach = fp.map(([x, y]) => iso(x, y, h));
  const geschosseSichtbar = k.plan ? Math.floor((h + 0.01) / GESCHOSS) : 0;
  const mitte = fp.reduce((s, [x, y]) => [s[0] + x / n, s[1] + y / n], [0, 0] as P);
  const wohnungen = modus === 'wohnungen' && k.plan;
  return (
    <g className={`${k.plan ? 'hz-haus' : 'hz-umgebung'}${aktiv ? ' ist-aktiv' : ''}`}
      onPointerEnter={onAktiv && t >= 1 ? () => onAktiv(true) : undefined} onPointerLeave={onAktiv ? () => onAktiv(false) : undefined}>
      {wände.map((w) => {
        const pts = [iso(...w.a, 0), iso(...w.b, 0), iso(...w.b, h), iso(...w.a, h)];
        // Wohnungsbänder: je Geschoss Abschnitte von etwa 12 m Breite
        const felder = wohnungen ? Math.max(1, Math.round(w.l / 12)) : 0;
        return (
          <g key={w.i}>
            <path d={pfad(pts)} className={w.licht > 0.2 ? 'hz-wand hz-wand--licht' : 'hz-wand'} />
            {wohnungen && Array.from({ length: geschosseSichtbar }, (_, g) => Array.from({ length: felder }, (_, f) => {
              const t0 = f / felder;
              const t1 = (f + 1) / felder;
              const at = (q: number): P => [w.a[0] + (w.b[0] - w.a[0]) * q, w.a[1] + (w.b[1] - w.a[1]) * q];
              const z0 = g * GESCHOSS + 0.35;
              const z1 = (g + 1) * GESCHOSS - 0.35;
              const typ = MIX_FOLGE[(nr * 7 + w.i * 5 + g * 3 + f) % MIX_FOLGE.length];
              return <path key={`${g}-${f}`} d={pfad([iso(...at(t0 + 0.02), z0), iso(...at(t1 - 0.02), z0), iso(...at(t1 - 0.02), z1), iso(...at(t0 + 0.02), z1)])} fill={WOHNUNGSFARBEN[typ]} className="hz-wohnung" />;
            }))}
            {!wohnungen && Array.from({ length: Math.max(0, geschosseSichtbar - 1) }, (_, g) => {
              const z = (g + 1) * GESCHOSS;
              return <path key={g} d={linie([iso(...w.a, z), iso(...w.b, z)])} className="hz-geschoss" />;
            })}
          </g>
        );
      })}
      <path d={pfad(dach)} className="hz-dach" />
      {k.plan && k.marke && t > 0 && (
        <text x={iso(mitte[0], mitte[1], h)[0]} y={iso(mitte[0], mitte[1], h)[1] + 1.4} className={t >= 1 ? 'hz-dachtext' : 'hz-dachtext hz-dachtext--waechst'} textAnchor="middle">
          {ROEMISCH[Math.min(k.geschosse, Math.max(1, Math.ceil(h / GESCHOSS - 0.05))) - 1]}
        </text>
      )}
      {aktiv && k.marke && (() => {
        // Marke über dem Dach: Führungslinie nach oben, Text in Mono
        const [x0, y0] = iso(mitte[0], mitte[1], h);
        const y1 = y0 - 16;
        return (
          <g className="hz-marke" pointerEvents="none">
            <path d={`M${x0} ${y0 - 3}V${y1}H${x0 + 6}`} />
            <circle cx={x0} cy={y0 - 3} r={0.8} />
            <text x={x0 + 7.5} y={y1 - 1.2}>Hochpunkt · VIII Geschosse</text>
            <text x={x0 + 7.5} y={y1 + 3.6} className="hz-marke-wert">{KENNZAHLEN.wohnungen} Wohnungen · Gewerbe im EG</text>
          </g>
        );
      })()}
    </g>
  );
}

function Masskette({ a, b, abstand, t, blick }: { a: P; b: P; abstand: number; t: number; blick: Blick }) {
  if (t <= 0) return null;
  const { iso } = blick;
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const l = Math.hypot(dx, dy);
  // Außenseite: (dy, −dx) bei Umlauf im Uhrzeigersinn auf dem Bildschirm, sonst gespiegelt
  const nx = (dy / l) * abstand * UMLAUF;
  const ny = (-dx / l) * abstand * UMLAUF;
  const a2: P = [a[0] + nx, a[1] + ny];
  const b2: P = [a2[0] + dx * t, a2[1] + dy * t];
  const [sx, sy] = iso(...a2);
  const [ex, ey] = iso(...b2);
  const ende = iso(a2[0] + dx, a2[1] + dy);
  let winkel = (Math.atan2(ende[1] - sy, ende[0] - sx) * 180) / Math.PI;
  if (winkel > 90) winkel -= 180;
  if (winkel < -90) winkel += 180;
  const mx = (sx + ende[0]) / 2;
  const my = (sy + ende[1]) / 2;
  const fuss = (p: P, q: P) => linie([iso(...p), iso(...q)]);
  return (
    <g className="hz-mass" pointerEvents="none" opacity={Math.min(1, t * 1.6)}>
      <path d={fuss(a, [a[0] + nx * 1.25, a[1] + ny * 1.25])} />
      {t > 0.98 && <path d={fuss(b, [b[0] + nx * 1.25, b[1] + ny * 1.25])} />}
      <path d={`M${sx.toFixed(2)} ${sy.toFixed(2)}L${ex.toFixed(2)} ${ey.toFixed(2)}`} />
      {t > 0.98 && (
        <text x={mx} y={my} dy={-1.4} transform={`rotate(${winkel.toFixed(1)} ${mx.toFixed(2)} ${my.toFixed(2)})`} textAnchor="middle" className="hz-masstext">
          {zahl(l)} m
        </text>
      )}
    </g>
  );
}

type SzeneProps = {
  p: number;
  blick: Blick;
  /** keine Dauerbewegung (Server, reduzierte Bewegung) */
  still: boolean;
  modus?: Modus;
  /** Fadenkreuz und Marke beim Überfahren */
  interaktiv?: boolean;
  masse?: boolean;
  className?: string;
  label: string;
};

export function Szene({ p, blick, still, modus = 'modell', interaktiv = false, masse = true, className, label }: SzeneProps) {
  const roh = useId().replace(/:/g, '');
  const id = (n: string) => `${roh}-${n}`;
  const svg = useRef<SVGSVGElement>(null);
  const [zeiger, setZeiger] = useState<{ sx: number; sy: number; x: number; y: number } | null>(null);
  const [aktiv, setAktiv] = useState(false);
  const { iso } = blick;

  const bewegen = (ev: PointerEvent<SVGSVGElement>) => {
    if (!interaktiv || ev.pointerType !== 'mouse' || p < 1) return;
    const ctm = svg.current?.getScreenCTM();
    if (!ctm) return;
    const pt = new DOMPoint(ev.clientX, ev.clientY).matrixTransform(ctm.inverse());
    const [x, y] = blick.zurueck(pt.x, pt.y);
    setZeiger({ sx: pt.x, sy: pt.y, x, y });
  };

  const raster = glatt(abschnitt(p, 0, 0.14));
  const grenze = glatt(abschnitt(p, 0.18, 0.42));
  const schraffur = glatt(abschnitt(p, 0.36, 0.5));
  const mass1 = kurve(abschnitt(p, 0.34, 0.5));
  const mass2 = kurve(abschnitt(p, 0.4, 0.56));
  const scan = abschnitt(p, 0.42, 0.62);
  const parzelleIso = PARZELLE.map(([x, y]) => iso(x, y));
  const tiefe = (k: Koerper) => k.fp.reduce((s, [x, y]) => { const [u, v] = blick.dreh(x, y); return s + u + v; }, 0) / k.fp.length;
  const koerper = [...UMGEBUNG.map((k) => ({ k, nr: -1 })), ...BLOCKRAND.map((k, nr) => ({ k, nr }))].sort((a, b) => tiefe(a.k) - tiefe(b.k));
  const rasterLinien: string[] = [];
  for (let x = RASTER.x0; x <= RASTER.x1; x += 10) rasterLinien.push(linie([iso(x, RASTER.y0), iso(x, RASTER.y1)]));
  for (let y = RASTER.y0; y <= RASTER.y1; y += 10) rasterLinien.push(linie([iso(RASTER.x0, y), iso(RASTER.x1, y)]));
  const scanY0 = Math.min(...parzelleIso.map((q) => q[1]));
  const scanY1 = Math.max(...parzelleIso.map((q) => q[1]));
  const [, , , P3, P4, P5] = PARZELLE;

  return (
    <svg ref={svg} viewBox={VIEWBOX} className={className} role="img" aria-label={label}
      onPointerMove={interaktiv ? bewegen : undefined} onPointerLeave={interaktiv ? () => setZeiger(null) : undefined}>
      <defs>
        <pattern id={id('schraffur')} width="2.2" height="2.2" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <line x1="0" y1="0" x2="0" y2="2.2" className="hz-schraffurlinie" />
        </pattern>
        <radialGradient id={id('ausblenden')} cx="50%" cy="48%" r="58%">
          <stop offset="0.55" stopColor="#fff" />
          <stop offset="1" stopColor="#000" />
        </radialGradient>
        <mask id={id('maske')}><rect x={VB.x} y={VB.y} width={VB.b} height={VB.h} fill={`url(#${id('ausblenden')})`} /></mask>
        <linearGradient id={id('scan')} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="var(--signal)" stopOpacity="0" />
          <stop offset="1" stopColor="var(--signal)" stopOpacity="0.28" />
        </linearGradient>
        <radialGradient id={id('boden')} cx="52%" cy="50%" r="50%">
          <stop offset="0" stopColor="var(--signal)" stopOpacity="0.16" />
          <stop offset="0.55" stopColor="var(--salbei)" stopOpacity="0.07" />
          <stop offset="1" stopColor="var(--salbei)" stopOpacity="0" />
        </radialGradient>
        <clipPath id={id('parzelle')}><path d={pfad(parzelleIso)} /></clipPath>
      </defs>

      <g mask={`url(#${id('maske')})`} opacity={raster}>
        {rasterLinien.map((d, i) => <path key={i} d={d} className="hz-raster" />)}
      </g>
      {/* Gelände im Abendlicht: heller Boden, auf dem die Schatten lesbar werden */}
      <path d={pfad([iso(RASTER.x0, RASTER.y0), iso(RASTER.x1, RASTER.y0), iso(RASTER.x1, RASTER.y1), iso(RASTER.x0, RASTER.y1)])} fill={`url(#${id('boden')})`} opacity={raster} />
      <path d={pfad(parzelleIso)} fill={`url(#${id('schraffur')})`} opacity={schraffur} />
      <path d={pfad(parzelleIso)} className="hz-grenze" pathLength={1} strokeDasharray="1" strokeDashoffset={1 - grenze} />
      {grenze > 0.98 && parzelleIso.map(([x, y], i) => <circle key={i} cx={x} cy={y} r={0.9} className="hz-punkt" />)}
      {scan > 0 && scan < 1 && (
        <g clipPath={`url(#${id('parzelle')})`}>
          <rect x={VB.x} width={VB.b} height="14" y={scanY0 - 14 + (scanY1 - scanY0 + 14) * scan} fill={`url(#${id('scan')})`} />
        </g>
      )}

      <Schatten p={p} still={still} blick={blick} />
      <g className="hz-baeume" pointerEvents="none" opacity={glatt(abschnitt(p, 0.1, 0.32))}>
        {BAEUME.map(([x, y, r, h], i) => {
          const [bx, by] = iso(x, y, 0);
          const [kx, ky] = iso(x, y, h * 0.7);
          return (
            <g key={i}>
              <line x1={bx} y1={by} x2={kx} y2={ky} className="hz-stamm" />
              <ellipse cx={kx} cy={ky} rx={r * 0.95} ry={r * 0.8} className="hz-krone" />
            </g>
          );
        })}
      </g>
      {koerper.map(({ k, nr }, i) => (
        <Baukoerper key={i} k={k} nr={nr} p={p} blick={blick} modus={modus}
          aktiv={interaktiv && nr >= 0 && aktiv} onAktiv={interaktiv && nr >= 0 ? setAktiv : undefined} />
      ))}
      {/* verdeckte Kante: die Grenze bleibt hinter den Baukörpern gestrichelt lesbar */}
      {grenze > 0.98 && <path d={pfad(parzelleIso)} className="hz-grenze-verdeckt" pointerEvents="none" />}
      {masse && <Masskette a={P3} b={P4} abstand={6} t={mass1} blick={blick} />}
      {masse && <Masskette a={P4} b={P5} abstand={6} t={mass2} blick={blick} />}

      {interaktiv && zeiger && !aktiv && (
        <g className="hz-fadenkreuz" pointerEvents="none">
          <path d={`M${VB.x} ${zeiger.sy}H${VB.x + VB.b}M${zeiger.sx} ${VB.y}V${VB.y + VB.h}`} />
          <circle cx={zeiger.sx} cy={zeiger.sy} r={1.1} />
          <text x={zeiger.sx + 2.4} y={zeiger.sy - 2.4}>x {zahl(zeiger.x)} · y {zahl(zeiger.y)} m</text>
        </g>
      )}
    </svg>
  );
}
