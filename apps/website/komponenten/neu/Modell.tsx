'use client';

import { useEffect, useId, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent, type ReactNode } from 'react';
import { useKennzahlen, useT, useZahl } from '../sprache';
import { FASSADE as FASSADEN } from './fassade-daten';
import { GESCHOSS as OG1, KERNE } from './grundriss-daten';
import { Geschoss3d, WohnungsMarke, ausschnittHaus } from './Grundriss3d';
import type { GBauteil } from './gebaeude-daten';
import {
  BAEUME, BLOCKRAND, GESCHOSS, MITTE, PARZELLE, RASTER, ROEMISCH, UMGEBUNG, VB, VIEWBOX,
  abschnitt, bisZurWand, glatt, hoehe, innenKante, kurve, licht, linie, pfad, schattenTeile,
  type Blick, type Koerper, type P,
} from './geometrie';

/*
 * Modellszene: isometrische Zeichnung der Beispielstudie, gemeinsam genutzt vom Einstieg und vom App-Fenster.
 * p steuert den Aufbau (0 leer … 1 fertig). modus „wohnungen“ färbt die Fassaden nach Wohnungsgröße wie der
 * Schritt Auswerten der App (Anteile nach Blatt 02: 22 / 41 / 33 / 4 %).
 * fassade (0 … 1): Fenster, Schaufenster im EG und Balkone zeichnen sich Geschoss für Geschoss (fassade-daten.ts).
 * oeffnen (0 … 1, per Klick auf das Haus): die Geschosse ab dem 1. OG heben ab und blenden aus, der Blick fährt näher heran; jedes
 * Bauteil zeigt den möblierten Detailgrundriss des 1. OG als aufgeschnittenes Modell (Grundriss3d.tsx, Daten beim ersten Öffnen
 * nachgeladen). Überfahren markiert eine Wohnung mit Zimmerzahl und Wohnfläche. Bauteil 4 (ohne Grundriss) zeigt die Wohnungsteilung.
 */

const ZI_FARBE = ['', '#E6EDEA', '#C6D7D0', '#9DBAAE', '#6E9A86'];
/** Schnitt der übrigen Bauteile im geöffneten Haus: 1,2 m über dem Fußboden des 1. OG */
const SCHNITT = GESCHOSS + 1.2;

export type Modus = 'modell' | 'wohnungen';

/* Wohnungsfarben auf Graphit: hell = klein, dunkel = groß. Abfolge deterministisch, Anteile wie der Wohnungsmix. */
/** Umlaufsinn der Parzelle (Shoelace): +1 im Uhrzeigersinn auf dem Bildschirm (y nach Süden) */
const UMLAUF = Math.sign(PARZELLE.reduce((s, a, i) => { const b = PARZELLE[(i + 1) % PARZELLE.length]; return s + a[0] * b[1] - b[0] * a[1]; }, 0)) || 1;

const WOHNUNGSFARBEN = ['#DCE4E1', '#B9C9C4', '#8FA6A0', '#5E7772'];
const MIX_FOLGE = [1, 2, 0, 1, 2, 1, 0, 2, 1, 3, 1, 2, 0, 1, 2, 1, 0, 2, 1, 2, 1, 0];

function Schatten({ p, blick, sonne = -18 }: { p: number; still: boolean; blick: Blick; sonne?: number }) {
  // Standard: Nachmittagssonne aus Westsüdwest, Schatten nach Ostnordost (−18°). `sonne` dreht die Schattenrichtung (Grad),
  // z. B. für den Tageslauf in der Nahaufnahme „Sonne und Belichtung“.
  const azimut = (sonne * Math.PI) / 180;
  return (
    <g className="hz-schatten" pointerEvents="none" opacity={glatt(abschnitt(p, 0.05, 0.2))}>
      {/* Einzelne Teilflächen statt eines Pfads: gegenläufige Umläufe würden sonst Löcher stanzen. */}
      <g className="hz-schatten-umgebung">{UMGEBUNG.flatMap((k) => schattenTeile(k, hoehe(k, p), azimut, blick.iso)).map((d, i) => <path key={i} d={d} />)}</g>
      <g className="hz-schatten-haus">{BLOCKRAND.flatMap((k) => schattenTeile(k, hoehe(k, p), azimut, blick.iso)).map((d, i) => <path key={i} d={d} />)}</g>
    </g>
  );
}

type BauProps = { k: Koerper; nr: number; p: number; blick: Blick; modus: Modus; aktiv?: boolean; onAktiv?: (an: boolean) => void; fassade?: number;
  oeffnen?: number; onKlick?: () => void; clipId?: string; plan?: GBauteil | null; wahl?: number | null; onWahl?: (w: number | null) => void };
function Baukoerper({ k, nr, p, blick, modus, aktiv = false, onAktiv, fassade = 0, oeffnen = 0, onKlick, clipId, plan = null, wahl = null, onWahl }: BauProps) {
  const tr = useT();
  const KENNZAHLEN = useKennzahlen();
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
  const echt = k.plan && nr >= 0 && FASSADEN[nr]?.fenster.length ? FASSADEN[nr] : null;
  const offen = k.plan && nr >= 0 && oeffnen > 0 && h > SCHNITT + 0.1;
  const auf = glatt(oeffnen);
  const hub = offen ? 18 * auf : 0;
  // Bauteile mit Detailgrundriss öffnen am Fußboden des 1. OG, das ohne im Schnitt 1,2 m darüber (Wohnungsteilung)
  const schnitt = plan ? GESCHOSS : SCHNITT;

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
        {k.plan && fassade > 0 && !wohnungen && echt && (() => {
          // Fassade aus dem Grundriss: Fenster und Fenstertüren dieser Wand, je Wohngeschoss; Balkone kommen unten als Ganzes
          const L = w.l, ux = (w.b[0] - w.a[0]) / L, uy = (w.b[1] - w.a[1]) / L;
          const aufWand = echt.fenster.flatMap((f) => {
            const d = (p: [number, number]) => Math.abs((p[0] - w.a[0]) * w.nx + (p[1] - w.a[1]) * w.ny);
            if (d(f.a) > 0.45 || d(f.b) > 0.45) return [];
            const u0 = (f.a[0] - w.a[0]) * ux + (f.a[1] - w.a[1]) * uy, u1 = (f.b[0] - w.a[0]) * ux + (f.b[1] - w.a[1]) * uy;
            const q0 = Math.min(u0, u1) / L, q1 = Math.max(u0, u1) / L;
            return q1 > 0 && q0 < 1 ? [{ q0, q1, s: f.s, h: f.h, t: f.t }] : [];
          });
          return Array.from({ length: geschosseSichtbar }, (_, g) => {
            const an = abschnitt(fassade, g / (geschosseSichtbar + 2), (g + 1.2) / (geschosseSichtbar + 2));
            if (an <= 0) return null;
            const zG = g * GESCHOSS;
            if (zG < z0 - 0.01 || zG + GESCHOSS > z1 + 0.01) return null;
            if (g === 0) return <path key={g} d={rechteck(0.04, 0.96, zG + 0.3, zG + 2.9)} className="hz-fenster hz-fenster--eg" style={{ opacity: an }} />;
            return <g key={g} style={{ opacity: an }}>{aufWand.map((f, j) => <path key={j} d={rechteck(f.q0, f.q1, zG + f.s, zG + f.s + f.h)} className={f.t ? 'hz-fenster hz-fenster--tuer' : 'hz-fenster'} />)}</g>;
          });
        })()}
        {k.plan && fassade > 0 && !wohnungen && !echt && Array.from({ length: geschosseSichtbar }, (_, g) => {
          // Geschoss für Geschoss von unten. Raster 2,7 m: EG Schaufenster (Gewerbe); Sonnenseite Balkone mit Glasbrüstung vor
          // Fenstertüren; Schattenseite Loggien als Rücksprung; alle vier Achsen eine Fuge (Vor- und Rücksprung der Fassade)
          const an = abschnitt(fassade, g / (geschosseSichtbar + 1), (g + 1.6) / (geschosseSichtbar + 1));
          if (an <= 0) return null;
          const zG = g * GESCHOSS;
          if (zG < z0 - 0.01 || zG + GESCHOSS > z1 + 0.01) return null;
          const sonne = w.licht > 0.2;
          const o: P = [w.nx * 1.5, w.ny * 1.5];
          const vorn: ReactNode[] = [];
          const teile = Array.from({ length: fenster }, (_, f) => {
            const qm = (f + 0.5) / fenster;
            if (g === 0) return <path key={f} d={rechteck(qm - 1.05 / w.l, qm + 1.05 / w.l, zG + 0.3, zG + 2.9)} className="hz-fenster hz-fenster--eg" />;
            const loggia = !sonne && f % 4 === 2;
            if (loggia) {
              return (
                <g key={f}>
                  <path d={rechteck(qm - 1.15 / w.l, qm + 1.15 / w.l, zG + 0.1, zG + GESCHOSS - 0.3)} className="hz-loggia" />
                  <path d={linie([iso(...at(qm - 1.15 / w.l), zG + GESCHOSS - 0.3 + dz), iso(...at(qm + 1.15 / w.l), zG + GESCHOSS - 0.3 + dz)])} className="hz-laibung" />
                  <path d={rechteck(qm - 1.15 / w.l, qm + 1.15 / w.l, zG + 0.1, zG + 1.1)} className="hz-bruestung" />
                </g>
              );
            }
            const balkon = sonne && f % 2 === 0;
            if (balkon) {
              const ba = at(qm - 1.2 / w.l), bb = at(qm + 1.2 / w.l), zb0 = zG + 0.05 + dz;
              const ao: P = [ba[0] + o[0], ba[1] + o[1]], bo: P = [bb[0] + o[0], bb[1] + o[1]];
              vorn.push(
                <g key={`b${f}`}>
                  <path d={pfad([iso(...ba, zb0), iso(...bb, zb0), iso(...bo, zb0), iso(...ao, zb0)])} className="hz-balkon" />
                  <path d={pfad([iso(...ao, zb0), iso(...bo, zb0), iso(...bo, zb0 + 1.05), iso(...ao, zb0 + 1.05)])} className="hz-gelaender" />
                </g>,
              );
              return <path key={f} d={rechteck(qm - 0.5 / w.l, qm + 0.5 / w.l, zG + 0.1, zG + 2.45)} className="hz-fenster" />;
            }
            return <path key={f} d={rechteck(qm - 0.6 / w.l, qm + 0.6 / w.l, zG + 0.9, zG + 2.4)} className="hz-fenster" />;
          });
          const fugen = Array.from({ length: Math.floor((fenster - 1) / 4) }, (_, j) => {
            const q = (4 * (j + 1)) / fenster;
            return <path key={`f${j}`} d={rechteck(q - 0.12 / w.l, q + 0.12 / w.l, zG, zG + GESCHOSS)} className="hz-fuge" />;
          });
          return <g key={g} style={{ opacity: an }}>{fugen}{teile}{vorn}</g>;
        })}
      </g>
    );
  });

  const dach = (z: number) => <path d={pfad(fp.map(([x, y]) => iso(x, y, z)))} className="hz-dach" />;
  // Balkone aus dem Grundriss als Körper: Platte (20 cm) mit Stirnkante, Glasbrüstung (1,05 m) an den freien Seiten; gezeichnet werden
  // nur die Flächen, die zum Betrachter zeigen (wie bei den Wänden)
  const anWand = (m: P) => fp.some((q, i) => {
    const r = fp[(i + 1) % n];
    const dx = r[0] - q[0], dy = r[1] - q[1], l2 = dx * dx + dy * dy || 1;
    const t = Math.max(0, Math.min(1, ((m[0] - q[0]) * dx + (m[1] - q[1]) * dy) / l2));
    return Math.hypot(m[0] - q[0] - t * dx, m[1] - q[1] - t * dy) < 0.4;
  });
  const balkone = (z0: number, z1: number, dz: number) => echt && fassade > 0 && !wohnungen ? echt.freisitze.map((f, j) => {
    const pp = f.p as P[];
    const c = pp.reduce<P>((s0, q) => [s0[0] + q[0] / pp.length, s0[1] + q[1] / pp.length], [0, 0]);
    const kanten = pp.map((q, i) => {
      const r = pp[(i + 1) % pp.length];
      const m: P = [(q[0] + r[0]) / 2, (q[1] + r[1]) / 2];
      const dx = r[0] - q[0], dy = r[1] - q[1], l = Math.hypot(dx, dy) || 1;
      let nx = -dy / l, ny = dx / l;
      if ((m[0] - c[0]) * nx + (m[1] - c[1]) * ny < 0) { nx = -nx; ny = -ny; }
      const [ux, uy] = blick.dreh(MITTE[0] + nx, MITTE[1] + ny);
      return { q, r, frei: !anWand(m), sicht: ux - MITTE[0] + uy - MITTE[1] > 0.01 };
    });
    if (!kanten.some((k2) => k2.frei && k2.sicht)) return null; // ganz auf der abgewandten Seite
    return Array.from({ length: Math.max(0, geschosseSichtbar - 1) }, (_, g0) => {
      const g = g0 + 1;
      const zb = g * GESCHOSS;
      if (zb < z0 || zb + 1.05 > z1) return null;
      const an = abschnitt(fassade, g / (geschosseSichtbar + 2), (g + 1.2) / (geschosseSichtbar + 2));
      if (an <= 0) return null;
      const Z = (z: number) => z + dz;
      const quad = (a: P, b: P, za: number, zz: number) => pfad([iso(...a, Z(za)), iso(...b, Z(za)), iso(...b, Z(zz)), iso(...a, Z(zz))]);
      return (
        <g key={`${j}-${g}`} style={{ opacity: an }}>
          {kanten.filter((k2) => k2.sicht && k2.frei).map((k2, i) => <path key={`s${i}`} d={quad(k2.q, k2.r, zb - 0.2, zb)} className="hz-balkon-stirn" />)}
          <path d={pfad(pp.map(([x, y]) => iso(x, y, Z(zb))))} className="hz-balkon" />
          {kanten.filter((k2) => k2.sicht && k2.frei).map((k2, i) => <path key={`g${i}`} d={quad(k2.q, k2.r, zb, zb + 1.05)} className="hz-gelaender" />)}
          {kanten.filter((k2) => k2.frei).map((k2, i) => <path key={`h${i}`} d={linie([iso(...k2.q, Z(zb + 1.05)), iso(...k2.r, Z(zb + 1.05))])} className="hz-handlauf" />)}
        </g>
      );
    });
  }) : null;
  const marke = k.plan && k.marke && t > 0 && (
    <text x={iso(mitte[0], mitte[1], h)[0]} y={iso(mitte[0], mitte[1], h)[1] + 1.4} className={t >= 1 ? 'hz-dachtext' : 'hz-dachtext hz-dachtext--waechst'} textAnchor="middle">
      {ROEMISCH[Math.min(k.geschosse, Math.max(1, Math.ceil(h / GESCHOSS - 0.05))) - 1]}
    </text>
  );
  const klick = onKlick && k.plan && t >= 1 ? (ev: MouseEvent) => { ev.stopPropagation(); onKlick(); } : undefined;
  return (
    <g className={`${k.plan ? 'hz-haus' : 'hz-umgebung'}${aktiv ? ' ist-aktiv' : ''}${klick ? ' ist-klickbar' : ''}`} onClick={klick}
      onPointerEnter={onAktiv && t >= 1 ? () => onAktiv(true) : undefined} onPointerLeave={onAktiv ? () => onAktiv(false) : undefined}>
      {offen ? (
        <>
          {wandteil(0, schnitt, 0)}
          {balkone(0, schnitt, 0)}
          {plan ? (
            <Geschoss3d blick={blick} an={abschnitt(oeffnen, 0.2, 0.6)} bauteil={plan} nr={nr} fp={BLOCKRAND[nr].fp} wahl={wahl} onWahl={onWahl} />
          ) : (
            <>
              <path d={pfad(fp.map(([x, y]) => iso(x, y, SCHNITT)))} className="hz-schnitt" />
              {OG1.filter((u) => u.b === nr).map((u, j) => (
                <g key={j} style={{ opacity: abschnitt(oeffnen, 0.25, 0.6) }} clipPath={clipId ? `url(#${clipId})` : undefined}>
                  {u.r.map((r, m) => <path key={m} d={pfad(bisZurWand(r, BLOCKRAND[nr].fp).map(([x, y]) => iso(x, y, SCHNITT)))} fill={ZI_FARBE[u.zi]} stroke={ZI_FARBE[u.zi]} strokeWidth={0.2} />)}
                  {u.k.filter((kk) => innenKante(kk, BLOCKRAND[nr].fp)).map((kk, m) => <path key={`k${m}`} d={linie(kk.map(([x, y]) => iso(x, y, SCHNITT)))} className="hz-trenn" />)}
                </g>
              ))}
              {KERNE[nr] && <path d={pfad(KERNE[nr].map(([x, y]) => iso(x, y, SCHNITT)))} className="hz-kern" style={{ opacity: abschnitt(oeffnen, 0.25, 0.6) }} />}
            </>
          )}
          {auf < 0.999 && (
            // Obergeschosse heben ab und verschwinden ganz, damit der Blick auf den Grundriss frei ist
            <g style={{ opacity: 1 - auf }} pointerEvents={auf > 0.5 ? 'none' : undefined}>
              {wandteil(schnitt, h, hub)}
              {balkone(schnitt, h, hub)}
              {dach(h + hub)}
            </g>
          )}
        </>
      ) : (
        <>
          {wandteil(0, h, 0)}
          {balkone(0, h, 0)}
          {dach(h)}
          {marke}
        </>
      )}
      {aktiv && k.marke && !offen && (() => {
        // Marke über dem Dach: Führungslinie nach oben, Text in Mono
        const [x0, y0] = iso(mitte[0], mitte[1], h);
        const y1 = y0 - 16;
        return (
          <g className="hz-marke" pointerEvents="none">
            <path d={`M${x0} ${y0 - 3}V${y1}H${x0 + 6}`} />
            <circle cx={x0} cy={y0 - 3} r={0.8} />
            <text x={x0 + 7.5} y={y1 - 1.2}>{tr('Hochpunkt · VIII Geschosse', 'High point · VIII floors')}</text>
            <text x={x0 + 7.5} y={y1 + 3.6} className="hz-marke-wert">{KENNZAHLEN.wohnungen} {tr('Wohnungen · Gewerbe im EG', 'units · commercial on the ground floor')}</text>
          </g>
        );
      })()}
    </g>
  );
}

function Masskette({ a, b, abstand, t, blick }: { a: P; b: P; abstand: number; t: number; blick: Blick }) {
  const zahl = useZahl();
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
  /** 0 geschlossen … 1 offen: Haus geöffnet, Blick auf Bauteil 1 */
  oeffnen?: number;
  /** Klick auf das Haus (öffnen oder schließen) */
  onHaus?: () => void;
  /** Schattenrichtung in Grad (Standard −18°, Nachmittag) */
  sonne?: number;
};

export function Szene({ p, blick, still, modus = 'modell', interaktiv = false, masse = true, className, label, fassade = 0, oeffnen = 0, onHaus, sonne }: SzeneProps) {
  const zahl = useZahl();
  const roh = useId().replace(/:/g, '');
  const id = (n: string) => `${roh}-${n}`;
  const svg = useRef<SVGSVGElement>(null);
  const [zeiger, setZeiger] = useState<{ sx: number; sy: number; x: number; y: number } | null>(null);
  const [aktiv, setAktiv] = useState(false);
  const [plaene, setPlaene] = useState<(GBauteil | null)[] | null>(null);
  const [wahl, setWahl] = useState<{ nr: number; w: number } | null>(null);
  const { iso } = blick;
  // Detailgrundrisse erst beim ersten Öffnen laden (eigener Teil des Bundles, rund 260 kB)
  const brauchtPlaene = oeffnen > 0 && !plaene;
  useEffect(() => {
    if (!brauchtPlaene) return;
    let aus = false;
    import('./gebaeude-daten').then((m) => { if (!aus) setPlaene(m.BAUTEILE); });
    return () => { aus = true; };
  }, [brauchtPlaene]);

  const bewegen = (ev: PointerEvent<SVGSVGElement>) => {
    if (!interaktiv || ev.pointerType !== 'mouse' || p < 1 || oeffnen > 0) { if (zeiger) setZeiger(null); return; }
    const ctm = svg.current?.getScreenCTM();
    if (!ctm) return;
    const pt = new DOMPoint(ev.clientX, ev.clientY).matrixTransform(ctm.inverse());
    const [x, y] = blick.zurueck(pt.x, pt.y);
    setZeiger({ sx: pt.x, sy: pt.y, x, y });
  };

  const raster = glatt(abschnitt(p, 0, 0.08));
  const grenze = glatt(abschnitt(p, 0.05, 0.22));
  const schraffur = glatt(abschnitt(p, 0.18, 0.28));
  const mass1 = kurve(abschnitt(p, 0.18, 0.3));
  const mass2 = kurve(abschnitt(p, 0.22, 0.34));
  const scan = abschnitt(p, 0.2, 0.34);
  const parzelleIso = PARZELLE.map(([x, y]) => iso(x, y));
  const tiefe = (k: Koerper) => k.fp.reduce((s, [x, y]) => { const [u, v] = blick.dreh(x, y); return s + u + v; }, 0) / k.fp.length;
  // Körper und Bäume nach Tiefe im gedrehten Blick: was vorn steht, wird zuletzt gezeichnet (Bäume vor dem Haus bleiben vorn)
  const baumTiefe = ([x, y]: [number, number, number, number]) => { const [u, v] = blick.dreh(x, y); return u + v; };
  const szenenfolge: { t: number; k?: Koerper; nr?: number; baum?: [number, number, number, number] }[] = [
    ...UMGEBUNG.map((k) => ({ t: tiefe(k), k, nr: -1 })),
    ...BLOCKRAND.map((k0, nr) => { const k = FASSADEN[nr]?.umriss && fassade > 0 ? { ...k0, fp: FASSADEN[nr].umriss as P[] } : k0; return { t: tiefe(k0), k, nr }; }),
    ...BAEUME.map((b) => ({ t: baumTiefe(b as [number, number, number, number]), baum: b as [number, number, number, number] })),
  ].sort((a, b) => a.t - b.t);
  const baumSicht = glatt(abschnitt(p, 0.06, 0.2));
  const rasterLinien: string[] = [];
  for (let x = RASTER.x0; x <= RASTER.x1; x += 10) rasterLinien.push(linie([iso(x, RASTER.y0), iso(x, RASTER.y1)]));
  for (let y = RASTER.y0; y <= RASTER.y1; y += 10) rasterLinien.push(linie([iso(RASTER.x0, y), iso(RASTER.x1, y)]));
  const scanY0 = Math.min(...parzelleIso.map((q) => q[1]));
  const scanY1 = Math.max(...parzelleIso.map((q) => q[1]));
  const [, , , P3, P4, , P6] = PARZELLE;

  // Blick fährt beim Öffnen auf Bauteil 1
  const zoom = glatt(oeffnen);
  const ziel = zoom > 0 ? ausschnittHaus(blick, VB.b, VB.h) : null;
  const vb = ziel ? [VB.x + (ziel.x - VB.x) * zoom, VB.y + (ziel.y - VB.y) * zoom, VB.b + (ziel.b - VB.b) * zoom, VB.h + (ziel.h - VB.h) * zoom].map((v) => v.toFixed(2)).join(' ') : VIEWBOX;
  const taste = (ev: KeyboardEvent<SVGSVGElement>) => { if (onHaus && (ev.key === 'Enter' || ev.key === ' ')) { ev.preventDefault(); onHaus(); } };

  return (
    <svg ref={svg} viewBox={vb} className={className} role={onHaus ? 'button' : 'img'} aria-label={label} tabIndex={onHaus ? 0 : undefined}
      aria-pressed={onHaus ? oeffnen > 0.5 : undefined} onKeyDown={onHaus ? taste : undefined}
      onClick={onHaus && oeffnen > 0.5 ? () => onHaus() : undefined}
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
        {oeffnen > 0 && BLOCKRAND.map((k, nr) => <clipPath key={nr} id={id(`k${nr}`)}><path d={pfad(k.fp.map(([x, y]) => iso(x, y, SCHNITT)))} /></clipPath>)}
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

      <Schatten p={p} still={still} blick={blick} sonne={sonne} />
      {szenenfolge.map((e, i) => e.baum ? (() => {
        const [x, y, r, h] = e.baum;
        const [bx, by] = iso(x, y, 0);
        const [kx, ky] = iso(x, y, h * 0.7);
        return (
          <g key={i} className="hz-baeume" pointerEvents="none" opacity={baumSicht}>
            <line x1={bx} y1={by} x2={kx} y2={ky} className="hz-stamm" />
            <ellipse cx={kx} cy={ky} rx={r * 0.95} ry={r * 0.8} className="hz-krone" />
          </g>
        );
      })() : (
        <Baukoerper key={i} k={e.k!} nr={e.nr!} p={p} blick={blick} modus={modus} fassade={fassade} oeffnen={oeffnen} onKlick={onHaus} clipId={id(`k${e.nr}`)}
          plan={e.nr! >= 0 && plaene ? plaene[e.nr!] : null} wahl={wahl && wahl.nr === e.nr ? wahl.w : null}
          onWahl={(w) => setWahl((alt) => (w === null ? (alt && alt.nr === e.nr ? null : alt) : { nr: e.nr!, w }))}
          aktiv={interaktiv && e.nr! >= 0 && aktiv && oeffnen === 0} onAktiv={interaktiv && e.nr! >= 0 ? setAktiv : undefined} />
      ))}
      {/* verdeckte Kante: die Grenze bleibt hinter den Baukörpern gestrichelt lesbar */}
      {grenze > 0.98 && <path d={pfad(parzelleIso)} className="hz-grenze-verdeckt" pointerEvents="none" />}
      {masse && oeffnen < 1 && <g opacity={1 - zoom}><Masskette a={P3} b={P4} abstand={6} t={mass1} blick={blick} /><Masskette a={P4} b={P6} abstand={6} t={mass2} blick={blick} /></g>}

      {wahl && plaene?.[wahl.nr] && oeffnen >= 1 && (
        <WohnungsMarke blick={blick} bauteil={plaene[wahl.nr]!} w={wahl.w} fs={Number(vb.split(' ')[2]) / 62} />
      )}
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
