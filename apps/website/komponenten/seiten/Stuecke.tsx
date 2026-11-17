import { Ausschnitt, Buehne, Feld, Pruef, Titel, Werte } from '../Produkt';
import { BLOCK_ABSTAND, PLAN_DETAIL } from './bilder';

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
          <Titel>Abstandsflächen</Titel>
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

/** Sonne und Schatten am 21. Juni, 18 Uhr: vollflächige Bühne mit dem Panel darüber. */
export function SonneSchatten({ titel, satz }: { titel: string; satz: string }) {
  return (
    <Buehne
      bild={{ src: '/img/app/sonne.jpg', w: 1600, h: 850, x: 334 }}
      alt="PLOTRA: Schattenwurf des Blockrands und der Nachbarbebauung am 21. Juni um 18 Uhr"
      kopf={<><h2 className="s-bu-titel">{titel}</h2><p className="s-bu-satz">{satz}</p></>}
      panel={<Werte zeilen={[['Ansicht', 'Schatten'], ['Datum', '21. Juni'], ['Uhrzeit', '18:00'], ['Weitere Ansicht', 'Direkte Sonnenstunden']]} />}
    />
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
