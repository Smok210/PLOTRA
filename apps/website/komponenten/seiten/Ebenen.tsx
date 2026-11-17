'use client';

import { useState } from 'react';
import { Ausschnitt, Buehne } from '../Produkt';
import { flaecheUi } from './bilder';

/*
 * Grundstück als vollflächige Bühne (app/grundstueck.jpg, ohne Karte). Straßenlärm und Hochwasser lassen sich zuschalten;
 * die Karte erscheint dann als kleines Fenster auf der Bühne, nicht als ganze Fläche (PRODUCT.md: kein Orange/Gelb als große Fläche).
 */
const EBENEN = [
  { id: 'laerm', name: 'Straßenlärm Lden', quelle: 'bundesweit · Umweltbundesamt', bild: 'laerm', alt: 'PLOTRA: Karte Straßenlärm Lden des Umweltbundesamts über der 3D-Szene des Beispielgrundstücks in Dresden' },
  { id: 'hochwasser', name: 'Hochwassergefahrenflächen', quelle: 'bundesweit · BfG', bild: 'hochwasser', alt: 'PLOTRA: Hochwassergefahrenflächen in Blau neben dem Beispielgrundstück in Dresden' },
] as const;
/* Legende der Lärmkarte wie in der App (Lärmpegelklassen Lden); Farben aus der Aufnahme
   plotra_website/staging_aufnahmen_2026-11-17/02b-kartenebenen-strassenlaerm-lden-legende.jpg abgegriffen. */
const KLASSEN: [string, string][] = [['55–59', '#E2F3BC'], ['60–64', '#F9C579'], ['65–69', '#C04D38'], ['70–74', '#780A61'], ['> 75', '#4A094D']];

export function Ebenen() {
  const [an, setAn] = useState<string | null>(null);
  const ebene = EBENEN.find((e) => e.id === an);
  return (
    <Buehne
      bild={{ src: '/img/app/grundstueck.jpg', w: 1600, h: 850, x: 334 }}
      alt="PLOTRA: die drei Flurstücke violett umrandet in der 3D-Szene, ringsum Nachbarbebauung und Bäume"
      kopf={
        <>
          <h2 className="s-bu-titel">Karten zuschalten, wenn Sie sie brauchen.</h2>
          <p className="s-bu-satz">13 Karten haben an diesem Ort Daten. Der Straßenlärm geht später in die Grundrisse ein.</p>
        </>
      }
      panel={
        <>
          <ul className="s-fp-ebenen">
            {EBENEN.map((e) => (
              <li key={e.id}>
                <button type="button" role="switch" aria-checked={an === e.id} onClick={() => setAn(an === e.id ? null : e.id)}>
                  <span className="wb-kipp" data-an={an === e.id ? '' : undefined} aria-hidden="true"></span>
                  <span><b>{e.name}</b><small>{e.quelle}</small></span>
                </button>
              </li>
            ))}
          </ul>
          {an === 'laerm' ? (
            <div className="s-fp-legende">
              <p>Lärmpegelklasse Lden, dB(A)</p>
              <ul>{KLASSEN.map(([n, f]) => <li key={n}><span style={{ background: f }} aria-hidden="true"></span>{n}</li>)}</ul>
            </div>
          ) : null}
        </>
      }
      ueber={
        <div className="s-bu-karte" data-da={ebene ? '' : undefined} aria-live="polite">
          {EBENEN.map((e) => <Ausschnitt key={e.id} c={flaecheUi(e.bild)} alt={e.alt} an={an === e.id} />)}
          {ebene ? <p className="s-bu-karte__name">{ebene.name}</p> : null}
        </div>
      }
    />
  );
}
