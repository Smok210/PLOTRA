import type { Metadata } from 'next';
import { Abschnitt, Kopfband, KopfBuehne } from '@/komponenten/Produkt';
import { Weiter } from '@/komponenten/Schritte';
import { AusgabeFenster } from '@/komponenten/neu/Kapitel';

export const metadata: Metadata = { title: 'Export', description: 'Export aus PLOTRA: Grundstücksexposé mit sieben Blättern je Variante, A3 oder A4 als PDF, dazu PNG, SVG, DXF, Rhino 3DM, OBJ, GLB, IFC und XLSX.' };

/*
 * Exportformate wie im Export-Dialog der App (plotra/apps/web/src/workspace/dialogs/ExportDialog.svelte).
 * Alle Exporte sind ab Pro enthalten (Website-Tarife 18.11.2026: Pro 79 €, Studio 249 €); im Tarif Free sperrt EXPORT_GATE = 'plan' den Export (apps/web/src/lib/config.ts).
 */
const FORMATE: { name: string; formate: string[]; inhalt: string }[] = [
  { name: 'Präsentationsblätter', formate: ['PDF'], inhalt: 'Grundstücksexposé mit sieben Blättern je Variante, A3 oder A4' },
  { name: 'Kurzbericht', formate: ['PDF'], inhalt: 'Eine Seite mit 3D-Ansicht und Kennzahlen' },
  { name: 'Bild', formate: ['PNG'], inhalt: 'Die 3D-Ansicht wie am Bildschirm' },
  { name: 'Rhino und 3D', formate: ['3DM', 'OBJ', 'GLB'], inhalt: 'Gebäude auf Ebenen, georeferenziert; GLB mit den Farben der Ansicht' },
  { name: 'BIM-Modell', formate: ['IFC'], inhalt: 'IFC4 mit Gebäuden, Geschossen, Wohnungen als Räume und Dächern, georeferenziert' },
  { name: 'Lageplan', formate: ['DXF', 'SVG'], inhalt: 'Grundstück, Zonen, Gebäude, Stellplätze, Bäume' },
  { name: 'Grundrisse', formate: ['DXF'], inhalt: 'Wohnungen, Räume und Kerne aller Geschosse' },
  { name: 'Tabelle', formate: ['XLSX'], inhalt: 'Drei Blätter: Kennzahlen, Gebäude und Wohnungen' },
];

/* Export im Stil der Startseite (29.11.2026): die Dateien mit Vorschau statt des App-Fensters mit Blattreitern. */
export default function Export() {
  return (
    <>
      <Kopfband titel="Sieben Blätter je Variante." grau="Und Dateien für Ihre Programme." satz="Das Grundstücksexposé als PDF in A3 oder A4. Dazu DXF, 3DM, IFC und XLSX für Ihre eigenen Programme.">
        <KopfBuehne><AusgabeFenster /></KopfBuehne>
      </Kopfband>

      <Abschnitt titel="Formate für Ihre Programme." satz="Alle Exporte ab dem Tarif Pro, 79 € im Monat. Im Tarif Free bleibt die Studie in PLOTRA.">
        <table className="s-ft">
          <caption className="nur-vorlesen">Exportformate von PLOTRA, alle ab dem Tarif Pro enthalten</caption>
          <thead><tr><th scope="col">Ausgabe</th><th scope="col">Formate</th><th scope="col">Inhalt</th></tr></thead>
          <tbody>
            {FORMATE.map((f) => (
              <tr key={f.name}>
                <th scope="row">{f.name}</th>
                <td><span className="s-ft-formate">{f.formate.map((x) => <code key={x}>{x}</code>)}</span></td>
                <td>{f.inhalt}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Abschnitt>

      <Weiter hier="export" />
    </>
  );
}
