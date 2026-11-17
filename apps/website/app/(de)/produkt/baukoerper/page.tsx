import type { Metadata } from 'next';
import { Einladung } from '@/komponenten/Einladung';
import { Aufnahme, Szenenkopf, Teil, Teile } from '@/komponenten/Produkt';
import { Nachbarn } from '@/komponenten/Schritte';

export const metadata: Metadata = { title: 'Baukörper', description: 'Baukörper in PLOTRA: Gebäude generieren oder zeichnen, mit Bauformen, Dach, Geschossen und Parken.' };

export default function Baukoerper() {
  return (
    <>
      <Szenenkopf schritt={2} titel="Baukörper" satz="Ziel-GFZ 3,0 vorgegeben, Blockrand mit fünf Geschossen erhalten." />
      <Teile>
        <Teil titel="GFZ 3,0 verlangt, 3,08 bekommen." text="Der Generator setzt den Blockrand mit Abstandsflächen auf das Grundstück. Danach ist er ein normaler Baukörper: verschieben, aufstocken, neu zeichnen.">
          <Aufnahme name="generator" alt="PLOTRA im Schritt Baukörper: Generator mit Bauformen, Dach, Ziel-GFZ 3,0 und Abstandsflächen, daneben der erzeugte Blockrand in der Szene" />
        </Teil>
        <Teil gedreht titel="Zweite Variante: Zeilen statt Block." text="Dasselbe Grundstück, andere Bauform. Die Zeilen kommen auf 90 Wohnungen, der Blockrand auf 108.">
          <img className="aufnahme aufnahme--hoch" src="/img/app/vergleich.jpg" width={685} height={860} loading="lazy" alt="Variantenvergleich in PLOTRA: Variante 1 Blockrand mit 5 Geschossen und 108 Wohnungen, Variante 2 Zeilen mit 6 Geschossen und 90 Wohnungen, Abweichungen hervorgehoben" />
        </Teil>
      </Teile>
      <Nachbarn davor="grundstueck" danach="grundrisse" />
      <Einladung titel="Setzen Sie die ersten Baukörper auf Ihr Grundstück." satz="Im Beispiel: Ziel-GFZ 3,0, erreicht 3,08." />
    </>
  );
}
