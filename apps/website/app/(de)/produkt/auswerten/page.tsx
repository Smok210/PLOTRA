import type { Metadata } from 'next';
import { Einladung } from '@/komponenten/Einladung';
import { Block, Feld, Fenster, Seitenkopf } from '@/komponenten/Produkt';
import { Nachbarn } from '@/komponenten/Schritte';

export const metadata: Metadata = { title: 'Auswerten', description: 'Auswerten in PLOTRA: Kennzahlen, Abstandsflächen, Brandschutz, Festsetzungen des B-Plans, Sonne und Schatten, Variantenvergleich.' };

export default function Auswerten() {
  return (
    <>
      <Seitenkopf aktiv="auswerten" daneben titel="Auswerten" satz="Kennzahlen, Abstandsflächen, Brandschutz, B-Plan und Sonne prüfen. Varianten nebeneinander vergleichen.">
        <Fenster titel="Beispielgrundstück · Auswerten" schritt={4} bild="/img/schritt-auswerten.svg" alt="Lageplan mit gestrichelten Abstandsflächen um die geplanten Baukörper">
          <Feld name="GFZ" wert="1,8" />
          <Feld name="Abstände" wert="eingehalten" gut />
          <Feld name="Brandschutz" wert="3 von 3" gut />
          <Feld name="B-Plan" wert="eingehalten" gut />
          <Feld name="Sonne im Hof" wert="5,2 h" />
        </Fenster>
      </Seitenkopf>

      <section>
        <div className="rahmen">
          <Block titel="Kennzahlen" text="GFZ, GRZ, BGF, Wohnungsmix und Stellplätze stehen neben dem Modell und ändern sich mit jedem Baukörper.">
            <div className="tafel">
              <Feld name="GFZ" wert="1,8" /><Feld name="GRZ" wert="0,43" /><Feld name="BGF" wert="4.314 m²" /><Feld name="WE" wert="42" /><Feld name="Stellplätze" wert="34" />
            </div>
          </Block>
          <Block gedreht titel="Abstandsflächen" text="Um jede Wand liegt ihre Abstandsfläche. Überschneidungen werden im Plan markiert.">
            <div className="tafel">
              <Feld name="Tiefe" wert="0,4 H, mind. 3 m" /><Feld name="Wände mit Verstoß" wert="0" /><Feld name="Ergebnis" wert="eingehalten" gut />
            </div>
          </Block>
          <Block titel="Brandschutz" text="Zweiter Rettungsweg, Fluchtweglängen und Brandüberschlag werden am Modell geprüft.">
            <div className="tafel">
              <Feld name="2. Rettungsweg" wert="Aufstellfläche" gut /><Feld name="Fluchtweg" wert="28 m von 35 m" gut /><Feld name="Brandüberschlag" wert="Innenecke frei" gut />
            </div>
          </Block>
          <Block gedreht titel="Festsetzungen des B-Plans" text="Die Variante wird mit den Festsetzungen des Bebauungsplans abgeglichen: GRZ, GFZ, Geschossigkeit und Nutzung.">
            <div className="tafel">
              <Feld name="GRZ" wert="0,43 von 0,6" gut /><Feld name="GFZ" wert="1,8 von 2,0" gut /><Feld name="Geschosse" wert="V von V" gut /><Feld name="Nutzung" wert="Wohnen zulässig" gut />
            </div>
          </Block>
          <Block titel="Sonne und Schatten" text="Schatten zum gewählten Datum und zur gewählten Uhrzeit, dazu die direkten Sonnenstunden je Fläche.">
            <div className="tafel">
              <Feld name="Hof, direkte Sonne" wert="5,2 h" /><Feld name="Schatten" wert="am Stichtag" />
            </div>
          </Block>
          <Block gedreht titel="Varianten vergleichen" text="Varianten stehen mit ihren Kennzahlen nebeneinander. So lässt sich begründen, welche weiterverfolgt wird.">
            <div className="tafel">
              <div className="vergleichchen">
                <span className="kopf">Variante</span><span className="kopf">GFZ</span><span className="kopf">WE</span><span className="kopf">Sonne</span>
                <span className="wahl-zeile">A</span><span className="wahl-zeile">1,8</span><span className="wahl-zeile">42</span><span className="wahl-zeile">5,2 h</span>
                <span>B</span><span>1,6</span><span>38</span><span>6,1 h</span>
                <span>C</span><span>2,2</span><span>50</span><span>3,4 h</span>
              </div>
            </div>
          </Block>
        </div>
      </section>

      <Nachbarn davor="grundrisse" danach="export" />
      <Einladung titel={<>Prüfen Sie Ihre erste <span className="betont">Variante</span>.</>} satz="Kostenlos, im Browser, ohne Installation." />
    </>
  );
}
