import type { Metadata } from 'next';
import { Einladung } from '@/komponenten/Einladung';
import { Abschnitt, Ausschnitt, Fenster, Kopfband, Pruef, Titel, Werte } from '@/komponenten/Produkt';
import { Weiter } from '@/komponenten/Schritte';
import { Abstandsflaechen, SonneSchatten, Variantenvergleich } from '@/komponenten/seiten/Stuecke';
import { flaeche } from '@/komponenten/seiten/bilder';

export const metadata: Metadata = { title: 'Auswerten', description: 'Auswerten in PLOTRA: Kennzahlen nach DIN 277, Abstandsflächen 0,4 H, Sonne und Schatten, Variantenvergleich mit hervorgehobenen Abweichungen.' };

export default function Auswerten() {
  return (
    <>
      <Kopfband titel="8.471 m² Nutzfläche aus 10.965 m² BGF." satz="Kennzahlen nach DIN 277 stehen neben dem Modell. Jede Änderung am Baukörper ändert sie mit.">
        <Fenster
          aktiv="auswerten"
          panel={
            <>
              <Titel>Kennzahlen</Titel>
              <div className="s-fp-kacheln">
                <div><span>BGF</span><b>10.965 m²</b></div>
                <div><span>NUF</span><b>8.471 m²</b><small>77 % der BGF</small></div>
                <div><span>Wohnungen</span><b>108</b><small>Ø 62 m²</small></div>
                <div><span>Stellplätze</span><b>30</b></div>
              </div>
              <Werte zeilen={[['GFZ', '3,08'], ['GRZ', '0,62']]} />
              <Pruef>Alle 24 Abstandsflächen in Ordnung</Pruef>
            </>
          }
        >
          <Ausschnitt eager c={flaeche('kennzahlen')} alt="PLOTRA im Schritt Auswerten: der Blockrand mit violett umrandeten Abstandsflächen in der 3D-Szene" />
        </Fenster>
      </Kopfband>

      <Abschnitt titel="0,4 H, mindestens 3 m, nach dem Recht des Standorts." satz="Wo sich Abstandsflächen überschneiden, zeigt die Szene den Konflikt. Im Beispiel gibt es keinen.">
        <Abstandsflaechen />
      </Abschnitt>

      <SonneSchatten titel="21. Juni, 18 Uhr." satz="Schatten für jeden Tag und jede Stunde, auf die echte Nachbarbebauung. Dazu die direkten Sonnenstunden an den Fassaden." />

      <Abschnitt titel="Zeilen: 19 % weniger BGF, 6 Punkte mehr Dreizimmerwohnungen." satz="Der Variantenvergleich setzt eine Variante als Referenz und hebt hervor, was mehr als 5 % abweicht.">
        <Variantenvergleich />
      </Abschnitt>

      <Weiter hier="auswerten" />
      <Einladung titel="Die erste Auswertung kostet nichts." satz="Kennzahlen, Abstandsflächen und Sonne sind im Tarif Free enthalten." />
    </>
  );
}
