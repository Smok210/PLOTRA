'use client';

import { memo, type ReactNode } from 'react';
import { BAUTEIL, GESCHOSS, KERNE, type Raum, type Strich } from './grundriss-daten';
import { BLOCKRAND, bisZurWand, glatt, imVieleck, linie, pfad, type P } from './geometrie';
import { Haken, Karte, Zeiger, ein, seg } from './Nahaufnahmen';

/*
 * Szenen des Grundriss-Kapitels, alle aus echten Daten der App (grundriss-daten.ts):
 * 1 das ganze 1. OG als Schema, Wohnungen nach Zimmerzahl, Rettungswege bis zum Treppenraum zeichnen sich;
 * 2 der Detailgrundriss von Bauteil 1 entsteht wie aus dem Plotter: Wände, Räume, Türen und Fenster, Möbel, Beschriftung;
 * 3 eine Wohnung wird gewählt, Typ und Größe erscheinen, „Bearbeiten“;
 * 4 im Editor wird die Wand zwischen HWR und Diele gezogen, der Hinweis der App zur Diele (12,09 m² > 12 m²) erlischt;
 *   am Bett erscheinen die Bewegungsflächen (Regeln der App: Fußende und Seiten mind. 0,70 m, empfohlen 0,90 m).
 */

const fmt = (v: number, n = 1) => v.toLocaleString('de-DE', { minimumFractionDigits: n, maximumFractionDigits: n });
const mitte = (p: P[]): P => {
  const xs = p.map((a) => a[0]), ys = p.map((a) => a[1]);
  return [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
};

/* ---------- 1 Geschoss mit Rettungswegen ---------- */

const ZI_FARBE = ['', '#E6EDEA', '#C6D7D0', '#9DBAAE', '#6E9A86'];
const GESCHOSS_VB = '-40 -46 84 96';
// Zellen je Wohnung und Kern, bis an die Außenwand (auch die schräge Fuge zwischen zwei Abschnitten) gezogen
const ZELLEN = GESCHOSS.map((w) => w.r.map((r) => bisZurWand(r, BLOCKRAND[w.b].fp)));
const KERN_ZELLEN = KERNE.map((k, i) => bisZurWand(k, BLOCKRAND[i].fp));
// Trennlinien nur zwischen zwei verschiedenen Wohnungen bzw. Wohnung und Kern desselben Abschnitts
const zelleBei = (p: P, b: number): number => {
  if (!imVieleck(p, BLOCKRAND[b].fp)) return -2;
  if (imVieleck(p, KERN_ZELLEN[b])) return -1;
  return GESCHOSS.findIndex((w, i) => w.b === b && ZELLEN[i].some((r) => imVieleck(p, r)));
};
const TRENNLINIEN: P[][] = GESCHOSS.flatMap((w) => w.k.filter(([a, c]) => {
  const m: P = [(a[0] + c[0]) / 2, (a[1] + c[1]) / 2];
  const dx = c[0] - a[0], dy = c[1] - a[1], l = Math.hypot(dx, dy) || 1;
  const z1 = zelleBei([m[0] - (dy / l) * 0.4, m[1] + (dx / l) * 0.4], w.b), z2 = zelleBei([m[0] + (dy / l) * 0.4, m[1] - (dx / l) * 0.4], w.b);
  return z1 !== z2 && z1 !== -2 && z2 !== -2;
}));
const schwer = (p: P[]): P => p.reduce<P>((s, [x, y]) => [s[0] + x / p.length, s[1] + y / p.length], [0, 0]);
const MAX_WEG = Math.max(...GESCHOSS.map((w) => w.l));
const MIX = [1, 2, 3, 4].map((zi) => GESCHOSS.filter((w) => w.zi === zi).length);

function Geschoss({ q }: { q: number }) {
  const wege = glatt(seg(q, 0.42, 0.78));
  const fazit = ein(q, 0.84, 0.95);
  return (
    <>
      <Karte className="nh-geschoss">
        <svg viewBox={GESCHOSS_VB} aria-hidden="true">
          <defs>{BLOCKRAND.map((b, i) => <clipPath key={i} id={`g-umriss-${i}`}><path d={pfad(b.fp)} /></clipPath>)}</defs>
          {BLOCKRAND.map((b, i) => <path key={i} d={pfad(b.fp)} className="nh-g-block" style={{ opacity: ein(q, 0, 0.08) }} />)}
          {GESCHOSS.map((w, i) => (
            // Wohnungen über Eck: die Teilung arbeitet mit Rechtecken, am schiefen Eck bis an die Außenwand gezogen und beschnitten
            <g key={i} style={{ opacity: ein(q, 0.02 + i * 0.012, 0.14 + i * 0.012) }} clipPath={`url(#g-umriss-${w.b})`}>
              {ZELLEN[i].map((r, j) => <path key={j} d={pfad(r)} className="nh-g-wohnung" style={{ fill: ZI_FARBE[w.zi], stroke: ZI_FARBE[w.zi] }} />)}
            </g>
          ))}
          {KERNE.map((k, i) => <path key={i} d={pfad(KERN_ZELLEN[i])} className="nh-g-kern" clipPath={`url(#g-umriss-${i})`} style={{ opacity: ein(q, 0.3, 0.4) }} />)}
          <g style={{ opacity: ein(q, 0.3, 0.4) }}>{TRENNLINIEN.map((k, i) => <path key={i} d={linie(k)} className="nh-g-trenn" />)}</g>
          {GESCHOSS.map((w, i) => {
            const t = seg(wege, (i % 6) * 0.06, (i % 6) * 0.06 + 0.6);
            if (t <= 0) return null;
            // Schema: von der Wohnung (zwischen Schwerpunkt und entferntestem Punkt) zum Treppenraum
            const [cx, cy] = schwer(w.r.flat());
            const a: P = [cx + (w.weg[0][0] - cx) * 0.55, cy + (w.weg[0][1] - cy) * 0.55];
            const z = w.weg[1];
            return (
              <g key={i}>
                <path d={linie([a, z])} className="nh-g-weg" pathLength={1} strokeDasharray="1" strokeDashoffset={1 - t} />
                <circle cx={a[0]} cy={a[1]} r={0.6} className="nh-g-start" style={{ opacity: t }} />
              </g>
            );
          })}
          {GESCHOSS.filter((w) => w.l === MAX_WEG).map((w, i) => {
            const [cx, cy] = schwer(w.r.flat());
            return <text key={i} x={cx} y={cy - 2} className="nh-g-mass" textAnchor="middle" style={{ opacity: ein(q, 0.72, 0.82) }}>{fmt(w.l)} m</text>;
          })}
        </svg>
      </Karte>
      <Karte className="nh-legende">
        <p className="nh-klein">1. Obergeschoss · 24 Wohnungen</p>
        <ul>{MIX.map((n, i) => <li key={i}><i style={{ background: ZI_FARBE[i + 1] }} />{i + 1} Zimmer<b>{n}</b></li>)}</ul>
        <p className="nh-legende-weg" style={{ opacity: ein(q, 0.42, 0.55) }}><i />Rettungsweg bis zum Treppenraum</p>
      </Karte>
      <span className="nh-pruefung" style={{ opacity: fazit, transform: `translateY(${(1 - fazit) * 10}px)` }}>
        <Haken />Längster Rettungsweg {fmt(MAX_WEG)} m · zulässig 35 m (SächsBO)
      </span>
    </>
  );
}

/* ---------- Plan von Bauteil 1 ---------- */

const RAUM_FARBE: Record<string, string> = { WOHNKUECHE: '#DCE6E2', WOHNEN: '#DCE6E2', SCHLAFEN: '#EEF2F0', ZIMMER: '#EEF2F0', BAD: '#CBDAD4', DIELE: '#F8F9F9', ABSTELL: '#F1F3F2', DIELENNISCHE: '#F8F9F9' };
type VB = { x: number; y: number; w: number };
const VOLL: VB = { x: -1, y: -2.6, w: 27.4 };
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
  bettDx?: number;
  extra?: ReactNode;
  /** Dielennische von Wohnung 1: Hinweis der Prüfung und, nach dem Einziehen der Wand, Name „Abstellraum“ */
  nische?: { ton: 'hinweis' | 'ok' | null; name: string };
};

const Strichzug = memo(function Strichzug({ s, bettDx, bau }: { s: Strich; bettDx: number; bau: number }) {
  if (s.s.startsWith('wall') && s.k === 'l') return null;
  let pts = zuPunkte(s.p);
  if (s.e === 'm5' && bettDx) pts = pts.map(([x, y]) => [x + bettDx, y]);
  const x0 = Math.min(...pts.map((p) => p[0]));
  const stufe = ORDNUNG[s.s] ?? 3;
  const o = bau >= 1 ? 1 : ein(bau, 0.04 + stufe * 0.18 + (x0 / 26) * 0.14, 0.12 + stufe * 0.18 + (x0 / 26) * 0.14);
  if (o <= 0) return null;
  const cls = s.s.startsWith('wall') ? 'pl-wand' : `pl-${s.s}`;
  const d = s.k === 'p' ? pfad(pts) : linie(pts);
  return <path d={d} className={`${cls} ${s.k === 'l' ? 'pl-linie' : ''} ${s.e === 'm5' ? 'pl-bett' : ''}`} opacity={o} />;
});

function Plan({ v, bau = 1, hervor = null, leise = false, bettDx = 0, extra, nische }: PlanProps) {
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
      {nische?.ton && <path d={pfad(NISCHE.p)} className={`pl-hinweis pl-hinweis--${nische.ton}`} />}
      {BAUTEIL.zeichnung.map((s, i) => <Strichzug key={i} s={s} bettDx={bettDx} bau={bau} />)}
      {hervor !== null && <path d={pfad(BAUTEIL.wohnungen.find((w) => w.w === hervor)!.p)} className="pl-wahl" />}
      {extra}
      <g style={{ opacity: textO }}>
        {BAUTEIL.raeume.filter((r) => r.p.length >= 4 && r.m2 > 3).map((r, i) => {
          const [cx, cy] = r.n === 'Wohnküche' ? mitte(r.p.slice(0, 4)) : mitte(r.p);
          const m2 = r.m2;
          const aus = leise && hervor !== null && r.w !== hervor;
          return (
            <text key={i} x={cx} y={cy} className="pl-text" textAnchor="middle" style={{ fontSize: fs, opacity: aus ? 0.3 : 1 }}>
              {r === NISCHE && nische ? nische.name : r.n}<tspan x={cx} dy={fs * 1.25} className="pl-m2">{fmt(m2)} m²</tspan>
            </text>
          );
        })}
      </g>
    </svg>
  );
}

/* ---------- 2 Grundrisse rechnen ---------- */

function Generieren({ q }: { q: number }) {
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
        <p className="nh-klein">Bauteil 1 · 1. Obergeschoss</p>
        <ul>
          {BAUTEIL.wohnungen.map((w, i) => (
            <li key={w.w} style={{ opacity: ein(q, 0.3 + i * 0.1, 0.4 + i * 0.1) }}><i style={{ background: ZI_FARBE[Math.min(4, w.zi)] }} />{w.zi} Zimmer<b>{fmt(w.m2)} m²</b></li>
          ))}
        </ul>
      </Karte>
      <span className="nh-pruefung" style={{ opacity: fazit, transform: `translateY(${(1 - fazit) * 10}px)` }}>
        <Haken />Möbliert und geprüft nach SächsBO
      </span>
    </>
  );
}

/* ---------- 3 Wohnung wählen ---------- */

const W1 = BAUTEIL.wohnungen.find((w) => w.w === 1)!;
function Wohnung({ q }: { q: number }) {
  const ueber = q > 0.2;
  const gewaehlt = q > 0.34;
  const karte = ein(q, 0.36, 0.5);
  const klick = q > 0.82;
  const ziel = auf(VOLL, [5, 4]);
  const knopf: P = [87.5, 77];
  return (
    <>
      <Karte className="nh-planbuehne" style={{ left: `${PLAN_POS.l}%`, top: `${PLAN_POS.t}%`, width: `${PLAN_POS.b}%` }}>
        <Plan v={VOLL} hervor={ueber ? 1 : null} leise={gewaehlt} />
      </Karte>
      <Karte className="nh-wohnkarte" style={{ opacity: karte, transform: `translateY(${(1 - karte) * 12}px)` }}>
        <p className="nh-klein">Wohnung 1 · Bauteil 1 · 1. OG</p>
        <p className="nh-wk-typ">{W1.zi} Zimmer</p>
        <p className="nh-wk-groesse"><b>{fmt(W1.m2)} m²</b> Wohnfläche · {W1.pers} Personen</p>
        <ul>
          {BAUTEIL.raeume.filter((r) => r.w === 1).map((r) => <li key={r.n}>{r.n}<span>{fmt(r.m2)} m²</span></li>)}
        </ul>
        <span className={`nh-knopf ${klick ? 'ist-an' : ''}`}>
          <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M10.5 2.5l3 3L6 13l-3.5.5L3 10z" /></svg>Bearbeiten
        </span>
      </Karte>
      <Zeiger q={q} klicks={[0.32, 0.8]} sichtbar={[0, 0.95]}
        wege={[{ t: 0, x: 60, y: 96 }, { t: 0.18, x: ziel[0], y: ziel[1] }, { t: 0.5, x: ziel[0] + 3, y: ziel[1] + 4 }, { t: 0.78, x: knopf[0], y: knopf[1] }]} />
    </>
  );
}

/* ---------- 4 Bearbeiten: Wand einziehen, aus der offenen Dielennische wird ein Abstellraum; Bett wählen, Bewegungsflächen ---------- */

const NAH: VB = { x: -0.3, y: 6.2, w: 10.6 };
const NISCHE = BAUTEIL.raeume.find((r) => r.w === 1 && r.n === 'Dielennische')!;
// neue Wand zwischen Dielennische und Diele: x 2,70 … 2,80, y 7,20 … 9,175, Tür 0,80 m von y 7,45 bis 8,25 (schlägt in den Abstellraum)
const WAND = { x0: 2.7, x1: 2.8, y0: 7.2, y1: 9.175, tuer0: 7.45, tuer1: 8.25 };
// Bett m5: 1,80 × 2,05 m, Kopf an der Wand y = 9,275; Raum Schlafen x 0,35 … 4,825
const BETT = { x0: 1.15, x1: 2.95, y0: 9.275, y1: 11.325 };
const WAND_LINKS = 0.35;

function NeueWand({ zug, tuer }: { zug: number; tuer: number }) {
  if (zug <= 0) return null;
  const spitze = WAND.y1 - (WAND.y1 - WAND.y0) * zug; // die Wand wächst von unten nach oben
  const stueck = (a: number, b: number) => { const o = Math.max(a, spitze); return o < b ? <rect x={WAND.x0} y={o} width={WAND.x1 - WAND.x0} height={b - o} className="pl-wand pl-wand--neu" /> : null; };
  const r = WAND.tuer1 - WAND.tuer0;
  return (
    <g>
      {stueck(WAND.tuer1, WAND.y1)}
      {stueck(WAND.y0, WAND.tuer0)}
      {zug > 0.02 && zug < 1 && <circle cx={(WAND.x0 + WAND.x1) / 2} cy={spitze} r={0.09} className="pl-fang" />}
      <g style={{ opacity: tuer }}>
        <line x1={WAND.x0} y1={WAND.tuer1} x2={WAND.x0 - r} y2={WAND.tuer1} className="pl-door" />
        <path d={`M${WAND.x0 - r} ${WAND.tuer1} A${r} ${r} 0 0 1 ${WAND.x0} ${WAND.tuer0}`} className="pl-doorSwing" />
      </g>
    </g>
  );
}

function Bewegungsflaechen({ bdx, an }: { bdx: number; an: number }) {
  if (an <= 0) return null;
  const x0 = BETT.x0 + bdx, x1 = BETT.x1 + bdx;
  const links = x0 - WAND_LINKS; // Abstand zur Wand
  const fehlt = Math.max(0, 0.7 - links);
  const rot = fehlt > 0.005;
  const fs = 0.23;
  const zone = (a: P, b: P, cls: string) => <rect x={Math.min(a[0], b[0])} y={Math.min(a[1], b[1])} width={Math.abs(b[0] - a[0])} height={Math.abs(b[1] - a[1])} className={cls} />;
  return (
    <g style={{ opacity: an }}>
      {zone([x0, BETT.y1], [x1, BETT.y1 + 0.7], 'pl-zone')}
      <line x1={x0} y1={BETT.y1 + 0.9} x2={x1} y2={BETT.y1 + 0.9} className="pl-zone-empf" />
      {zone([x0 - 0.7, BETT.y0], [x0, BETT.y1], rot ? 'pl-zone pl-zone--rot' : 'pl-zone')}
      {zone([x1, BETT.y0], [x1 + 0.7, BETT.y1], 'pl-zone')}
      <text x={(x0 + x1) / 2} y={BETT.y1 + 0.47} className="pl-zone-text" textAnchor="middle" style={{ fontSize: fs * 0.85 }}>0,70 m</text>
      <text x={x1 + 0.35} y={(BETT.y0 + BETT.y1) / 2} className="pl-zone-text" textAnchor="middle" style={{ fontSize: fs * 0.85 }} transform={`rotate(-90 ${x1 + 0.35} ${(BETT.y0 + BETT.y1) / 2})`}>0,70 m</text>
      <text x={x0 - 0.35} y={(BETT.y0 + BETT.y1) / 2} className={`pl-zone-text ${rot ? 'ist-rot' : ''}`} textAnchor="middle" style={{ fontSize: fs * 0.85 }} transform={`rotate(-90 ${x0 - 0.35} ${(BETT.y0 + BETT.y1) / 2})`}>
        {rot ? `fehlen ${Math.round(fehlt * 100)} cm` : `${fmt(links, 2)} m`}
      </text>
    </g>
  );
}

function Bearbeiten({ q }: { q: number }) {
  const zoom = glatt(seg(q, 0, 0.12));
  const v = misch(VOLL, NAH, zoom);
  const zug = glatt(seg(q, 0.22, 0.38));
  const tuer = ein(q, 0.38, 0.44);
  const zu = q > 0.42; // Nische geschlossen: Abstellraum mit Tür
  const bettWahl = q > 0.52;
  const hin = glatt(seg(q, 0.58, 0.7)), zurueck = glatt(seg(q, 0.76, 0.88));
  const bdx = -0.25 * hin + 0.25 * zurueck;
  const wandX = (WAND.x0 + WAND.x1) / 2;
  const start = auf(NAH, [wandX, WAND.y1]);
  const spitze = auf(NAH, [wandX, WAND.y1 - (WAND.y1 - WAND.y0) * zug]);
  const bett = auf(NAH, [2.05 + bdx, 10.3]);
  const bett0 = auf(NAH, [2.05, 10.3]);
  const fertig = ein(q, 0.9, 0.98);
  return (
    <>
      <Karte className="nh-planbuehne nh-editor" style={{ left: `${PLAN_POS.l}%`, top: `${PLAN_POS.t}%`, width: `${PLAN_POS.b}%` }}>
        <Plan v={v} hervor={1} bettDx={bdx} nische={{ ton: q > 0.1 ? (zu ? 'ok' : 'hinweis') : null, name: zu ? 'Abstellraum' : 'Dielennische' }}
          extra={<>
            <NeueWand zug={zug} tuer={tuer} />
            <Bewegungsflaechen bdx={bdx} an={bettWahl ? ein(q, 0.52, 0.58) : 0} />
          </>} />
        <div className="nh-werkzeugleiste" aria-hidden="true"><i /><i className={q > 0.16 && q < 0.46 ? 'ist-an' : ''} /><i /><i /></div>
      </Karte>
      <Karte className={`nh-hinweise ${zu ? 'ist-ok' : ''}`} style={{ opacity: ein(q, 0.08, 0.16) }}>
        <p className="nh-klein">Hinweise der Prüfung</p>
        <p className="nh-hinweis-zeile">
          {zu ? <Haken /> : <i className="nh-warn" />}
          <span>{zu ? <>Abstellraum <b>{fmt(NISCHE.m2, 2)} m²</b> mit Tür · Abstellfläche eingehalten</> : <>Abstellfläche in der Wohnung <b>0,00 m²</b> &lt; 1,00 m²</>}</span>
        </p>
        <p className="nh-hinweis-zeile" style={{ opacity: bettWahl ? 1 : 0.35 }}>
          {bettWahl && bdx < -0.05 ? <i className="nh-warn nh-warn--rot" /> : <Haken />}
          <span>Bett: Bewegungsfläche an jeder Seite mind. 0,70 m</span>
        </p>
        <p className="nh-aenderung" style={{ opacity: fertig }}>1 Änderung · Wand mit Tür eingezogen <u>Rückgängig</u></p>
      </Karte>
      <Zeiger q={q} klicks={[0.2, 0.5]} sichtbar={[0.12, 0.92]} greift={[[0.56, 0.9]]}
        wege={[{ t: 0.12, x: 50, y: 90 }, { t: 0.2, x: start[0], y: start[1] }, { t: 0.22, x: spitze[0], y: spitze[1] }, { t: 0.38, x: spitze[0], y: spitze[1] },
          { t: 0.48, x: bett0[0], y: bett0[1] }, { t: 0.56, x: bett[0], y: bett[1] }, { t: 0.88, x: bett[0], y: bett[1] }, { t: 0.94, x: bett0[0] + 4, y: bett0[1] + 6 }]} />
    </>
  );
}

type SzenenProps = { q: number; still: boolean };
const SZENEN: ((p: SzenenProps) => ReactNode)[] = [Geschoss, Generieren, Wohnung, Bearbeiten];

export function GrundrissSzene({ i, q, still }: { i: number; q: number; still: boolean }) {
  const S = SZENEN[i] ?? Geschoss;
  return <S q={q} still={still} />;
}
