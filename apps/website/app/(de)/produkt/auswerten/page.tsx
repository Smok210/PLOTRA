import type { Metadata } from 'next';
import { Einladung } from '@/komponenten/Einladung';
import { Abschnitt, Ausschnitt, Fenster, Kipp, Kopfband, Titel, Werte } from '@/komponenten/Produkt';
import { Weiter } from '@/komponenten/Schritte';
import { Abstandsflaechen, SonneSchatten, Variantenvergleich } from '@/komponenten/seiten/Stuecke';
import { flaeche } from '@/komponenten/seiten/bilder';

export const metadata: Metadata = { title: 'Auswerten', description: 'Auswerten in PLOTRA: Kennzahlen nach DIN 277, Abstandsflächen 0,4 H, Sonne und Schatten, Variantenvergleich mit hervorgehobenen Abweichungen.' };

export default function Auswerten() {
  return (
    <>
      <Kopfband titel="GFZ 3,08, GRZ 0,62, keine Abstandsfläche im Konflikt." satz="Die Kennzahlen stehen neben dem Modell, gerechnet nach DIN 277. Jede Änderung am Baukörper ändert sie mit.">
        <Fenster
          aktiv="auswerten"
          panel={
            <>
              <Titel rechts={<Kipp an />}>Abstandsflächen</Titel>
              <p className="s-fp-klein">Alle 24 Flächen in Ordnung, 0,4 H, mind. 3 m</p>
              <div className="s-fp-kacheln">
                <div><span>BGF</span><b>10.965 m²</b></div>
                <div><span>NUF</span><b>8.471 m²</b><small>77 % der BGF</small></div>
                <div><span>Wohnungen</span><b>108</b><small>Ø 62 m²</small></div>
                <div><span>Stellplätze</span><b>30</b></div>
              </div>
              <Werte zeilen={[['GFZ', '3,08'], ['GRZ', '0,62']]} />
            </>
          }
        >
          <Ausschnitt eager c={flaeche('kennzahlen')} alt="PLOTRA im Schritt Auswerten: der Blockrand mit violett umrandeten Abstandsflächen in der 3D-Szene" />
        </Fenster>
      </Kopfband>

      <Abschnitt titel="24 Abstandsflächen geprüft, Konfliktfläche 0 m²." satz="Gerechnet mit 0,4 H und mindestens 3 m nach dem Landesrecht des Standorts. Wo sich Flächen überschneiden, zeigt die Szene den Konflikt.">
        <Abstandsflaechen />
      </Abschnitt>

      <Abschnitt titel="21. Juni, 18 Uhr." satz="Schatten für jeden Tag und jede Stunde, dazu die direkten Sonnenstunden an den Fassaden.">
        <SonneSchatten />
      </Abschnitt>

      <Abschnitt titel="Blockrand gegen Zeilen: 18 Wohnungen Unterschied." satz="Der Variantenvergleich setzt eine Variante als Referenz und hebt hervor, was deutlich abweicht.">
        <Variantenvergleich />
      </Abschnitt>

      <Weiter hier="auswerten" />
      <Einladung titel="Prüfen Sie Ihre erste Variante." satz="Im Beispiel: 24 Abstandsflächen, kein Konflikt." />
    </>
  );
}
