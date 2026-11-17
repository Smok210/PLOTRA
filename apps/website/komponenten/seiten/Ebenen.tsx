'use client';

import { useState } from 'react';
import { Ausschnitt } from '../Produkt';
import { flaecheUi } from './bilder';

/*
 * Kartenebenen wie im Panel der App: Straßenlärm und Hochwasser lassen sich an- und ausschalten,
 * die Arbeitsfläche zeigt dazu die echte Aufnahme. Immer höchstens eine Karte an, wie in den Aufnahmen.
 */
const EBENEN = [
  { id: 'laerm', name: 'Straßenlärm Lden', quelle: 'bundesweit · Umweltbundesamt', bild: 'laerm', alt: 'PLOTRA: Karte Straßenlärm Lden des Umweltbundesamts über der 3D-Szene des Beispielgrundstücks in Dresden' },
  { id: 'hochwasser', name: 'Hochwassergefahrenflächen', quelle: 'bundesweit · BfG', bild: 'hochwasser', alt: 'PLOTRA: Hochwassergefahrenflächen in Blau neben dem Beispielgrundstück in Dresden' },
] as const;
/* Legende der Lärmkarte wie in der App (Lärmpegelklassen Lden); Farben aus der Aufnahme
   plotra_website/staging_aufnahmen_2026-11-17/02b-kartenebenen-strassenlaerm-lden-legende.jpg abgegriffen. */
const KLASSEN: [string, string][] = [['55–59', '#E2F3BC'], ['60–64', '#F9C579'], ['65–69', '#C04D38'], ['70–74', '#780A61'], ['> 75', '#4A094D']];
const OHNE = { bild: 'grundstueck', alt: 'PLOTRA: das Beispielgrundstück in der 3D-Szene mit Nachbarbebauung und Bäumen, ohne Karte' };

export function Ebenen() {
  const [an, setAn] = useState<string | null>('laerm');
  return (
    <div className="s-fe">
      <div className="s-fe-panel">
        <p className="wb-panel__titel s-fp-titel"><span>Kartenebenen</span></p>
        <p className="s-fp-klein">13 Karten mit Daten an diesem Ort</p>
        <p className="s-fp-gruppe"><span>Umwelt und Risiken</span></p>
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
      </div>
      <div className="s-fe-flaeche s-as-stapel">
        <Ausschnitt c={flaecheUi(OHNE.bild)} alt={OHNE.alt} an={an === null} />
        {EBENEN.map((e) => <Ausschnitt key={e.id} c={flaecheUi(e.bild)} alt={e.alt} an={an === e.id} />)}
      </div>
    </div>
  );
}
