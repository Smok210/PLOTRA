'use client';

import { useEffect, useState } from 'react';
import { SZENEN } from '@/inhalt/beispiel';
import { APP_URL } from '@/inhalt/seiten';

/**
 * Einstieg der Startseite nach Entwurf H „Szene in vier Schritten“ (17.11.2026):
 * eine vollflächige 3D-Szene aus der App in vier deckungsgleichen Zuständen, davor Hauptzeile und Adressfeld.
 * Die Beispieladresse tippt sich als Platzhalter selbst, danach läuft die Szene durch die vier Schritte.
 * Ein Klick auf einen Schritt hält den Ablauf an. Ohne Skript und bei „weniger Bewegung“ steht Schritt 2.
 * Die Bilder liegen in public/img/start (szene-1 bis szene-4, je 3200 und 1600 px breit).
 */
const BEISPIEL = 'Leipziger Straße 1, Dresden';
const PLATZHALTER = 'Adresse oder Flurstück';
const TAKT_MS = 45;
const TIPPEN_BIS = 130; // so lange steht Schritt 1, während die Adresse getippt wird
const JE_SCHRITT = 80;
const ENDE = TIPPEN_BIS + 3 * JE_SCHRITT + 50;

const SCHRITTE = SZENEN;

export function Szene() {
  const [takt, setTakt] = useState<number | null>(null); // null: Ablauf steht (vor dem Start oder ohne Bewegung)
  const [gewaehlt, setGewaehlt] = useState<number | null>(null);
  const [imFeld, setImFeld] = useState(false);

  useEffect(() => {
    if (gewaehlt !== null) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const uhr = window.setInterval(() => setTakt((t) => (t === null || t >= ENDE ? 0 : t + 1)), TAKT_MS);
    return () => window.clearInterval(uhr);
  }, [gewaehlt]);

  const laeuft = gewaehlt === null && takt !== null;
  const aktiv = gewaehlt ?? (takt === null ? 2 : takt < TIPPEN_BIS ? 1 : Math.min(4, 2 + Math.floor((takt - TIPPEN_BIS) / JE_SCHRITT)));
  const platzhalter = imFeld ? PLATZHALTER : laeuft ? BEISPIEL.slice(0, Math.floor(takt! / 2)) : BEISPIEL;
  const schritt = SCHRITTE[aktiv - 1];
  // Wie weit die Kante vom aktiven Punkt zum nächsten schon gezogen ist (0 bis 1), nur solange die Szene von selbst läuft.
  const fortschritt = !laeuft || aktiv >= 4 ? null
    : aktiv === 1 ? takt! / TIPPEN_BIS
    : Math.min(1, (takt! - TIPPEN_BIS - (aktiv - 2) * JE_SCHRITT) / JE_SCHRITT);

  return (
    <section className="szene">
      <div className="szene__buehne">
        {SCHRITTE.map((s, i) => (
          <img
            key={s.name}
            className={`szene__bild${i < aktiv ? ' ist-da' : ''}`}
            src={`/img/start/szene-${i + 1}.jpg`}
            srcSet={`/img/start/szene-${i + 1}-1600.jpg 1600w, /img/start/szene-${i + 1}.jpg 3200w`}
            sizes="100vw"
            width={3200}
            height={1500}
            fetchPriority={i === 0 ? 'high' : undefined}
            alt={i === 0 ? '3D-Szene aus PLOTRA: das Beispielgrundstück in Dresden mit Nachbarbebauung und Bäumen, in vier Zuständen von der leeren Fläche bis zum ausgewerteten Baukörper' : ''}
            aria-hidden={i === 0 ? undefined : true}
          />
        ))}
        <div className="szene__schleier" aria-hidden="true"></div>
      </div>

      <div className="rahmen szene__inhalt">
        <div className="szene__einstieg">
          <h1 className="hauptzeile">Sehen, was ein Grundstück kann.</h1>
          {/* Die Adresse geht als ?adresse= an „Neues Projekt“ der App. Die App führt bei Bedarf über die Anmeldung dorthin und springt dann zum ersten Treffer. */}
          <form className="szene__form" action={`${APP_URL}project/new`} method="get">
            <label className="nur-vorlesen" htmlFor="adresse">Adresse oder Flurstück Ihres Grundstücks</label>
            <div className="szene__feld">
              <span className="szene__marke" aria-hidden="true">
                {/* Grenzpunkt aus dem Zeichen: ein Ring */}
                <svg viewBox="0 0 18 18" width="18" height="18"><circle cx="9" cy="9" r="6.5" fill="#FFFFFF" stroke="currentColor" strokeWidth="3.5" /></svg>
              </span>
              <input id="adresse" name="adresse" type="text" placeholder={platzhalter} autoComplete="street-address" onFocus={() => setImFeld(true)} onBlur={() => setImFeld(false)} />
            </div>
            <button className="knopf knopf--tinte knopf--gross" type="submit">Grundstück laden</button>
          </form>
        </div>

        <div className="szene__karte" key={aktiv}>
          <p className="szene__kartentitel">{schritt.name}</p>
          {schritt.bild ? <img className="szene__kartenbild" src="/img/start/grundriss.jpg" width={1040} height={790} alt="Grundriss des 1. Obergeschosses mit Wänden, Türen und Möbeln" /> : null}
          <dl>
            {schritt.zeilen.map(([name, wert]) => <div key={name}><dt>{name}</dt><dd>{wert}</dd></div>)}
          </dl>
        </div>
      </div>

      <div className="szene__schritte" role="group" aria-label="Die vier Schritte">
        {SCHRITTE.map((s, i) => (
          <button key={s.name} type="button" aria-pressed={aktiv === i + 1} onClick={() => setGewaehlt(i + 1)}>
            <span>{i + 1}</span>{s.name}
            {aktiv === i + 1 && fortschritt !== null ? <i className="szene__lauf" aria-hidden="true" style={{ transform: `scaleX(${fortschritt})` }}></i> : null}
          </button>
        ))}
      </div>
    </section>
  );
}
