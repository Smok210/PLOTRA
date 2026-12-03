import type { Metadata } from 'next';
import { Abschnitt, Kapitel, Karten, Kopfband, KopfBuehne } from '@/komponenten/Produkt';
import { Weiter } from '@/komponenten/Schritte';
import { Laermregel } from '@/komponenten/seiten/Stuecke';
import { SzenenBild } from '@/komponenten/seiten/SzenenBild';
import { RaumAusschnitte } from '@/komponenten/seiten/RaumAusschnitte';
import { GESCHOSS } from '@/komponenten/neu/grundriss-daten';

export const metadata: Metadata = {
  title: 'Floor plans',
  description: 'Floor plans in PLOTRA: generated, furnished typical floor plans per building section, escape routes measured, bedrooms on the quiet side, pre-checked against German state building law.',
  alternates: { languages: { de: '/produkt/grundrisse/', en: '/en/product/floor-plans/' } },
};

const MAX_WEG = Math.max(...GESCHOSS.map((w) => w.l)).toLocaleString('en-GB', { minimumFractionDigits: 1, maximumFractionDigits: 1 });

export default function FloorPlans() {
  return (
    <>
      <Kopfband titel="Furnished floor plans" grau="for every unit." satz="PLOTRA generates a typical floor plan per building section with walls, doors, windows and furniture and pre-checks it against German state building law. In the example 100 units, 67 m² on average.">
        <KopfBuehne><SzenenBild art="grundriss" label="The floor plan of section 1 on the first floor is drawn: four units with two and three rooms, furnished and labelled" /></KopfBuehne>
      </Kopfband>

      <Kapitel titel="Every floor" grau="checked for escape routes."
        satz="24 units on the first floor: one with one room, eleven with two, ten with three, two with four. For each, PLOTRA measures the escape route to the staircase."
        merkmale={[
          { titel: 'Escape routes measured', text: `The longest route in the example is ${MAX_WEG} m, 35 m are permitted.` },
          { titel: 'Unit mix per floor', text: 'Divide the floor differently and the floor plans follow.' },
          { titel: 'State law from the location', text: 'Checked against the building code of the German state the plot is in, here Saxony. Building law checks currently cover Germany only.' },
        ]}>
        <SzenenBild art="geschoss" label="First floor of the U-shape with 24 units by number of rooms; the escape routes to the staircases are drawn" />
      </Kapitel>

      <Karten titel="Select and change." grau="Right in the plan." ruhig karten={[
        { titel: 'Select a unit', satz: 'One click shows rooms, living area and every space.', bild: <SzenenBild art="wohnung" label="Unit 1 is selected: 3 rooms, 75.5 m² living area, rooms with areas" /> },
        { titel: 'Change by drag and drop', satz: 'Move doors, walls and furniture. Areas and clearances update as you go.', bild: <SzenenBild art="editor" verzoegerung={300} label="In the editor a door is moved and a bed shifted; the clearances appear" /> },
      ]} />

      <section className="s-rd" aria-labelledby="s-rd-titel">
        <div className="s-rd-innen">
          <div className="s-rd-kopf">
            <h2 className="s-rd-titel" id="s-rd-titel">Every room with its area.</h2>
            <p className="s-ab-satz">Details from section 1 on the first floor, all at the same scale: living/kitchen, bath and room, staircase with lift, two bedrooms.</p>
          </div>
          <RaumAusschnitte />
        </div>
      </section>

      <Abschnitt titel="Sleeping on the quiet side." satz="PLOTRA reads state law and road noise from the location, here the Saxon building code and the noise map. Bedrooms face the quiet side, living rooms may face the street.">
        <Laermregel lang="en" />
      </Abschnitt>

      <Weiter hier="grundrisse" lang="en" />
    </>
  );
}
