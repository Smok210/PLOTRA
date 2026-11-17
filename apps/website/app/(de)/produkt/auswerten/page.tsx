import type { Metadata } from 'next';
import { Vergleichsstreifen } from '@/komponenten/Boegen';
import { Einladung } from '@/komponenten/Einladung';
import { Aufnahme, Datenkarte, Szenenkopf, Teil, Teile } from '@/komponenten/Produkt';
import { Nachbarn } from '@/komponenten/Schritte';

export const metadata: Metadata = { title: 'Auswerten', description: 'Auswerten in PLOTRA: Kennzahlen, Abstandsflächen, Sonne und Schatten, Variantenvergleich.' };

export default function Auswerten() {
  return (
    <>
      <Szenenkopf schritt={4} titel="Auswerten" satz="GFZ 3,08, GRZ 0,62, 24 Abstandsflächen in Ordnung." />
      <Teile>
        <Teil titel="8.471 m² Nutzfläche aus 10.965 m² BGF." text="Die Kennzahlen stehen neben dem Modell. Jede Änderung am Baukörper ändert sie mit.">
          <Aufnahme name="kennzahlen" alt="PLOTRA im Schritt Auswerten: Kennzahlen mit BGF 10.965 m², NUF 8.471 m², 108 Wohnungen, GFZ 3,08 und GRZ 0,62, daneben der Blockrand mit Abstandsflächen" />
        </Teil>
        <Teil gedreht titel="24 Abstandsflächen, kein Konflikt." text="Gerechnet mit 0,4 H und mindestens 3 m. Wo sich Flächen überschneiden, zeigt die Szene den Konflikt.">
          <Datenkarte titel="Abstandsflächen" zeilen={[['Tiefe', '0,4 H, mindestens 3 m'], ['Geprüft', '24 Flächen'], ['Konfliktfläche', '0 m²']]} />
        </Teil>
        <Teil titel="21. Juni, 18 Uhr." text="Schatten für jeden Tag und jede Stunde, dazu die direkten Sonnenstunden.">
          <Aufnahme name="sonne" alt="PLOTRA: Schattenwurf des Blockrands am 21. Juni um 18 Uhr, links Datum und Uhrzeit zur Auswahl" />
        </Teil>
        <div className="teil-voll">
          <h2 className="titel">Blockrand oder Zeilen?</h2>
          <Vergleichsstreifen />
        </div>
      </Teile>
      <Nachbarn davor="grundrisse" danach="export" />
      <Einladung titel="Prüfen Sie Ihre erste Variante." satz="Im Beispiel: 24 Abstandsflächen, kein Konflikt." />
    </>
  );
}
