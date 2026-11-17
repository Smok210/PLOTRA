import { WOHNUNGSMIX } from '@/inhalt/beispiel';
import { Ausschnitt, Feld, Kipp, Pruef, Segment, Titel, Werte } from '../Produkt';
import { BLOCK_ABSTAND, PLAN_DETAIL, SONNE } from './bilder';

/*
 * Wiederkehrende Stücke der App-Oberfläche für Produkt- und Lösungsseiten. Alle Werte aus dem Beispielprojekt
 * Leipziger Straße 1, Dresden (inhalt/beispiel.ts, PRODUCT.md); Werte der Variante 2 im Vergleich aus der
 * App-Aufnahme public/img/app/vergleich.jpg.
 */

/** Variantenvergleich wie in der App: Variante 1 ist Referenz, Abweichungen über 5 % (Mix: 5 Prozentpunkte) hervorgehoben. */
const VERGLEICH: { name: string; v1: string; v2: string; d: string; hervor?: boolean }[] = [
  { name: 'Geschosse', v1: '5', v2: '6', d: '+1', hervor: true },
  { name: 'GFZ', v1: '3,08', v2: '2,50', d: '−19 %', hervor: true },
  { name: 'BGF', v1: '10.965 m²', v2: '8.897 m²', d: '−19 %', hervor: true },
  { name: 'Wohnungen', v1: '108', v2: '90', d: '−18', hervor: true },
  { name: 'Ø Wohnungsgröße', v1: '62 m²', v2: '61 m²', d: '−1 m²' },
  { name: '1 Zimmer', v1: '24 · 22 %', v2: '15 · 17 %', d: '−6 Pkt.', hervor: true },
  { name: '2 Zimmer', v1: '44 · 41 %', v2: '35 · 39 %', d: '−2 Pkt.' },
  { name: '3 Zimmer', v1: '36 · 33 %', v2: '35 · 39 %', d: '+6 Pkt.', hervor: true },
  { name: '4 Zimmer', v1: '4 · 4 %', v2: '5 · 6 %', d: '+2 Pkt.' },
  { name: 'Stellplätze', v1: '30', v2: '27', d: '−3', hervor: true },
];

export function Variantenvergleich() {
  return (
    <div className="s-vv">
      <table className="s-vv-tabelle">
        <caption className="nur-vorlesen">Variantenvergleich Leipziger Straße 1: Variante 1 Blockrand als Referenz gegen Variante 2 Zeilen</caption>
        <thead>
          <tr>
            <th scope="col"><span className="nur-vorlesen">Kennwert</span></th>
            <th scope="col"><span className="s-vv-name">Variante 1</span><span className="s-vv-form">Blockrand</span><span className="s-vv-ref">Referenz</span></th>
            <th scope="col"><span className="s-vv-name">Variante 2</span><span className="s-vv-form">Zeilen</span></th>
          </tr>
        </thead>
        <tbody>
          {VERGLEICH.map((z) => (
            <tr key={z.name}>
              <th scope="row">{z.name}</th>
              <td>{z.v1}</td>
              <td data-hervor={z.hervor ? '' : undefined}>{z.v2}<small>{z.d}</small></td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="s-vv-fuss">Abweichungen von mehr als 5 % gegenüber der Referenz sind hervorgehoben, beim Wohnungsmix ab 5 Prozentpunkten.</p>
    </div>
  );
}

/** Abstandsflächen: Ausschnitt der Szene mit den Flächen, daneben das Prüfergebnis. */
export function Abstandsflaechen() {
  return (
    <Feld
      panel={
        <>
          <Titel rechts={<Kipp an />}>Abstandsflächen</Titel>
          <Werte zeilen={[['Tiefe', '0,4 H'], ['Mindestens', '3,0 m'], ['Landesrecht', 'SächsBO'], ['Geprüft', '24 Flächen'], ['Konfliktfläche', '0 m²']]} />
          <Pruef>Alle 24 Flächen in Ordnung</Pruef>
          <p className="s-fp-klein">Ohne Landesprofil rechnet PLOTRA nach der Musterbauordnung.</p>
        </>
      }
    >
      <Ausschnitt c={BLOCK_ABSTAND} alt="Ausschnitt aus PLOTRA: der Blockrand mit fünf Geschossen, um ihn herum die violett umrandeten Abstandsflächen auf dem Grundstück" />
    </Feld>
  );
}

/** Sonne und Schatten am 21. Juni, 18 Uhr. */
export function SonneSchatten() {
  return (
    <Feld
      panel={
        <>
          <Titel>Sonne und Schatten</Titel>
          <Segment namen={['Schatten', 'Sonnenstunden']} an={0} />
          <div className="s-fp-regler" aria-hidden="true"><span>21. Juni</span><i style={{ ['--w' as string]: '47%' }}></i></div>
          <Segment namen={['Frühling', 'Sommer', 'Herbst', 'Winter']} an={1} />
          <div className="s-fp-regler" aria-hidden="true"><span>18:00</span><i style={{ ['--w' as string]: '74%' }}></i></div>
          <Segment namen={['09:00', '12:00', '15:00', '18:00']} an={3} />
        </>
      }
    >
      <Ausschnitt c={SONNE} alt="PLOTRA: Schattenwurf des Blockrands und der Nachbarbebauung am 21. Juni um 18 Uhr" />
    </Feld>
  );
}

/** Lärmregel der Grundrisse mit Planausschnitt: Schlafräume zur ruhigen Seite. */
export function Laermregel() {
  return (
    <Feld
      breit
      panel={
        <>
          <Titel>Detaillierte Grundrisse</Titel>
          <div className="s-fp-erkannt">
            <p>Erkannt</p>
            <Werte zeilen={[['Landesrecht', 'SächsBO, aus dem Standort'], ['Straßenlärm', 'aus der Lärmkarte'], ['Hauptwindrichtung', 'aus der DWD-Windrose']]} />
          </div>
          <p className="s-fp-zitat">Straßenlärm wirkt auf die Straßenseite im geschlossenen Blockrand: Schlafräume gehen zur ruhigen Seite, Wohnräume dürfen zur Straße. Die Windrichtung hält Balkone aus dem Wind.</p>
          <Pruef>Rechtsprüfung bestanden</Pruef>
        </>
      }
    >
      <Ausschnitt k="s-as--plan" c={PLAN_DETAIL} alt="Ausschnitt aus einem Grundriss in PLOTRA: Wohnküche 35,2 m², Bad 4,3 m², Schlafen 15,2 m², Diele, Treppenhaus mit Aufzug" />
    </Feld>
  );
}

/** Wohnungsmix der Variante 1 als breiter Balken mit Tabelle. */
export function Wohnungsmix() {
  return (
    <div className="s-mx">
      <div className="s-mx-balken" role="img" aria-label="Wohnungsmix der Variante 1: 22 % 1 Zimmer, 41 % 2 Zimmer, 33 % 3 Zimmer, 4 % 4 Zimmer">
        {WOHNUNGSMIX.map(([name, , anteil, farbe], i) => <span key={name} style={{ flexGrow: anteil, background: farbe, ['--i' as string]: i }}></span>)}
      </div>
      <dl className="s-mx-liste">
        {WOHNUNGSMIX.map(([name, anzahl, anteil, farbe]) => (
          <div key={name}>
            <dt><span style={{ background: farbe }} aria-hidden="true"></span>{name}</dt>
            <dd><b>{anzahl}</b> Wohnungen<small>{anteil} %</small></dd>
          </div>
        ))}
        <div className="s-mx-summe"><dt>Summe</dt><dd><b>108</b> Wohnungen<small>Ø 62 m²</small></dd></div>
      </dl>
    </div>
  );
}
