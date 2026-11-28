'use client';

import { useEffect, useId, useRef, useState, type PointerEvent } from 'react';
import { KENNZAHLEN } from '@/inhalt/beispiel';
import { GESCHOSS as OG1, KERNE } from './grundriss-daten';
import {
  BAEUME, BLOCKRAND, GESCHOSS, MITTE, PARZELLE, RASTER, ROEMISCH, UMGEBUNG, VB, VIEWBOX,
  abschnitt, glatt, hoehe, kurve, licht, linie, pfad, schattenTeile, zahl,
  type Blick, type Koerper, type P,
} from './geometrie';

/*
 * Modellszene: isometrische Zeichnung der Beispielstudie, gemeinsam genutzt vom Einstieg und vom App-Fenster.
 * p steuert den Aufbau (0 leer … 1 fertig). modus „wohnungen“ färbt die Fassaden nach Wohnungsgröße wie der
 * Schritt Auswerten der App (Anteile nach Blatt 02: 22 / 41 / 33 / 4 %).
 * fassade (0 … 1): Fenster, Schaufenster im EG und Balkone zeichnen sich Geschoss für Geschoss. oeffnen (0 … 1): die Geschosse
 * über dem 1. OG heben ab, darunter liegt der Grundriss des 1. OG (Wohnungsteilung der App, grundriss-daten.ts) nach Zimmerzahl.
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

const ZI_FARBE = ['', '#E6EDEA', '#C6D7D0', '#9DBAAE', '#6E9A86'];
/** Schnitt des geöffneten Hauses: 1,2 m über dem Fußboden des 1. OG */
const SCHNITT = GESCHOSS + 1.2;

type BauProps = { k: Koerper; nr: number; p: number; blick: Blick; modus: Modus; aktiv?: boolean; onAktiv?: (an: boolean) => void; fassade?: number; oeffnen?: number };
function Baukoerper({ k, nr, p, blick, modus, aktiv = false, onAktiv, fassade = 0, oeffnen = 0 }: BauProps) {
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
    return { a, b, l, i, nx, ny, tiefe: (ra[0] + ra[1] + rb[0] + rb[1]) / 2, sichtbar: ux - MITTE[0] + uy - MITTE[1] > 0.01, licht: licht(nx, ny) };
  }).filter((w) => w.sichtbar).sort((u, v) => u.tiefe - v.tiefe);
  const geschosseSichtbar = k.plan ? Math.floor((h + 0.01) / GESCHOSS) : 0;
  const mitte = fp.reduce((s, [x, y]) => [s[0] + x / n, s[1] + y / n], [0, 0] as P);
  const wohnungen = modus === 'wohnungen' && k.plan;
  const offen = k.plan && oeffnen > 0 && h > SCHNITT + 0.1;
  const hub = offen ? 16 * glatt(oeffnen) : 0;

  /** Wände von z0 bis z1, um dz angehoben; Fenster und Balkone der Geschosse in diesem Bereich */
  const wandteil = (z0: number, z1: number, dz: number) => wände.map((w) => {
    const pts = [iso(...w.a, z0 + dz), iso(...w.b, z0 + dz), iso(...w.b, z1 + dz), iso(...w.a, z1 + dz)];
    const at = (q: number): P => [w.a[0] + (w.b[0] - w.a[0]) * q, w.a[1] + (w.b[1] - w.a[1]) * q];
    const felder = wohnungen ? Math.max(1, Math.round(w.l / 12)) : 0;
    const fenster = Math.max(1, Math.floor(w.l / 2.7));
    const rechteck = (q0: number, q1: number, za: number, zb: number) => pfad([iso(...at(q0), za + dz), iso(...at(q1), za + dz), iso(...at(q1), zb + dz), iso(...at(q0), zb + dz)]);
    return (
      <g key={w.i}>
        <path d={pfad(pts)} className={w.licht > 0.2 ? 'hz-wand hz-wand--licht' : 'hz-wand'} />
        {wohnungen && Array.from({ length: geschosseSichtbar }, (_, g) => Array.from({ length: felder }, (_, f) => {
          const za = g * GESCHOSS + 0.35, zb = (g + 1) * GESCHOSS - 0.35;
          if (zb > z1 || za < z0) return null;
          const typ = MIX_FOLGE[(nr * 7 + w.i * 5 + g * 3 + f) % MIX_FOLGE.length];
          return <path key={`${g}-${f}`} d={rechteck(f / felder + 0.02 / felder, (f + 1) / felder - 0.02 / felder, za, zb)} fill={WOHNUNGSFARBEN[typ]} className="hz-wohnung" />;
        }))}
        {!wohnungen && Array.from({ length: Math.max(0, geschosseSichtbar - 1) }, (_, g) => {
          const z = (g + 1) * GESCHOSS;
          return z > z0 && z < z1 ? <path key={g} d={linie([iso(...at(0), z + dz), iso(...at(1), z + dz)])} className="hz-geschoss" /> : null;
        })}
        {k.plan && fassade > 0 && !wohnungen && Array.from({ length: geschosseSichtbar }, (_, g) => {
          // Geschoss für Geschoss von unten: EG Schaufenster (Gewerbe), darüber Fenster, an der Sonnenseite jedes zweite mit Balkon
          const an = abschnitt(fassade, g / (geschosseSichtbar + 1), (g + 1.6) / (geschosseSichtbar + 1));
          if (an <= 0) return null;
          return Array.from({ length: fenster }, (_, f) => {
            const qm = (f + 0.5) / fenster, halb = (g === 0 ? 1.0 : 0.6) / w.l;
            const za = g * GESCHOSS + (g === 0 ? 0.3 : 0.9), zb = g * GESCHOSS + (g === 0 ? 2.7 : 2.4);
            if (za < z0 - 0.01 || zb > z1 + 0.01) return null;
            const balkon = g > 0 && w.licht > 0.2 && f % 2 === 0;
            const o: P = [w.nx * 1.4, w.ny * 1.4];
            const ba = at(qm - 1.1 / w.l), bb = at(qm + 1.1 / w.l), zb0 = g * GESCHOSS + 0.05 + dz;
            return (
              <g key={`${g}-${f}`} style={{ opacity: an }}>
                <path d={rechteck(qm - halb, qm + halb, za, zb)} className={g === 0 ? 'hz-fenster hz-fenster--eg' : 'hz-fenster'} />
                {balkon && <path d={pfad([iso(...ba, zb0), iso(...bb, zb0), iso(bb[0] + o[0], bb[1] + o[1], zb0), iso(ba[0] + o[0], ba[1] + o[1], zb0)])} className="hz-balkon" />}
                {balkon && <path d={linie([iso(ba[0] + o[0], ba[1] + o[1], zb0 + 1), iso(bb[0] + o[0], bb[1] + o[1], zb0 + 1)])} className="hz-gelaender" />}
              </g>
            );
          });
        })}
      </g>
    );
  });

  const dach = (z: number) => <path d={pfad(fp.map(([x, y]) => iso(x, y, z)))} className="hz-dach" />;
  const marke = k.plan && k.marke && t > 0 && (
    <text x={iso(mitte[0], mitte[1], h + hub)[0]} y={iso(mitte[0], mitte[1], h + hub)[1] + 1.4} className={t >= 1 ? 'hz-dachtext' : 'hz-dachtext hz-dachtext--waechst'} textAnchor="middle">
      {ROEMISCH[Math.min(k.geschosse, Math.max(1, Math.ceil(h / GESCHOSS - 0.05))) - 1]}
    </text>
  );
  return (
    <g className={`${k.plan ? 'hz-haus' : 'hz-umgebung'}${aktiv ? ' ist-aktiv' : ''}`}
      onPointerEnter={onAktiv && t >= 1 ? () => onAktiv(true) : undefined} onPointerLeave={onAktiv ? () => onAktiv(false) : undefined}>
      {offen ? (
        <>
          {wandteil(0, SCHNITT, 0)}
          {/* Schnittfläche: Grundriss des 1. OG dieses Bauteils */}
          <path d={pfad(fp.map(([x, y]) => iso(x, y, SCHNITT)))} className="hz-schnitt" />
          {OG1.filter((u) => u.b === nr).map((u, j) => (
            <g key={j} style={{ opacity: abschnitt(oeffnen, 0.25, 0.6) }}>
              {u.r.map((r, m) => <path key={m} d={pfad(r.map(([x, y]) => iso(x, y, SCHNITT)))} fill={ZI_FARBE[u.zi]} stroke={ZI_FARBE[u.zi]} strokeWidth={0.2} />)}
              {u.k.map((kk, m) => <path key={`k${m}`} d={linie(kk.map(([x, y]) => iso(x, y, SCHNITT)))} className="hz-trenn" />)}
            </g>
          ))}
          {KERNE[nr] && <path d={pfad(KERNE[nr].map(([x, y]) => iso(x, y, SCHNITT)))} className="hz-kern" style={{ opacity: abschnitt(oeffnen, 0.25, 0.6) }} />}
          <g style={{ opacity: 1 - 0.82 * glatt(oeffnen) }}>
            {wandteil(SCHNITT, h, hub)}
            {dach(h + hub)}
          </g>
          {marke}
        </>
      ) : (
        <>
          {wandteil(0, h, 0)}
          {dach(h)}
          {marke}
        </>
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
  fassade?: number;
  oeffnen?: number;
};

export function Szene({ p, blick, still, modus = 'modell', interaktiv = false, masse = true, className, label, fassade = 0, oeffnen = 0 }: SzeneProps) {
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
        <Baukoerper key={i} k={k} nr={nr} p={p} blick={blick} modus={modus} fassade={fassade} oeffnen={oeffnen}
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
