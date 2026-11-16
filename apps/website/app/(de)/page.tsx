import { Blatt } from '@/komponenten/Blatt';
import { Einladung } from '@/komponenten/Einladung';
import { Ic } from '@/komponenten/Ic';
import { Story } from '@/komponenten/Story';
import { Svg } from '@/komponenten/Svg';
import { APP_URL, KONTAKT_URL } from '@/inhalt/seiten';

export default function Startseite() {
  return (
    <>
  
        <section className="einstieg">
          <div className="rahmen einstieg__raster">
            <div className="einstieg__text">
              <h1 className="hauptzeile">Sehen, was ein <span className="betont">Grundstück</span> kann.</h1>
              <p className="vorspann">Von der Adresse zur geprüften Bebauungsstudie.</p>
              <div className="knopfreihe">
                <a className="knopf knopf--haupt" href={APP_URL}>Kostenlos testen</a>
                <a className="knopf knopf--zweit" href={KONTAKT_URL}>Demo ansehen</a>
              </div>
            </div>
            <div className="plan einstieg__bild"><div className="einstieg__zeichnung"><Svg name="iso" />
              <svg className="hinweislinien" viewBox="0 0 686 430" aria-hidden="true"><path d="M373 135 484 76M263 151 128 86M325 219 96 352" /><circle cx="373" cy="135" r="2.4"/><circle cx="263" cy="151" r="2.4"/><circle cx="325" cy="219" r="2.4"/></svg>
              <span className="marke plan__marke" style={{ 'left': '70.6%', 'top': '17.7%' } as React.CSSProperties}>GFZ 1,8</span>
              <span className="marke plan__marke plan__marke--links" style={{ 'left': '18.7%', 'top': '20%' } as React.CSSProperties}>42 WE</span>
              <span className="marke plan__marke plan__marke--unten" style={{ 'left': '3%', 'top': '81.9%' } as React.CSSProperties}>BGF 4.314 m²</span>
              </div>
              <p className="mono plan__notiz">Beispielgrundstück, 2.400 m² · Beispielwerte</p>
            </div>
          </div>
        </section>

  
        <section className="abschnitt abschnitt--linie" id="ablauf">
          <div className="rahmen">
            <div className="kopfblock">
              <h2 className="titel">Vier Schritte vom Grundstück zur Studie</h2>
            </div>
            <Story>
              <div className="story__buehne">
                <div className="story__szene" data-schritt="1" data-var="">
                  <div className="story__fortschritt" aria-hidden="true"><span></span><span></span><span></span><span></span></div>
                  <Svg name="story" />
                  <div className="chat" aria-hidden="true">
                    <p className="blase chat__frage"><span data-chat-frage></span></p>
                    <p className="blase blase--ki chat__antwort"><Ic n="funke" /><span data-chat-antwort></span></p>
                  </div>
                  <div className="story__tafeln">
                    <div className="story__tafel">
                      <div className="eingabe"><Ic n="ort" k="ic--klein" /><span><span data-tippe="Flurstück 123/4">Flurstück 123/4</span><i className="zeiger" aria-hidden="true"></i></span></div>
                      <div className="feld"><span>Fläche</span><span>2.400 m²</span></div>
                      <div className="feld feld--gut"><span>Gelände</span><span><Ic n="haken" k="ic--klein" />an</span></div>
                      <div className="feld feld--gut"><span>Umgebung</span><span><Ic n="haken" k="ic--klein" />an</span></div>
                    </div>
                    <div className="story__tafel">
                      <div className="feld"><span>Ziel-GFZ</span><span>1,8</span></div>
                      <div className="feld"><span>Variante</span><span data-var-name>A</span></div>
                      <div className="feld"><span>GFZ</span><span data-var-gfz>1,8</span></div>
                      <div className="wahl" aria-hidden="true">
                        <span className="wahl__punkt wahl__punkt--nur" data-form="zeile"><Ic n="zeile" /></span>
                        <span className="wahl__punkt wahl__punkt--nur gewaehlt" data-form="winkelform"><Ic n="winkelform" /></span>
                        <span className="wahl__punkt wahl__punkt--nur" data-form="punkthaus"><Ic n="punkthaus" /></span>
                        <span className="wahl__punkt wahl__punkt--nur" data-form="uform"><Ic n="uform" /></span>
                      </div>
                    </div>
                    <div className="story__tafel">
                      <div className="feld breit"><span>Wohnungsmix</span><span>42 WE</span></div>
                      <div className="balken"><span>1 Zi.</span><i style={{ 'width': '38%' } as React.CSSProperties}></i><span>6</span></div>
                      <div className="balken"><span>2 Zi.</span><i style={{ 'width': '100%' } as React.CSSProperties}></i><span>16</span></div>
                      <div className="balken"><span>3 Zi.</span><i style={{ 'width': '88%' } as React.CSSProperties}></i><span>14</span></div>
                      <div className="balken"><span>4 Zi.</span><i style={{ 'width': '38%' } as React.CSSProperties}></i><span>6</span></div>
                    </div>
                    <div className="story__tafel">
                      <div className="pruefung" data-pruef="abstand"><Ic n="haken" /><span>Abstände</span></div>
                      <div className="pruefung" data-pruef="brand"><Ic n="haken" /><span>Brandschutz</span></div>
                      <div className="pruefung" data-pruef="bplan"><Ic n="haken" /><span>B-Plan</span></div>
                      <div className="pruefung" data-pruef="sonne"><Ic n="haken" /><span>Sonne</span></div>
                      <div className="pruefdetail">
                        <ul data-pruef="abstand"><li>Tiefe<b>0,4 H, mind. 3 m</b></li><li>Wände mit Verstoß<b>0</b></li></ul>
                        <ul data-pruef="brand"><li>2. Rettungsweg<b>Aufstellfläche</b></li><li>Fluchtweg<b>28 m von 35 m</b></li><li>Brandüberschlag<b>Innenecke frei</b></li></ul>
                        <ul data-pruef="bplan"><li>GRZ<b>0,43 von 0,6</b></li><li>GFZ<b>1,8 von 2,0</b></li><li>Geschosse<b>V von V</b></li><li>Nutzung<b>Wohnen zulässig</b></li></ul>
                        <ul data-pruef="sonne"><li>Hof, direkte Sonne<b>5,2 h</b></li><li>Schatten<b>am Stichtag</b></li></ul>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
              <ol className="story__schritte">
                <li className="story__schritt">
                  <h3 className="untertitel"><span className="nr" aria-hidden="true">1</span><Ic n="grundstueck" />Grundstück</h3>
                  <p>Adresse oder Flurstück wählen. Karte, Gelände und Umgebung kommen dazu.</p>
                  <a className="textlink" href="/produkt/grundstueck/">Grundstück ansehen <Ic n="pfeil" k="ic--klein" /></a>
                </li>
                <li className="story__schritt">
                  <h3 className="untertitel"><span className="nr" aria-hidden="true">2</span><Ic n="baukoerper" />Baukörper</h3>
                  <p>Gebäude zeichnen, generieren oder dem KI-Assistenten beschreiben. Zur Ziel-GFZ entstehen mehrere Varianten, mit Bauformen, Parken und Freiflächen.</p>
                  <a className="textlink" href="/produkt/baukoerper/">Baukörper ansehen <Ic n="pfeil" k="ic--klein" /></a>
                </li>
                <li className="story__schritt">
                  <h3 className="untertitel"><span className="nr" aria-hidden="true">3</span><Ic n="grundrisse" />Grundrisse</h3>
                  <p>Aus der Wohnungsteilung entsteht der Geschossplan. Räume werden zoniert, der Wohnungsmix zählt mit.</p>
                  <a className="textlink" href="/produkt/grundrisse/">Grundrisse ansehen <Ic n="pfeil" k="ic--klein" /></a>
                </li>
                <li className="story__schritt">
                  <h3 className="untertitel"><span className="nr" aria-hidden="true">4</span><Ic n="auswerten" />Auswerten</h3>
                  <p>Abstandsflächen, Brandschutz und die Festsetzungen des B-Plans prüfen, Sonne und Schatten simulieren, Varianten vergleichen. Oder den Assistenten fragen.</p>
                  <a className="textlink" href="/produkt/auswerten/">Auswerten ansehen <Ic n="pfeil" k="ic--klein" /></a>
                </li>
              </ol>
            </Story>
          </div>
        </section>

  
        <section className="abschnitt abschnitt--linie">
          <div className="rahmen geteilt">
            <div className="kopfblock">
              <h2 className="titel">Der KI-Assistent: sagen, was Sie brauchen</h2>
              <p className="vorspann">Er erzeugt Varianten, ändert Baukörper und prüft Kennzahlen und Abstandsflächen. Sie legen fest, ob er das Projekt ändern darf oder nur Auskunft gibt.</p>
              <a className="textlink" href="/produkt/baukoerper/">Baukörper ansehen <Ic n="pfeil" k="ic--klein" /></a>
            </div>
            <div className="assistent">
              <div className="gespraech" role="img" aria-label="Beispiel für ein Gespräch mit dem KI-Assistenten">
                <p className="blase" aria-hidden="true">Zwei Zeilen mit Ziel-GFZ 1,6.</p>
                <p className="blase blase--ki" aria-hidden="true"><Ic n="funke" /><span>Variante B erzeugt: GFZ 1,6, 38 WE.</span></p>
                <p className="blase" aria-hidden="true">Passt die Variante zum B-Plan?</p>
                <p className="blase blase--ki" aria-hidden="true"><Ic n="funke" /><span>Ja. GRZ, GFZ und Geschosse liegen in den Festsetzungen.</span></p>
              </div>
            </div>
          </div>
        </section>

  
        <section className="abschnitt">
          <div className="rahmen ausgabe">
            <Blatt />
        <div className="ausgabe__text">
              <h2 className="titel">Präsentationsblätter und Exporte</h2>
              <p className="vorspann">Präsentationsblätter in A3 und A4 als PDF. Für die Weiterbearbeitung gehen Geometrie und Zahlen in die Programme, mit denen Sie ohnehin arbeiten.</p>
              <ul className="markenreihe" aria-label="Exportformate">
                <li className="marke marke--still">PDF</li><li className="marke marke--still">PNG</li><li className="marke marke--still">DXF</li><li className="marke marke--still">3DM</li><li className="marke marke--still">OBJ</li><li className="marke marke--still">SVG</li><li className="marke marke--still">XLSX</li><li className="marke marke--still">CSV</li>
              </ul>
              <a className="textlink" href="/produkt/export/">Export ansehen <Ic n="pfeil" k="ic--klein" /></a>
            </div>
          </div>
        </section>

  
        <section className="abschnitt abschnitt--ruhig">
          <div className="rahmen geteilt">
            <div className="kopfblock"><h2 className="titel">Für wen PLOTRA gedacht ist</h2></div>
            <div className="zielliste">
              <a className="zielzeile" href="/loesungen/architekturbueros/">
                <h3 className="zielzeile__name">Architekturbüros</h3>
                <p>Akquise, Machbarkeitsstudie und Variantenvergleich mit dem Bauherrn.</p>
                <span className="textlink">Lösung ansehen <Ic n="pfeil" k="ic--klein" /></span>
              </a>
              <a className="zielzeile" href="/loesungen/projektentwicklung/">
                <h3 className="zielzeile__name">Projektentwicklung</h3>
                <p>Früh einschätzen, was auf einem Grundstück möglich ist.</p>
                <span className="textlink">Lösung ansehen <Ic n="pfeil" k="ic--klein" /></span>
              </a>
              <a className="zielzeile" href="/loesungen/stadtplanung-kommunen/">
                <h3 className="zielzeile__name">Stadtplanung und Kommunen</h3>
                <p>Dichte, Abstände und Varianten im Quartier prüfen.</p>
                <span className="textlink">Lösung ansehen <Ic n="pfeil" k="ic--klein" /></span>
              </a>
            </div>
          </div>
        </section>

      <Einladung titel={<>Probieren Sie es an Ihrem eigenen <span className="betont">Grundstück</span> aus.</>} satz="Kostenlos, im Browser, ohne Installation. Das erste Projekt beginnt mit einer Adresse." />
    </>
  );
}
