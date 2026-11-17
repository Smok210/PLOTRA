import type { Metadata } from 'next';
import { Einladung } from '@/komponenten/Einladung';
import { Abschnitt, Ausschnitt, Fenster, Kopfband, Titel, Werte } from '@/komponenten/Produkt';
import { Weiter } from '@/komponenten/Schritte';
import { BLATT_GRUNDRISS } from '@/komponenten/seiten/bilder';
import { WOHNUNGSMIX } from '@/inhalt/beispiel';

export const metadata: Metadata = { title: 'Export', description: 'Export aus PLOTRA: vier Präsentationsblätter je Variante in A3 oder A4 als PDF, dazu PNG, SVG, DXF, Rhino 3DM, OBJ, XLSX und CSV.' };

const BLAETTER = ['Grundstückspotenzial', 'Flächen und Wohnungen', 'Visualisierung', 'Grundriss'];

/* Formate nach Tarif, wie in der Vergleichstabelle der Preisseite */
const FORMATE: { name: string; formate: string[]; inhalt: string; tarif: string }[] = [
  { name: 'Bild', formate: ['PNG'], inhalt: 'Bild der Studie', tarif: 'Free' },
  { name: 'Präsentationsblätter', formate: ['PDF'], inhalt: 'Vier Blätter je Variante, A3 oder A4', tarif: 'ab Starter' },
  { name: 'Vektorgrafik', formate: ['SVG'], inhalt: 'Lageplan als Vektorgrafik', tarif: 'ab Starter' },
  { name: 'CAD und 3D', formate: ['DXF', '3DM', 'OBJ'], inhalt: 'Baukörper und Lageplan', tarif: 'ab Pro' },
  { name: 'Tabelle', formate: ['XLSX', 'CSV'], inhalt: 'Kennzahlen und Listen', tarif: 'ab Pro' },
];

export default function Export() {
  return (
    <>
      <Kopfband titel="Vom Modell aufs Blatt: PDF in A3 oder A4, dazu DXF, 3DM und XLSX." satz="Grundstückspotenzial, Flächen und Wohnungen, Visualisierung, Grundriss. Dazu Geometrie und Zahlen für Ihre eigenen Programme.">
        <Fenster
          leiste={<div className="wb-reiter s-fw-reiter s-fw-reiter--blatt" role="img" aria-label="Blatt 04 Grundriss geöffnet">{BLAETTER.map((b, i) => <span key={b} data-an={i === 3 ? '' : undefined}>{b}</span>)}</div>}
          panel={
            <>
              <Titel>Präsentationsblätter</Titel>
              <ul className="s-fp-blaetter">{BLAETTER.map((b, i) => <li key={b}><span className="s-fp-nr">0{i + 1}</span>{b}</li>)}</ul>
              <Werte zeilen={[['Format', 'A3 oder A4'], ['Ausgabe', 'PDF']]} />
            </>
          }
        >
          <Ausschnitt eager c={BLATT_GRUNDRISS} alt="PLOTRA, Präsentationsblatt 04 Grundriss: Geschossgrundriss des Blockrands mit Wohnungen nach Zimmerzahl, daneben die Tabelle der Wohnungen im 1. Obergeschoss" />
        </Fenster>
      </Kopfband>

      <section className="s-sr" aria-labelledby="s-sr-titel">
        <div className="s-sr-kopf">
          <h2 className="s-sr-titel" id="s-sr-titel">Blatt 01 bis 04, jedes aus dem Modell gerechnet.</h2>
          <p className="s-ab-satz">Ändert sich der Baukörper, ändern sich die Blätter mit.</p>
        </div>
        <ol className="s-bl" tabIndex={0} aria-label="Die vier Präsentationsblätter">
          <li className="s-bl-blatt">
            <p className="s-bl-kopf"><span>01</span>Grundstückspotenzial</p>
            <img src="/img/start/szene-1-1600.jpg" width={1600} height={750} loading="lazy" alt="Das Beispielgrundstück in der 3D-Szene" />
            <dl><div><dt>Grundstück</dt><dd>3.566 m²</dd></div><div><dt>GFZ</dt><dd>3,08</dd></div><div><dt>GRZ</dt><dd>0,62</dd></div></dl>
          </li>
          <li className="s-bl-blatt">
            <p className="s-bl-kopf"><span>02</span>Flächen und Wohnungen</p>
            <div className="s-bl-mix" role="img" aria-label="Wohnungsmix 22, 41, 33 und 4 Prozent">{WOHNUNGSMIX.map(([n, , a, f]) => <span key={n} style={{ flexGrow: a, background: f }}></span>)}</div>
            <dl><div><dt>BGF</dt><dd>10.965 m²</dd></div><div><dt>NUF</dt><dd>8.471 m²</dd></div><div><dt>Wohnungen</dt><dd>108</dd></div></dl>
          </li>
          <li className="s-bl-blatt">
            <p className="s-bl-kopf"><span>03</span>Visualisierung</p>
            <img src="/img/start/szene-2-1600.jpg" width={1600} height={750} loading="lazy" alt="3D-Ansicht des Blockrands in der Umgebung" />
            <dl><div><dt>Bauform</dt><dd>Blockrand</dd></div><div><dt>Geschosse</dt><dd>5</dd></div></dl>
          </li>
          <li className="s-bl-blatt">
            <p className="s-bl-kopf"><span>04</span>Grundriss</p>
            <img className="s-bl-plan" src="/img/start/grundriss.jpg" width={1040} height={790} loading="lazy" alt="Grundriss des 1. Obergeschosses" />
            <dl><div><dt>Geschoss</dt><dd>1. OG</dd></div><div><dt>Wohnungen</dt><dd>1 bis 4 Zimmer</dd></div></dl>
          </li>
        </ol>
      </section>

      <Abschnitt titel="PNG im Free, PDF ab Starter, CAD und Tabelle ab Pro." satz="Was Sie weitergeben, entscheidet der Tarif. Grundstück, Baukörper und Auswertung sind in jedem Tarif enthalten.">
        <table className="s-ft">
          <caption className="nur-vorlesen">Exportformate und ab welchem Tarif sie enthalten sind</caption>
          <thead><tr><th scope="col">Ausgabe</th><th scope="col">Formate</th><th scope="col">Inhalt</th><th scope="col">Tarif</th></tr></thead>
          <tbody>
            {FORMATE.map((f) => (
              <tr key={f.name}>
                <th scope="row">{f.name}</th>
                <td><span className="s-ft-formate">{f.formate.map((x) => <code key={x}>{x}</code>)}</span></td>
                <td>{f.inhalt}</td>
                <td><span className="s-ft-tarif" data-pro={f.tarif === 'ab Pro' ? '' : undefined}>{f.tarif}</span></td>
              </tr>
            ))}
          </tbody>
        </table>
      </Abschnitt>

      <Weiter hier="export" />
      <Einladung titel="Ein PNG geht schon im Tarif Free." satz="Ohne Installation, im Browser." />
    </>
  );
}
