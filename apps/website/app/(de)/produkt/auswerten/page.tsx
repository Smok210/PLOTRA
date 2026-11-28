import type { Metadata } from 'next';
import { Abschnitt, Ausschnitt, Fenster, Kopfband, Pruef, Titel, Werte } from '@/komponenten/Produkt';
import { Weiter } from '@/komponenten/Schritte';
import { Abstandsflaechen, SonneSchatten, Variantenvergleich } from '@/komponenten/seiten/Stuecke';
import { flaeche } from '@/komponenten/seiten/bilder';

export const metadata: Metadata = { title: 'Auswerten', description: 'Auswerten in PLOTRA: Kennzahlen nach DIN 277, Abstandsflächen 0,4 H, Sonne und Schatten, Variantenvergleich mit hervorgehobenen Abweichungen.' };

export default function Auswerten() {
  return (
    <>
      <Kopfband titel="Kennzahlen neben dem Modell." satz="Nach DIN 277: 10.581 m² BGF, 8.329 m² Nutzfläche, GFZ 2,97, GRZ 0,57. Jede Änderung am Baukörper ändert sie mit.">
        <Fenster
          aktiv="auswerten"
          panel={
            <>
              <Titel>Kennzahlen</Titel>
              <div className="s-fp-kacheln">
                <div><span>BGF</span><b>10.581 m²</b></div>
                <div><span>NUF</span><b>8.329 m²</b><small>79 % der BGF</small></div>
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

      <Abschnitt titel="Abstandsflächen im Blick." satz="0,4 H, mindestens 3 m, nach Sächsischer Bauordnung. Im Beispiel 18 Flächen geprüft, alle eingehalten. Wo sich Flächen überschneiden, zeigt die Szene den Konflikt.">
        <Abstandsflaechen />
      </Abschnitt>

      <SonneSchatten titel="Schatten zu jeder Stunde." satz="Im Bild der 21. Juni um 18 Uhr, mit der echten Nachbarbebauung. Dazu die direkten Sonnenstunden an den Fassaden." />

      <Abschnitt titel="Eine Referenz, klare Abweichungen." satz="Zeilen gegen U-Form: 9 % weniger BGF, 13 Prozentpunkte mehr Einzimmerwohnungen. Hervorgehoben ist, was mehr als 5 % abweicht.">
        <Variantenvergleich />
      </Abschnitt>

      <Weiter hier="auswerten" />
    </>
  );
}
