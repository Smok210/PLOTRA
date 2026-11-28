'use client';

import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { Titel, bewegungErlaubt, gsap, ScrollTrigger, scrollZu, useIsoLayoutEffect } from './Bewegung';
import { STANDORT as D, STECKBRIEF as SB, STRUKTUR as ST, type StandortWeg } from './standort-daten';
import { UMGEBUNG_3D } from './varianten-daten';
import { OEPNV as OE, type Verkehrsmittel } from './oepnv-daten';

/*
 * Standortanalyse in drei Bildern, alles aus dem Standort-Plan der App (standort-daten.ts):
 * 1. Schichten: Wasser, Grün, Erschließung, Nutzungen und Planungsrecht legen sich einzeln übereinander,
 *    der Inhalt jeder Ebene breitet sich vom Grundstück aus.
 * 2. Erreichbarkeit: die Grenzen für 5, 10 und 15 Minuten zu Fuß zeichnen sich als Umriss, die Ziele darin erscheinen.
 * 3. Wege: die Kamera fährt näher, die Wege laufen vom Grundstück zu den Zielen, dort springen die Standortfelder auf.
 * 4. Netz und Struktur, 5. Steckbrief (Planungsrecht, Bodenrichtwert, Zensus),
 * 6. ÖPNV und Stellplätze: echte Abfahrten 7 bis 8 Uhr laufen ab, daraus die Minderung nach der Stellplatzsatzung.
 * Desktop: Abschnitt hält an, Scrollen spult ab. Telefon: Reiter, jede Szene spielt einmal ab. Reduzierte Bewegung: Endbild.
 */

const SCHRITTE = [
  { name: 'Schichten', satz: 'Wasser, Grün, Erschließung, Nutzungen und Planungsrecht als eigene Ebenen. Jede aus offenen Daten, mit Quelle.',
    beschreibung: `Fünf Ebenen legen sich übereinander: Gewässer, Grünanteil ${D.werte.gruen} %, Straßen und Straßenbahn, Wohnen ${D.werte.wohnen} % und Gewerbe ${D.werte.gewerbe} %, oben das Grundstück nach § 34 BauGB.` },
  { name: 'Erreichbarkeit', satz: 'Was in 5, 10 und 15 Minuten zu Fuß erreichbar ist. Entlang echter Wege, nicht im Kreis.',
    beschreibung: `Drei Umrisse um das Grundstück: ${D.anzahl[0]} Ziele in 5 Minuten, ${D.anzahl[1]} in 10 und ${D.anzahl[2]} in 15 Minuten zu Fuß.` },
  { name: 'Wege', satz: 'Der kürzeste Weg zum nächsten Ziel je Thema, mit Minuten und Metern.',
    beschreibung: `Wege vom Grundstück: ${D.wege.map((w) => `${w.titel} ${minuten(w.min)}`).join(', ')}.` },
  { name: 'Netz und Struktur', satz: 'Hauptachsen, Knoten, Linien, Grünzüge und Barrieren: wie das Grundstück im Stadtgefüge hängt.',
    beschreibung: `Hauptachsen und Knoten zeichnen sich: ${ST.fakten.axesAtPlot} Achsen am Grundstück, nächster Knoten in ${ST.fakten.nearestNode?.distance ?? 0} m, ${ST.fakten.nodesIn10min} Knoten in 10 Minuten, Brücke über die Elbe in ${Math.round((ST.fakten.nearestBridge?.net ?? 0) / 10) * 10} m.` },
  { name: 'Steckbrief', satz: 'Bebauungspläne, Schutzgebiete und Hochwasser geprüft, Bodenrichtwert und Zensus gelesen. Auf einer Seite.',
    beschreibung: `${SB.pruefungen.length} Planebenen geprüft, kein Treffer. Kein Bebauungsplan in Kraft, Beurteilung nach § ${SB.paragraf} BauGB. Bodenrichtwert ${SB.bodenrichtwert.wert} € je m².` },
  { name: 'ÖPNV und Stellplätze', satz: 'Echte Abfahrten an den Haltestellen, aus dem Fahrplan gelesen. Daraus die Minderung nach Stellplatzsatzung.',
    beschreibung: `Straßenbahn ${OE.haltestellen[0].name} in ${OE.haltestellen[0].m} m mit ${OE.haltestellen[0].takt.tram} Abfahrten je Stunde und Richtung. Nach der Stellplatzsatzung Dresden ${OE.schritte[0].wert} Stellplätze, mit ÖPNV-Minderung ${OE.schritte[1].wert}, mit zwei Carsharing-Plätzen ${OE.schritte[2].wert}.` },
];

/* ---------- kleine Helfer ---------- */

const klemm = (v: number) => Math.min(1, Math.max(0, v));
const ab = (q: number, start: number, dauer: number) => klemm((q - start) / dauer);
const sanft = (t: number) => 1 - Math.pow(1 - t, 3);
const inOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
/** kleiner Überschwinger beim Aufspringen */
const feder = (t: number) => (t <= 0 ? 0 : t >= 1 ? 1 : Math.max(0, 1 + 2.2 * Math.pow(t - 1, 3) + 1.2 * Math.pow(t - 1, 2)));
function minuten(m: number) { return `${Math.max(1, Math.round(m))} min`; }
function meter(m: number) { return m >= 1000 ? `${(Math.round(m / 100) / 10).toLocaleString('de-DE')} km` : `${Math.round(m / 10) * 10} m`; }

const GRUPPE: Record<string, string> = { mobility: '#2A3134', supply: '#E8693A', green: '#5F8F78', education: '#4D6B7C', leisure: '#8E7259' };

/* Symbole je Thema, 16 × 16, Strich */
const SYMBOL: Record<string, ReactNode> = {
  tram: <><rect x="4" y="2.5" width="8" height="9" rx="2" /><path d="M4 7.5h8M6 13.5l-1 1.5M10 13.5l1 1.5M7 1h2" /></>,
  bus: <><rect x="3.5" y="2.5" width="9" height="9.5" rx="1.8" /><path d="M3.5 7.5h9M5.5 14v-2M10.5 14v-2" /></>,
  rail: <><rect x="4" y="2" width="8" height="10" rx="3" /><path d="M6 15l2-3 2 3M6 8.5h.01M10 8.5h.01" /></>,
  culture: <path d="M2.5 6L8 2.5 13.5 6M3.5 13.5h9M4.5 7v5M8 7v5M11.5 7v5" />,
  water: <path d="M2 6c1.5-1.3 3-1.3 4 0s2.5 1.3 4 0 2.5-1.3 4 0M2 10c1.5-1.3 3-1.3 4 0s2.5 1.3 4 0 2.5-1.3 4 0" />,
  park: <path d="M8 14.5V9M8 2.5c2.6 0 4 2 4 4s-1.6 3-4 3-4-1-4-3 1.4-4 4-4z" />,
  playground: <path d="M3 14V5l4-2.5V14M7 6.5l6 7.5M3 9h4" />,
  supermarket: <path d="M1.5 2.5h2l1.6 8h7l1.4-5.5H4.3M6 13.5h.01M11 13.5h.01" />,
  doctor: <path d="M6.5 2.5h3v4h4v3h-4v4h-3v-4h-4v-3h4z" />,
  kita: <><circle cx="8" cy="5" r="2.5" /><path d="M3.5 14c.6-2.8 2.3-4.3 4.5-4.3s3.9 1.5 4.5 4.3" /></>,
  primary_school: <path d="M1.5 6L8 3l6.5 3L8 9zM4.5 7.5V11c1 1 2.2 1.5 3.5 1.5s2.5-.5 3.5-1.5V7.5" />,
  sport: <><circle cx="8" cy="8" r="5.5" /><path d="M8 2.5v11M2.5 8h11" /></>,
};

function Symbol({ kat }: { kat: string }) {
  return <svg viewBox="0 0 16 16" aria-hidden="true">{SYMBOL[kat] ?? <circle cx="8" cy="8" r="3" />}</svg>;
}

/* ---------- 1. Schichten ---------- */

const EBENEN = [
  { id: 'wasser', titel: 'Gewässer', wert: 'Gewässer in 4 Minuten zu Fuß' },
  { id: 'gruen', titel: 'Grün und Bäume', wert: `Grünanteil ${D.werte.gruen} % in 500 m` },
  { id: 'netz', titel: 'Erschließung', wert: 'Straßenbahn in 70 m' },
  { id: 'nutzung', titel: 'Nutzungen', wert: `Wohnen ${D.werte.wohnen} %, Gewerbe ${D.werte.gewerbe} %` },
  { id: 'recht', titel: 'Planungsrecht', wert: '§ 34 BauGB, kein Bebauungsplan' },
] as const;

const NUTZFARBE: Record<string, string> = { residential: '#A7C1B3', mixed: '#8DAA9C', commercial: '#F2A47E', public: '#9DB3C0', other: '#CBD0CD' };
const ALLE_HAEUSER = Object.values(D.nutzung).join('');
const SCH_X = 640, SCH_Y0 = 598, SCH_ABSTAND = 128, SCH_K = 0.32; // Mitte der untersten Ebene, Abstand, px je m
const ebeneY = (k: number) => SCH_Y0 - k * SCH_ABSTAND;
const iso = (y: number) => `translate(${SCH_X} ${y}) scale(1 .5) rotate(-30) scale(${SCH_K})`;

function EbeneInhalt({ id }: { id: (typeof EBENEN)[number]['id'] }) {
  switch (id) {
    case 'wasser': return <path d={D.wasser} fill="#BCD2D6" />;
    case 'gruen': return <>
      <path d={D.gruen} fill="#D2E2D6" />
      {D.baeume.map(([x, y], i) => <circle key={i} cx={x} cy={y} r={6} fill="#8DB59D" />)}
    </>;
    case 'netz': return <>
      <path d={D.strasseNeben} fill="none" stroke="#AEB6B4" strokeWidth={4} strokeLinecap="round" />
      <path d={D.strasseHaupt} fill="none" stroke="#2A3134" strokeWidth={10} strokeLinecap="round" />
      <path d={D.bahn} fill="none" stroke="#5B6664" strokeWidth={4} strokeDasharray="14 8" />
      {D.haltestellen.map(([x, y], i) => <circle key={i} cx={x} cy={y} r={11} fill="#fff" stroke="#2A3134" strokeWidth={5} />)}
    </>;
    case 'nutzung': return <>{Object.entries(D.nutzung).map(([n, d]) => <path key={n} d={d} fill={NUTZFARBE[n] ?? '#ddd'} />)}</>;
    case 'recht': return <path d={ALLE_HAEUSER} fill="#E6EAE8" />;
  }
}

function Schichten({ q }: { q: number }) {
  const uid = useId().replace(/:/g, '');
  // Die unterste Ebene liegt schon, wenn der Abschnitt ins Bild kommt: kein leerer Rahmen am Anfang.
  const p = 0.2 + q * 0.8;
  const takte = EBENEN.map((_, k) => {
    const s = k * 0.17;
    return { fall: sanft(ab(p, s, 0.09)), auf: inOut(ab(p, s + 0.04, 0.15)) };
  });
  const sichtbar = takte.filter((t) => t.fall > 0).length;
  return (
    <div className="st-schichten">
      <svg viewBox="0 -8 1000 700" className="st-svg" aria-hidden="true">
        <defs>
          {EBENEN.map((e, k) => <clipPath key={e.id} id={`${uid}-${e.id}`}><circle r={530 * takte[k].auf} /></clipPath>)}
        </defs>
        {EBENEN.map((e, k) => {
          const t = takte[k];
          if (t.fall <= 0) return null;
          const y = ebeneY(k) - (1 - t.fall) * 60;
          return (
            <g key={e.id} opacity={t.fall}>
              <line x1={300} x2={SCH_X - 182} y1={y} y2={y} className="st-leit" style={{ strokeDashoffset: 1 - t.fall }} pathLength={1} />
              <g transform={iso(y)}>
                <circle r={540} fill="#FCFDFC" stroke="#C5CDCA" strokeWidth={1.2} vectorEffect="non-scaling-stroke" />
                <g clipPath={`url(#${uid}-${e.id})`}><EbeneInhalt id={e.id} /></g>
                <path d={D.grundstueck} fill={e.id === 'recht' ? '#FF7A45' : 'none'} stroke="#FF7A45" strokeWidth={e.id === 'recht' ? 0 : 6}
                  opacity={t.auf} />
              </g>
            </g>
          );
        })}
        {/* Lot durch alle Ebenen: das Grundstück liegt in jeder Schicht an derselben Stelle */}
        {sichtbar > 1 && <line x1={SCH_X} x2={SCH_X} y1={ebeneY(sichtbar - 1)} y2={ebeneY(0)} className="st-lot" />}
      </svg>
      {EBENEN.map((e, k) => (
        <div key={e.id} className="st-ebene-text" style={{ top: `${((ebeneY(k) + 8) / 700) * 100}%`, opacity: takte[k].fall,
          transform: `translateY(calc(-50% + ${(1 - takte[k].fall) * 10}px))` }}>
          <b>{e.titel}</b><span>{e.wert}</span>
        </div>
      ))}
    </div>
  );
}

/* ---------- 2. und 3. Karte: Erreichbarkeit und Wege ---------- */

const SEITE = 16 / 11;
/** Lage der Standortfelder, damit sie sich um das Grundstück nicht überdecken: u = unter dem Ziel, l = links davon */
const LAGE: Record<string, string> = { tram: 'u', bus: 'u', culture: 'l', water: 'l', park: 'u', playground: 'l', supermarket: 'u', doctor: 'u', primary_school: 'u' };
const BLICK_WEIT = { x: 170, y: -40, h: 2440 };
const BLICK_NAH = { x: 110, y: -10, h: 1560 };
const BLICK_STRUKTUR = { x: 60, y: -40, h: 2300 };

function Karte({ b, c, d }: { b: number; c: number; d: number }) {
  const z = inOut(ab(c, 0, 0.26));
  const zd = inOut(ab(d, 0, 0.24)); // bei Netz und Struktur fährt die Kamera wieder hinaus
  const misch = (a: number, n: number, s: number) => a + (n - a) * z + (s - (a + (n - a) * z)) * zd;
  const h = misch(BLICK_WEIT.h, BLICK_NAH.h, BLICK_STRUKTUR.h);
  const w = h * SEITE;
  const cx = misch(BLICK_WEIT.x, BLICK_NAH.x, BLICK_STRUKTUR.x);
  const cy = misch(BLICK_WEIT.y, BLICK_NAH.y, BLICK_STRUKTUR.y);
  const vx = cx - w / 2, vy = cy - h / 2;
  const pos = (x: number, y: number) => ({ left: `${((x - vx) / w) * 100}%`, top: `${((y - vy) / h) * 100}%` });
  const k = h / 1560; // Strichstärken in Metern, auf den nahen Blick bezogen

  const ringe = D.iso.map((r, i) => {
    const s = 0.1 + i * 0.25;
    return { ...r, zug: inOut(ab(b, s, 0.32)), punkte: ab(b, s + 0.18, 0.2) };
  });
  const zurueck = (1 - 0.65 * z) * (1 - zd); // Umrisse treten bei den Wegen zurück, bei der Struktur ganz
  const zahlen = ringe.map((r, i) => Math.round(D.anzahl[i] * sanft(r.punkte)));
  const wege = D.wege.map((weg, i) => {
    const s = 0.2 + i * 0.045;
    const zug = inOut(ab(c, s, 0.2));
    return { weg, zug, auf: feder(ab(c, s + 0.17, 0.09)) };
  });

  return (
    <div className="st-karte">
      <svg viewBox={`${vx} ${vy} ${w} ${h}`} className="st-svg" aria-hidden="true" preserveAspectRatio="xMidYMid meet">
        <rect x={vx} y={vy} width={w} height={h} fill="#EEF2F0" />
        <path d={D.k_gruen} fill="#DDE9E0" />
        <path d={D.wasser} fill="#C7DADE" />
        <path d={D.k_haeuser} fill="#E1E6E3" />
        <path d={D.k_neben} fill="none" stroke="#fff" strokeWidth={7 * k} strokeLinecap="round" strokeLinejoin="round" />
        <path d={D.k_haupt} fill="none" stroke="#fff" strokeWidth={15 * k} strokeLinecap="round" strokeLinejoin="round" />
        <path d={D.k_bahn} fill="none" stroke="#C3CBC8" strokeWidth={4 * k} />

        {[...ringe].reverse().map((r) => (
          <g key={r.min} opacity={zurueck}>
            <path d={r.d} fill="#5F8F78" fillOpacity={0.07 * sanft(r.zug)} stroke="none" />
            <path d={r.d} fill="none" stroke="#3E6B5B" strokeWidth={5 * k} strokeLinejoin="round" pathLength={1}
              strokeDasharray="1" strokeDashoffset={1 - r.zug} />
          </g>
        ))}
        <g opacity={1 - z}>
          {D.punkte.map(([x, y, g, band], i) => {
            const t = ab(ringe[band].punkte, (i % 23) / 40, 0.4);
            return t > 0 ? <circle key={i} cx={x} cy={y} r={8 * k * feder(t)} fill={GRUPPE[g] ?? '#777'} /> : null;
          })}
        </g>

        {zd < 1 && wege.map(({ weg, zug }) => zug > 0 && (
          <g key={weg.kat} opacity={1 - zd}>
            <line x1={0} y1={0} x2={weg.x} y2={weg.y} stroke={GRUPPE[weg.gruppe]} strokeWidth={3.5 * k} strokeDasharray={`${8 * k} ${12 * k}`}
              opacity={0.45 * sanft(zug)} />
            <path d={weg.d} fill="none" stroke={GRUPPE[weg.gruppe]} strokeWidth={12 * k} strokeLinecap="round" strokeLinejoin="round"
              pathLength={1} strokeDasharray="1" strokeDashoffset={1 - zug} />
          </g>
        ))}
        {d > 0 && <Struktur d={d} k={k} />}
        <path d={D.grundstueck} fill="#FF7A45" stroke="#C4502A" strokeWidth={2 * k} />
      </svg>

      {ringe.map((r) => r.zug > 0.85 && (
        <span key={r.min} className="st-ring-text" style={{ ...pos(r.oben[0], r.oben[1]), opacity: zurueck * ab(r.zug, 0.85, 0.15) }}>{r.min} min</span>
      ))}

      <div className="st-zahlen" style={{ opacity: 1 - z }}>
        <p>Zu Fuß erreichbar</p>
        <dl>
          {D.iso.map((r, i) => <div key={r.min}><dt>in {r.min} min</dt><dd>{zahlen[i]}</dd></div>)}
        </dl>
      </div>

      {zd < 1 && <div style={{ opacity: 1 - zd }}>{wege.map(({ weg, auf }) => auf > 0 && <Feld key={weg.kat} weg={weg} auf={auf} pos={pos(weg.x, weg.y)} links={LAGE[weg.kat]?.includes('l') ?? false} unten={LAGE[weg.kat]?.includes('u') ?? false} />)}</div>}
      {d > 0 && <StrukturFakten d={d} />}

      <span className="st-pin" style={pos(0, 0)} aria-hidden="true" />
    </div>
  );
}

const ACHSE_BREITE: Record<string, number> = { motorway: 18, primary: 15, secondary: 11, tertiary: 8 };

function Struktur({ d, k }: { d: number; k: number }) {
  const barr = sanft(ab(d, 0.12, 0.2));
  const gruen = inOut(ab(d, 0.2, 0.3));
  const achsen = inOut(ab(d, 0.26, 0.34));
  const linien = inOut(ab(d, 0.45, 0.3));
  return (
    <g>
      {ST.barrieren.map((b, i) => <path key={`b${i}`} d={b.d} fill="none" stroke={b.k === 'water' ? '#8FB3BA' : '#9AA6A3'} strokeOpacity={0.28 * barr}
        strokeWidth={46 * k} strokeLinecap="round" strokeLinejoin="round" />)}
      {ST.korridore.map((c, i) => <path key={`c${i}`} d={c.d} fill="none" stroke="#5F8F78" strokeWidth={9 * k} strokeDasharray={`${22 * k} ${14 * k}`}
        strokeLinecap="round" opacity={gruen} />)}
      {ST.achsen.map((a, i) => <path key={`a${i}`} d={a.d} fill="none" stroke="#2A3134" strokeWidth={(ACHSE_BREITE[a.cls] ?? 8) * k} strokeLinecap="round"
        strokeLinejoin="round" pathLength={1} strokeDasharray="1" strokeDashoffset={1 - achsen} />)}
      {ST.linien.map((l, i) => <path key={`l${i}`} d={l.d} fill="none" stroke={l.k === 'rail' ? '#5B6664' : '#E8693A'} strokeWidth={(l.k === 'rail' ? 4 : 3.2) * k}
        strokeDasharray={l.k === 'rail' ? `${10 * k} ${6 * k}` : undefined} opacity={linien} />)}
      {ST.halte.map(([x, y, kind], i) => {
        const t = feder(ab(d, 0.62 + (i % 9) * 0.015, 0.1));
        return t > 0 ? <circle key={`h${i}`} cx={x} cy={y} r={8 * k * t} fill="#fff" stroke={kind === 'bus' ? '#5B6664' : kind === 'rail' ? '#2A3134' : '#E8693A'} strokeWidth={3.5 * k} /> : null;
      })}
      {ST.knoten.map(([x, y, g], i) => {
        const t = feder(ab(d, 0.56 + i * 0.018, 0.1));
        return t > 0 ? <circle key={`k${i}`} cx={x} cy={y} r={(10 + g * 4) * k * t} fill="#2A3134" stroke="#fff" strokeWidth={4 * k} /> : null;
      })}
      {ST.bruecken.map(([x, y], i) => {
        const t = feder(ab(d, 0.7 + i * 0.03, 0.1));
        return t > 0 ? <rect key={`r${i}`} x={x - 14 * k} y={y - 14 * k} width={28 * k * t} height={28 * k * t} rx={5 * k} fill="#fff" stroke="#3E6B5B" strokeWidth={4 * k} /> : null;
      })}
    </g>
  );
}

function StrukturFakten({ d }: { d: number }) {
  const f = ST.fakten;
  const zeilen = [
    { k: 'achse', t: `${f.axesAtPlot} Hauptachsen am Grundstück` },
    { k: 'knoten', t: `Knoten in ${f.nearestNode?.distance ?? 0} m, ${f.nodesIn10min} in 10 Minuten` },
    { k: 'oepnv', t: `Straßenbahn in ${Math.round((f.nearestStop?.net ?? 0) / 10) * 10} m` },
    { k: 'gruen', t: `${f.corridorsWithin400} Grünzug in 400 m` },
    { k: 'bruecke', t: `Elbbrücke in ${Math.round((f.nearestBridge?.net ?? 0) / 10) * 10} m` },
  ];
  return (
    <div className="st-zahlen st-fakten" style={{ opacity: sanft(ab(d, 0.3, 0.2)) }}>
      <p>Netz und Struktur</p>
      <ul>{zeilen.map((z, i) => <li key={z.k} className={`st-f-${z.k}`} style={{ opacity: sanft(ab(d, 0.4 + i * 0.08, 0.12)) }}><i />{z.t}</li>)}</ul>
    </div>
  );
}

/* ---------- 5. Steckbrief ---------- */

const UMGEBUNG_GESCHOSSE = (() => {
  const zaehl = new Map<number, number>();
  for (const u of UMGEBUNG_3D) { const g = Math.max(1, Math.min(9, Math.round(u.h / 3.2))); zaehl.set(g, (zaehl.get(g) ?? 0) + 1); }
  return Array.from({ length: 9 }, (_, i) => zaehl.get(i + 1) ?? 0);
})();
const ROEM = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX'];

function Steckbrief({ q }: { q: number }) {
  const lesen = ab(q, 0, 0.42);
  const geprueft = Math.floor(lesen * SB.pruefungen.length + 0.001);
  const ergebnis = sanft(ab(q, 0.42, 0.12));
  const reihe = SB.bodenrichtwert.reihe;
  const rmin = 110, rmax = 160;
  const linie = reihe.map(([j, v], i) => `${i ? 'L' : 'M'}${((j - 2019) / 7) * 100} ${30 - ((v - rmin) / (rmax - rmin)) * 30}`).join('');
  const zug = inOut(ab(q, 0.5, 0.25));
  const gmax = Math.max(...UMGEBUNG_GESCHOSSE);
  return (
    <div className="st-steckbrief">
      <div className="st-sb-links">
        <p className="st-sb-status"><i className={lesen >= 1 ? 'fertig' : ''} />{lesen < 1 ? `Liest Planebene ${Math.min(SB.pruefungen.length, geprueft + 1)} von ${SB.pruefungen.length} …` : `${SB.pruefungen.length} Planebenen geprüft, ${SB.treffer} Treffer`}</p>
        <ul className="st-sb-liste">
          {SB.pruefungen.map((n, i) => (
            <li key={n} className={i < geprueft ? 'ok' : i === geprueft && lesen < 1 ? 'jetzt' : ''}><span>{n}</span><b>{i < geprueft ? 'frei' : ''}</b></li>
          ))}
        </ul>
      </div>
      <div className="st-sb-rechts">
        <div className="st-sb-karte st-sb-recht" style={{ opacity: 0.25 + 0.75 * ergebnis, transform: `translateY(${(1 - ergebnis) * 8}px)` }}>
          <span>Planungsrecht</span>
          <b>§ {SB.paragraf} BauGB</b>
          <p>{SB.grund}</p>
        </div>
        <div className="st-sb-karte" style={{ opacity: 0.25 + 0.75 * sanft(ab(q, 0.5, 0.15)) }}>
          <span>Einfügen: Geschosse im Umkreis von 150 m</span>
          <div className="st-sb-saeulen">
            {UMGEBUNG_GESCHOSSE.map((n, i) => (
              <div key={i} className={i >= 3 && i <= 7 ? 'entwurf' : ''}><i style={{ height: `${(n / gmax) * 100 * inOut(ab(q, 0.52 + i * 0.02, 0.2))}%` }} /><small>{ROEM[i]}</small></div>
            ))}
          </div>
          <p className="st-sb-klein">Markiert: der Entwurf mit IV bis VIII Geschossen.</p>
        </div>
        <div className="st-sb-zeile" style={{ opacity: 0.25 + 0.75 * sanft(ab(q, 0.62, 0.15)) }}>
          <div className="st-sb-karte">
            <span>Bodenrichtwert {SB.bodenrichtwert.jahr}</span>
            <b>{SB.bodenrichtwert.wert} €/m²</b>
            <svg viewBox="-2 -4 104 38" aria-hidden="true"><path d={linie} fill="none" stroke="#3E6B5B" strokeWidth={1.6} pathLength={1} strokeDasharray="1" strokeDashoffset={1 - zug} vectorEffect="non-scaling-stroke" /></svg>
            <small>{SB.bodenrichtwert.nutzung}, seit 2019 {reihe[0][1]} → {reihe[reihe.length - 1][1]} €</small>
          </div>
          <div className="st-sb-karte">
            <span>Zensus 2022, 1 km</span>
            <dl>
              <div><dt>Miete</dt><dd>{SB.zensus.miete.toLocaleString('de-DE')} €/m²</dd></div>
              <div><dt>Ø Alter</dt><dd>{SB.zensus.alter.toLocaleString('de-DE')}</dd></div>
              <div><dt>Haushalt</dt><dd>{SB.zensus.haushalt.toLocaleString('de-DE')} Pers.</dd></div>
              <div><dt>Leerstand</dt><dd>{(SB.zensus.leerstand * 100).toLocaleString('de-DE', { maximumFractionDigits: 1 })} %</dd></div>
            </dl>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ---------- ÖPNV und Stellplätze ---------- */

const ART: Record<Verkehrsmittel, string> = { tram: 'Straßenbahn', rail: 'Bahn', bus: 'Bus', other: 'Sonstige' };
const minVon = (z: string) => Number(z.slice(0, 2)) * 60 + Number(z.slice(3, 5));
const uhrzeit = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(Math.floor(m % 60)).padStart(2, '0')}`;
const LINIEN_SICHTBAR = 8;

function Linie({ n, art }: { n: string; art: Verkehrsmittel }) {
  return <i className={`st-oe-linie st-oe-${art}`}>{n}</i>;
}

function Oepnv({ q }: { q: number }) {
  const uhr = 420 + 60 * sanft(ab(q, 0, 0.62));
  const h0 = OE.haltestellen[0];
  const naechste = h0.ab.filter(([z]) => minVon(z) >= Math.floor(uhr)).slice(0, 5);
  const pruef = ab(q, 0.4, 0.2);
  const rechnen = ab(q, 0.55, 0.4);
  const [basis, oe, cs] = OE.schritte;
  const balken = [
    { ...basis, sicht: sanft(ab(rechnen, 0, 0.3)) },
    { ...oe, sicht: sanft(ab(rechnen, 0.3, 0.3)) },
    { ...cs, sicht: sanft(ab(rechnen, 0.6, 0.3)) },
  ];
  const ergebnis = Math.round(basis.wert + oe.delta * balken[1].sicht + cs.delta * balken[2].sicht);
  return (
    <div className="st-steckbrief st-oepnv">
      <div className="st-oe-links">
        <div className="st-oe-tafel">
          <div className="st-oe-kopf">
            <span><b>{h0.name}</b><small>{h0.m} m · {h0.linien.map((l) => l.n).join(', ')}</small></span>
            <time>{uhrzeit(uhr)}</time>
          </div>
          <ul>
            <AnimatePresence initial={false} mode="popLayout">
              {naechste.map(([z, l, ziel]) => {
                const in_ = minVon(z) - uhr;
                return (
                  <motion.li key={z + l + ziel} layout initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -10 }} transition={{ duration: 0.3 }}>
                    <Linie n={l} art="tram" /><span>{ziel}</span><b>{in_ < 1 ? 'jetzt' : `${Math.round(in_)} min`}</b>
                  </motion.li>
                );
              })}
            </AnimatePresence>
          </ul>
        </div>
        <div className="st-oe-streifen">
          {OE.haltestellen.slice(0, 3).map((h) => {
            const linien = h.linien.slice(0, LINIEN_SICHTBAR);
            return (
              <div key={h.name} className="st-oe-halt">
                <p><b>{h.name}</b><span>{h.m} m</span></p>
                <div className="st-oe-linien">{linien.map((l) => <Linie key={l.art + l.n} n={l.n} art={l.art} />)}{h.linien.length > LINIEN_SICHTBAR && <small>+{h.linien.length - LINIEN_SICHTBAR}</small>}</div>
                <svg viewBox="0 0 120 6" preserveAspectRatio="none" aria-hidden="true">
                  {h.ab.map(([z, l], i) => {
                    const m = minVon(z) - 420;
                    const art = h.linien.find((x) => x.n === l)?.art ?? 'tram';
                    return <rect key={i} className={`st-oe-${art}`} x={m + 0.15} y={0} width={0.7} height={6} opacity={m <= uhr - 420 ? 1 : 0.08} />;
                  })}
                  <rect className="st-oe-zeiger" x={Math.min(119.4, uhr - 420)} y={-1} width={0.6} height={8} />
                </svg>
                <small className="st-oe-takt">{(Object.entries(h.takt) as [Verkehrsmittel, number][]).map(([k, v]) => `${ART[k]} ${v.toLocaleString('de-DE')}`).join(' · ')} je Stunde und Richtung</small>
              </div>
            );
          })}
          <p className="st-sb-klein st-oe-achse"><span>7:00</span><span>8:00</span><span>9:00</span></p>
        </div>
      </div>
      <div className="st-sb-rechts">
        <div className="st-sb-karte">
          <span>Minderung nach § 4 {OE.satzung.titel}</span>
          <ul className="st-oe-krit">
            {OE.kriterien.map((k, i) => {
              const fertig = pruef * OE.kriterien.length > i + 0.5;
              return <li key={k.titel} className={fertig ? (k.erfuellt ? 'ok' : 'nein') : ''}><span>{k.titel}</span><b>{fertig ? (k.erfuellt ? `${k.prozent} %` : 'nein') : ''}</b></li>;
            })}
          </ul>
        </div>
        <div className="st-sb-karte st-oe-rechnung">
          <span>Stellplätze für {OE.satzung.wohnungen} Wohnungen</span>
          <b>{ergebnis}</b>
          <div className="st-oe-balken">
            {balken.map((x) => {
              const von = 'delta' in x ? x.wert - (x.delta ?? 0) : 0;
              const links = (Math.min(von, x.wert) / basis.wert) * 100;
              const breite = 'delta' in x ? (Math.abs(x.delta ?? 0) / basis.wert) * 100 : 100;
              return (
                <div key={x.id} className={`st-oe-reihe st-oe-${x.id}`} style={{ opacity: 0.2 + 0.8 * x.sicht }}>
                  <small>{x.titel}</small>
                  <div><i style={{ left: `${links}%`, width: `${breite * x.sicht}%` }} /></div>
                  <em>{'delta' in x ? `${x.delta}` : x.wert}</em>
                </div>
              );
            })}
          </div>
          <p className="st-sb-klein">Die ÖPNV-Minderung liegt im Ermessen der Bauaufsicht. Dazu {OE.satzung.fahrrad} Fahrradplätze.</p>
        </div>
      </div>
    </div>
  );
}

function Feld({ weg, auf, pos, links, unten }: { weg: StandortWeg; auf: number; pos: { left: string; top: string }; links: boolean; unten: boolean }) {
  return (
    <span className={`st-feld${links ? ' st-feld-links' : ''}${unten ? ' st-feld-unten' : ''}`}
      style={{ ...pos, opacity: klemm(auf * 1.6), ['--auf' as string]: auf, ['--farbe' as string]: GRUPPE[weg.gruppe] }}>
      <i><Symbol kat={weg.kat} /></i>
      <b>{weg.titel}</b>
      <span>{minuten(weg.min)} · {meter(weg.m)}</span>
    </span>
  );
}

/* ---------- Abschnitt ---------- */

function useAbspielen(schritt: number, an: boolean, buehne: React.RefObject<HTMLElement | null>) {
  const [q, setQ] = useState(1);
  useEffect(() => {
    const el = buehne.current;
    if (!an || !el) return;
    let raf = 0, start = 0;
    const lauf = (t: number) => {
      if (!start) start = t;
      const k = Math.min(1, (t - start) / 4200);
      setQ(k);
      if (k < 1) raf = requestAnimationFrame(lauf);
    };
    const io = new IntersectionObserver(([e]) => { if (e.isIntersecting) { io.disconnect(); start = 0; setQ(0); raf = requestAnimationFrame(lauf); } }, { threshold: 0.5 });
    io.observe(el);
    return () => { io.disconnect(); cancelAnimationFrame(raf); };
  }, [schritt, an, buehne]);
  return q;
}

export function Standort() {
  const [schritt, setSchritt] = useState(0);
  const [q, setQ] = useState(1);
  const [gepinnt, setGepinnt] = useState(false);
  const ruhig = useReducedMotion() ?? false;
  const spur = useRef<HTMLElement>(null);
  const buehne = useRef<HTMLDivElement>(null);
  const ansicht = useRef<HTMLDivElement>(null);
  const trigger = useRef<ScrollTrigger | null>(null);
  const qTelefon = useAbspielen(schritt, !gepinnt && !ruhig, ansicht);

  useIsoLayoutEffect(() => {
    const el = spur.current;
    const st = buehne.current;
    if (!el || !st || !bewegungErlaubt()) return;
    const mm = gsap.matchMedia();
    mm.add('(min-width: 1024px)', () => {
      setGepinnt(true);
      const stand = (self: ScrollTrigger) => {
        const x = self.progress * SCHRITTE.length;
        const i = Math.min(SCHRITTE.length - 1, Math.floor(x));
        setSchritt(i);
        setQ(Math.round(Math.min(1, (x - i) / 0.88) * 1000) / 1000);
      };
      trigger.current = ScrollTrigger.create({
        trigger: el, start: 'top top', end: () => `+=${window.innerHeight * SCHRITTE.length * 1.25}`, pin: st,
        // auch vor dem Anpinnen den Stand zeigen, der zur Scrollposition passt (sonst baut sich der Stapel beim Ankommen ab)
        onRefresh: stand,
        onUpdate: stand,
      });
      return () => { trigger.current?.kill(); trigger.current = null; setGepinnt(false); };
    });
    return () => mm.revert();
  }, []);

  const waehle = (i: number) => {
    const t = trigger.current;
    if (t) { scrollZu(t.start + ((t.end - t.start) * (i + 0.92)) / SCHRITTE.length); return; }
    setSchritt(i);
  };

  const s = SCHRITTE[schritt];
  const qs = ruhig ? 1 : gepinnt ? q : qTelefon;
  return (
    <section ref={spur} id="standort" className="standort" aria-labelledby="st-titel">
      <div ref={buehne} className="st-buehne-rahmen">
        <div className="site-container site-container-wide st-raster">
          <div className="st-text">
            <Titel id="st-titel" text="Der Standort, Schicht für Schicht." className="ab-h2" />
            <ol className="st-schritte" aria-label="Standortanalyse">
              {SCHRITTE.map((x, i) => (
                <li key={x.name}>
                  <button type="button" aria-current={i === schritt ? 'step' : undefined} aria-controls="st-ansicht" onClick={() => waehle(i)}>
                    <span className="fn-nr">{i + 1}</span>
                    <span>{x.name}</span>
                    {gepinnt && i === schritt && <span className="st-fortschritt" aria-hidden="true"><i style={{ transform: `scaleX(${q})` }} /></span>}
                  </button>
                  {i === schritt && <p className="st-satz">{x.satz}</p>}
                </li>
              ))}
            </ol>
            <p className="st-quelle">Daten: OpenStreetMap-Mitwirkende, Landeshauptstadt Dresden, Fahrplan gtfs.de/DELFI e.V. (CC BY 4.0). Gerechnet in PLOTRA für die Leipziger Straße 1.</p>
          </div>
          <div>
          <div ref={ansicht} className="st-ansicht" id="st-ansicht">
            <AnimatePresence mode="popLayout" initial={false}>
              <motion.div key={schritt === 0 ? 'schichten' : schritt === 4 ? 'steckbrief' : schritt === 5 ? 'oepnv' : 'karte'} className="st-ebene" initial={{ opacity: 0, scale: 0.98 }} animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 1.01 }} transition={{ duration: 0.5, ease: [0.16, 1, 0.3, 1] }}>
                {schritt === 0 ? <Schichten q={qs} /> : schritt === 4 ? <Steckbrief q={qs} /> : schritt === 5 ? <Oepnv q={qs} />
                  : <Karte b={schritt === 1 ? qs : 1} c={schritt === 2 ? qs : schritt > 2 ? 1 : 0} d={schritt === 3 ? qs : 0} />}
              </motion.div>
            </AnimatePresence>
            <p className="nur-vorlesen" aria-live="polite">{s.name}. {s.beschreibung}</p>
          </div>
          {schritt === 2 && (
            <ul className="st-liste" aria-hidden="true">
              {D.wege.map((w) => (
                <li key={w.kat} style={{ ['--farbe' as string]: GRUPPE[w.gruppe] }}><i><Symbol kat={w.kat} /></i><b>{w.titel}</b><span>{minuten(w.min)} · {meter(w.m)}</span></li>
              ))}
            </ul>
          )}
          </div>
        </div>
      </div>
    </section>
  );
}
