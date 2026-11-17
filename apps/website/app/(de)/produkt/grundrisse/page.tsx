import type { Metadata } from 'next';
import { Einladung } from '@/komponenten/Einladung';
import { Aufnahme, Datenkarte, Szenenkopf, Teil, Teile } from '@/komponenten/Produkt';
import { Nachbarn } from '@/komponenten/Schritte';
import { WOHNUNGSMIX } from '@/inhalt/beispiel';

export const metadata: Metadata = { title: 'Grundrisse', description: 'Grundrisse in PLOTRA: Wände, Türen, Fenster und Räume anpassen, Typengrundrisse je Abschnitt, Wohnungsmix in Echtzeit.' };

export default function Grundrisse() {
  return (
    <>
      <Szenenkopf schritt={3} titel="Grundrisse" satz="108 Wohnungen im Blockrand, im Mittel 62 m²." />
      <Teile>
        <Teil titel="Jede Wand lässt sich verschieben." punkte={['Flächen und Wohnungsmix rechnen sofort mit', 'Geprüft nach Landesbauordnung', 'Geprüft nach Förderrichtlinien']}>
          <img className="start-bild" src="/img/start/grundriss.jpg" width={1040} height={790} loading="lazy" alt="PLOTRA: Grundriss eines Blockrands mit Wänden, Türen, Fenstern, Möbeln, Treppenhäusern und Raumflächen" />
        </Teil>
        <Teil gedreht titel="Vier Grundrisse je Abschnitt zur Wahl." text="Für jeden Hausabschnitt schlägt PLOTRA Typengrundrisse vor. Ein Klick tauscht ihn aus.">
          <Aufnahme name="typen" alt="PLOTRA im Schritt Grundrisse: vier Typengrundrisse für einen Abschnitt zur Auswahl, daneben der Geschossgrundriss des Blockrands" />
        </Teil>
        <Teil titel="44 Wohnungen mit zwei Zimmern, 4 mit vier." text="Der Mix steht neben dem Plan und zählt bei jeder Änderung mit.">
          <Datenkarte titel="Wohnungsmix" zeilen={WOHNUNGSMIX.map(([name, anzahl, anteil]) => [name, `${anzahl} · ${anteil} %`])}>
            <div className="bogen__mixbalken datenkarte__balken" role="img" aria-label="Wohnungsmix als Balken">
              {WOHNUNGSMIX.map(([name, , anteil, farbe]) => <span key={name} style={{ flexGrow: anteil, background: farbe }}></span>)}
            </div>
          </Datenkarte>
        </Teil>
      </Teile>
      <Nachbarn davor="baukoerper" danach="auswerten" />
      <Einladung titel="Teilen Sie Ihre Baukörper in Wohnungen." satz="Grundrisse sind ab dem Tarif Pro enthalten." />
    </>
  );
}
