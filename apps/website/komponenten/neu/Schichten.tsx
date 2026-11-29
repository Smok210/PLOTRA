'use client';

import { useSprache } from '../sprache';
import { memo, useId } from 'react';
import { STANDORT as D, STECKBRIEF as SB } from './standort-daten';
import { OEPNV as OE } from './oepnv-daten';
import { MARKE } from '../marke.gen';

/*
 * Schichten: alle Karten des Standorts als Ebenen übereinander, obenauf das Planungsrecht (Daten standort-daten.ts).
 * Seit 29.11.2026 nur noch auf der Produktseite Grundstück (vorher Standort-Kapitel der Startseite). q = 0 … 1 baut die Ebenen auf.
 */

const klemm = (v: number) => Math.min(1, Math.max(0, v));
const ab = (q: number, start: number, dauer: number) => klemm((q - start) / dauer);
const sanft = (t: number) => 1 - Math.pow(1 - t, 3);
const inOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

const EBENEN = [
  { id: 'wasser', titel: 'Gewässer', wert: 'Gewässer in 4 Minuten zu Fuß' },
  { id: 'gruen', titel: 'Grün und Bäume', wert: `Grünanteil ${D.werte.gruen} % in 500 m` },
  { id: 'netz', titel: 'Erschließung', wert: `Straßenbahn in ${OE.haltestellen[0].m} m` },
  { id: 'nutzung', titel: 'Nutzungen', wert: `Wohnen ${D.werte.wohnen} %, Gewerbe ${D.werte.gewerbe} %` },
  { id: 'recht', titel: 'Planungsrecht', wert: `§ ${SB.paragraf} BauGB, kein Bebauungsplan` },
] as const;
const EBENEN_EN: Record<string, [string, string]> = {
  wasser: ['Water', 'Water within 4 minutes on foot'],
  gruen: ['Green and trees', `Green share ${D.werte.gruen} % within 500 m`],
  netz: ['Access', `Tram ${OE.haltestellen[0].m} m away`],
  nutzung: ['Uses', `Residential ${D.werte.wohnen} %, commercial ${D.werte.gewerbe} %`],
  recht: ['Planning law', `§ ${SB.paragraf} BauGB, no development plan`],
};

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


export function Schichten({ q }: { q: number }) {
  const en = useSprache() === 'en';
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
          <b>{en ? EBENEN_EN[e.id][0] : e.titel}</b><span>{en ? EBENEN_EN[e.id][1] : e.wert}</span>
        </div>
      ))}
    </div>
  );
}

