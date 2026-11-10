import type { Metadata } from 'next';
import { Blatt } from '@/komponenten/Blatt';
import { Einladung } from '@/komponenten/Einladung';
import { Marken } from '@/komponenten/Produkt';
import { Nachbarn } from '@/komponenten/Schritte';

export const metadata: Metadata = { title: 'Export', description: 'Export aus PLOTRA: Präsentationsblätter in A3 und A4 als PDF, dazu DXF, Rhino 3DM, OBJ, SVG, XLSX und CSV.' };

export default function Export() {
  return (
    <>
      <section className="seitenkopf">
        <div className="rahmen ausgabe">
          <Blatt />
          <div className="seitenkopf__text">
            <h1 className="hauptzeile">Export</h1>
            <p className="vorspann">Präsentationsblätter als PDF und Dateien für die Weiterbearbeitung im eigenen Programm.</p>
          </div>
        </div>
      </section>

      <section className="abschnitt" style={{ paddingTop: 48 }}>
        <div className="rahmen">
          <div className="zellen zellen--3">
            <div className="ausgabezelle">
              <h2 className="untertitel">Präsentationsblätter</h2>
              <p className="klein">Fertige Blätter in A3 und A4 mit Zeichnung, Kennzahlen und Schriftfeld.</p>
              <Marken liste={['PDF', 'PNG']} />
            </div>
            <div className="ausgabezelle">
              <h2 className="untertitel">Geometrie für CAD und 3D</h2>
              <p className="klein">Baukörper und Lageplan für die Weiterarbeit im eigenen Programm.</p>
              <Marken liste={['DXF', '3DM', 'OBJ', 'SVG']} />
            </div>
            <div className="ausgabezelle">
              <h2 className="untertitel">Zahlen für die Tabelle</h2>
              <p className="klein">Kennzahlen und Listen für die Tabellenkalkulation.</p>
              <Marken liste={['XLSX', 'CSV']} />
            </div>
          </div>
        </div>
      </section>

      <Nachbarn davor="auswerten" />
      <Einladung titel={<>Nehmen Sie Ihre Studie als <span className="betont">Blatt</span> mit.</>} satz="Im Browser, ohne Installation. Welche Formate enthalten sind, hängt vom Tarif ab." />
    </>
  );
}
