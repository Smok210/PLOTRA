import type { Metadata } from 'next';
import { Einladung } from '@/komponenten/Einladung';
import { Abschnitt, Ausschnitt, Fenster, Kopfband, Pruef, Titel, Werte } from '@/komponenten/Produkt';
import { Weiter } from '@/komponenten/Schritte';
import { Ebenen } from '@/komponenten/seiten/Ebenen';
import { flaeche } from '@/komponenten/seiten/bilder';

export const metadata: Metadata = { title: 'Grundstück', description: 'Grundstück in PLOTRA: Adresse oder Flurstück wählen, Nachbarbebauung und Bäume in 3D, 13 Karten wie Straßenlärm und Hochwasser am Ort.' };

/* Karten am Beispielgrundstück, wie sie das Panel „Kartenebenen“ der App mit Reichweite und Quelle nennt (Aufnahmen public/img/ui/laerm.jpg, hochwasser.jpg). */
const KARTEN: [string, [string, string][]][] = [
  ['Grundlagen', [['Luftbild', 'weltweit · Mapbox'], ['Topografische Karte', 'bundesweit · BKG'], ['Luftbild Sachsen, DOP 20 cm', 'Sachsen · GeoSN']]],
  ['Kataster', [['Flurstücke Sachsen', 'Sachsen · GeoSN']]],
  ['Umwelt und Risiken', [['Straßenlärm Lden', 'bundesweit · Umweltbundesamt'], ['Straßenlärm nachts, Lnight', 'bundesweit · Umweltbundesamt'], ['Schienenlärm Lden', 'bundesweit · Umweltbundesamt'], ['Hochwassergefahrenflächen', 'bundesweit · BfG'], ['Überschwemmungsgebiete Sachsen', 'Sachsen · LfULG'], ['Starkregengefahr', 'bundesweit · BKG']]],
];

export default function Grundstueck() {
  return (
    <>
      <Kopfband titel="Leipziger Straße 1: drei Flurstücke, 3.566 m²." satz="Adresse oder Flurstück eingeben, die Flurstücke anklicken. Nachbargebäude, Bäume und Karten lädt PLOTRA mit.">
        <Fenster
          aktiv="grundstueck"
          panel={
            <>
              <Titel>Flurstück 848/a +2</Titel>
              <Werte zeilen={[['Fläche', '3.566 m²'], ['Flurstücke', '3'], ['Ort', 'Dresden-Neustadt'], ['Umgebungsbebauung', '51 Gebäude'], ['Umgebungsbäume', '104']]} />
              <Pruef>13 Karten mit Daten an diesem Ort</Pruef>
            </>
          }
        >
          <Ausschnitt eager c={flaeche('grundstueck')} alt="PLOTRA im Schritt Grundstück: die drei gewählten Flurstücke violett umrandet in der 3D-Szene, ringsum Nachbarbebauung und Bäume" />
        </Fenster>
      </Kopfband>

      <Ebenen />

      <Abschnitt titel="Jede Karte nennt Reichweite und Quelle." satz="Eine Auswahl der 13 Karten am Beispielgrundstück. Eigene Pläne laden Sie als weitere Ebene hoch.">
        <div className="s-kt">
          {KARTEN.map(([gruppe, karten]) => (
            <div className="s-kt-gruppe" key={gruppe}>
              <h3>{gruppe}<span>{karten.length}</span></h3>
              <ul>{karten.map(([name, quelle]) => <li key={name}><b>{name}</b><span>{quelle}</span></li>)}</ul>
            </div>
          ))}
        </div>
      </Abschnitt>

      <Weiter hier="grundstueck" />
      <Einladung titel="Für den Anfang genügt eine Adresse." satz="Nachbargebäude, Bäume und Karten kommen mit." />
    </>
  );
}
