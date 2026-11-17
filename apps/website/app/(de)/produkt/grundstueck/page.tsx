import type { Metadata } from 'next';
import { Einladung } from '@/komponenten/Einladung';
import { Aufnahme, Szenenkopf, Teil, Teile } from '@/komponenten/Produkt';
import { Nachbarn } from '@/komponenten/Schritte';

export const metadata: Metadata = { title: 'Grundstück', description: 'Grundstück in PLOTRA: Adresse oder Flurstück wählen, Umgebung in 3D, Lärm- und Hochwasserkarte als Grundlage der Studie.' };

export default function Grundstueck() {
  return (
    <>
      <Szenenkopf schritt={1} titel="Grundstück" satz="Adresse eingeben, drei Flurstücke anklicken: 3.566 m² in der Dresdner Neustadt." />
      <Teile>
        <Teil titel="Die Nachbarschaft steht schon." text="Mit dem Grundstück lädt PLOTRA die Gebäude und Bäume ringsum. Lärm- und Hochwasserkarte legen sich auf die Szene.">
          <Aufnahme name="grundstueck" alt="PLOTRA im Schritt Grundstück: das gewählte Grundstück in der 3D-Szene mit Nachbarbebauung und Bäumen, links die Objektliste" />
        </Teil>
      </Teile>
      <Nachbarn danach="baukoerper" />
      <Einladung titel="Beginnen Sie mit der Adresse Ihres Grundstücks." satz="Kostenlos und im Browser." />
    </>
  );
}
