'use client';

import { memo, useRef } from 'react';
import { KENNZAHLEN } from '@/inhalt/beispiel';
import { useEinmalAbspielen } from './abspielen';
import { STANDORT as D } from './standort-daten';
import { OEPNV as OE } from './oepnv-daten';
import { MARKE } from '../marke.gen';

/*
 * Standortanalyse in zwei Karten (ruhige Startseite, 29.11.2026), alles aus der Standortanalyse der App für die Leipziger Straße 1:
 * Stellplätze (Haltestelle und Takt aus dem Fahrplan, Minderung nach der Stellplatzsatzung Dresden) und Erreichbarkeit
 * (was in 5, 10 und 15 Minuten zu Fuß erreichbar ist). Jede Szene spielt einmal ab, sobald ihre Karte sichtbar ist.
 * Schichten und Steckbrief zeigt die Produktseite Grundstück.
 */

const klemm = (v: number) => Math.min(1, Math.max(0, v));
/** Anteil ab start über dauer */
const ab = (q: number, start: number, dauer: number) => klemm((q - start) / dauer);
const sanft = (t: number) => 1 - Math.pow(1 - t, 3);
const inOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

/** Kartengrund (Grün, Wasser, Häuser, Straßen): ändert sich beim Scrollen nicht, wird nur einmal gezeichnet */
const KartenGrund = memo(function KartenGrund({ vx, vy, w, h, k }: { vx: number; vy: number; w: number; h: number; k: number }) {
  return (
    <>
      <rect x={vx} y={vy} width={w} height={h} fill={MARKE.frost50} />
      <path d={D.k_gruen} fill="#DDE9E0" />
      <path d={D.wasser} fill={MARKE.frenchgray75} />
      <path d={D.k_haeuser} fill="#E1E6E3" />
      <path d={D.k_neben} fill="none" stroke="#fff" strokeWidth={7 * k} strokeLinecap="round" strokeLinejoin="round" />
      <path d={D.k_haupt} fill="none" stroke="#fff" strokeWidth={15 * k} strokeLinecap="round" strokeLinejoin="round" />
    </>
  );
});

/* ---------- 2 Erreichbarkeit: Umrisse für 5, 10 und 15 Minuten, die Ziele darin ---------- */

const GRUPPE: Record<string, string> = { mobility: MARKE.themeMob, supply: MARKE.themeSup, green: MARKE.themeGrn, education: MARKE.themeEdu, leisure: MARKE.themeLei };
const BLICK = { x: 170, y: -40, h: 2440 };
const SEITE = 16 / 10.5;

export function Erreichbarkeit({ q }: { q: number }) {
  const h = BLICK.h, w = h * SEITE, vx = BLICK.x - w / 2, vy = BLICK.y - h / 2;
  const pos = (x: number, y: number) => ({ left: `${((x - vx) / w) * 100}%`, top: `${((y - vy) / h) * 100}%` });
  const k = h / 1560;
  const ringe = D.iso.map((r, i) => ({ ...r, zug: inOut(ab(q, 0.06 + i * 0.22, 0.3)), punkte: ab(q, 0.24 + i * 0.22, 0.2) }));
  const zahlen = ringe.map((r, i) => Math.round(D.anzahl[i] * sanft(r.punkte)));
  return (
    <div className="st-karte">
      <svg viewBox={`${vx} ${vy} ${w} ${h}`} className="st-svg" aria-hidden="true" preserveAspectRatio="xMidYMid slice">
        <KartenGrund vx={vx} vy={vy} w={w} h={h} k={k} />
        {[...ringe].reverse().map((r) => (
          <g key={r.min}>
            <path d={r.d} fill={MARKE.reachFill} fillOpacity={0.07 * sanft(r.zug)} />
            <path d={r.d} fill="none" stroke={MARKE.reachLine} strokeWidth={5 * k} strokeLinejoin="round" pathLength={1} strokeDasharray="1" strokeDashoffset={1 - r.zug} />
          </g>
        ))}
        {D.punkte.map(([x, y, g, band], i) => {
          const t = ab(ringe[band].punkte, (i % 23) / 40, 0.4);
          return t > 0 ? <circle key={i} cx={x} cy={y} r={8 * k * sanft(t)} fill={GRUPPE[g] ?? '#777'} /> : null;
        })}
        <path d={D.grundstueck} fill={MARKE.siteSelect} stroke="#24589F" strokeWidth={2 * k} />
      </svg>
      {ringe.map((r) => r.zug > 0.85 && <span key={r.min} className="st-ring-text" style={{ ...pos(r.oben[0], r.oben[1]), opacity: ab(r.zug, 0.85, 0.15) }}>{r.min} min</span>)}
      <div className="st-zahlen">
        <p>Ziele zu Fuß erreichbar</p>
        <dl>{D.iso.map((r, i) => <div key={r.min}><dt>in {r.min} min</dt><dd>{zahlen[i]}</dd></div>)}</dl>
      </div>
      <ul className="st-legende">
        {[['mobility', 'Mobilität'], ['supply', 'Versorgung'], ['green', 'Grün'], ['education', 'Bildung'], ['leisure', 'Freizeit']].map(([g, n]) => <li key={g}><i style={{ background: GRUPPE[g] }} />{n}</li>)}
      </ul>
    </div>
  );
}

/* ---------- 4 Stellplätze: Haltestelle, Takt, Rechnung nach der Satzung ---------- */

const H0 = OE.haltestellen[0];
const [BASIS, MINDERUNG, CARSHARING] = OE.schritte;
const CS_PLAETZE = 2;
const ZU_BAUEN = CARSHARING.wert + CS_PLAETZE;
const NAECHSTE = D.haltestellen.reduce((a, h) => (Math.hypot(h[0], h[1]) < Math.hypot(a[0], a[1]) ? h : a));
const ZEILEN = [
  { titel: `${OE.satzung.wohnungen} Wohnungen × ${String(OE.satzung.jeWohnung).replace('.', ',')}`, zusatz: OE.satzung.titel, wert: `${BASIS.wert}` },
  { titel: `ÖPNV-Minderung ${MINDERUNG.prozent} %`, zusatz: `Straßenbahn im 5-Minuten-Takt, ${H0.m} m`, wert: `−${Math.abs(MINDERUNG.delta)}` },
  { titel: `${CS_PLAETZE} Carsharing-Plätze ersetzen je 5`, zusatz: 'Minderung nach der Satzung', wert: `−${Math.abs(CARSHARING.delta)}` },
  { titel: 'Zu bauen', zusatz: `${CARSHARING.wert} Stellplätze und ${CS_PLAETZE} Carsharing-Plätze`, wert: `${ZU_BAUEN}`, summe: true },
];

export function Stellplaetze({ q }: { q: number }) {
  const halt = sanft(ab(q, 0.12, 0.15));
  const ring = (r: number, t: number) => sanft(t) > 0 && (
    <g key={r}>
      <circle r={r} className="sp-ring" pathLength={1} strokeDasharray="1" strokeDashoffset={1 - sanft(t)} />
      <text x={r * 0.71 + 8} y={-r * 0.71 - 8} className="sp-ring-text" style={{ opacity: ab(t, 0.7, 0.3) }}>{r} m</text>
    </g>
  );
  return (
    <div className="sp-szene">
      <div className="sp-karte">
        <svg viewBox="-460 -360 920 720" aria-hidden="true" preserveAspectRatio="xMidYMid slice">
          <KartenGrund vx={-460} vy={-360} w={920} h={720} k={0.8} />
          <path d={D.k_bahn} fill="none" stroke={MARKE.graphite100} strokeWidth={3} strokeDasharray="10 5" opacity={0.3 + 0.5 * halt} />
          {ring(300, ab(q, 0, 0.14))}
          {D.haltestellen.filter((h) => h[2] === 'tram').map((h, i) => <circle key={i} cx={h[0]} cy={h[1]} r={h === NAECHSTE ? 8 + 5 * halt : 6} className={h === NAECHSTE ? 'sp-halt sp-halt--nah' : 'sp-halt'} />)}
          <line x1={0} y1={0} x2={NAECHSTE[0]} y2={NAECHSTE[1]} className="sp-fussweg" pathLength={1} strokeDasharray="1" strokeDashoffset={1 - halt} />
          <path d={D.grundstueck} fill={MARKE.siteSelect} stroke="#24589F" strokeWidth={2} />
        </svg>
        <div className="sp-tafel" style={{ opacity: halt }}>
          <p className="sp-tafel-kopf"><b>{H0.name}</b><span>{H0.m} m</span></p>
          <p className="sp-linien">{H0.linien.map((l) => <i key={l.n}>{l.n}</i>)}</p>
          <p className="sp-takt"><b>{H0.takt.tram}</b> Abfahrten je Stunde und Richtung</p>
        </div>
      </div>
      <ol className="sp-rechnung">
        {ZEILEN.map((z, i) => {
          const t = sanft(ab(q, 0.32 + i * 0.13, 0.12));
          return <li key={z.titel} className={z.summe ? 'ist-summe' : ''} style={{ opacity: 0.15 + 0.85 * t }}><span><b>{z.titel}</b><small>{z.zusatz}</small></span><em>{z.wert}</em></li>;
        })}
        <li className="sp-tg" style={{ opacity: sanft(ab(q, 0.86, 0.1)) }}><span><b>Tiefgarage Variante 1</b><small>Reserve {Number(KENNZAHLEN.stellplaetze) - ZU_BAUEN}</small></span><em>{KENNZAHLEN.stellplaetze}</em></li>
      </ol>
    </div>
  );
}

/* ---------- Abschnitt: zwei Karten nach dem Vorbild Snaptrude, beide sofort ganz zu sehen ---------- */

const KARTEN = [
  { titel: 'Weniger Stellplätze durch die Lage', Szene: Stellplaetze,
    satz: `Straßenbahn in ${H0.m} m, alle fünf Minuten: Nach Dresdner Satzung sinkt der Bedarf von ${BASIS.wert} auf ${CARSHARING.wert} Stellplätze.`,
    beschreibung: `Straßenbahn in ${H0.m} m mit ${H0.takt.tram} Abfahrten je Stunde: ${BASIS.wert} Stellplätze, mit ÖPNV-Minderung ${MINDERUNG.wert}, mit Carsharing ${CARSHARING.wert}; zu bauen ${ZU_BAUEN}, die Tiefgarage hat ${KENNZAHLEN.stellplaetze}.` },
  { titel: 'Was zu Fuß erreichbar ist', Szene: Erreichbarkeit,
    satz: 'Fußwege zu Haltestelle, Supermarkt, Schule und Park, gemessen auf dem Wegenetz.',
    beschreibung: `Drei Umrisse um das Grundstück: ${D.anzahl[0]} Ziele in 5 Minuten, ${D.anzahl[1]} in 10 und ${D.anzahl[2]} in 15 Minuten zu Fuß.` },
];

function StandortKarte({ i, titel, satz, beschreibung, Szene }: (typeof KARTEN)[number] & { i: number }) {
  const bild = useRef<HTMLDivElement>(null);
  const { q } = useEinmalAbspielen(bild, i * 300, 3200);
  return (
    <li className="st2-karte">
      <div ref={bild} className="st2-bild" aria-hidden="true">
        <div className="nh-szene"><Szene q={q} /></div>
      </div>
      <div className="ub-text">
        <h3 className="ub-name">{titel}</h3>
        <p className="ub-satz">{satz}</p>
        <p className="nur-vorlesen">{beschreibung}</p>
      </div>
    </li>
  );
}

export function Standort() {
  return (
    <section id="standort" className="standort-zwei" data-ton="hell" aria-labelledby="standort-titel">
      <div className="site-container site-container-wide">
        <div className="ub-kopf">
          <h2 id="standort-titel" className="ub-titel">Der Standort rechnet mit. <span>Aus öffentlichen Daten.</span></h2>
          <p className="ub-lead">Planungsrecht, Wege und Fahrplan fließen direkt in Baukörper und Kennzahlen ein.</p>
        </div>
        <ol className="st2-karten">
          {KARTEN.map((k, i) => <StandortKarte key={k.titel} i={i} {...k} />)}
        </ol>
        <p className="st2-quelle">Daten: OpenStreetMap-Mitwirkende, Landeshauptstadt Dresden, BORIS Sachsen, Zensus 2022, Fahrplan gtfs.de/DELFI e.V. (CC BY 4.0).</p>
      </div>
    </section>
  );
}
