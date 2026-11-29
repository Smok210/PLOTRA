/*
 * Exportformate als Dateikarten (Produktseite Export, 29.11.2026) statt einer Tabelle: vier Gruppen nach dem, was man mit der Datei tut,
 * je Ausgabe die Dateisymbole ihrer Formate. Inhalte wie im Export-Dialog der App (apps/web/src/workspace/dialogs/ExportDialog.svelte).
 */

type Ausgabe = { name: string; formate: string[]; inhalt: string };
type Gruppe = { titel: string; satz: string; ausgaben: Ausgabe[] };

const GRUPPEN: Gruppe[] = [
  {
    titel: 'Präsentieren',
    satz: 'Für Termin, Bauherrn und Gremium.',
    ausgaben: [
      { name: 'Präsentationsblätter', formate: ['PDF'], inhalt: 'Grundstücksexposé je Variante, A3 oder A4' },
      { name: 'Kurzbericht', formate: ['PDF'], inhalt: 'Eine Seite mit 3D-Ansicht und Kennzahlen' },
      { name: 'Bild', formate: ['PNG'], inhalt: 'Die 3D-Ansicht wie am Bildschirm' },
    ],
  },
  {
    titel: 'Weiterzeichnen',
    satz: 'Für CAD und Grafik.',
    ausgaben: [
      { name: 'Lageplan', formate: ['DXF', 'SVG'], inhalt: 'Grundstück, Zonen, Gebäude, Stellplätze, Bäume' },
      { name: 'Grundrisse', formate: ['DXF'], inhalt: 'Wohnungen, Räume und Kerne aller Geschosse' },
    ],
  },
  {
    titel: 'Modellieren',
    satz: 'Für Rhino, 3D und BIM.',
    ausgaben: [
      { name: 'Rhino und 3D', formate: ['3DM', 'OBJ', 'GLB'], inhalt: 'Gebäude auf Ebenen, georeferenziert; GLB mit den Farben der Ansicht' },
      { name: 'BIM-Modell', formate: ['IFC'], inhalt: 'IFC4 mit Gebäuden, Geschossen, Wohnungen als Räume und Dächern, georeferenziert' },
    ],
  },
  {
    titel: 'Rechnen',
    satz: 'Für Tabellen und Kalkulation.',
    ausgaben: [{ name: 'Tabelle', formate: ['XLSX'], inhalt: 'Drei Blätter: Kennzahlen, Gebäude und Wohnungen' }],
  },
];

/** Dateisymbol: Blatt mit Eselsohr, unten das Format */
function Datei({ format }: { format: string }) {
  return (
    <svg className="fk-datei" viewBox="0 0 40 50" aria-hidden="true">
      <path d="M3 1.5h24l10.5 10.5v34.5a2 2 0 0 1-2 2h-32.5a2 2 0 0 1-2-2v-43a2 2 0 0 1 2-2z" className="fk-blatt" />
      <path d="M27 1.5v8.5a2 2 0 0 0 2 2h8.5" className="fk-ohr" />
      <text x="20" y="40" textAnchor="middle" className="fk-format">{format}</text>
    </svg>
  );
}

export function FormatKarten() {
  return (
    <div className="fk-gruppen">
      {GRUPPEN.map((g) => (
        <section key={g.titel} className="fk-gruppe" aria-label={g.titel}>
          <h3 className="fk-titel">{g.titel}</h3>
          <p className="fk-satz">{g.satz}</p>
          <ul className="fk-ausgaben">
            {g.ausgaben.map((a) => (
              <li key={a.name} className="fk-ausgabe">
                <span className="fk-dateien">{a.formate.map((f) => <Datei key={f} format={f} />)}</span>
                <span className="fk-text"><b>{a.name}</b><span className="nur-vorlesen"> ({a.formate.join(', ')})</span><small>{a.inhalt}</small></span>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
