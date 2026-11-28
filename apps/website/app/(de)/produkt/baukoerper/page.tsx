import type { Metadata } from 'next';
import { Abschnitt, Ausschnitt, Feld, Fenster, Kopfband, Leiste, Pruef, Titel, Werte } from '@/komponenten/Produkt';
import { Weiter } from '@/komponenten/Schritte';
import { BLOCK_GENERATOR, flaeche } from '@/komponenten/seiten/bilder';

export const metadata: Metadata = { title: 'Baukörper', description: 'Baukörper in PLOTRA: Ziel-GFZ vorgeben, U-Form, Zeilen, Winkel, Blockrand oder Punkthaus generieren, Abstandsflächen gleich mitgerechnet, Varianten nebeneinander.' };

export default function Baukoerper() {
  return (
    <>
      <Kopfband titel="Baukörper aus dem Generator." satz="Ziel-GFZ 3,0 vorgegeben, 2,97 erreicht: Der Generator setzt U-Form, Zeilen, Winkel oder Punkthaus samt Abstandsflächen und Tiefgarage auf das Grundstück. Danach sind es normale Baukörper: verschieben, aufstocken, neu zeichnen.">
        <Fenster
          aktiv="baukoerper"
          panel={
            <>
              <Titel>Generator</Titel>
              <Werte zeilen={[['Bauform', 'U-Form mit Hochpunkt'], ['Ziel-GFZ', '3,0'], ['Erreicht', '2,97'], ['Geschosse', 'IV–VIII'], ['BGF', '10.581 m²'], ['Abstandsflächen', '0,4 H, mind. 3 m']]} />
              <p className="s-fp-klein">Weitere Bauformen: Zeile, L-Form, O-Form, Punkt, Solitär</p>
            </>
          }
        >
          <Ausschnitt eager c={flaeche('generator')} alt="PLOTRA im Schritt Baukörper: die generierte U-Form mit Hochpunkt im Holzmodell auf dem Grundstück in Dresden, oben 100 Wohnungen, 8.329 m² NUF, 67 m² im Mittel und 59 Stellplätze" />
        </Fenster>
      </Kopfband>

      <Abschnitt titel="Abstände von Anfang an." satz="0,4 H, mindestens 3 m, nach Sächsischer Bauordnung. Was der Generator setzt, hält die Abstände schon ein, bevor Sie auswerten.">
        <Feld
          panel={
            <>
              <Titel>Variante 1, U-Form</Titel>
              <Werte zeilen={[['Geschosse', 'IV–VIII'], ['GRZ', '0,57'], ['Abstandsflächen', '18'], ['Eingehalten', '18 von 18']]} />
              <Pruef>Abstände eingehalten</Pruef>
            </>
          }
        >
          <Ausschnitt c={BLOCK_GENERATOR} alt="Ausschnitt aus PLOTRA: die generierte U-Form mit Hof und Hochpunkt auf dem Grundstück, ringsum Nachbarbebauung und Bäume" />
        </Feld>
      </Abschnitt>

      <Leiste
        titel="Zweite Bauform, gleiches Grundstück."
        satz="Zeilen statt U-Form: höher, aber 953 m² BGF weniger. Jede Variante behält ihre Baukörper und Zahlen."
        zeilen={[
          { name: <>Variante 1<span>U-Form</span></>, an: true, werte: [['Geschosse', 'IV–VIII'], ['GFZ', '2,97'], ['BGF', '10.581 m²']] },
          { name: <>Variante 2<span>Zeilen</span></>, werte: [['Geschosse', 'VI–VIII'], ['GFZ', '2,70'], ['BGF', '9.628 m²']] },
        ]}
      />

      <Weiter hier="baukoerper" />
    </>
  );
}
