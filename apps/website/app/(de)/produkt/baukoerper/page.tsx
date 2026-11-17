import type { Metadata } from 'next';
import { Einladung } from '@/komponenten/Einladung';
import { Abschnitt, Ausschnitt, Feld, Fenster, Kopfband, Leiste, Pruef, Titel, Werte } from '@/komponenten/Produkt';
import { Weiter } from '@/komponenten/Schritte';
import { BLOCK_GENERATOR, flaeche } from '@/komponenten/seiten/bilder';

export const metadata: Metadata = { title: 'Baukörper', description: 'Baukörper in PLOTRA: Ziel-GFZ vorgeben, Blockrand, Zeilen oder Punkthaus generieren, Abstandsflächen gleich mitgerechnet, Varianten nebeneinander.' };

export default function Baukoerper() {
  return (
    <>
      <Kopfband titel="Ziel-GFZ 3,0 vorgegeben, 3,08 erreicht." satz="Der Generator setzt Baukörper samt Abstandsflächen auf das Grundstück. Danach sind es normale Baukörper: verschieben, aufstocken, neu zeichnen.">
        <Fenster
          aktiv="baukoerper"
          panel={
            <>
              <Titel>Generator</Titel>
              <Werte zeilen={[['Bauform', 'Blockrand'], ['Ziel-GFZ', '3,0'], ['Erreicht', '3,08'], ['Geschosse', '5'], ['BGF', '10.965 m²'], ['Abstandsflächen', '0,4 H, mind. 3 m']]} />
              <p className="s-fp-klein">Weitere Bauformen: Zeilen, Punkthaus</p>
            </>
          }
        >
          <Ausschnitt eager c={flaeche('generator')} alt="PLOTRA im Schritt Baukörper: der generierte Blockrand mit fünf Geschossen auf dem Grundstück in Dresden, ringsum die Nachbarbebauung" />
        </Fenster>
      </Kopfband>

      <Abschnitt titel="Abstandsflächen rechnet der Generator gleich mit." satz="0,4 H, mindestens 3 m, nach SächsBO. Was er setzt, hält die Abstände schon ein, bevor Sie auswerten.">
        <Feld
          panel={
            <>
              <Titel>Variante 1, Blockrand</Titel>
              <Werte zeilen={[['Geschosse', '5'], ['GRZ', '0,62'], ['Abstandsflächen', '24'], ['Konfliktfläche', '0 m²']]} />
              <Pruef>Abstände eingehalten</Pruef>
            </>
          }
        >
          <Ausschnitt c={BLOCK_GENERATOR} alt="Ausschnitt aus PLOTRA: der generierte Blockrand mit Innenhof, violett umrandet die Abstandsfläche auf dem Grundstück" />
        </Feld>
      </Abschnitt>

      <Leiste
        titel="Zeilen statt Block: ein Geschoss mehr, 2.068 m² BGF weniger."
        satz="Dasselbe Grundstück, zweite Bauform. Jede Variante behält ihre Baukörper und Zahlen."
        zeilen={[
          { name: <>Variante 1<span>Blockrand</span></>, an: true, werte: [['Geschosse', '5'], ['GFZ', '3,08'], ['BGF', '10.965 m²']] },
          { name: <>Variante 2<span>Zeilen</span></>, werte: [['Geschosse', '6'], ['GFZ', '2,50'], ['BGF', '8.897 m²']] },
        ]}
      />

      <Weiter hier="baukoerper" />
      <Einladung titel="Welche GFZ trägt Ihr Grundstück?" satz="Im Beispiel: Ziel 3,0, erreicht 3,08." />
    </>
  );
}
