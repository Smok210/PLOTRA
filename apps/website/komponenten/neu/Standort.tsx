'use client';

import { memo, useId, type ReactNode } from 'react';
import { KENNZAHLEN } from '@/inhalt/beispiel';
import { Schrittfolge, type Schritt } from './Schrittfolge';
import { STANDORT as D, STECKBRIEF as SB } from './standort-daten';
import { OEPNV as OE } from './oepnv-daten';
import { MARKE } from '../marke.gen';

/*
 * Standortanalyse in vier Bildern, alles aus der Standortanalyse der App für die Leipziger Straße 1:
 * 1 Schichten: Gewässer, Grün, Erschließung, Nutzungen und Planungsrecht legen sich übereinander (standort-daten.ts).
 * 2 Erreichbarkeit: was in 5, 10 und 15 Minuten zu Fuß erreichbar ist, entlang echter Wege.
 * 3 Steckbrief: Planebenen geprüft, § 34 BauGB, Geschosse der Umgebung, Bodenrichtwert, Zensus.
 * 4 Stellplätze: Haltestelle und Takt aus dem Fahrplan (oepnv-daten.ts), Minderung nach der Stellplatzsatzung Dresden.
 * Gesteuert über die Schrittfolge (q = 0 … 1 je Bild); reduzierte Bewegung zeigt das Endbild.
 */

const klemm = (v: number) => Math.min(1, Math.max(0, v));
/** Anteil ab start über dauer */
const ab = (q: number, start: number, dauer: number) => klemm((q - start) / dauer);
const sanft = (t: number) => 1 - Math.pow(1 - t, 3);
const inOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

/* ---------- 1 Schichten ---------- */

const EBENEN = [
  { id: 'wasser', titel: 'Gewässer', wert: 'Gewässer in 4 Minuten zu Fuß' },
  { id: 'gruen', titel: 'Grün und Bäume', wert: `Grünanteil ${D.werte.gruen} % in 500 m` },
  { id: 'netz', titel: 'Erschließung', wert: `Straßenbahn in ${OE.haltestellen[0].m} m` },
  { id: 'nutzung', titel: 'Nutzungen', wert: `Wohnen ${D.werte.wohnen} %, Gewerbe ${D.werte.gewerbe} %` },
  { id: 'recht', titel: 'Planungsrecht', wert: `§ ${SB.paragraf} BauGB, kein Bebauungsplan` },
] as const;

const NUTZFARBE: Record<string, string> = { residential: '#A7C1B3', mixed: '#8DAA9C', commercial: '#F2A47E', public: '#9DB3C0', other: '#CBD0CD' };
const ALLE_HAEUSER = Object.values(D.nutzung).join('');
const SCH_X = 640, SCH_Y0 = 598, SCH_ABSTAND = 128, SCH_K = 0.32;
const ebeneY = (k: number) => SCH_Y0 - k * SCH_ABSTAND;
const iso = (y: number) => `translate(${SCH_X} ${y}) scale(1 .5) rotate(-30) scale(${SCH_K})`;

const EbeneInhalt = memo(function EbeneInhalt({ id }: { id: (typeof EBENEN)[number]['id'] }) {
  switch (id) {
    case 'wasser': return <path d={D.wasser} fill={MARKE.frenchgray100} />;
    case 'gruen': return <>
      <path d={D.gruen} fill="#D2E2D6" />
      {D.baeume.map(([x, y], i) => <circle key={i} cx={x} cy={y} r={6} fill="#8DB59D" />)}
    </>;
    case 'netz': return <>
      <path d={D.strasseNeben} fill="none" stroke={MARKE.steel} strokeWidth={4} strokeLinecap="round" />
      <path d={D.strasseHaupt} fill="none" stroke={MARKE.graphite100} strokeWidth={10} strokeLinecap="round" />
      <path d={D.bahn} fill="none" stroke={MARKE.graphite75} strokeWidth={4} strokeDasharray="14 8" />
      {D.haltestellen.map(([x, y], i) => <circle key={i} cx={x} cy={y} r={11} fill="#fff" stroke={MARKE.graphite100} strokeWidth={5} />)}
    </>;
    case 'nutzung': return <>{Object.entries(D.nutzung).map(([n, d]) => <path key={n} d={d} fill={NUTZFARBE[n] ?? '#ddd'} />)}</>;
    case 'recht': return <path d={ALLE_HAEUSER} fill="#E6EAE8" />;
  }
});

function Schichten({ q }: { q: number }) {
  const uid = useId().replace(/:/g, '');
  const p = 0.2 + q * 0.8; // die unterste Ebene liegt schon beim Ankommen
  const takte = EBENEN.map((_, k) => ({ fall: sanft(ab(p, k * 0.17, 0.09)), auf: inOut(ab(p, k * 0.17 + 0.04, 0.15)) }));
  const sichtbar = takte.filter((t) => t.fall > 0).length;
  return (
    <div className="st-schichten">
      <svg viewBox="0 -8 1000 700" className="st-svg" aria-hidden="true">
        <defs>{EBENEN.map((e, k) => <clipPath key={e.id} id={`${uid}-${e.id}`}><circle r={530 * takte[k].auf} /></clipPath>)}</defs>
        {EBENEN.map((e, k) => {
          const t = takte[k];
          if (t.fall <= 0) return null;
          const y = ebeneY(k) - (1 - t.fall) * 60;
          return (
            <g key={e.id} opacity={t.fall}>
              <line x1={300} x2={SCH_X - 182} y1={y} y2={y} className="st-leit" style={{ strokeDashoffset: 1 - t.fall }} pathLength={1} />
              <g transform={iso(y)}>
                <circle r={540} fill={MARKE.frost10} stroke={MARKE.fog75} strokeWidth={1.2} vectorEffect="non-scaling-stroke" />
                <g clipPath={`url(#${uid}-${e.id})`}><EbeneInhalt id={e.id} /></g>
                <path d={D.grundstueck} fill={e.id === 'recht' ? MARKE.siteSelect : 'none'} stroke={MARKE.siteSelect} strokeWidth={e.id === 'recht' ? 0 : 6} opacity={t.auf} />
              </g>
            </g>
          );
        })}
        {sichtbar > 1 && <line x1={SCH_X} x2={SCH_X} y1={ebeneY(sichtbar - 1)} y2={ebeneY(0)} className="st-lot" />}
      </svg>
      {EBENEN.map((e, k) => (
        <div key={e.id} className="st-ebene-text" style={{ top: `${((ebeneY(k) + 8) / 700) * 100}%`, opacity: takte[k].fall, transform: `translateY(calc(-50% + ${(1 - takte[k].fall) * 10}px))` }}>
          <b>{e.titel}</b><span>{e.wert}</span>
        </div>
      ))}
    </div>
  );
}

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

function Erreichbarkeit({ q }: { q: number }) {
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

/* ---------- 3 Steckbrief ---------- */

// Geschosse der Nachbargebäude im Umkreis von 150 m (LoD2-Höhe / 3,2 m), aus der Umgebung der Studie
const UMGEBUNG_GESCHOSSE = [17, 4, 2, 3, 6, 11, 1, 0, 1];
const ROEM = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX'];

function Steckbrief({ q }: { q: number }) {
  const lesen = ab(q, 0, 0.42);
  const geprueft = Math.floor(lesen * SB.pruefungen.length + 0.001);
  const ergebnis = sanft(ab(q, 0.42, 0.12));
  const reihe = SB.bodenrichtwert.reihe;
  const rmin = 110, rmax = 160;
  const kurve = reihe.map(([j, v], i) => `${i ? 'L' : 'M'}${((j - 2019) / 7) * 100} ${30 - ((v - rmin) / (rmax - rmin)) * 30}`).join('');
  const zug = inOut(ab(q, 0.5, 0.25));
  const gmax = Math.max(...UMGEBUNG_GESCHOSSE);
  return (
    <div className="st-steckbrief">
      <div className="st-sb-links">
        <p className="st-sb-status"><i className={lesen >= 1 ? 'fertig' : ''} />{lesen < 1 ? `Liest Planebene ${Math.min(SB.pruefungen.length, geprueft + 1)} von ${SB.pruefungen.length} …` : `${SB.pruefungen.length} Planebenen geprüft, ${SB.treffer} Treffer`}</p>
        <ul className="st-sb-liste">
          {SB.pruefungen.map((n, i) => <li key={n} className={i < geprueft ? 'ok' : i === geprueft && lesen < 1 ? 'jetzt' : ''}><span>{n}</span><b>{i < geprueft ? 'frei' : ''}</b></li>)}
        </ul>
      </div>
      <div className="st-sb-rechts">
        <div className="st-sb-karte st-sb-recht" style={{ opacity: 0.25 + 0.75 * ergebnis }}>
          <span>Planungsrecht</span><b>§ {SB.paragraf} BauGB</b><p>{SB.grund}</p>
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
            <svg viewBox="-2 -4 104 38" aria-hidden="true"><path d={kurve} fill="none" stroke={MARKE.reachLine} strokeWidth={1.6} pathLength={1} strokeDasharray="1" strokeDashoffset={1 - zug} vectorEffect="non-scaling-stroke" /></svg>
          </div>
          <div className="st-sb-karte">
            <span>Zensus 2022, 1 km</span>
            <dl>
              <div><dt>Miete</dt><dd>{SB.zensus.miete.toLocaleString('de-DE')} €/m²</dd></div>
              <div><dt>Haushalt</dt><dd>{SB.zensus.haushalt.toLocaleString('de-DE')} Pers.</dd></div>
            </dl>
          </div>
        </div>
      </div>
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

function Stellplaetze({ q }: { q: number }) {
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

/* ---------- Abschnitt ---------- */

const SCHRITTE: Schritt[] = [
  { name: 'Schichten', satz: 'Alle Karten des Standorts als Ebenen, obenauf das Planungsrecht.',
    beschreibung: `Fünf Ebenen legen sich übereinander: Gewässer, Grünanteil ${D.werte.gruen} %, Straßen und Straßenbahn, Wohnen ${D.werte.wohnen} % und Gewerbe ${D.werte.gewerbe} %, oben das Grundstück nach § ${SB.paragraf} BauGB.` },
  { name: 'Erreichbarkeit', satz: 'Fußwege zu Haltestelle, Supermarkt, Schule und Park, gemessen auf dem Wegenetz.',
    beschreibung: `Drei Umrisse um das Grundstück: ${D.anzahl[0]} Ziele in 5 Minuten, ${D.anzahl[1]} in 10 und ${D.anzahl[2]} in 15 Minuten zu Fuß.` },
  { name: 'Steckbrief', satz: 'Neun Planebenen von Hochwasser bis Naturschutz, dazu Bodenrichtwert und Zensus.',
    beschreibung: `${SB.pruefungen.length} Planebenen geprüft, kein Treffer. Beurteilung nach § ${SB.paragraf} BauGB. Bodenrichtwert ${SB.bodenrichtwert.wert} € je m².` },
  { name: 'Stellplätze', satz: `Straßenbahn in ${H0.m} m, alle fünf Minuten: Nach Dresdner Satzung sinkt der Bedarf von ${BASIS.wert} auf ${CARSHARING.wert} Stellplätze.`,
    beschreibung: `Straßenbahn in ${H0.m} m mit ${H0.takt.tram} Abfahrten je Stunde: ${BASIS.wert} Stellplätze, mit ÖPNV-Minderung ${MINDERUNG.wert}, mit Carsharing ${CARSHARING.wert}; zu bauen ${ZU_BAUEN}, die Tiefgarage hat ${KENNZAHLEN.stellplaetze}.` },
];
const SZENEN: ((p: { q: number }) => ReactNode)[] = [Schichten, Erreichbarkeit, Steckbrief, Stellplaetze];

export function Standort() {
  return (
    <Schrittfolge id="standort" ton="hell" grund="hell" steuerung="klick" titel="Was am Grundstück gilt."
      lead={<p>Planungsrecht, Lage, Wege und Markt aus öffentlichen Daten. Was die Planung betrifft, fließt direkt ein.</p>}
      schritte={SCHRITTE} szene={(i, q) => { const S = SZENEN[i] ?? Schichten; return <S q={q} />; }}
      fuss={<p className="sf-quelle">Daten: OpenStreetMap-Mitwirkende, Landeshauptstadt Dresden, BORIS Sachsen, Zensus 2022, Fahrplan gtfs.de/DELFI e.V. (CC BY 4.0).</p>} />
  );
}
