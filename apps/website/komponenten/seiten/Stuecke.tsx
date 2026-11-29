import { Ausschnitt, Buehne, Feld, Pruef, Titel, Werte } from '../Produkt';
import { BLOCK_ABSTAND, PLAN_DETAIL } from './bilder';
import { Lageplan } from '../neu/ExposeBlaetter';
import { SzenenBild } from './SzenenBild';
import { w, type Sprache } from '@/inhalt/sprache';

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
  { name: '1 Zimmer', v1: '7 · 7 %', v2: '16 · 16 %', d: '+9 Pkt.', hervor: true },
  { name: '2 Zimmer', v1: '43 · 43 %', v2: '40 · 40 %', d: '−3 Pkt.' },
  { name: '3 Zimmer', v1: '39 · 39 %', v2: '38 · 38 %', d: '−1 Pkt.' },
  { name: '4 Zimmer', v1: '11 · 11 %', v2: '5 · 5 %', d: '−6 Pkt.', hervor: true },
  { name: 'Stellplätze', v1: '59', v2: '51', d: '−8', hervor: true },
];

const VERGLEICH_EN: Record<string, [string, string, string, string]> = {
  'Geschosse': ['Floors', 'IV–VIII', 'VI–VIII', 'higher'],
  'GFZ': ['FAR', '2.97', '2.70', '−9 %'],
  'BGF': ['GFA', '10,581 m²', '9,628 m²', '−9 %'],
  'Wohnungen': ['Units', '100', '99', '−1'],
  'Ø Wohnungsgröße': ['Avg. unit size', '67 m²', '61 m²', '−6 m²'],
  '1 Zimmer': ['1 room', '7 · 7 %', '16 · 16 %', '+9 pts'],
  '2 Zimmer': ['2 rooms', '43 · 43 %', '40 · 40 %', '−3 pts'],
  '3 Zimmer': ['3 rooms', '39 · 39 %', '38 · 38 %', '−1 pts'],
  '4 Zimmer': ['4 rooms', '11 · 11 %', '5 · 5 %', '−6 pts'],
  'Stellplätze': ['Parking spots', '59', '51', '−8'],
};

export function Variantenvergleich({ lang = 'de' }: { lang?: Sprache }) {
  const t = w(lang), en = lang === 'en';
  const zeilen = VERGLEICH.map((z) => (en ? { ...z, name: VERGLEICH_EN[z.name][0], v1: VERGLEICH_EN[z.name][1], v2: VERGLEICH_EN[z.name][2], d: VERGLEICH_EN[z.name][3] } : z));
  return (
    <div className="s-vv">
      <table className="s-vv-tabelle">
        <caption className="nur-vorlesen">{t('Variantenvergleich Leipziger Straße 1: Variante 1 U-Form als Referenz gegen Variante 2 Zeilen', 'Scenario comparison Leipziger Straße 1: scenario 1 U-shape as reference against scenario 2 rows')}</caption>
        <thead>
          <tr>
            <th scope="col"><span className="nur-vorlesen">{t('Kennwert', 'Figure')}</span></th>
            <th scope="col"><span className="s-vv-name">{t('Variante 1', 'Scenario 1')}</span><span className="s-vv-form">{t('U-Form', 'U-shape')}</span><span className="s-vv-ref">{t('Referenz', 'Reference')}</span></th>
            <th scope="col"><span className="s-vv-name">{t('Variante 2', 'Scenario 2')}</span><span className="s-vv-form">{t('Zeilen', 'Rows')}</span></th>
          </tr>
        </thead>
        <tbody>
          {zeilen.map((z) => (
            <tr key={z.name}>
              <th scope="row">{z.name}</th>
              <td>{z.v1}</td>
              <td data-hervor={z.hervor ? '' : undefined}>{z.v2}<small>{z.d}</small></td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="s-vv-fuss">{t('Abweichungen von mehr als 5 % gegenüber der Referenz sind hervorgehoben, beim Wohnungsmix ab 5 Prozentpunkten.', 'Differences of more than 5 % from the reference are highlighted, for the unit mix from 5 percentage points.')}</p>
    </div>
  );
}

/** Abstandsflächen: Ausschnitt der Szene mit den Flächen, daneben das Prüfergebnis. */
export function Abstandsflaechen({ lang = 'de' }: { lang?: Sprache }) {
  if (lang === 'en') {
    // Englisch: Lageplan als Vektor statt der Aufnahme mit deutscher Oberfläche
    return (
      <Feld
        panel={
          <>
            <Titel>Setback areas</Titel>
            <Werte zeilen={[['Depth', '0.4 H'], ['Minimum', '3.0 m'], ['State law', 'SächsBO'], ['Checked', '18 areas'], ['Conflict area', '0 m²']]} />
            <Pruef>All 18 areas met</Pruef>
          </>
        }
      >
        <div className="s-lageplan" role="img" aria-label="Site plan: the U-shape with six sections from IV to VIII floors, around it the setback areas on the plot"><Lageplan abstand /></div>
      </Feld>
    );
  }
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
export function Laermregel({ lang = 'de' }: { lang?: Sprache }) {
  if (lang === 'en') {
    return (
      <Feld
        breit
        panel={
          <>
            <Titel>Detailed floor plans</Titel>
            <div className="s-fp-erkannt">
              <p>Detected</p>
              <Werte zeilen={[['State law', 'SächsBO, from the location'], ['Road noise', 'from the noise map'], ['Prevailing wind', 'from the DWD wind rose']]} />
            </div>
            <p className="s-fp-zitat">Road noise hits the outside of the U-shape: bedrooms face the quiet side, living rooms may face the street. The wind direction keeps balconies out of the wind.</p>
            <Pruef>Legal check passed</Pruef>
          </>
        }
      >
        <SzenenBild art="grundriss" label="Floor plan of section 1 on the first floor: four units with two and three rooms, furnished and labelled" klasse="s-szene-feld" />
      </Feld>
    );
  }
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
