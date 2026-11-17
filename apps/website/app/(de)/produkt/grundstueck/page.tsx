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
        {/* Eine Aufnahme über die volle Breite bricht das Hin und Her von Text und Bild */}
        <div className="teil-voll teil-voll--bild">
          <div className="start-text">
            <h2 className="titel">13 Karten für dieses Grundstück.</h2>
            <p>Im Bild der Straßenlärm Lden des Umweltbundesamts. Daneben Hochwasser, Starkregen, Radon und die Flurstücke aus dem sächsischen Kataster.</p>
          </div>
          <Aufnahme name="laerm" alt="PLOTRA im Schritt Grundstück: Karte Straßenlärm Lden des Umweltbundesamts über der 3D-Szene, links die Liste der 13 Karten an diesem Ort" />
        </div>
      </Teile>
      <Nachbarn danach="baukoerper" />
      <Einladung titel="Beginnen Sie mit der Adresse Ihres Grundstücks." satz="Mit der Adresse kommen Nachbargebäude, Bäume, Lärm- und Hochwasserkarte." />
    </>
  );
}
