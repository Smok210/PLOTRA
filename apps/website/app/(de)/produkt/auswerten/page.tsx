import type { Metadata } from 'next';
import { Abschnitt, Ausschnitt, Fenster, Kopfband, Pruef, Titel, Werte } from '@/komponenten/Produkt';
import { Weiter } from '@/komponenten/Schritte';
import { Abstandsflaechen, SonneSchatten, Variantenvergleich } from '@/komponenten/seiten/Stuecke';
import { flaeche } from '@/komponenten/seiten/bilder';

export const metadata: Metadata = { title: 'Auswerten', description: 'Auswerten in PLOTRA: Kennzahlen nach DIN 277, Abstandsflächen 0,4 H, Sonne und Schatten, Variantenvergleich mit hervorgehobenen Abweichungen.' };

export default function Auswerten() {
  return (
    <>
      <Kopfband titel="Kennzahlen neben dem Modell." satz="Nach DIN 277: 10.965 m² BGF, 8.471 m² Nutzfläche, GFZ 3,08, GRZ 0,62. Jede Änderung am Baukörper ändert sie mit.">
        <Fenster
          aktiv="auswerten"
          panel={
            <>
              <Titel>Kennzahlen</Titel>
              <div className="s-fp-kacheln">
                <div><span>BGF</span><b>10.965 m²</b></div>
                <div><span>NUF</span><b>8.471 m²</b><small>77 % der BGF</small></div>
                <div><span>Wohnungen</span><b>108</b><small>Ø 62 m²</small></div>
                <div><span>Stellplätze</span><b>51</b><small>nach Satzung Dresden</small></div>
              </div>
              <Werte zeilen={[['GFZ', '3,08'], ['GRZ', '0,62']]} />
              <Pruef>Alle 24 Abstandsflächen in Ordnung</Pruef>
            </>
          }
        >
          <Ausschnitt eager c={flaeche('kennzahlen')} alt="PLOTRA im Schritt Auswerten: der Blockrand mit violett umrandeten Abstandsflächen in der 3D-Szene" />
        </Fenster>
      </Kopfband>

      <Abschnitt titel="Abstandsflächen im Blick." satz="0,4 H, mindestens 3 m, nach Sächsischer Bauordnung. Im Beispiel 24 Flächen geprüft, Konfliktfläche 0 m². Wo sich Flächen überschneiden, zeigt die Szene den Konflikt.">
        <Abstandsflaechen />
      </Abschnitt>

      <SonneSchatten titel="Schatten zu jeder Stunde." satz="Im Bild der 21. Juni um 18 Uhr, mit der echten Nachbarbebauung. Dazu die direkten Sonnenstunden an den Fassaden." />

      <Abschnitt titel="Eine Referenz, klare Abweichungen." satz="Zeilen gegen Blockrand: 19 % weniger BGF, 6 Prozentpunkte mehr Dreizimmerwohnungen. Hervorgehoben ist, was mehr als 5 % abweicht.">
        <Variantenvergleich />
      </Abschnitt>

      <Weiter hier="auswerten" />
    </>
  );
}
