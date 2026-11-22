'use client';

import { useEffect, useRef, useState } from 'react';

/*
 * Idealisiertes App-Fenster (Neugestaltung 17.11.2026). Die Oberfläche ist bewusst vereinfacht nachgebaut,
 * der Inhalt der Arbeitsfläche sind echte Bilder aus der App (3D-Szene, Grundriss). Alle Werte stammen aus dem
 * Beispielprojekt Leipziger Straße 1, Dresden (inhalt/beispiel.ts, Blätter der Variante 1).
 * Die Reiter schalten die Zustände; ohne Eingriff läuft das Fenster langsam durch die vier Schritte,
 * bei „weniger Bewegung“ nicht.
 */

type Zeile = { name: string; wert: string; an?: boolean };
type Schritt = { id: string; name: string; bild: string; plan?: boolean; titel: string; zeilen: Zeile[]; schalter?: string[]; aktiv?: number; mix?: boolean; pruef: string };

const SCHRITTE: Schritt[] = [
  {
    id: 'grundstueck', name: 'Grundstück', bild: '/img/start/szene-1-1600.jpg', titel: 'Flurstück 848/a +2',
    zeilen: [{ name: 'Fläche', wert: '3.566 m²' }, { name: 'Flurstücke', wert: '3' }, { name: 'Straßenlärm Lden', wert: '', an: true }, { name: 'Hochwasser', wert: '', an: false }, { name: 'Flurstücke Sachsen', wert: '', an: true }],
    pruef: '13 Karten mit Daten an diesem Ort',
  },
  {
    id: 'baukoerper', name: 'Baukörper', bild: '/img/start/szene-2-1600.jpg', titel: 'Generator',
    schalter: ['Blockrand', 'Zeilen', 'Punkthaus'], aktiv: 0,
    zeilen: [{ name: 'Ziel-GFZ', wert: '3,0' }, { name: 'Erreicht', wert: '3,08' }, { name: 'Geschosse', wert: '5' }, { name: 'BGF', wert: '10.965 m²' }],
    pruef: 'Abstandsflächen 0,4 H, mind. 3 m eingehalten',
  },
  {
    id: 'grundrisse', name: 'Grundrisse', bild: '/img/start/grundriss.jpg', plan: true, titel: 'Regelgeschoss',
    schalter: ['SächsBO', 'BayBO'], aktiv: 0, mix: true,
    zeilen: [{ name: 'Wohnungen', wert: '108' }, { name: 'Mittlere Größe', wert: '62 m²' }],
    pruef: 'Schlafräume zur ruhigen Seite',
  },
  {
    id: 'auswerten', name: 'Auswerten', bild: '/img/start/szene-4-1600.jpg', titel: 'Kennzahlen',
    zeilen: [{ name: 'GFZ', wert: '3,08' }, { name: 'GRZ', wert: '0,62' }, { name: 'BGF', wert: '10.965 m²' }, { name: 'NUF', wert: '8.471 m²' }, { name: 'Abstandsflächen', wert: '24 geprüft' }],
    pruef: 'Konfliktfläche 0 m²',
  },
];
const MIX: [string, number][] = [['1 Zi', 22], ['2 Zi', 41], ['3 Zi', 33], ['4 Zi', 4]];
const DAUER_MS = 5200;

export function Werkbank() {
  const [aktiv, setAktiv] = useState(0);
  const [laeuft, setLaeuft] = useState(false);
  const fenster = useRef<HTMLDivElement>(null);

  // Selbstlauf nur, wenn das Fenster zu sehen ist und niemand eingegriffen hat
  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const el = fenster.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => setLaeuft(e.isIntersecting), { threshold: 0.35 });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  const [angehalten, setAngehalten] = useState(false);
  useEffect(() => {
    if (!laeuft || angehalten) return;
    const uhr = window.setTimeout(() => setAktiv((a) => (a + 1) % SCHRITTE.length), DAUER_MS);
    return () => window.clearTimeout(uhr);
  }, [aktiv, laeuft, angehalten]);

  const s = SCHRITTE[aktiv];
  return (
    <div className="wb" ref={fenster} data-laeuft={laeuft && !angehalten ? '' : undefined} style={{ ['--wb-dauer' as string]: `${DAUER_MS}ms` }}>
      <div className="wb-leiste">
        <span className="wb-marke" aria-hidden="true">
          <svg viewBox="0 0 100 140" width="11" height="15"><path d="M12 12L88 12L88 74L48 74L48 128L12 128Z" fill="none" stroke="#C8AEFA" strokeWidth="18" /><circle cx="12" cy="128" r="16" fill="#fff" /></svg>
        </span>
        <span className="wb-projekt">Leipziger Straße 1, Dresden <i>·</i> Variante 1</span>
        <div className="wb-reiter" role="tablist" aria-label="Schritte in PLOTRA">
          {SCHRITTE.map((x, i) => (
            <button key={x.id} type="button" role="tab" aria-selected={i === aktiv} aria-controls="wb-flaeche" onClick={() => { setAktiv(i); setAngehalten(true); }}>
              {x.name}
              {i === aktiv ? <i className="wb-lauf" aria-hidden="true" key={aktiv}></i> : null}
            </button>
          ))}
        </div>
      </div>

      <div className="wb-koerper" id="wb-flaeche" role="tabpanel" aria-label={s.name}>
        <aside className="wb-panel" key={s.id}>
          <p className="wb-panel__titel">{s.titel}</p>
          {s.schalter ? (
            <div className="wb-segment">{s.schalter.map((n, i) => <span key={n} data-an={i === s.aktiv ? '' : undefined}>{n}</span>)}</div>
          ) : null}
          <dl className="wb-werte">
            {s.zeilen.map((z) => (
              <div key={z.name}>
                <dt>{z.name}</dt>
                <dd>{z.an === undefined ? z.wert : <span className="wb-kipp" data-an={z.an ? '' : undefined} aria-label={z.an ? 'an' : 'aus'}></span>}</dd>
              </div>
            ))}
          </dl>
          {s.mix ? (
            <div className="wb-mix" role="img" aria-label="Wohnungsmix: 22 % 1 Zimmer, 41 % 2 Zimmer, 33 % 3 Zimmer, 4 % 4 Zimmer">
              <div className="wb-mix__balken">{MIX.map(([n, p], i) => <span key={n} style={{ flexGrow: p, ['--i' as string]: i }}></span>)}</div>
              <div className="wb-mix__namen">{MIX.map(([n, p]) => <span key={n}>{n} <b>{p} %</b></span>)}</div>
            </div>
          ) : null}
          <p className="wb-pruef"><span aria-hidden="true"></span>{s.pruef}</p>
        </aside>
        <div className={s.plan ? 'wb-flaeche wb-flaeche--plan' : 'wb-flaeche'}>
          {SCHRITTE.map((x, i) => (
            <img key={x.id} src={x.bild} alt={i === aktiv ? `PLOTRA im Schritt ${x.name}: ${x.plan ? 'Grundriss des Regelgeschosses mit Wänden, Türen und Möbeln' : '3D-Szene des Beispielgrundstücks in Dresden'}` : ''} aria-hidden={i === aktiv ? undefined : true} data-da={i === aktiv ? '' : undefined} className={x.plan ? 'wb-bild wb-bild--plan' : 'wb-bild'} loading={i === 0 ? 'eager' : 'lazy'} />
          ))}
        </div>
      </div>
    </div>
  );
}
