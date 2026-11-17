import type { Metadata } from 'next';
import { Einladung } from '@/komponenten/Einladung';
import { Ic } from '@/komponenten/Ic';
import { Ausschnitt, Kopfband } from '@/komponenten/Produkt';
import { RAUM_BAD_SCHLAFEN, RAUM_WOHNKUECHE } from '@/komponenten/seiten/bilder';
import { APP_URL, KONTAKT_URL } from '@/inhalt/seiten';

export const metadata: Metadata = { title: 'Preise', description: 'Tarife von PLOTRA: Free 0 € mit einem Projekt, Starter 49 € im Monat, Pro 99 € im Monat mit Grundrissen, Business auf Anfrage.' };

type Tarif = { name: string; satz: string; preis: string; zeit?: string; knopf: string; href: string; pro?: boolean; eckdaten: [string, string][] };

/* Fakten wie bisher auf dieser Seite und in PRODUCT.md; nichts dazuerfunden. */
const TARIFE: Tarif[] = [
  { name: 'Free', satz: 'Ein Projekt, von der Adresse bis zur Auswertung.', preis: '0 €', knopf: 'Kostenlos testen', href: APP_URL, eckdaten: [['Projekte', '1'], ['Grundrisse', '–'], ['Varianten vergleichen', '–'], ['Export', 'PNG']] },
  { name: 'Starter', satz: 'Zehn Projekte, Varianten im Vergleich, Blätter als PDF.', preis: '49 €', zeit: 'pro Monat', knopf: 'Starter wählen', href: APP_URL, eckdaten: [['Projekte', '10'], ['Grundrisse', '–'], ['Varianten vergleichen', 'ja'], ['Export', 'PNG, PDF, SVG']] },
  { name: 'Pro', satz: 'Grundrisse, alle Exporte, Projekte ohne Grenze.', preis: '99 €', zeit: 'pro Monat', knopf: 'Pro wählen', href: APP_URL, pro: true, eckdaten: [['Projekte', 'ohne Grenze'], ['Grundrisse', 'ja'], ['Varianten vergleichen', 'ja'], ['Export', 'alle, mit DXF, 3DM, XLSX']] },
  { name: 'Business', satz: 'Mehrere Arbeitsplätze, eine Rechnung.', preis: 'Auf Anfrage', knopf: 'Anfrage schreiben', href: KONTAKT_URL, eckdaten: [['Projekte', 'ohne Grenze'], ['Grundrisse', 'ja'], ['Nutzer', 'ab 3'], ['Export', 'alle']] },
];

type Zeile = [string, (boolean | string)[]];
const VERGLEICH: [string, Zeile[]][] = [
  ['Umfang', [['Nutzer', ['1', '1', '1', 'ab 3']], ['Projekte', ['1', '10', 'ohne Grenze', 'ohne Grenze']]]],
  ['Schritte', [
    ['Grundstück: Umgebung, Lärm- und Hochwasserkarte', [true, true, true, true]],
    ['Baukörper: Generator, Bauformen, Parken', [true, true, true, true]],
    ['Grundrisse generieren und anpassen', [false, false, true, true]],
    ['Auswerten: Kennzahlen, Abstandsflächen, Sonne', [true, true, true, true]],
    ['Varianten vergleichen', [false, true, true, true]],
  ]],
  ['Ausgabe', [
    ['PNG', [true, true, true, true]],
    ['Präsentationsblätter A3 und A4 als PDF', [false, true, true, true]],
    ['SVG', [false, true, true, true]],
    ['DXF, Rhino 3DM, OBJ', [false, false, true, true]],
    ['XLSX, CSV', [false, false, true, true]],
  ]],
  ['Büro', [
    ['Lizenzen zentral verwalten', [false, false, false, true]],
    ['Mehrere Arbeitsplätze, eine Rechnung', [false, false, false, true]],
  ]],
];

function Zelle({ w }: { w: boolean | string }) {
  if (w === true) return <Ic n="haken" k="pt-ja" label="enthalten" />;
  if (w === false) return <span className="s-pt-nein" role="img" aria-label="nicht enthalten"></span>;
  return <>{w}</>;
}

export default function Preise() {
  return (
    <>
      <Kopfband titel="Ein Projekt kostenlos. Grundrisse ab Pro." satz="Grundstück, Baukörper und Auswertung sind in jedem Tarif enthalten. PLOTRA läuft im Browser, ohne Installation.">
        <div className="s-tf">
          {TARIFE.map((t) => (
            <section key={t.name} className={t.pro ? 's-tf-spalte s-tf-spalte--pro' : 's-tf-spalte'} aria-labelledby={`tarif-${t.name}`}>
              {t.pro ? <><i className="s-griff" aria-hidden="true"></i><i className="s-griff" aria-hidden="true"></i><i className="s-griff" aria-hidden="true"></i><i className="s-griff" aria-hidden="true"></i></> : null}
              <h2 className="s-tf-name" id={`tarif-${t.name}`}>{t.name}{t.pro ? <span className="s-tf-marke">mit Grundrissen</span> : null}</h2>
              <p className="s-tf-satz">{t.satz}</p>
              <p className={t.zeit ? 's-tf-preis' : 's-tf-preis s-tf-preis--text'}>{t.preis}{t.zeit ? <small>{t.zeit}</small> : null}</p>
              <a className={t.pro ? 's-tf-knopf s-tf-knopf--haupt' : 's-tf-knopf'} href={t.href}>{t.knopf}</a>
              <dl className="s-tf-eckdaten">{t.eckdaten.map(([n, w]) => <div key={n}><dt>{n}</dt><dd data-leer={w === '–' ? '' : undefined}>{w === '–' ? <><span aria-hidden="true">–</span><span className="nur-vorlesen">nicht enthalten</span></> : w}</dd></div>)}</dl>
            </section>
          ))}
        </div>
      </Kopfband>

      <section className="s-pp" aria-labelledby="s-pp-titel">
        <div className="s-pp-innen">
          <div className="s-pp-bilder">
            <Ausschnitt k="s-as--plan" c={RAUM_WOHNKUECHE} alt="Grundrissausschnitt aus PLOTRA: Wohnküche mit 35,2 m², Esstisch, Küchenzeile und Balkon" />
            <Ausschnitt k="s-as--plan" c={RAUM_BAD_SCHLAFEN} alt="Grundrissausschnitt aus PLOTRA: Bad mit 4,3 m² und Schlafzimmer mit 15,2 m²" />
          </div>
          <div className="s-pp-text">
            <h2 className="s-pp-titel" id="s-pp-titel">Was Pro dazulegt: der Grundriss bis zum Bett.</h2>
            <dl className="s-pp-werte">
              <div><dt>Typengrundrisse in der Bibliothek</dt><dd>61</dd></div>
              <div><dt>CAD und 3D</dt><dd>DXF, 3DM, OBJ</dd></div>
              <div><dt>Tabelle</dt><dd>XLSX, CSV</dd></div>
            </dl>
          </div>
        </div>
      </section>

      <section className="s-ab">
        <div className="s-ab-innen">
          <div className="s-ab-kopf"><h2 className="s-ab-titel">Tarife im Vergleich</h2></div>
          <p className="s-pt-hinweis" aria-hidden="true">Tabelle seitlich wischen<Ic n="pfeil" /></p>
          <div className="s-pt-rolle" tabIndex={0} role="region" aria-label="Tarife im Vergleich, seitlich scrollbar">
            <table className="s-pt">
              <thead>
                <tr><th scope="col"><span className="nur-vorlesen">Leistung</span></th>{TARIFE.map((t) => <th scope="col" key={t.name} data-pro={t.pro ? '' : undefined}>{t.name}</th>)}</tr>
              </thead>
              {VERGLEICH.map(([gruppe, zeilen]) => (
                <tbody key={gruppe}>
                  <tr className="s-pt-gruppe"><th scope="colgroup" colSpan={5}>{gruppe}</th></tr>
                  {zeilen.map(([name, werte]) => (
                    <tr key={name}><th scope="row">{name}</th>{werte.map((w, i) => <td key={i} data-pro={i === 2 ? '' : undefined}><Zelle w={w} /></td>)}</tr>
                  ))}
                </tbody>
              ))}
            </table>
          </div>
        </div>
      </section>

      <section className="s-ab s-ab--ruhig">
        <div className="s-ab-innen s-ab-innen--fragen">
          <div className="s-ab-kopf"><h2 className="s-ab-titel">Fragen zu den Tarifen</h2></div>
          <div className="s-fr">
            <details><summary>Muss ich etwas installieren?<Ic n="plus" /></summary><p>Nein. PLOTRA läuft im Browser.</p></details>
            <details><summary>In welchen Formaten kann ich exportieren?<Ic n="plus" /></summary><p>Präsentationsblätter in A3 und A4 als PDF. Dazu PNG, SVG, DXF, Rhino 3DM, OBJ, XLSX und CSV. Welche Formate enthalten sind, hängt vom Tarif ab.</p></details>
            <details><summary>Ab welchem Tarif gibt es Grundrisse?<Ic n="plus" /></summary><p>Ab Pro. Grundstück, Baukörper und Auswertung sind schon im Tarif Free enthalten.</p></details>
            <details><summary>Was kostet Business?<Ic n="plus" /></summary><p>Für Business gibt es keinen Listenpreis. Schreiben Sie uns an <a href="mailto:hello@plotra.ai">hello@plotra.ai</a>, wir machen ein Angebot.</p></details>
          </div>
        </div>
      </section>

      <Einladung titel="Free: ein Projekt für 0 €." satz="Ohne Installation, im Browser." />
    </>
  );
}
