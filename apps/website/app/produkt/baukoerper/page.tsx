import type { Metadata } from 'next';
import { Einladung } from '@/komponenten/Einladung';
import { Ic } from '@/komponenten/Ic';
import { Nachbarn, Schrittleiste } from '@/komponenten/Schritte';

export const metadata: Metadata = { title: 'Baukörper', description: 'Baukörper in PLOTRA: Gebäude generieren oder zeichnen, mit Bauformen, Dach, Geschossen und Parken.' };

export default function Baukoerper() {
  return (
    <>
        <section className="seitenkopf">
          <div className="rahmen seitenkopf__raster">
            <div className="seitenkopf__text">
              <Schrittleiste aktiv="baukoerper" />
              <h1 className="hauptzeile">Baukörper</h1>
              <p className="vorspann">Gebäude generieren oder zeichnen und dabei sehen, was sie für GFZ, Wohnungszahl und Stellplätze bedeuten.</p>
            </div>
            <div>
              <div className="fenster fenster--gross">
                <div className="fenster__leiste" aria-hidden="true"><img src="/brand/plotra_symbol.svg" alt="" /><span>Beispielgrundstück · Baukörper</span><span className="fenster__reiter"><span></span><span className="aktiv"></span><span></span><span></span></span></div>
                <div className="fenster__inhalt">
                  <div className="fenster__plan"><img src="/img/plan-isometrie.svg" width="686" height="430" alt="Isometrie: drei geplante Baukörper in Flieder mit Hof auf einem fiktiven Grundstück zwischen Bestandsgebäuden" /></div>
                  <div className="fenster__seite">
                    <div className="feld"><span>GFZ</span><span>1,8</span></div>
                    <div className="feld"><span>BGF</span><span>4.314 m²</span></div>
                    <div className="feld"><span>WE</span><span>42</span></div>
                    <div className="feld"><span>Stellplätze</span><span>34</span></div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        <section>
          <div className="rahmen">
            <div className="block">
              <div className="block__text">
                <h2 className="titel">Ziel-GFZ vorgeben, Varianten erhalten</h2>
                <p>Der KI-Generator schlägt Baukörper vor, die zum Grundstück und zur Ziel-GFZ passen. Jeder Vorschlag bleibt ein normaler Baukörper: verschieben, ändern, verwerfen.</p>
              </div>
              <div className="block__bild">
                <div className="tafel">
                  <div className="feld"><span>Ziel-GFZ</span><span>1,8</span></div>
                  <div className="regler" style={{ '--w': '60%' } as React.CSSProperties} aria-hidden="true"><i></i><b></b></div>
                  <div className="varianten">
                    <div className="variante"><img src="/img/variante-b.svg" width="312" height="224" alt="Variante mit zwei Zeilen" /><span className="marke marke--still">GFZ 1,6</span></div>
                    <div className="variante gewaehlt"><img src="/img/schritt-baukoerper.svg" width="312" height="224" alt="Variante mit Winkel und Punkthaus, gewählt" /><span className="marke">GFZ 1,8</span></div>
                    <div className="variante"><img src="/img/variante-c.svg" width="312" height="224" alt="Variante in U-Form" /><span className="marke marke--still">GFZ 2,2</span></div>
                  </div>
                </div>
              </div>
            </div>

            <div className="block block--gedreht">
              <div className="block__text">
                <h2 className="titel">Mit einer Bauform beginnen oder frei zeichnen</h2>
                <p>Zeile, Winkel, Punkthaus und U-Form liegen als Bauformen bereit. Wer lieber selbst zeichnet, setzt den Umriss direkt auf das Grundstück.</p>
              </div>
              <div className="block__bild">
                <ul className="formen">
                  <li className="form"><Ic n="zeile" />Zeile</li>
                  <li className="form gewaehlt"><Ic n="winkelform" />Winkel</li>
                  <li className="form"><Ic n="punkthaus" />Punkthaus</li>
                  <li className="form"><Ic n="uform" />U-Form</li>
                </ul>
              </div>
            </div>

            <div className="block">
              <div className="block__text">
                <h2 className="titel">Geschosszahl und Dachform je Baukörper</h2>
                <p>Geschosse hinzufügen oder wegnehmen, Dachform wählen. BGF und GFZ rechnen mit.</p>
              </div>
              <div className="block__bild">
                <div className="tafel">
                  <div className="feld feld--frei"><span>Geschosse</span><span className="zaehler" aria-label="5 Geschosse"><span><Ic n="minus" /></span><span>5</span><span><Ic n="plus" /></span></span></div>
                  <ul className="formen">
                    <li className="form gewaehlt"><Ic n="flachdach" />Flachdach</li>
                    <li className="form"><Ic n="satteldach" />Satteldach</li>
                    <li className="form"><Ic n="pultdach" />Pultdach</li>
                    <li className="form"><Ic n="walmdach" />Walmdach</li>
                  </ul>
                  <div className="feld"><span>BGF dieses Baukörpers</span><span>3.060 m²</span></div>
                </div>
              </div>
            </div>

            <div className="block block--gedreht">
              <div className="block__text">
                <h2 className="titel">Parken: Stellplätze aus dem Stellplatzschlüssel</h2>
                <p>Der Bedarf ergibt sich aus Wohnungszahl und Stellplatzschlüssel. Nachweisen lässt er sich als Tiefgarage, Parkhaus oder mit oberirdischen Stellplätzen. Was übrig bleibt, ist Freifläche.</p>
              </div>
              <div className="block__bild">
                <div className="fenster">
                  <div className="fenster__inhalt">
                    <div className="fenster__plan"><img src="/img/parken.svg" width="312" height="224" alt="Lageplan mit gestricheltem Umriss der Tiefgarage unter dem Hof und einer Reihe oberirdischer Stellplätze" /></div>
                    <div className="fenster__seite">
                      <div className="feld"><span>Schlüssel</span><span>0,8 je WE</span></div>
                      <div className="feld"><span>Bedarf</span><span>34</span></div>
                      <div className="wahl">
                        <span className="wahl__punkt gewaehlt">Tiefgarage</span>
                        <span className="wahl__punkt">Parkhaus</span>
                        <span className="wahl__punkt">Stellplätze</span>
                      </div>
                      <div className="feld feld--gut"><span>Nachweis</span><span><Ic n="haken" k="ic--klein" />34 von 34</span></div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        <Nachbarn davor="grundstueck" danach="grundrisse" />

      <Einladung titel={<>Setzen Sie die ersten Baukörper auf Ihr eigenes <span className="betont">Grundstück</span>.</>} satz="Kostenlos, im Browser, ohne Installation." />
    </>
  );
}
