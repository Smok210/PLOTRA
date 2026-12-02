import type { Metadata } from 'next';
import { Abschnitt, Kapitel, Kopfband, KopfBuehne } from '@/komponenten/Produkt';
import { Weiter } from '@/komponenten/Schritte';
import { Abstandsflaechen } from '@/komponenten/seiten/Stuecke';
import { SzenenBild } from '@/komponenten/seiten/SzenenBild';

export const metadata: Metadata = {
  title: 'Massing',
  description: 'Massing in PLOTRA: set a target FAR, generate a U-shape, rows, L-shape, perimeter block or point house, with setback areas included.',
  alternates: { languages: { de: '/produkt/baukoerper/', en: '/en/product/massing/' } },
};

export default function Massing() {
  return (
    <>
      <Kopfband titel="Massing" grau="generated from parameters." satz="Target FAR 3.0, achieved 2.97: PLOTRA places a U-shape, rows, an L-shape or point houses with setback areas and an underground garage. Then move, add floors to or freely draw every building.">
        <KopfBuehne><SzenenBild art="modell" dauer={3600} label="The U-shape with high point builds up floor by floor, with windows, shop windows on the ground floor and balconies" /></KopfBuehne>
      </Kopfband>

      <Kapitel titel="Five building types," grau="each checked against the setback areas."
        satz="Set a target FAR and PLOTRA places the building types on the plot. You pick one, PLOTRA keeps calculating."
        merkmale={[
          { titel: 'Target FAR', text: 'Target 3.0, reached 2.97 with the U-shape at four to eight floors.' },
          { titel: 'Building types', text: 'U-shape, row, L-shape, O-shape, point house and free-form solitaire.' },
          { titel: 'Keep drawing freely', text: 'Move, add floors to or freely draw every building; the figures update.' },
        ]}>
        <SzenenBild art="varianten" label="Point houses, rows, L-shape, perimeter block and U-shape with high point appear one after another with units, FAR and setback areas; the U-shape is selected" />
      </Kapitel>

      <Abschnitt ruhig titel="Setback areas from the first draft." satz="0.4 H, at least 3 m under the Saxon building code. Every generated building meets them before you review.">
        <Abstandsflaechen lang="en" />
      </Abschnitt>

      <Weiter hier="baukoerper" lang="en" />
    </>
  );
}
