import { Ausschnitt, Buehne, Feld, Pruef, Titel, Werte } from '../Produkt';
import { BLOCK_ABSTAND, PLAN_DETAIL } from './bilder';

/*
 * Wiederkehrende Stücke der App-Oberfläche für Produkt- und Lösungsseiten. Alle Werte aus dem Beispielprojekt
 * Leipziger Straße 1, Dresden (inhalt/beispiel.ts); Variante 1 ist die U-Form mit Hochpunkt, Variante 2 die
 * Zeilen aus dem Variantenlauf des Generators (komponenten/neu/varianten-daten.ts). Stellplätze: in der Tiefgarage gebaut.
 */

/** Variantenvergleich wie in der App: Variante 1 ist Referenz, Abweichungen über 5 % (Mix: 5 Prozentpunkte) hervorgehoben. */
const VERGLEICH: { name: string; v1: string; v2: string; d: string; hervor?: boolean }[] = [
  { name: 'Geschosse', v1: 'IV–VIII', v2: 'VI–VIII', d: 'höher', hervor: true },
  { name: 'GFZ', v1: '2,97', v2: '2,70', d: '−9 %', hervor: true },
  { name: 'BGF', v1: '10.581 m²', v2: '9.628 m²', d: '−9 %', hervor: true },
  { name: 'Wohnungen', v1: '100', v2: '99', d: '−1' },
  { name: 'Ø Wohnungsgröße', v1: '67 m²', v2: '61 m²', d: '−6 m²', hervor: true },
  { name: '1 Zimmer', v1: '3 · 3 %', v2: '16 · 16 %', d: '+13 Pkt.', hervor: true },
  { name: '2 Zimmer', v1: '47 · 47 %', v2: '40 · 40 %', d: '−7 Pkt.', hervor: true },
  { name: '3 Zimmer', v1: '39 · 39 %', v2: '38 · 38 %', d: '−1 Pkt.' },
  { name: '4 Zimmer', v1: '11 · 11 %', v2: '5 · 5 %', d: '−6 Pkt.', hervor: true },
  { name: 'Stellplätze', v1: '59', v2: '51', d: '−8', hervor: true },
];

export function Variantenvergleich() {
  return (
    <div className="s-vv">
      <table className="s-vv-tabelle">
        <caption className="nur-vorlesen">Variantenvergleich Leipziger Straße 1: Variante 1 U-Form als Referenz gegen Variante 2 Zeilen</caption>
        <thead>
          <tr>
            <th scope="col"><span className="nur-vorlesen">Kennwert</span></th>
            <th scope="col"><span className="s-vv-name">Variante 1</span><span className="s-vv-form">U-Form</span><span className="s-vv-ref">Referenz</span></th>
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
          <Werte zeilen={[['Tiefe', '0,4 H'], ['Mindestens', '3,0 m'], ['Landesrecht', 'SächsBO'], ['Geprüft', '18 Flächen'], ['Konfliktfläche', '0 m²']]} />
          <Pruef>Alle 18 Flächen eingehalten</Pruef>
        </>
      }
    >
      <Ausschnitt c={BLOCK_ABSTAND} alt="Ausschnitt aus PLOTRA: die U-Form mit vier bis acht Geschossen, um sie herum die gestrichelten Abstandsflächen auf dem Grundstück" />
    </Feld>
  );
}

/** Sonne und Schatten am 21. Juni, 18 Uhr: vollflächige Bühne mit dem Panel darüber. */
export function SonneSchatten({ titel, satz }: { titel: string; satz: string }) {
  return (
    <Buehne
      bild={{ src: '/img/app/sonne-buehne.jpg', w: 1600, h: 824, x: 288 }}
      alt="PLOTRA: Schattenwurf der U-Form und der Nachbarbebauung am 21. Juni um 18 Uhr"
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
          <p className="s-fp-zitat">Straßenlärm wirkt auf die Außenseite der U-Form: Schlafräume gehen zur ruhigen Seite, Wohnräume dürfen zur Straße. Die Windrichtung hält Balkone aus dem Wind.</p>
          <Pruef>Rechtsprüfung bestanden</Pruef>
        </>
      }
    >
      <Ausschnitt k="s-as--plan" c={PLAN_DETAIL} alt="Ausschnitt aus einem Grundriss in PLOTRA: Wohnküche 35,2 m², Bad 4,3 m², Schlafen 15,2 m², Diele, Treppenhaus mit Aufzug" />
    </Feld>
  );
}
