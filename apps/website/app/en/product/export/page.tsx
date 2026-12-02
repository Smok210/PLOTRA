import type { Metadata } from 'next';
import { Abschnitt, Kopfband, KopfBuehne } from '@/komponenten/Produkt';
import { Weiter } from '@/komponenten/Schritte';
import { AusgabeFenster } from '@/komponenten/neu/Kapitel';
import { FormatKarten } from '@/komponenten/seiten/Formate';

export const metadata: Metadata = {
  title: 'Export',
  description: 'Export from PLOTRA: a site report per scenario, A3 or A4 as PDF, plus PNG, SVG, DXF, Rhino 3DM, OBJ, GLB, IFC and XLSX.',
  alternates: { languages: { de: '/produkt/export/', en: '/en/product/export/' } },
};

export default function Export() {
  return (
    <>
      <Kopfband titel="The site report for the meeting." grau="And files for your software." satz="The site report as a PDF in A3 or A4. Plus DXF, 3DM, IFC and XLSX for your own software.">
        <KopfBuehne><AusgabeFenster /></KopfBuehne>
      </Kopfband>

      <Abschnitt titel="Formats for your software." satz="All exports from the Pro plan, €79 per month. On the Free plan the study stays in PLOTRA.">
        <FormatKarten lang="en" />
      </Abschnitt>

      <Weiter hier="export" lang="en" />
    </>
  );
}
