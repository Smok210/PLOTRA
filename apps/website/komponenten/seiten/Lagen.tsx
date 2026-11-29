'use client';

import { useState } from 'react';
import type { Bildquelle, Lage } from '@/inhalt/loesungen';
import { Ausschnitt, Werte } from '../Produkt';
import { BLATT_GRUNDRISS, type Crop, flaeche, flaecheUi } from './bilder';
import { MARKE } from '../marke.gen';

/* Darstellungen aus der App (public/img/app-neu/darstellung-*.jpg, 1600 × 824), auf das Seitenverhältnis der Arbeitsfläche beschnitten */
const szene = (n: string): Crop => ({ src: `/img/app-neu/darstellung-${n}.jpg`, w: 1600, h: 824, x: 144, y: 0, cw: 1312, ch: 824 });

function quelle(b: Bildquelle): Crop {
  if (b.art === 'flaeche') return flaeche(b.name);
  if (b.art === 'flaecheUi') return flaecheUi(b.name);
  if (b.art === 'szene') return szene(b.name);
  return BLATT_GRUNDRISS;
}

/**
 * Drei Situationen einer Zielgruppe als Reiter über einem App-Fenster. Ein Reiter wechselt Bild, Text und Werte;
 * ohne JavaScript ist die erste Situation zu sehen.
 */
export function Lagen({ lagen, name }: { lagen: Lage[]; name: string }) {
  const [aktiv, setAktiv] = useState(0);
  const l = lagen[aktiv];
  return (
    <div className="wb s-fw s-lg">
      <div className="wb-leiste">
        <span className="wb-marke" aria-hidden="true">
          <svg viewBox="0 0 100 140" width="11" height="15"><path d="M12 12L88 12L88 74L48 74L48 128L12 128Z" fill="none" stroke={MARKE.fog100} strokeWidth="18" /><circle cx="12" cy="128" r="16" fill="#fff" /></svg>
        </span>
        <span className="wb-projekt">Leipziger Straße 1, Dresden</span>
        <div className="wb-reiter s-fw-reiter" role="tablist" aria-label={`Situationen ${name}`}>
          {lagen.map((x, i) => (
            <button key={x.titel} type="button" role="tab" id={`lage-${i}`} aria-selected={i === aktiv} aria-controls="lage-feld" onClick={() => setAktiv(i)}>{x.titel}</button>
          ))}
        </div>
      </div>
      <div id="lage-feld" role="tabpanel" aria-labelledby={`lage-${aktiv}`}>
        <div className="s-fw-koerper">
          <div className="wb-panel s-fw-panel" key={aktiv}>
            <p className="wb-panel__titel s-fp-titel"><span>{l.titel}</span></p>
            <p className="s-lg-text">{l.text}</p>
            <Werte zeilen={l.werte} />
          </div>
          <div className="s-fw-flaeche s-as-stapel">
            {lagen.map((x, i) => <Ausschnitt key={x.titel} c={quelle(x.bild)} alt={x.alt} an={i === aktiv} eager={i === 0} />)}
          </div>
        </div>
      </div>
    </div>
  );
}
