import type { Metadata } from 'next';
import { Abschnitt, Kapitel, Karten, Kopfband, KopfBuehne } from '@/komponenten/Produkt';
import { Weiter } from '@/komponenten/Schritte';
import { SzenenBild } from '@/komponenten/seiten/SzenenBild';

export const metadata: Metadata = { title: 'Grundstück', description: 'Grundstück in PLOTRA: Adresse oder Flurstück wählen, Nachbarbebauung und Bäume in 3D, 13 Karten am Ort, darunter Straßenlärm und Hochwasser.' };

/* Karten am Beispielgrundstück, wie sie das Panel „Kartenebenen“ der App mit Reichweite und Quelle nennt . */
const KARTEN: [string, [string, string][]][] = [
  ['Grundlagen', [['Luftbild', 'weltweit · Mapbox'], ['Topografische Karte', 'bundesweit · BKG'], ['Luftbild Sachsen, DOP 20 cm', 'Sachsen · GeoSN']]],
  ['Kataster', [['Flurstücke Sachsen', 'Sachsen · GeoSN']]],
  ['Umwelt und Risiken', [['Straßenlärm Lden', 'bundesweit · Umweltbundesamt'], ['Straßenlärm nachts, Lnight', 'bundesweit · Umweltbundesamt'], ['Schienenlärm Lden', 'bundesweit · Umweltbundesamt'], ['Hochwassergefahrenflächen', 'bundesweit · BfG'], ['Überschwemmungsgebiete Sachsen', 'Sachsen · LfULG'], ['Starkregengefahr', 'bundesweit · BKG']]],
];

/* Grundstück im Stil der Startseite (29.11.2026): Flurstücke wählen, Kartenebenen, Lage – alles als Live-Szenen. */
export default function Grundstueck() {
  return (
    <>
      <Kopfband titel="Das Grundstück" grau="mit seinen Geodaten." satz="Leipziger Straße 1, Dresden: drei Flurstücke, 3.566 m². Zu Adresse oder Flurstück lädt PLOTRA Nachbargebäude, Bäume und 13 Karten.">
        <KopfBuehne><SzenenBild art="flurstuecke" label="Katasterkarte; die Flurstücke 848/a, 849/a und 849 werden gewählt, zusammen 3.566 m²" /></KopfBuehne>
      </Kopfband>

      <Kapitel titel="Alle Karten als Ebenen." grau="Obenauf das Planungsrecht."
        satz="Gewässer, Grün, Erschließung, Nutzungen und Planungsrecht am Ort, aus öffentlichen Daten."
        merkmale={[
          { titel: 'Planungsrecht', text: 'Im Beispiel § 34 BauGB, kein Bebauungsplan. Liegt einer vor, legen Sie ihn als Ebene ab.' },
          { titel: 'Lärm und Hochwasser', text: 'Straßen- und Schienenlärm sowie Hochwassergefahrenflächen als zuschaltbare Ebenen.' },
          { titel: 'Eigene Pläne', text: 'Eigene Pläne laden Sie als weitere Ebene hoch.' },
        ]}>
        <SzenenBild art="schichten" dauer={3400} label="Fünf Kartenebenen legen sich übereinander: Gewässer, Grün, Erschließung, Nutzungen, obenauf das Planungsrecht mit dem Grundstück" />
      </Kapitel>

      <Karten titel="Was die Lage bedeutet." grau="Zu Fuß und für Stellplätze." ruhig karten={[
        { titel: 'Weniger Stellplätze durch die Lage', satz: 'Straßenbahn in 77 m, alle fünf Minuten: Nach Dresdner Satzung sinkt der Bedarf von 80 auf 46 Stellplätze.', bild: <SzenenBild art="stellplaetze" label="Haltestelle in 77 m mit Takt; Rechnung nach Stellplatzsatzung von 80 auf 46 Stellplätze" /> },
        { titel: 'Was zu Fuß erreichbar ist', satz: 'Fußwege zu Haltestelle, Supermarkt, Schule und Park, gemessen auf dem Wegenetz.', bild: <SzenenBild art="erreichbarkeit" verzoegerung={300} label="Umrisse für 5, 10 und 15 Minuten zu Fuß um das Grundstück, darin die Ziele nach Thema" /> },
      ]} />

      <Abschnitt titel="Jede Karte mit Quelle." satz="Auswahl der 13 Karten am Beispielgrundstück. Eigene Pläne laden Sie als weitere Ebene hoch.">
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
    </>
  );
}
