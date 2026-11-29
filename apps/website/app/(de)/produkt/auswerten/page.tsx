import type { Metadata } from 'next';
import { Abschnitt, Ausschnitt, Fenster, Kopfband, Pruef, Titel, Werte } from '@/komponenten/Produkt';
import { Weiter } from '@/komponenten/Schritte';
import { Abstandsflaechen, SonneSchatten, Variantenvergleich } from '@/komponenten/seiten/Stuecke';
import { flaeche } from '@/komponenten/seiten/bilder';

export const metadata: Metadata = { title: 'Auswerten', description: 'Auswerten in PLOTRA: BGF und NUF nach DIN 277, GFZ, GRZ, Stellplätze, Abstandsflächen 0,4 H, Sonne und Schatten, Variantenvergleich.' };

export default function Auswerten() {
  return (
    <>
      <Kopfband titel="GFZ, BGF und Stellplätze am Modell." satz="Nach DIN 277: 10.581 m² BGF, 8.327 m² Nutzfläche, GFZ 2,97, GRZ 0,57. Jede Änderung am Baukörper rechnet PLOTRA neu.">
        <Fenster
          aktiv="auswerten"
          panel={
            <>
              <Titel>Kennzahlen</Titel>
              <div className="s-fp-kacheln">
                <div><span>BGF</span><b>10.581 m²</b></div>
                <div><span>NUF</span><b>8.327 m²</b><small>79 % der BGF</small></div>
                <div><span>Wohnungen</span><b>100</b><small>Ø 67 m²</small></div>
                <div><span>Stellplätze</span><b>59</b><small>Bedarf 48 nach Satzung</small></div>
              </div>
              <Werte zeilen={[['GFZ', '2,97'], ['GRZ', '0,57']]} />
              <Pruef>Alle 18 Abstandsflächen eingehalten</Pruef>
            </>
          }
        >
          <Ausschnitt eager c={flaeche('kennzahlen')} alt="PLOTRA im Schritt Auswerten: die U-Form mit Wohnungen nach Zimmerzahl eingefärbt in der 3D-Szene, links die Kennzahlen" />
        </Fenster>
      </Kopfband>

      <Abschnitt titel="Abstandsflächen geprüft." satz="0,4 H, mindestens 3 m nach Sächsischer Bauordnung: im Beispiel 18 Flächen, alle eingehalten. Überschneidungen zeigt die Szene als Konflikt.">
        <Abstandsflaechen />
      </Abschnitt>

      <SonneSchatten titel="Schatten zu jeder Stunde." satz="Im Bild der 21. Juni, 18 Uhr, mit der echten Nachbarbebauung. Dazu die direkten Sonnenstunden je Fassade." />

      <Abschnitt titel="Varianten gegen eine Referenz." satz="Zeilen gegen U-Form: 9 % weniger BGF, 9 Prozentpunkte mehr Einzimmerwohnungen. Abweichungen über 5 % sind hervorgehoben.">
        <Variantenvergleich />
      </Abschnitt>

      <Weiter hier="auswerten" />
    </>
  );
}
