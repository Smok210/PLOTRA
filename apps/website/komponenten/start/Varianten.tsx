'use client';

import { useEffect, useRef, useState } from 'react';
import { Ic } from '../Ic';

/*
 * Variantenvergleich am Beispiel: Variante 1 Blockrand gegen Variante 2 Zeilen (Werte aus PRODUCT.md / inhalt/beispiel.ts).
 * Die beiden Lagepläne sind die Vorschaubilder aus dem Variantenvergleich der App (Rohaufnahme
 * redesign_2026-11-17/aufnahmen/roh/_bilder/vergleich-0.png, je 356 × 356 px ohne Kartenecken ausgeschnitten): gleiche Lage, gleicher Maßstab,
 * deshalb lassen sie sich mit der Trennlinie überblenden. Die Zahlen zählen nur, wenn die Variante wechselt.
 */
type Wert = { name: string; v: [number, number]; stellen: number; einheit?: string };
const WERTE: Wert[] = [
  { name: 'GFZ', v: [3.08, 2.5], stellen: 2 },
  { name: 'BGF', v: [10965, 8897], stellen: 0, einheit: 'm²' },
  { name: 'Wohnungen', v: [108, 90], stellen: 0 },
  { name: 'Geschosse', v: [5, 6], stellen: 0 },
];
const NAMEN = ['Blockrand', 'Zeilen'];
const zahl = (x: number, stellen: number) => x.toLocaleString('de-DE', { minimumFractionDigits: stellen, maximumFractionDigits: stellen });

/** Zählt vom alten zum neuen Wert, 520 ms mit starkem Auslauf; bei „weniger Bewegung“ springt er. */
function useZaehler(ziel: number) {
  const [wert, setWert] = useState(ziel);
  const von = useRef(ziel);
  useEffect(() => {
    const start = von.current;
    if (start === ziel) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      von.current = ziel;
      const uhr = requestAnimationFrame(() => setWert(ziel));
      return () => cancelAnimationFrame(uhr);
    }
    const t0 = performance.now();
    let uhr = 0;
    const schritt = (t: number) => {
      const k = Math.min(1, (t - t0) / 520);
      const x = start + (ziel - start) * (1 - Math.pow(2, -10 * k));
      von.current = k >= 1 ? ziel : x;
      setWert(k >= 1 ? ziel : x);
      if (k < 1) uhr = requestAnimationFrame(schritt);
    };
    uhr = requestAnimationFrame(schritt);
    return () => cancelAnimationFrame(uhr);
  }, [ziel]);
  return wert;
}

function Zeile({ w, aktiv }: { w: Wert; aktiv: number }) {
  const x = useZaehler(w.v[aktiv]);
  const andere = w.v[1 - aktiv];
  const diff = w.v[aktiv] - andere;
  return (
    <div className="vg-zeile">
      <dt>{w.name}</dt>
      <dd>
        <span className="vg-zahl">{zahl(x, w.stellen)}{w.einheit ? <small> {w.einheit}</small> : null}</span>
        <span className="vg-diff">{diff > 0 ? '+' : '−'}{zahl(Math.abs(diff), w.stellen)} gegenüber V{2 - aktiv}</span>
      </dd>
    </div>
  );
}

export function Varianten() {
  // lage: Anteil der Bühne in Prozent, der Variante 1 zeigt (von links). Ab 50 ist Variante 1 die gewählte.
  const [lage, setLage] = useState(62);
  const aktiv = lage >= 50 ? 0 : 1;

  return (
    <section className="st st--weiss" aria-labelledby="st-varianten">
      <div className="st-kopf">
        <h2 className="st-titel" id="st-varianten">Blockrand oder Zeilen: 108 oder 90 Wohnungen.</h2>
        <div className="st-rechts">
          <p className="st-satz">Varianten bleiben nebeneinander im Projekt. Der Vergleich legt GFZ, BGF, Wohnungen und Geschosse gegeneinander, Abweichungen sind markiert.</p>
          <a className="st-link" href="/produkt/auswerten/">Variantenvergleich ansehen <Ic n="pfeil" k="ic--klein" /></a>
        </div>
      </div>

      <div className="vg">
        <div className="vg-kopf">
          <p className="vg-kopf__titel">Variantenvergleich</p>
          <div className="vg-segment" role="radiogroup" aria-label="Gewählte Variante">
            {NAMEN.map((n, i) => (
              <button key={n} type="button" role="radio" aria-checked={aktiv === i} onClick={() => setLage(i === 0 ? 78 : 22)}>
                Variante {i + 1} <span>{n}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="vg-koerper">
          <div className="vg-buehne" style={{ ['--lage' as string]: `${lage}%` }}>
            <img className="vg-bild" src="/img/start/variante-1-lageplan.png" width={356} height={356} loading="lazy" alt="Lageplan Variante 1: geschlossener Blockrand mit Innenhof auf dem Flurstück" />
            <img className="vg-bild vg-bild--2" src="/img/start/variante-2-lageplan.png" width={356} height={356} loading="lazy" alt="Lageplan Variante 2: drei Zeilen auf demselben Flurstück" />
            <span className="vg-name vg-name--1" aria-hidden="true">V1 Blockrand</span>
            <span className="vg-name vg-name--2" aria-hidden="true">V2 Zeilen</span>
            <span className="vg-linie" aria-hidden="true"><i /></span>
            <input
              className="vg-regler"
              type="range"
              min={0}
              max={100}
              value={lage}
              onChange={(e) => setLage(Number(e.target.value))}
              aria-label="Trennlinie zwischen Variante 1 und Variante 2"
              aria-valuetext={`${lage} % Variante 1, ${100 - lage} % Variante 2`}
            />
          </div>

          <div className="vg-werte">
            <p className="vg-werte__kopf" aria-live="polite">
              <b>Variante {aktiv + 1}</b> {NAMEN[aktiv]}
            </p>
            <dl>
              {WERTE.map((w) => <Zeile key={w.name} w={w} aktiv={aktiv} />)}
            </dl>
          </div>
        </div>
      </div>
    </section>
  );
}
