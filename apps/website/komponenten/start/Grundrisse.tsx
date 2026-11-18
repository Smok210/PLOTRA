'use client';

import { WOHNUNGSMIX } from '@/inhalt/beispiel';
import { Ic } from '../Ic';
import { useImBlick } from './imBlick';

/*
 * Kernbeweis 1: ein echter Ausschnitt aus dem Grundriss der Variante 1 (public/img/app/grundriss-detail.jpg,
 * App-Aufnahme 17.11.2026). Die Auswahlrahmen liegen in Prozent des Bildes über genau den Räumen, deren Werte
 * im Bild stehen; das Gebäude ist um rund 4° gedreht, die Rahmen auch. Der Wohnungsmix ist der von Blatt 02.
 */
type Wahl = { name: string; wert: string; x: number; y: number; b: number; h: number; haupt?: boolean };
const WAHL: Wahl[] = [
  { name: 'Wohnküche', wert: '35,2 m²', x: 33.4, y: 4.4, b: 23.4, h: 24.2, haupt: true },
  { name: 'Bad', wert: '4,3 m²', x: 56.9, y: 2.4, b: 6.0, h: 11.4 },
  { name: 'Schlafen', wert: '15,2 m²', x: 63.9, y: 1.2, b: 14.0, h: 16.4 },
];
const SUMME = WOHNUNGSMIX.reduce((s, [, n]) => s + n, 0);

export function Grundrisse() {
  const ref = useImBlick<HTMLDivElement>(0.35);
  return (
    <section className="st st--weiss" aria-labelledby="st-grundrisse">
      <div className="st-kopf">
        <h2 className="st-titel" id="st-grundrisse">Grundrisse bis zum Möbel.</h2>
        <div className="st-rechts">
          <p className="st-satz">Im Beispiel 108 Wohnungen mit Wänden, Türen, Fenstern und Möbeln. Für jeden Hausabschnitt legt PLOTRA Typengrundrisse an; schieben Sie eine Wand, rechnen Flächen und Wohnungsmix sofort nach.</p>
          <a className="st-link" href="/produkt/grundrisse/">Grundrisse ansehen <Ic n="pfeil" k="ic--klein" /></a>
        </div>
      </div>

      <div className="gr" ref={ref}>
        <figure className="gr-plan">
          <div className="gr-plan__leiste" aria-hidden="true">
            <span>Regelgeschoss</span>
            <span className="gr-plan__ort">Leipziger Straße 1, Dresden · Variante 1</span>
          </div>
          <div className="gr-plan__flaeche">
            <div className="gr-plan__fenster">
              <div className="gr-plan__bild">
                <img src="/img/app/grundriss-detail.jpg" width={920} height={740} loading="lazy" alt="Ausschnitt aus dem Grundriss der Variante 1: Wohnküche 35,2 m², Bad 4,3 m², Schlafen 15,2 m², Dielen, Abstellräume, Treppenhaus, alle Räume möbliert" />
                {WAHL.map((w, i) => (
                  <span
                    key={w.name}
                    className={w.haupt ? 'gr-wahl gr-wahl--haupt' : 'gr-wahl'}
                    style={{ left: `${w.x}%`, top: `${w.y}%`, width: `${w.b}%`, height: `${w.h}%`, ['--i' as string]: i }}
                    aria-hidden="true"
                  >
                    <i className="gr-griff" /><i className="gr-griff" /><i className="gr-griff" /><i className="gr-griff" />
                    <b className="gr-marke">{w.name} <em>{w.wert}</em></b>
                  </span>
                ))}
              </div>
            </div>
          </div>
        </figure>

        <aside className="gr-mix" aria-label="Wohnungsmix der Variante 1">
          <div className="gr-mix__kopf">
            <span>Wohnungsmix</span>
            <span className="gr-mix__summe">{SUMME} WE</span>
          </div>
          <div className="gr-mix__balken" aria-hidden="true">
            {WOHNUNGSMIX.map(([name, , anteil, farbe], i) => (
              <span key={name} style={{ flexGrow: anteil, background: farbe, ['--i' as string]: i }} />
            ))}
          </div>
          <table className="gr-mix__tabelle">
            <thead>
              <tr><th scope="col">Typ</th><th scope="col">Anzahl</th><th scope="col">Anteil</th></tr>
            </thead>
            <tbody>
              {WOHNUNGSMIX.map(([name, anzahl, anteil, farbe]) => (
                <tr key={name}>
                  <th scope="row"><i style={{ background: farbe }} aria-hidden="true" />{name}</th>
                  <td>{anzahl}</td>
                  <td>{anteil} %</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="gr-mix__fuss">Ø Wohnungsgröße <b>62 m²</b></p>
        </aside>
      </div>
    </section>
  );
}
