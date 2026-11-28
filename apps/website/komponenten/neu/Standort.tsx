'use client';

import { useRef, useState } from 'react';
import { KENNZAHLEN } from '@/inhalt/beispiel';
import { Einblenden, Titel, bewegungErlaubt, ScrollTrigger, useIsoLayoutEffect } from './Bewegung';
import { STANDORT as D } from './standort-daten';
import { OEPNV as OE } from './oepnv-daten';

/*
 * Standortanalyse, auf das reduziert, was die Studie damit rechnet: die Stellplätze. Karte aus dem Standort-Plan der App
 * (standort-daten.ts), Haltestelle und Takt aus dem Fahrplan (oepnv-daten.ts, gtfs.de / DELFI e.V., CC BY 4.0),
 * Rechnung nach der Stellplatzsatzung Dresden wie in der App: 80 − 24 − 10 = 46, dazu die zwei Carsharing-Plätze = 48.
 * Beim Hereinscrollen zeichnen sich die Kreise um das Grundstück, die Haltestelle springt auf, dann läuft die Rechnung.
 * Reduzierte Bewegung: Endbild.
 */

const klemm = (v: number) => Math.min(1, Math.max(0, v));
const ab = (q: number, a: number, b: number) => klemm((q - a) / (b - a));
const sanft = (t: number) => 1 - Math.pow(1 - t, 3);

const H0 = OE.haltestellen[0];
const [BASIS, MINDERUNG, CARSHARING] = OE.schritte;
const CS_PLAETZE = 2;
const ZU_BAUEN = CARSHARING.wert + CS_PLAETZE;
const VB = { x: -620, y: -430, w: 1240, h: 860 };
const NAECHSTE = D.haltestellen.reduce((a, h) => (Math.hypot(h[0], h[1]) < Math.hypot(a[0], a[1]) ? h : a));

const ZEILEN = [
  { titel: `${OE.satzung.wohnungen} Wohnungen × ${String(OE.satzung.jeWohnung).replace('.', ',')}`, zusatz: OE.satzung.titel, wert: `${BASIS.wert}` },
  { titel: `ÖPNV-Minderung ${MINDERUNG.prozent} %`, zusatz: `Straßenbahn im 5-Minuten-Takt, ${H0.m} m Fußweg`, wert: `−${Math.abs(MINDERUNG.delta)}` },
  { titel: `${CS_PLAETZE} Carsharing-Plätze ersetzen je 5`, zusatz: 'Minderung nach der Satzung', wert: `−${Math.abs(CARSHARING.delta)}` },
  { titel: 'Zu bauen', zusatz: `${CARSHARING.wert} Stellplätze und ${CS_PLAETZE} Carsharing-Plätze`, wert: `${ZU_BAUEN}`, summe: true },
];

export function Standort() {
  const ref = useRef<HTMLElement>(null);
  const [q, setQ] = useState(1);
  useIsoLayoutEffect(() => {
    const el = ref.current;
    if (!el || !bewegungErlaubt()) return;
    const st = ScrollTrigger.create({ trigger: el, start: 'top 75%', end: 'bottom 85%', onUpdate: (s) => setQ(Math.round(s.progress * 500) / 500), onRefresh: (s) => setQ(s.progress) });
    return () => st.kill();
  }, []);

  const ring = (r: number, t: number) => {
    const k = sanft(t);
    return k > 0 && (
      <g key={r}>
        <circle cx={0} cy={0} r={r} className="sp-ring" pathLength={1} strokeDasharray="1" strokeDashoffset={1 - k} />
        <text x={r * 0.71 + 8} y={-r * 0.71 - 8} className="sp-ring-text" style={{ opacity: ab(t, 0.7, 1) }}>{r} m</text>
      </g>
    );
  };
  const halt = sanft(ab(q, 0.28, 0.4));
  return (
    <section ref={ref} id="standort" className="stellplaetze korn" data-ton="dunkel" aria-labelledby="sp-titel">
      <div className="site-container site-container-wide sp-raster">
        <div className="sp-text">
          <Titel id="sp-titel" text="Der Standort rechnet mit." className="ab-h2" />
          <Einblenden><p className="sp-lead">PLOTRA liest Haltestellen und Fahrplan am Grundstück und mindert den Stellplatzbedarf nach der Satzung der Gemeinde. Im Beispiel sind es {BASIS.wert - CARSHARING.wert} Stellplätze weniger.</p></Einblenden>
          <ol className="sp-rechnung" aria-label="Stellplatzbedarf nach Stellplatzsatzung Dresden">
            {ZEILEN.map((z, i) => {
              const t = sanft(ab(q, 0.4 + i * 0.1, 0.5 + i * 0.1));
              return (
                <li key={z.titel} className={z.summe ? 'ist-summe' : ''} style={{ opacity: 0.2 + 0.8 * t }}>
                  <span><b>{z.titel}</b><small>{z.zusatz}</small></span><em>{z.wert}</em>
                </li>
              );
            })}
          </ol>
          <p className="sp-fuss">
            Die Tiefgarage der Variante 1 hat <b>{KENNZAHLEN.stellplaetze} Stellplätze</b>. Die ÖPNV-Minderung liegt im Ermessen der Bauaufsicht.
          </p>
        </div>
        <figure className="sp-karte">
          <svg viewBox={`${VB.x} ${VB.y} ${VB.w} ${VB.h}`} aria-hidden="true" preserveAspectRatio="xMidYMid slice">
            <rect x={VB.x} y={VB.y} width={VB.w} height={VB.h} fill="#EEF2F0" />
            <path d={D.k_gruen} fill="#DDE9E0" />
            <path d={D.wasser} fill="#C7DADE" />
            <path d={D.k_haeuser} fill="#E1E6E3" />
            <path d={D.k_neben} fill="none" stroke="#fff" strokeWidth={6} strokeLinecap="round" strokeLinejoin="round" />
            <path d={D.k_haupt} fill="none" stroke="#fff" strokeWidth={12} strokeLinecap="round" strokeLinejoin="round" />
            <path d={D.k_bahn} fill="none" stroke="#2A3134" strokeWidth={3} strokeDasharray="10 5" opacity={0.25 + 0.5 * halt} />
            {ring(300, ab(q, 0.04, 0.22))}
            {ring(500, ab(q, 0.1, 0.3))}
            {D.haltestellen.filter((h) => h[2] === 'tram').map((h, i) => (
              <circle key={i} cx={h[0]} cy={h[1]} r={h === NAECHSTE ? 8 + 5 * halt : 6} className={h === NAECHSTE ? 'sp-halt sp-halt--nah' : 'sp-halt'} />
            ))}
            <line x1={0} y1={0} x2={NAECHSTE[0]} y2={NAECHSTE[1]} className="sp-fussweg" pathLength={1} strokeDasharray="1" strokeDashoffset={1 - halt} />
            <path d={D.grundstueck} fill="#FF7A45" stroke="#C4502A" strokeWidth={2} />
          </svg>
          <div className="sp-tafel" style={{ opacity: halt, transform: `translateY(${(1 - halt) * 10}px)` }}>
            <p className="sp-tafel-kopf"><b>{H0.name}</b><span>{H0.m} m</span></p>
            <p className="sp-linien">{H0.linien.map((l) => <i key={l.n}>{l.n}</i>)}<span>Straßenbahn</span></p>
            <p className="sp-takt"><b>{H0.takt.tram}</b> Abfahrten je Stunde und Richtung</p>
          </div>
          <figcaption>Karte: OpenStreetMap-Mitwirkende · Fahrplan: {OE.quelle}</figcaption>
        </figure>
      </div>
    </section>
  );
}
