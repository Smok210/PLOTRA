import type { Metadata } from 'next';
import { Boegen } from '@/komponenten/Boegen';
import { Einladung } from '@/komponenten/Einladung';
import { Marken, Seitenkopf } from '@/komponenten/Produkt';
import { Nachbarn } from '@/komponenten/Schritte';

export const metadata: Metadata = { title: 'Export', description: 'Export aus PLOTRA: Präsentationsblätter in A3 und A4 als PDF, dazu DXF, Rhino 3DM, OBJ, SVG, XLSX und CSV.' };

const AUSGABEN: [string, string, string[]][] = [
  ['Präsentationsblätter', 'A3 oder A4.', ['PDF', 'PNG']],
  ['Geometrie für CAD und 3D', 'Baukörper und Lageplan.', ['DXF', '3DM', 'OBJ', 'SVG']],
  ['Zahlen für die Tabelle', 'Kennzahlen und Listen.', ['XLSX', 'CSV']],
];

export default function Export() {
  return (
    <>
      <Seitenkopf kennung="Blätter 01–04 je Variante" titel="Export" satz="Vier Blätter je Variante als PDF. Geometrie und Zahlen für Ihre eigenen Programme." />
      <section className="teile teile--dicht">
        <div className="rahmen">
          <Boegen />
          <div className="ausgabekarten">
            {AUSGABEN.map(([titel, text, formate]) => (
              <div className="karte ausgabezelle" key={titel}>
                <h2 className="untertitel">{titel}</h2>
                <p className="klein">{text}</p>
                <Marken liste={formate} />
              </div>
            ))}
          </div>
        </div>
      </section>
      <Nachbarn davor="auswerten" />
      <Einladung titel="Nehmen Sie Ihre Studie als Blatt mit." satz="Welche Formate enthalten sind, hängt vom Tarif ab." />
    </>
  );
}
