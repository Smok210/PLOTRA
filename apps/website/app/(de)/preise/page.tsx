import type { Metadata } from 'next';
import { Einladung } from '@/komponenten/Einladung';
import { Ic } from '@/komponenten/Ic';
import { APP_URL, KONTAKT_URL } from '@/inhalt/seiten';

export const metadata: Metadata = { title: 'Preise', description: 'Tarife von PLOTRA: Free, Starter, Pro und Business.' };

export default function Preise() {
  return (
    <>
        <section className="seitenkopf" style={{ 'paddingBottom': '0' } as React.CSSProperties}>
          <div className="rahmen">
            <div className="seitenkopf__text">
              <p className="kennung seitenkopf__kennung">4 Tarife · ab 0 €</p>
              <h1 className="hauptzeile">Preise</h1>
              <p className="vorspann">Grundstück, Baukörper und Auswertung sind in jedem Tarif enthalten. Grundrisse gibt es ab Pro.</p>
            </div>
          </div>
        </section>

        <section className="abschnitt" style={{ 'paddingTop': 'calc(40 * var(--px))' } as React.CSSProperties}>
          <div className="rahmen">
            <div className="tarife">
              <div className="karte tarif">
                <h2 className="untertitel">Free</h2>
                <p className="klein">Ein Projekt, von der Adresse bis zur Auswertung.</p>
                <p className="tarif__preis">0 €</p>
                <a className="knopf knopf--zweit" href={APP_URL}>Kostenlos testen</a>
                <ul className="tarif__liste"><li><Ic n="haken" /><span>1 Projekt</span></li><li><Ic n="haken" /><span>Grundstück, Baukörper, Auswerten</span></li><li><Ic n="haken" /><span>Export als PNG</span></li></ul>
              </div>
              <div className="karte tarif">
                <h2 className="untertitel">Starter</h2>
                <p className="klein">Zehn Projekte, Varianten im Vergleich, Blätter als PDF.</p>
                <p className="tarif__preis">49 €<small>pro Monat</small></p>
                <a className="knopf knopf--zweit" href={APP_URL}>Starter wählen</a>
                <ul className="tarif__liste"><li><Ic n="haken" /><span>10 Projekte</span></li><li><Ic n="haken" /><span>Varianten vergleichen</span></li><li><Ic n="haken" /><span>Präsentationsblätter als PDF</span></li></ul>
              </div>
              <div className="karte tarif tarif--betont">
                {/* Vier Grenzpunkte: der empfohlene Tarif ist „das Ausgewählte“ */}
                <i className="eckpunkt" aria-hidden="true"></i><i className="eckpunkt" aria-hidden="true"></i><i className="eckpunkt" aria-hidden="true"></i><i className="eckpunkt" aria-hidden="true"></i>
                <h2 className="untertitel">Pro</h2>
                <p className="klein">Grundrisse, alle Exporte, beliebig viele Projekte.</p>
                <p className="tarif__preis">99 €<small>pro Monat</small></p>
                <a className="knopf knopf--haupt" href={APP_URL}>Pro wählen</a>
                <ul className="tarif__liste"><li><Ic n="haken" /><span>Grundrisse generieren</span></li><li><Ic n="haken" /><span>Projekte ohne Grenze</span></li><li><Ic n="haken" /><span>Alle Exporte für CAD und Tabelle</span></li></ul>
              </div>
              <div className="karte tarif">
                <h2 className="untertitel">Business</h2>
                <p className="klein">Mehrere Arbeitsplätze, eine Rechnung.</p>
                <p className="tarif__preis"><span className="tarif__preis--text">Auf Anfrage</span></p>
                <a className="knopf knopf--zweit" href={KONTAKT_URL}>Kontaktieren Sie uns</a>
                <ul className="tarif__liste"><li><Ic n="haken" /><span>3 Nutzer inklusive</span></li><li><Ic n="haken" /><span>Alles aus Pro</span></li><li><Ic n="haken" /><span>Lizenzen zentral verwalten</span></li></ul>
              </div>
            </div>
          </div>
        </section>

        <section className="abschnitt abschnitt--linie">
          <div className="rahmen">
            <div className="kopfblock"><h2 className="titel">Tarife im Vergleich</h2></div>
            <table className="vergleich">
              <colgroup><col /><col /><col /><col /><col /></colgroup>
              <thead><tr><th scope="col">Leistung</th><th scope="col">Free</th><th scope="col">Starter</th><th scope="col" className="spalte-betont">Pro</th><th scope="col">Business</th></tr></thead>
              <tbody>
                  <tr className="gruppe"><th scope="colgroup" colSpan={5}>Umfang</th></tr>
                  <tr><th scope="row">Nutzer</th><td>1</td><td>1</td><td className="spalte-betont">1</td><td>ab 3</td></tr>
                  <tr><th scope="row">Projekte</th><td>1</td><td>10</td><td className="spalte-betont">alle</td><td>alle</td></tr>
                  <tr className="gruppe"><th scope="colgroup" colSpan={5}>Schritte</th></tr>
                  <tr><th scope="row">Grundstück: Umgebung, Lärm- und Hochwasserkarte</th><td><Ic n="haken" label="enthalten" /></td><td><Ic n="haken" label="enthalten" /></td><td className="spalte-betont"><Ic n="haken" label="enthalten" /></td><td><Ic n="haken" label="enthalten" /></td></tr>
                  <tr><th scope="row">Baukörper: Generator, Bauformen, Parken</th><td><Ic n="haken" label="enthalten" /></td><td><Ic n="haken" label="enthalten" /></td><td className="spalte-betont"><Ic n="haken" label="enthalten" /></td><td><Ic n="haken" label="enthalten" /></td></tr>
                  <tr><th scope="row">Grundrisse generieren und anpassen</th><td><Ic n="minus" k="ic--nein" label="nicht enthalten" /></td><td><Ic n="minus" k="ic--nein" label="nicht enthalten" /></td><td className="spalte-betont"><Ic n="haken" label="enthalten" /></td><td><Ic n="haken" label="enthalten" /></td></tr>
                  <tr><th scope="row">Auswerten: Kennzahlen, Abstandsflächen, Sonne</th><td><Ic n="haken" label="enthalten" /></td><td><Ic n="haken" label="enthalten" /></td><td className="spalte-betont"><Ic n="haken" label="enthalten" /></td><td><Ic n="haken" label="enthalten" /></td></tr>
                  <tr><th scope="row">Varianten vergleichen</th><td><Ic n="minus" k="ic--nein" label="nicht enthalten" /></td><td><Ic n="haken" label="enthalten" /></td><td className="spalte-betont"><Ic n="haken" label="enthalten" /></td><td><Ic n="haken" label="enthalten" /></td></tr>
                  <tr className="gruppe"><th scope="colgroup" colSpan={5}>Ausgabe</th></tr>
                  <tr><th scope="row">PNG</th><td><Ic n="haken" label="enthalten" /></td><td><Ic n="haken" label="enthalten" /></td><td className="spalte-betont"><Ic n="haken" label="enthalten" /></td><td><Ic n="haken" label="enthalten" /></td></tr>
                  <tr><th scope="row">Präsentationsblätter A3 und A4 als PDF</th><td><Ic n="minus" k="ic--nein" label="nicht enthalten" /></td><td><Ic n="haken" label="enthalten" /></td><td className="spalte-betont"><Ic n="haken" label="enthalten" /></td><td><Ic n="haken" label="enthalten" /></td></tr>
                  <tr><th scope="row">SVG</th><td><Ic n="minus" k="ic--nein" label="nicht enthalten" /></td><td><Ic n="haken" label="enthalten" /></td><td className="spalte-betont"><Ic n="haken" label="enthalten" /></td><td><Ic n="haken" label="enthalten" /></td></tr>
                  <tr><th scope="row">DXF, Rhino 3DM, OBJ</th><td><Ic n="minus" k="ic--nein" label="nicht enthalten" /></td><td><Ic n="minus" k="ic--nein" label="nicht enthalten" /></td><td className="spalte-betont"><Ic n="haken" label="enthalten" /></td><td><Ic n="haken" label="enthalten" /></td></tr>
                  <tr><th scope="row">XLSX, CSV</th><td><Ic n="minus" k="ic--nein" label="nicht enthalten" /></td><td><Ic n="minus" k="ic--nein" label="nicht enthalten" /></td><td className="spalte-betont"><Ic n="haken" label="enthalten" /></td><td><Ic n="haken" label="enthalten" /></td></tr>
                  <tr className="gruppe"><th scope="colgroup" colSpan={5}>Büro</th></tr>
                  <tr><th scope="row">Lizenzen zentral verwalten</th><td><Ic n="minus" k="ic--nein" label="nicht enthalten" /></td><td><Ic n="minus" k="ic--nein" label="nicht enthalten" /></td><td className="spalte-betont"><Ic n="minus" k="ic--nein" label="nicht enthalten" /></td><td><Ic n="haken" label="enthalten" /></td></tr>
                  <tr><th scope="row">Zahlung auf Rechnung</th><td><Ic n="minus" k="ic--nein" label="nicht enthalten" /></td><td><Ic n="minus" k="ic--nein" label="nicht enthalten" /></td><td className="spalte-betont"><Ic n="minus" k="ic--nein" label="nicht enthalten" /></td><td><Ic n="haken" label="enthalten" /></td></tr>
                  <tr><th scope="row">Einführung für das Büro</th><td><Ic n="minus" k="ic--nein" label="nicht enthalten" /></td><td><Ic n="minus" k="ic--nein" label="nicht enthalten" /></td><td className="spalte-betont"><Ic n="minus" k="ic--nein" label="nicht enthalten" /></td><td><Ic n="haken" label="enthalten" /></td></tr>
              </tbody>
            </table>
          </div>
        </section>

        <section className="abschnitt abschnitt--ruhig">
          <div className="rahmen">
            <div className="kopfblock"><h2 className="titel">Häufige Fragen</h2></div>
            <div className="fragen">
              <details><summary>Muss ich etwas installieren?<Ic n="plus" /></summary><p>Nein. PLOTRA läuft im Browser.</p></details>
              <details><summary>In welchen Formaten kann ich exportieren?<Ic n="plus" /></summary><p>Präsentationsblätter in A3 und A4 als PDF. Dazu PNG, SVG, DXF, Rhino 3DM, OBJ, XLSX und CSV. Welche Formate enthalten sind, hängt vom Tarif ab.</p></details>
              <details><summary>Was kostet Business?<Ic n="plus" /></summary><p>Für Business gibt es keinen Listenpreis. Kontaktieren Sie uns für ein Angebot.</p></details>
            </div>
          </div>
        </section>

      <Einladung titel={"Beginnen Sie mit dem kostenlosen Tarif."} satz="Ein Projekt, ohne Installation." />
    </>
  );
}
