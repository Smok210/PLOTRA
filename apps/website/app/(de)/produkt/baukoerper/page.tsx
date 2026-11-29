import type { Metadata } from 'next';
import { Abschnitt, Kapitel, Kopfband, KopfBuehne } from '@/komponenten/Produkt';
import { Weiter } from '@/komponenten/Schritte';
import { Abstandsflaechen } from '@/komponenten/seiten/Stuecke';
import { SzenenBild } from '@/komponenten/seiten/SzenenBild';

export const metadata: Metadata = { title: 'Baukörper', description: 'Baukörper in PLOTRA: Ziel-GFZ vorgeben, U-Form, Zeilen, Winkel, Blockrand oder Punkthaus generieren, Abstandsflächen eingerechnet.' };

/* Baukörper im Stil der Startseite (29.11.2026): das Modell baut sich mit Fassade auf, die Bauformen erscheinen nacheinander. */
export default function Baukoerper() {
  return (
    <>
      <Kopfband titel="Baukörper" grau="aus Parametern generiert." satz="Ziel-GFZ 3,0, erreicht 2,97: PLOTRA setzt U-Form, Zeilen, Winkel oder Punkthaus mit Abstandsflächen und Tiefgarage. Danach verschieben, stocken oder zeichnen Sie jeden Baukörper frei.">
        <KopfBuehne><SzenenBild art="modell" dauer={3600} label="Die U-Form mit Hochpunkt baut sich Geschoss für Geschoss auf, mit Fenstern, Schaufenstern im Erdgeschoss und Balkonen" /></KopfBuehne>
      </Kopfband>

      <Kapitel titel="Fünf Bauformen," grau="jede gegen die Abstandsflächen geprüft."
        satz="Ziel-GFZ vorgeben, PLOTRA setzt die Bauformen auf das Grundstück. Sie wählen eine, PLOTRA rechnet weiter."
        merkmale={[
          { titel: 'Ziel-GFZ', text: 'Ziel 3,0, mit der U-Form erreicht 2,97 bei vier bis acht Geschossen.' },
          { titel: 'Bauformen', text: 'U-Form, Zeile, L-Form, O-Form, Punkt und Solitär in freier Form.' },
          { titel: 'Frei weiterzeichnen', text: 'Verschieben, stocken oder zeichnen Sie jeden Baukörper frei; die Zahlen rechnen mit.' },
        ]}>
        <SzenenBild art="varianten" label="Punkthäuser, Zeilen, Winkel, Blockrand und U-Form mit Hochpunkt erscheinen nacheinander mit Wohnungszahl, GFZ und Abstandsflächen; die U-Form wird gewählt" />
      </Kapitel>

      <Abschnitt ruhig titel="Abstandsflächen schon im Entwurf." satz="0,4 H, mindestens 3 m nach Sächsischer Bauordnung. Jeder generierte Baukörper hält sie ein, bevor Sie auswerten.">
        <Abstandsflaechen />
      </Abschnitt>

      <Weiter hier="baukoerper" />
    </>
  );
}
