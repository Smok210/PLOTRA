import type { Metadata } from 'next';
import { Einladung } from '@/komponenten/Einladung';
import { Ic } from '@/komponenten/Ic';
import { Block, Feld, Fenster, Seitenkopf } from '@/komponenten/Produkt';
import { Nachbarn } from '@/komponenten/Schritte';

export const metadata: Metadata = { title: 'Grundstück', description: 'Grundstück in PLOTRA: Adresse oder Flurstück wählen, Karte, Gelände und Umgebung als Grundlage der Studie.' };

export default function Grundstueck() {
  return (
    <>
      <Seitenkopf aktiv="grundstueck" titel="Grundstück" satz="Adresse oder Flurstück wählen. Karte, Gelände und Umgebung bilden die Grundlage der Studie.">
        <Fenster gross titel="Beispielgrundstück · Grundstück" schritt={1} bild="/img/iso-leer.svg" alt="Isometrie: leeres Grundstück mit gestrichelter Grenze zwischen Bestandsgebäuden, Fluss, Wiese und Park">
          <div className="eingabe"><Ic n="ort" k="ic--klein" />Flurstück 123/4</div>
          <Feld name="Fläche" wert="2.400 m²" />
          <Feld name="Gelände" wert="an" gut />
          <Feld name="Umgebung" wert="an" gut />
        </Fenster>
      </Seitenkopf>

      <section>
        <div className="rahmen">
          <Block titel="Adresse oder Flurstück wählen" text="Das Grundstück lässt sich über die Adresse oder über das Flurstück finden. Seine Grenze liegt danach als Grundlage im Plan.">
            <div className="tafel">
              <div className="eingabe"><Ic n="ort" k="ic--klein" />Flurstück 123/4</div>
              <Feld name="Fläche" wert="2.400 m²" />
            </div>
          </Block>
          <Block gedreht titel="Karte, Gelände, Umgebung" text="Die Karte zeigt die Lage, das Gelände die Höhen, die Umgebung den Bestand ringsum. Alles Weitere baut darauf auf.">
            <div className="plan plan--gerahmt"><img src="/img/plan-aufsicht.svg" width={782} height={572} alt="Lageplan des Beispielgrundstücks mit Bestand, Fluss, Wiese und Park" /></div>
          </Block>
        </div>
      </section>

      <Nachbarn danach="baukoerper" />
      <Einladung titel={<>Beginnen Sie mit der Adresse Ihres <span className="betont">Grundstücks</span>.</>} satz="Kostenlos, im Browser, ohne Installation." />
    </>
  );
}
