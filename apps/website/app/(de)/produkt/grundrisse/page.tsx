import type { Metadata } from 'next';
import { Einladung } from '@/komponenten/Einladung';
import { Balken, Block, Feld, Fenster, Seitenkopf } from '@/komponenten/Produkt';
import { Nachbarn } from '@/komponenten/Schritte';

export const metadata: Metadata = { title: 'Grundrisse', description: 'Grundrisse in PLOTRA: Geschossplan aus der Wohnungsteilung, Raumzonierung und Wohnungsmix.' };

const MIX = [['1 Zi.', 38, 6], ['2 Zi.', 100, 16], ['3 Zi.', 88, 14], ['4 Zi.', 38, 6]] as const;

export default function Grundrisse() {
  return (
    <>
      <Seitenkopf aktiv="grundrisse" daneben titel="Grundrisse" satz="Aus der Wohnungsteilung entsteht der Geschossplan. Räume werden zoniert, der Wohnungsmix zählt mit.">
        <Fenster titel="Beispielgrundstück · Grundrisse" schritt={3} bild="/img/schritt-grundrisse.svg" alt="Schematischer Geschossplan: Ausschnitt eines Riegels mit zwei Treppenkernen und vier Wohnungen">
          <Feld name="Wohnungsmix" wert="42 WE" />
          {MIX.map(([n, b, z]) => <Balken key={n} name={n} breite={b} zahl={z} />)}
        </Fenster>
      </Seitenkopf>

      <section>
        <div className="rahmen">
          <Block titel="Geschossplan aus der Wohnungsteilung" text="Der Baukörper wird in Wohnungen geteilt. Daraus entsteht der Geschossplan mit Treppenkernen und Wohnungstrennwänden.">
            <div className="plan plan--gerahmt"><img src="/img/schritt-grundrisse.svg" width={312} height={224} alt="Geschossplan mit Treppenkernen und Wohnungstrennwänden" /></div>
          </Block>
          <Block gedreht titel="Raumzonierung" text="Wohnräume liegen an der Fassade, Bad und Flur an der Kernseite. Die Zonierung ist schematisch.">
            <div className="tafel">
              <div className="legende legende--liste"><i style={{ background: '#F4F1FA' }} />Wohnräume an der Fassade</div>
              <div className="legende legende--liste"><i style={{ background: '#E6E0F4' }} />Bad und Flur an der Kernseite</div>
              <div className="legende legende--liste"><i style={{ background: '#fff' }} />Treppenkern</div>
            </div>
          </Block>
          <Block titel="Wohnungsmix" text="Die Zahl der Wohnungen nach Zimmern steht neben dem Plan und ändert sich mit der Teilung.">
            <div className="tafel">
              <Feld name="Wohnungen" wert="42" />
              {MIX.map(([n, b, z]) => <Balken key={n} name={n} breite={b} zahl={z} />)}
            </div>
          </Block>
          <p className="hinweis" style={{ marginBottom: 72 }}><b>In Arbeit</b>Möblierung, Bemaßung, Wohnfläche nach WoFlV, Tageslicht je Wohnung und Fassade aus dem Grundriss. Grundrisse sind ab dem Tarif Pro enthalten.</p>
        </div>
      </section>

      <Nachbarn davor="baukoerper" danach="auswerten" />
      <Einladung titel={<>Teilen Sie Ihre Baukörper in <span className="betont">Wohnungen</span>.</>} satz="Im Browser, ohne Installation. Grundrisse sind ab dem Tarif Pro enthalten." />
    </>
  );
}
