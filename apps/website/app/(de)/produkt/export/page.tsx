import type { Metadata } from 'next';
import { Abschnitt, Kopfband, KopfBuehne } from '@/komponenten/Produkt';
import { Weiter } from '@/komponenten/Schritte';
import { AusgabeFenster } from '@/komponenten/neu/Kapitel';
import { FormatKarten } from '@/komponenten/seiten/Formate';

export const metadata: Metadata = { title: 'Export', description: 'Export aus PLOTRA: Grundstücksexposé je Variante, A3 oder A4 als PDF, dazu PNG, SVG, DXF, Rhino 3DM, OBJ, GLB, IFC und XLSX.' };

/* Export im Stil der Startseite (29.11.2026): die Dateien mit Vorschau statt des App-Fensters mit Blattreitern. */
export default function Export() {
  return (
    <>
      <Kopfband titel="Das Exposé für den Termin." grau="Und Dateien für Ihre Programme." satz="Das Grundstücksexposé als PDF in A3 oder A4. Dazu DXF, 3DM, IFC und XLSX für Ihre eigenen Programme.">
        <KopfBuehne><AusgabeFenster /></KopfBuehne>
      </Kopfband>

      <Abschnitt titel="Formate für Ihre Programme." satz="Alle Exporte ab dem Tarif Pro, 79 € im Monat. Im Tarif Free bleibt die Studie in PLOTRA.">
        <FormatKarten />
      </Abschnitt>

      <Weiter hier="export" />
    </>
  );
}
