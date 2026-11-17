import type { Metadata } from 'next';
import { Einladung } from '@/komponenten/Einladung';
import { Aufnahme, Datenkarte, Szenenkopf, Teil, Teile } from '@/komponenten/Produkt';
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
          <Datenkarte titel="Blockrand · Zeilen" zeilen={[['Geschosse', '5 · 6'], ['GFZ', '3,08 · 2,50'], ['BGF', '10.965 m² · 8.897 m²'], ['Wohnungen', '108 · 90']]} />
        </Teil>
      </Teile>
      <Nachbarn davor="grundstueck" danach="grundrisse" />
      <Einladung titel="Setzen Sie die ersten Baukörper auf Ihr Grundstück." satz="Kostenlos und im Browser." />
    </>
  );
}
