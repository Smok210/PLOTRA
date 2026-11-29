import type { Metadata } from 'next';
import { Abschnitt, Ausschnitt, Fenster, Kopfband, Titel, Werte } from '@/komponenten/Produkt';
import { Weiter } from '@/komponenten/Schritte';
import { Abstandsflaechen } from '@/komponenten/seiten/Stuecke';
import { flaeche } from '@/komponenten/seiten/bilder';

export const metadata: Metadata = { title: 'Baukörper', description: 'Baukörper in PLOTRA: Ziel-GFZ vorgeben, U-Form, Zeilen, Winkel, Blockrand oder Punkthaus generieren, Abstandsflächen eingerechnet.' };

export default function Baukoerper() {
  return (
    <>
      <Kopfband titel="Baukörper aus Parametern generiert." satz="Ziel-GFZ 3,0, erreicht 2,97: PLOTRA setzt U-Form, Zeilen, Winkel oder Punkthaus mit Abstandsflächen und Tiefgarage. Danach verschieben, stocken oder zeichnen Sie jeden Baukörper frei.">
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
          <Ausschnitt eager c={flaeche('generator')} alt="PLOTRA im Schritt Baukörper: die generierte U-Form mit Hochpunkt im Holzmodell auf dem Grundstück in Dresden, oben 100 Wohnungen, 8.327 m² NUF, 67 m² im Mittel und 59 Stellplätze" />
        </Fenster>
      </Kopfband>

      <Abschnitt titel="Abstandsflächen schon im Entwurf." satz="0,4 H, mindestens 3 m nach Sächsischer Bauordnung. Jeder generierte Baukörper hält sie ein, bevor Sie auswerten.">
        <Abstandsflaechen />
      </Abschnitt>

      <Weiter hier="baukoerper" />
    </>
  );
}
