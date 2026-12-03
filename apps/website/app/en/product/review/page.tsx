import type { Metadata } from 'next';
import { Abschnitt, Kapitel, Kopfband, KopfBuehne } from '@/komponenten/Produkt';
import { Weiter } from '@/komponenten/Schritte';
import { Variantenvergleich } from '@/komponenten/seiten/Stuecke';
import { SzenenBild } from '@/komponenten/seiten/SzenenBild';
import { KENNZAHLEN_EN as K } from '@/inhalt/beispiel';

export const metadata: Metadata = {
  title: 'Review',
  description: 'Review in PLOTRA: GFA and NIA under DIN 277, FAR, GRZ, parking spots, setback areas 0.4 H, sun and shadow, scenario comparison.',
  alternates: { languages: { de: '/produkt/auswerten/', en: '/en/product/review/' } },
};

export default function Review() {
  return (
    <>
      <Kopfband titel="FAR, GFA and parking" grau="on the model." satz={`Under DIN 277: ${K.bgf} GFA, ${K.nuf} net internal area, FAR ${K.gfz}, GRZ ${K.grz}. PLOTRA recalculates with every change to the massing.`}>
        <KopfBuehne><SzenenBild art="wohnungen" dauer={3600} label="The U-shape builds up, facades coloured by unit size as in the app's Review step" /></KopfBuehne>
      </Kopfband>

      <Kapitel titel="Every figure" grau="in one table."
        satz="From GFA to net internal area, plus unit mix and parking. The table goes to the client and the authority as XLSX."
        merkmale={[
          { titel: 'Areas under DIN 277', text: `${K.bgf} GFA, of which ${K.nuf} net internal area, ${K.nufAnteil}.` },
          { titel: 'Parking under the bylaw', text: `Demand ${K.stellplatzBedarf} under the Dresden bylaw, ${K.stellplaetze} in the underground garage.` },
          { titel: 'Setback areas', text: `All ${K.abstandsflaechen} areas met; the scene shows overlaps as conflicts.` },
        ]}>
        <SzenenBild art="tabelle" label="Spreadsheet with unit mix, total, GFA, NIA, FAR, GRZ and parking spots" />
      </Kapitel>

      <Kapitel ruhig titel="Shadow at any hour." grau="With the real neighbours."
        satz="Sun and shadow for any day and time, with the real neighbouring buildings, plus the direct sun hours per facade."
        merkmale={[
          { titel: 'Shadow', text: 'Any date and time, e.g. 21 June at 6 pm.' },
          { titel: 'Sun hours', text: 'Direct sun hours per facade, for daylight and balconies.' },
          { titel: 'Neighbours included', text: 'Neighbouring buildings and trees from public 3D data.' },
        ]}>
        <SzenenBild art="modell" dauer={3000} label="The U-shape with high point and its shadow among the neighbouring buildings" />
      </Kapitel>

      <Abschnitt titel="Scenarios against a reference." satz="Rows against U-shape: 9 % less GFA, 9 percentage points more one-room units. Differences above 5 % are highlighted.">
        <Variantenvergleich lang="en" />
      </Abschnitt>

      <Weiter hier="auswerten" lang="en" />
    </>
  );
}
