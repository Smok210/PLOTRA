'use client';

import type { CSSProperties, ReactNode } from 'react';
import { KENNZAHLEN } from '@/inhalt/beispiel';
import { Szene } from './Modell';
import { PLAN, PLAN_VIEWBOX } from './plan-daten';
import { BAEUME, BLOCKRAND, PARZELLE, UMGEBUNG, abschnitt, blickFuer, glatt, kurve, linie, pfad, type P } from './geometrie';

/*
 * Nahaufnahmen der Funktionen (Vorbilder: Synaps, Snaptrude, Framer, Linear): nie die ganze App, sondern das eine
 * Werkzeug als stilisiertes Objekt auf körnigem Grund. Jede Szene ist Code mit echten Daten der Beispielstudie
 * (Leipziger Straße 1, Variante 1) und wird über q (0 … 1, Scrollfortschritt im Schritt) gesteuert.
 * Quellen: Grundriss aus dem SVG der App (plan-daten.ts), Ansicht Südwest vom Blatt „Fassadenansichten“,
 * Standortwerte aus der Standortanalyse (staging, 28.11.2026), Antwort des KI-Assistenten aus der App (27.11.2026).
 */

const seg = abschnitt;
const ein = (q: number, a: number, b: number) => kurve(seg(q, a, b));

/* ---------- Zeiger: fährt zwischen Stationen (Prozent der Bühne), Klickring bei den Klickzeiten ---------- */

type Station = { t: number; x: number; y: number };
function Zeiger({ q, wege, klicks, sichtbar = [0, 1] }: { q: number; wege: Station[]; klicks: number[]; sichtbar?: [number, number] }) {
  let x = wege[0].x, y = wege[0].y;
  for (let i = 1; i < wege.length; i++) {
    const a = wege[i - 1], b = wege[i];
    if (q >= a.t) { const k = glatt(seg(q, a.t, b.t)); x = a.x + (b.x - a.x) * k; y = a.y + (b.y - a.y) * k; }
  }
  const an = q >= sichtbar[0] && q <= sichtbar[1];
  const klick = klicks.find((t) => q >= t && q < t + 0.07);
  const r = klick !== undefined ? seg(q, klick, klick + 0.07) : 0;
  return (
    <span className="nh-zeiger" style={{ left: `${x}%`, top: `${y}%`, opacity: an ? 1 : 0 }} aria-hidden="true">
      {klick !== undefined && <i style={{ transform: `scale(${0.4 + r * 2.6})`, opacity: 1 - r }} />}
      <svg viewBox="0 0 24 24" style={{ transform: `scale(${klick !== undefined && r < 0.4 ? 0.86 : 1})` }}><path d="M5 3l14 8-6 1.6L10 19z" /></svg>
    </span>
  );
}

const Karte = ({ className = '', style, children }: { className?: string; style?: CSSProperties; children: ReactNode }) => (
  <div className={`nh-karte ${className}`} style={style}>{children}</div>
);

/* ---------- 1 Adresse: Suchfeld tippt, Vorschlag wird gewählt, die Flurstücke zeichnen sich ---------- */

const ADRESSE = 'Leipziger Straße 1, Dresden';
function Adresse({ q }: { q: number }) {
  const n = Math.round(seg(q, 0.04, 0.3) * ADRESSE.length);
  const liste = seg(q, 0.3, 0.36) * (1 - seg(q, 0.5, 0.56));
  const karte = ein(q, 0.5, 0.66);
  const grenze = glatt(seg(q, 0.6, 0.86));
  const fuell = ein(q, 0.84, 0.94);
  return (
    <>
      <Karte className="nh-suche" style={{ transform: `translate(-50%, ${(1 - karte) * 70}%)` }}>
        <svg viewBox="0 0 24 24" className="nh-lupe" aria-hidden="true"><circle cx="11" cy="11" r="6.5" /><path d="M16 16l4.5 4.5" /></svg>
        <span className="nh-tipp">{ADRESSE.slice(0, n)}{q < 0.5 && <b className="nh-caret" />}{n === 0 && <span className="nh-platzhalter">Adresse oder Flurstück</span>}</span>
      </Karte>
      <Karte className="nh-liste" style={{ opacity: liste, transform: `translate(-50%, ${(1 - liste) * -8}px)` }}>
        <p className={q > 0.47 ? 'ist-gewaehlt' : ''}><b>Leipziger Straße 1</b><span>01097 Dresden, Deutschland</span></p>
        <p><b>Straße des 17. Juni 1</b><span>01257 Dresden, Deutschland</span></p>
      </Karte>
      <Karte className="nh-karte-plan" style={{ opacity: karte, transform: `translate(-50%, ${(1 - karte) * 6}%) scale(${0.96 + karte * 0.04})` }}>
        <svg viewBox="-104 -70 208 144" aria-hidden="true">
          {UMGEBUNG.map((k, i) => <path key={i} d={pfad(k.fp)} className="nh-bestand" style={{ opacity: ein(q, 0.52 + (i % 5) * 0.02, 0.66 + (i % 5) * 0.02) }} />)}
          {BAEUME.map(([x, y, r], i) => <circle key={i} cx={x} cy={y} r={Math.max(1.6, r)} className="nh-baum" style={{ opacity: ein(q, 0.6, 0.75) }} />)}
          <path d={pfad(PARZELLE)} className="nh-parzelle" style={{ fillOpacity: fuell * 0.16 }} pathLength={1} strokeDasharray="1" strokeDashoffset={1 - grenze} />
        </svg>
        <span className="nh-etikett" style={{ opacity: fuell, left: '56%', top: '36%' }}>3 Flurstücke · {KENNZAHLEN.grundstueck}</span>
      </Karte>
      <Zeiger q={q} klicks={[0.47]} sichtbar={[0.3, 0.62]} wege={[{ t: 0.3, x: 74, y: 78 }, { t: 0.46, x: 38, y: 33 }, { t: 0.62, x: 44, y: 60 }]} />
    </>
  );
}

/* ---------- 2 Standort: fünf Kartenebenen fächern sich auf, eine Linie führt das Grundstück durch alle ---------- */

const EBENEN = [
  { name: 'Gelände', wert: '20,2 m Höhenunterschied' },
  { name: 'Grün und Bäume', wert: '23 % Grünanteil in 500 m' },
  { name: 'Erschließung', wert: 'Straßenbahn in 70 m' },
  { name: 'Nutzungen', wert: 'Wohnen 27 %, Gewerbe 21 %' },
  { name: 'Planungsrecht', wert: '§ 34 BauGB' },
];
function Standort({ q }: { q: number }) {
  const b = blickFuer(-0.12);
  const auf = kurve(seg(q, 0.04, 0.62));
  const L = 46, ABST = 30 * auf;
  const ecke = (z: number): P[] => [b.iso(-L, -L, z), b.iso(L, -L, z), b.iso(L, L, z), b.iso(-L, L, z)];
  const mitte = PARZELLE.reduce<P>((s, [x, y]) => [s[0] + x / PARZELLE.length, s[1] + y / PARZELLE.length], [0, 0]);
  const innen = (fp: P[]) => fp.every(([x, y]) => Math.abs(x) < L && Math.abs(y) < L);
  return (
    <>
      <svg className="nh-schichten" viewBox="-172 -178 300 246" aria-hidden="true">
        {EBENEN.map((e, i) => {
          const z = i * ABST;
          const sicht = ein(q, 0.02 + i * 0.05, 0.3 + i * 0.05);
          const inhalt = ein(q, 0.45 + i * 0.06, 0.65 + i * 0.06);
          const iso = (x: number, y: number) => b.iso(x, y, z);
          const [links] = [ecke(z)[3]];
          return (
            <g key={e.name} style={{ opacity: sicht }}>
              <path d={pfad(ecke(z))} className="nh-ebene" />
              <g style={{ opacity: inhalt }}>
                {i === 0 && Array.from({ length: 9 }, (_, k) => -L + 6 + k * 11).map((y) => <path key={y} d={linie([iso(-L, y), iso(L, y - 8)])} className="nh-hoehe" />)}
                {i === 1 && BAEUME.filter(([x, y]) => Math.abs(x) < L && Math.abs(y) < L).map(([x, y, r], k) => { const [cx, cy] = iso(x, y); return <ellipse key={k} cx={cx} cy={cy} rx={Math.max(2, r) * 1.1} ry={Math.max(2, r) * 0.6} className="nh-gruen" />; })}
                {i === 2 && <path d={pfad(Array.from({ length: 40 }, (_, k) => { const w = (k / 40) * Math.PI * 2; return iso(mitte[0] + Math.cos(w) * 40, mitte[1] + Math.sin(w) * 40); }))} className="nh-ring" />}
                {i === 3 && UMGEBUNG.filter((k) => innen(k.fp)).map((k, j) => <path key={j} d={pfad(k.fp.map(([x, y]) => iso(x, y)))} className="nh-nutzung" />)}
                {i === 4 && <path d={pfad(PARZELLE.map(([x, y]) => iso(x, y)))} className="nh-recht" />}
              </g>
              <path d={pfad(PARZELLE.map(([x, y]) => iso(x, y)))} className="nh-parzelle-ebene" style={{ opacity: i === 4 ? 0 : inhalt }} />
              <g style={{ opacity: ein(q, 0.5 + i * 0.06, 0.7 + i * 0.06) }}>
                <line x1={links[0] - 4} y1={links[1]} x2={links[0] - 14} y2={links[1]} className="nh-fuehrung" />
                <text x={links[0] - 16} y={links[1] - 2} className="nh-ebene-name" textAnchor="end">{e.name}</text>
                <text x={links[0] - 16} y={links[1] + 6} className="nh-ebene-wert" textAnchor="end">{e.wert}</text>
              </g>
            </g>
          );
        })}
        <line x1={b.iso(...mitte, 0)[0]} y1={b.iso(...mitte, 0)[1]} x2={b.iso(...mitte, 4 * ABST)[0]} y2={b.iso(...mitte, 4 * ABST)[1]} className="nh-lot" style={{ opacity: ein(q, 0.55, 0.75) }} />
      </svg>
      <span className="nh-quelle" style={{ opacity: ein(q, 0.85, 0.95) }}>Jede Ebene mit Quelle · 13 Karten am Ort</span>
    </>
  );
}

/* ---------- 3 Bauform: Höhenbild wählen, „Generieren“, der Baukörper wächst ---------- */

const HOEHENBILD = ['Wechselnd', 'Gleichmäßig', 'Akzent', 'Ansteigend', 'Punkthaus'];
function Bauform({ q, still }: { q: number; still: boolean }) {
  const gewaehlt = q > 0.17;
  const gedrueckt = q > 0.33;
  const p = 0.44 + 0.56 * seg(q, 0.34, 0.95);
  const zahlen = ein(q, 0.9, 1);
  return (
    <>
      <div className="nh-modell">
        <Szene p={p} blick={blickFuer(-0.18 + 0.18 * seg(q, 0.3, 1))} still={still} masse={false} className="szene-hell" label="" />
      </div>
      <Karte className="nh-generator">
        <p className="nh-klein">Städtebau</p>
        <p className="nh-titel">Höhenbild</p>
        <div className="nh-chips">
          {HOEHENBILD.map((h) => <span key={h} className={h === 'Akzent' && gewaehlt ? 'ist-an' : ''}>{h}</span>)}
        </div>
        <p className="nh-titel">Ziel-GFZ <b>3,0</b></p>
        <span className="nh-regler"><i style={{ width: `${60 + 20 * ein(q, 0.05, 0.15)}%` }} /></span>
        <span className={`nh-knopf ${gedrueckt && q < 0.92 ? 'ist-an' : ''}`}>{gedrueckt && q < 0.92 ? 'Generiert …' : 'Generieren'}</span>
      </Karte>
      <span className="nh-ergebnis" style={{ opacity: zahlen, transform: `translateY(${(1 - zahlen) * 10}px)` }}>
        <b>{KENNZAHLEN.wohnungen}</b> Wohnungen<i /> GFZ <b>{KENNZAHLEN.gfz}</b><i /> Abstandsflächen <b>{KENNZAHLEN.abstandsflaechen}/{KENNZAHLEN.abstandsflaechen}</b>
      </span>
      <Zeiger q={q} klicks={[0.15, 0.31]} sichtbar={[0, 0.42]} wege={[{ t: 0, x: 60, y: 82 }, { t: 0.13, x: 30.5, y: 34 }, { t: 0.2, x: 30.5, y: 34 }, { t: 0.3, x: 21, y: 74 }, { t: 0.42, x: 26, y: 86 }]} />
    </>
  );
}

/* ---------- 4 Grundriss: Wände, dann Räume, dann Möbel und Beschriftung, wie aus dem Plotter ---------- */

const Y0 = Math.min(...PLAN.map((t) => t.y)), Y1 = Math.max(...PLAN.map((t) => t.y));
function Grundriss({ q }: { q: number }) {
  const scan = seg(q, 0.02, 0.42);
  const kam = kurve(seg(q, 0, 1));
  const pruef = ein(q, 0.88, 0.97);
  return (
    <>
      <Karte className="nh-plan" style={{ transform: `translate(-50%, -50%) scale(${1.16 - 0.16 * kam}) rotate(${-2.5 + 2.5 * kam}deg)` }}>
        <svg viewBox={PLAN_VIEWBOX} aria-hidden="true">
          {PLAN.map((t, i) => {
            const rel = (t.y - Y0) / (Y1 - Y0 || 1);
            const tr = t.tr;
            const ve = t.n ? 'non-scaling-stroke' : undefined;
            if (t.k === 't') return <text key={i} x={t.x} y={t.ty} fontSize={t.fs} fontWeight={t.fw} fill={t.f} textAnchor="middle" transform={tr} style={{ opacity: ein(q, 0.68 + rel * 0.12, 0.82 + rel * 0.12) }}>{t.tx}</text>;
            const o = t.k === 'w' ? ein(q, 0.02 + rel * 0.3, 0.1 + rel * 0.3) : t.k === 'r' ? ein(q, 0.28 + rel * 0.3, 0.4 + rel * 0.3) : t.k === 'd' ? ein(q, 0.42 + rel * 0.2, 0.52 + rel * 0.2) : ein(q, 0.55 + rel * 0.2, 0.68 + rel * 0.2);
            return <path key={i} d={t.d} fill={t.f} stroke={t.s} strokeWidth={t.sw} vectorEffect={ve} transform={tr} opacity={o} />;
          })}
        </svg>
        {scan > 0 && scan < 1 && <i className="nh-scan" style={{ top: `${scan * 100}%` }} />}
      </Karte>
      <span className="nh-pruefung" style={{ opacity: pruef, transform: `translateY(${(1 - pruef) * 10}px)` }}>
        <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 8.5l3 3 6-7" /></svg>Rechtsprüfung bestanden · SächsBO
      </span>
    </>
  );
}

/* ---------- 5 Fassade: eine Wand wählen, die Ansicht klappt aus dem Grundriss hoch ---------- */

const SW: P = [-Math.SQRT1_2, Math.SQRT1_2];
const SW_ALLE = BLOCKRAND.flatMap((k) => k.fp.map((a, i) => {
  const b = k.fp[(i + 1) % k.fp.length];
  const fl = k.fp.reduce((s, p, j) => { const n = k.fp[(j + 1) % k.fp.length]; return s + p[0] * n[1] - n[0] * p[1]; }, 0) > 0 ? 1 : -1;
  const dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1;
  const nx = (dy / l) * fl, ny = (-dx / l) * fl;
  return nx * SW[0] + ny * SW[1] > 0.75 && l > 6 ? ([a, b] as [P, P]) : null;
})).filter((x): x is [P, P] => x !== null);
// nur die äußere Südwestfassade: Kanten, die in Blickrichtung Südwest am weitesten vorn liegen
const vorn = (k: [P, P]) => ((k[0][0] + k[1][0]) / 2) * SW[0] + ((k[0][1] + k[1][1]) / 2) * SW[1];
const SW_KANTEN = SW_ALLE.filter((k) => vorn(k) > Math.max(...SW_ALLE.map(vorn)) - 4);
function Fassade({ q }: { q: number }) {
  const wahl = q > 0.24;
  const klapp = kurve(seg(q, 0.3, 0.72));
  const marke = ein(q, 0.78, 0.9);
  return (
    <>
      <Karte className="nh-grundflaeche" style={{ transform: `translate(-50%, 0) perspective(900px) rotateX(${48 + 12 * klapp}deg) scale(${1.3 - klapp * 0.42})` }}>
        <svg viewBox="-48 -50 96 92" aria-hidden="true">
          {UMGEBUNG.filter((k) => k.fp.every(([x, y]) => Math.abs(x) < 48 && Math.abs(y) < 48)).map((k, i) => <path key={i} d={pfad(k.fp)} className="nh-bestand" />)}
          {BLOCKRAND.map((k, i) => <path key={i} d={pfad(k.fp)} className="nh-block" />)}
          {SW_KANTEN.map(([a, b], i) => <line key={i} x1={a[0]} y1={a[1]} x2={b[0]} y2={b[1]} className={`nh-wand ${wahl ? 'ist-an' : ''}`} />)}
        </svg>
      </Karte>
      <div className="nh-ansicht" style={{ transform: `translate(-50%, 0) perspective(1200px) rotateX(${(1 - klapp) * -88}deg)`, opacity: klapp > 0.02 ? 1 : 0 }}>
        <Karte className="nh-ansicht-karte">
          <p className="nh-klein">Ansicht Südwest · aus dem Grundriss</p>
          <span className="nh-ansicht-bild">
            <img src="/img/app-neu/ansicht-suedwest.png" alt="" width={780} height={245} />
            <span className="nh-grenzlinie" style={{ top: '26.5%' }}>
              <i style={{ transform: `scaleX(${marke})` }} /><b style={{ opacity: marke }}>Hochhausgrenze 22,00 m</b>
            </span>
          </span>
        </Karte>
      </div>
      <Zeiger q={q} klicks={[0.22]} sichtbar={[0, 0.34]} wege={[{ t: 0, x: 72, y: 62 }, { t: 0.2, x: 43.5, y: 92 }, { t: 0.34, x: 50, y: 97 }]} />
    </>
  );
}

/* ---------- 6 KI: Frage tippt, Werkzeug läuft, Antwort fließt Wort für Wort ---------- */

const FRAGE = 'Wie viele Stellplätze braucht das Projekt, und passen sie in die Tiefgarage?';
const ANTWORT: [string, string][] = [
  ['Stellplatzbedarf:', `Das Projekt braucht **${KENNZAHLEN.stellplatzBedarf} Stellplätze**. Grundlage ist die Stellplatzsatzung Dresden: 0,8 je Wohnung ergibt 80, die Straßenbahn in 77 m mindert um 30 %, zwei Carsharing-Plätze ersetzen je fünf.`],
  ['Angebot:', `Die Tiefgarage hat **${KENNZAHLEN.stellplaetze} Stellplätze**, darunter die zwei Carsharing-Plätze. Das sind 11 mehr, als gebaut werden müssen.`],
  ['Passt es in die Tiefgarage?', 'Ja. Der Bedarf ist gedeckt, es bleibt eine Reserve von 11 Stellplätzen. Die ÖPNV-Minderung liegt im Ermessen der Bauaufsicht.'],
];
// Wörter mit Absatz und Hervorhebung; **…** markiert die Zahlen, die der Assistent fett setzt
const WOERTER = ANTWORT.flatMap(([kopf, text], absatz) => [
  ...kopf.split(' ').map((w) => ({ w, fett: true, absatz })),
  ...text.split('**').flatMap((teil, j) => teil.split(' ').filter(Boolean).map((w) => ({ w, fett: j % 2 === 1, absatz }))),
]);
function Assistent({ q }: { q: number }) {
  const n = Math.round(seg(q, 0.02, 0.24) * FRAGE.length);
  const werkzeug = q > 0.26;
  const fertig = q > 0.36;
  const k = Math.round(seg(q, 0.38, 0.96) * WOERTER.length);
  const absaetze = ANTWORT.map((_, a) => WOERTER.slice(0, k).filter((w) => w.absatz === a));
  return (
    <Karte className="nh-chat">
      <p className="nh-chat-kopf"><b>KI-Assistent</b><span>kennt Ihr Projekt</span></p>
      <p className="nh-frage" style={{ opacity: n > 0 ? 1 : 0 }}>{FRAGE.slice(0, n)}</p>
      <p className="nh-werkzeug" style={{ opacity: werkzeug ? 1 : 0 }}>
        {fertig ? <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 8.5l3 3 6-7" /></svg> : <i className="nh-dreht" />}Kennzahlen lesen
      </p>
      <div className="nh-antwort">
        {absaetze.map((ws, a) => ws.length > 0 && (
          <p key={a}>{ws.map((w, j) => <span key={j} className={w.fett ? 'nh-fett' : ''}>{w.w} </span>)}</p>
        ))}
      </div>
      <p className="nh-eingabe">Sagen Sie PLOTRA, was Sie tun möchten …</p>
    </Karte>
  );
}

/* ---------- 7 Mappe: die Blätter fächern sich auf, „PDF“ ---------- */

const BLAETTER = ['blatt-dichte', 'blatt-fassaden', 'blatt-grundriss', 'blatt-abstand', 'blatt-flaechen', 'blatt-potenzial'];
function Mappe({ q }: { q: number }) {
  const f = kurve(seg(q, 0.04, 0.55));
  const ordnen = kurve(seg(q, 0.55, 0.8));
  const leiste = ein(q, 0.7, 0.82);
  return (
    <>
      {BLAETTER.map((b, i) => {
        const m = i - (BLAETTER.length - 1) / 2;
        const x = m * (8 * f - 2.5 * ordnen), y = m * (-5 * f + 3.2 * ordnen), r = m * (-2.4 * f + 1.2 * ordnen);
        return <img key={b} src={`/img/app-neu/${b}.jpg`} alt="" width={1400} height={990} className="nh-blatt" loading="lazy"
          style={{ transform: `translate(calc(-50% + ${x}cqi), calc(-50% + ${y}cqi)) rotate(${r}deg)`, zIndex: i }} />;
      })}
      <Karte className="nh-leiste" style={{ opacity: leiste, transform: `translate(-50%, ${(1 - leiste) * 10}px)` }}>
        <span>Grundstücksexposé · 7 Blätter</span><span className="nh-format"><b>A3</b> A4</span><span className={`nh-knopf ${q > 0.88 ? 'ist-an' : ''}`}>PDF / Drucken</span>
      </Karte>
      <Zeiger q={q} klicks={[0.88]} sichtbar={[0.72, 1]} wege={[{ t: 0.72, x: 52, y: 98 }, { t: 0.86, x: 64, y: 89.5 }]} />
    </>
  );
}

type SzenenProps = { q: number; still: boolean };
const SZENEN: ((p: SzenenProps) => ReactNode)[] = [Adresse, Standort, Bauform, Grundriss, Fassade, Assistent, Mappe];

export function Nahaufnahme({ i, q, still }: { i: number; q: number; still: boolean }) {
  const S = SZENEN[i] ?? Adresse;
  return <div className={`nh-szene nh-szene-${i}`} aria-hidden="true"><S q={q} still={still} /></div>;
}
