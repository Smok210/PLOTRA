import type { Metadata } from 'next';
import { Abschnitt, Ausschnitt, Fenster, Kopfband, Titel, Werte } from '@/komponenten/Produkt';
import { Weiter } from '@/komponenten/Schritte';
import { BLATT_GRUNDRISS } from '@/komponenten/seiten/bilder';

export const metadata: Metadata = { title: 'Export', description: 'Export aus PLOTRA: Grundstücksexposé je Variante in A3 oder A4 als PDF, dazu PNG, SVG, DXF, Rhino 3DM, OBJ, GLB, IFC und XLSX.' };

/* Blätter des Grundstücksexposés (Variante 1, 28.11.2026), Aufnahmen in public/img/app-neu/blatt-*.jpg */
const BLAETTER = ['Potenzial', 'Visualisierung', 'Flächen', 'Abstände', 'Grundriss', 'Fassaden', 'Dichte'];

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

export default function Export() {
  return (
    <>
      <Kopfband titel="Vom Modell aufs Blatt." satz="Ein Grundstücksexposé mit sieben Blättern je Variante, als PDF in A3 oder A4. Dazu DXF, 3DM, IFC und XLSX für Ihre eigenen Programme.">
        <Fenster
          leiste={<div className="wb-reiter s-fw-reiter s-fw-reiter--blatt" role="img" aria-label="Blatt 05 Grundriss geöffnet">{BLAETTER.map((b, i) => <span key={b} data-an={i === 4 ? '' : undefined}>{b}</span>)}</div>}
          panel={
            <>
              <Titel>Präsentationsblätter</Titel>
              <ul className="s-fp-blaetter">{BLAETTER.map((b, i) => <li key={b}><span className="s-fp-nr">0{i + 1}</span>{b}</li>)}</ul>
              <Werte zeilen={[['Format', 'A3 oder A4'], ['Ausgabe', 'PDF']]} />
            </>
          }
        >
          <Ausschnitt eager c={BLATT_GRUNDRISS} alt="PLOTRA, Blatt 05 Grundriss aus dem Grundstücksexposé: Geschoss der U-Form mit Wohnungen nach Zimmerzahl und Flächen" />
        </Fenster>
      </Kopfband>

      <section className="s-sr" aria-labelledby="s-sr-titel">
        <div className="s-sr-kopf">
          <h2 className="s-sr-titel" id="s-sr-titel">Blätter aus dem Modell.</h2>
          <p className="s-ab-satz">Grundstückspotenzial, Visualisierung, Flächen und Wohnungen, Abstandsflächen, Grundriss, Fassaden, Dichte. Ändert sich der Baukörper, ändern sich die Blätter mit.</p>
        </div>
        <ol className="s-bl" tabIndex={0} aria-label="Vier der sieben Blätter">
          <li className="s-bl-blatt">
            <p className="s-bl-kopf"><span>01</span>Grundstückspotenzial</p>
            <img src="/img/app-neu/blatt-potenzial.jpg" width={1400} height={990} loading="lazy" alt="Blatt Grundstückspotenzial: Grundstück mit 3.566 m², GFZ 2,97 und GRZ 0,57" />
            <dl><div><dt>Grundstück</dt><dd>3.566 m²</dd></div><div><dt>GFZ</dt><dd>2,97</dd></div><div><dt>GRZ</dt><dd>0,57</dd></div></dl>
          </li>
          <li className="s-bl-blatt">
            <p className="s-bl-kopf"><span>02</span>Visualisierung</p>
            <img src="/img/app-neu/blatt-visualisierung.jpg" width={1400} height={990} loading="lazy" alt="Blatt Visualisierung: die U-Form mit Hochpunkt im Stadtraum" />
            <dl><div><dt>Bauform</dt><dd>U-Form</dd></div><div><dt>Geschosse</dt><dd>IV–VIII</dd></div></dl>
          </li>
          <li className="s-bl-blatt">
            <p className="s-bl-kopf"><span>03</span>Flächen und Wohnungen</p>
            <img src="/img/app-neu/blatt-flaechen.jpg" width={1400} height={990} loading="lazy" alt="Blatt Flächen und Wohnungen: BGF bis NUF, Wohnungsmix 3, 47, 39 und 11 Prozent, Stellplätze" />
            <dl><div><dt>BGF</dt><dd>10.581 m²</dd></div><div><dt>NUF</dt><dd>8.327 m²</dd></div><div><dt>Wohnungen</dt><dd>100</dd></div></dl>
          </li>
          <li className="s-bl-blatt">
            <p className="s-bl-kopf"><span>05</span>Grundriss</p>
            <img src="/img/app-neu/blatt-grundriss.jpg" width={1400} height={990} loading="lazy" alt="Blatt Grundriss: Geschoss der U-Form mit Wohnungen nach Zimmerzahl" />
            <dl><div><dt>Geschoss</dt><dd>1. OG</dd></div><div><dt>Wohnungen</dt><dd>1 bis 4 Zimmer</dd></div></dl>
          </li>
        </ol>
      </section>

      <Abschnitt titel="Formate für Ihre Programme." satz="Alle Exporte sind ab dem Tarif Pro enthalten, 79 € im Monat. Im Tarif Free bleibt die Studie in PLOTRA.">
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
