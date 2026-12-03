import type { Metadata } from 'next';
import { Abschnitt, Kapitel, Karten, Kopfband, KopfBuehne } from '@/komponenten/Produkt';
import { Weiter } from '@/komponenten/Schritte';
import { SzenenBild } from '@/komponenten/seiten/SzenenBild';

export const metadata: Metadata = {
  title: 'Plot',
  description: 'Plot in PLOTRA: choose an address or parcel, neighbouring buildings and trees in 3D, 13 maps on site including road noise and flood risk.',
  alternates: { languages: { de: '/produkt/grundstueck/', en: '/en/product/plot/' } },
};

/* Maps at the example plot, as the app's “Map layers” panel lists them with coverage and source. */
const KARTEN: [string, [string, string][]][] = [
  ['Basics', [['Aerial image', 'worldwide · Mapbox'], ['Topographic map', 'Germany · BKG'], ['Aerial image Saxony, DOP 20 cm', 'Saxony · GeoSN']]],
  ['Cadastre', [['Parcels Saxony', 'Saxony · GeoSN']]],
  ['Environment and risks', [['Road noise Lden', 'Germany · Federal Environment Agency'], ['Road noise at night, Lnight', 'Germany · Federal Environment Agency'], ['Rail noise Lden', 'Germany · Federal Environment Agency'], ['Flood hazard areas', 'Germany · BfG'], ['Flood zones Saxony', 'Saxony · LfULG'], ['Heavy rain hazard', 'Germany · BKG']]],
];

export default function Plot() {
  return (
    <>
      <Kopfband titel="The plot" grau="with its geodata." satz="Leipziger Straße 1, Dresden: three parcels, 3,566 m². For an address or parcel, PLOTRA loads neighbouring buildings, trees and 13 maps.">
        <KopfBuehne><SzenenBild art="flurstuecke" label="Cadastral map; parcels 848/a, 849/a and 849 are selected, together 3,566 m²" /></KopfBuehne>
      </Kopfband>

      <Kapitel titel="Every map as a layer." grau="Planning law on top."
        satz="Water, green, access, uses and planning law on site, from public data."
        merkmale={[
          { titel: 'Planning law', text: 'In the example § 34 BauGB, no development plan. If there is one, add it as a layer.' },
          { titel: 'Noise and flooding', text: 'Road and rail noise as well as flood hazard areas as switchable layers.' },
          { titel: 'Your own plans', text: 'Upload your own plans as another layer.' },
        ]}>
        <SzenenBild art="schichten" dauer={3400} label="Five map layers stack up: water, green, access, uses, and planning law with the plot on top" />
      </Kapitel>

      <Karten titel="What the location means." grau="On foot and for parking." ruhig karten={[
        { titel: 'Fewer parking spots thanks to the location', satz: 'Tram 77 m away, every five minutes: under the Dresden bylaw the demand drops from 80 to 46 parking spots.', bild: <SzenenBild art="stellplaetze" label="Stop 77 m away with timetable; calculation under the parking bylaw from 80 to 46 parking spots" /> },
        { titel: 'What is within walking distance', satz: 'Walking routes to the stop, supermarket, school and park, measured on the path network.', bild: <SzenenBild art="erreichbarkeit" verzoegerung={300} label="Outlines for 5, 10 and 15 minutes on foot around the plot, with destinations by theme" /> },
      ]} />

      <Abschnitt titel="Every map with its source." satz="A selection of the 13 maps at the example plot. Upload your own plans as another layer.">
        <div className="s-kt">
          {KARTEN.map(([gruppe, karten]) => (
            <div className="s-kt-gruppe" key={gruppe}>
              <h3>{gruppe}<span>{karten.length}</span></h3>
              <ul>{karten.map(([name, quelle]) => <li key={name}><b>{name}</b><span>{quelle}</span></li>)}</ul>
            </div>
          ))}
        </div>
      </Abschnitt>

      <Weiter hier="grundstueck" lang="en" />
    </>
  );
}
