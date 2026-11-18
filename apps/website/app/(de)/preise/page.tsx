import type { Metadata } from 'next';
import { Ic } from '@/komponenten/Ic';
import { Ausschnitt, Kopfband } from '@/komponenten/Produkt';
import { RAUM_BAD_SCHLAFEN, RAUM_WOHNKUECHE } from '@/komponenten/seiten/bilder';
import { ProTarif } from '@/komponenten/seiten/ProTarif';
import { APP_URL, KONTAKT_URL } from '@/inhalt/seiten';

export const metadata: Metadata = { title: 'Preise', description: 'Tarife von PLOTRA: Free mit einem Projekt und 50 Credits am Tag, Pro ab 25 € im Monat mit Grundrissen und allen Exporten, Enterprise auf Anfrage.' };

/*
 * Tarife und Credits wie in der App, nichts dazuerfunden:
 *   plotra/apps/api/src/lib/catalog.ts (PLANS: Free 50 Credits/Tag, 1 Projekt; Pro 500 Credits ab 25 €; Enterprise individuell)
 *   plotra/apps/web/src/pages/Plans.svelte (Pro-Stufen 500/25 €, 1.000/45 €, 2.500/99 €)
 *   plotra/apps/api/src/config.ts (floorplanCost 2 je Gebäude, renderCost 3, chatCost 1, saveCost 1 bei charge-on-save)
 *   plotra/apps/api/src/routes/floorplans.ts (FLOORPLAN_PLANS: Grundrisse nur PRO und TRIAL)
 *   plotra/apps/web/src/lib/config.ts (EXPORT_GATE 'plan': Export im Tarif Free gesperrt)
 * Einen Testzeitraum (TRIAL) zeigt die Tarifseite der App nicht an; er wird hier nicht erwähnt.
 */
type Tarif = { name: string; satz: string; preis?: string; knopf: string; href: string; pro?: boolean; eckdaten: [string, string][] };

const TARIFE: Tarif[] = [
  { name: 'Free', satz: 'Ein Projekt, von der Adresse bis zur Auswertung.', preis: '0 €', knopf: 'Kostenlos testen', href: APP_URL, eckdaten: [['Projekte', '1'], ['Credits', '50 am Tag'], ['Grundrisse', '–'], ['Export', '–']] },
  { name: 'Pro', satz: 'Grundrisse, alle Exporte, Projekte ohne Grenze.', knopf: 'Pro wählen', href: APP_URL, pro: true, eckdaten: [['Projekte', 'ohne Grenze'], ['Credits', 'je Monat nach Stufe'], ['Grundrisse', 'ja'], ['Export', 'PDF, DXF, 3DM, XLSX …']] },
  { name: 'Enterprise', satz: 'Für Büros mit eigenen Anforderungen.', preis: 'Auf Anfrage', knopf: 'Anfrage schreiben', href: KONTAKT_URL, eckdaten: [['Credits', 'individuell'], ['Anmeldung', 'SSO'], ['Support', 'persönlich'], ['Daten', 'eigene Anbindungen']] },
];

/* Was eine Aktion in der App kostet (apps/api/src/config.ts) */
const KOSTEN: [string, string, string][] = [
  ['Grundrisse berechnen', '2', 'je Gebäude; unveränderte Abschnitte kommen kostenlos aus dem Speicher'],
  ['KI-Rendering', '3', 'je Bild'],
  ['Nachricht an den Assistenten', '1', 'je Frage'],
  ['Variante speichern', '1', 'je Speicherung'],
];

type Zeile = [string, (boolean | string)[]];
const VERGLEICH: [string, Zeile[]][] = [
  ['Umfang', [['Projekte', ['1', 'ohne Grenze', 'ohne Grenze']], ['Credits', ['50 am Tag', '500 bis 2.500 im Monat', 'individuell']]]],
  ['Schritte', [
    ['Grundstück: Umgebung, Kartenebenen', [true, true, true]],
    ['Baukörper: Generator, Bauformen', [true, true, true]],
    ['Auswerten: Kennzahlen, Abstandsflächen, Sonne', [true, true, true]],
    ['Grundrisse generieren und anpassen', [false, true, true]],
    ['KI-Renderings und KI-Assistent', [true, true, true]],
  ]],
  ['Ausgabe', [
    ['Präsentationsblätter A3 und A4 als PDF', [false, true, true]],
    ['PNG und Kurzbericht', [false, true, true]],
    ['DXF, SVG, Rhino 3DM, OBJ', [false, true, true]],
    ['XLSX, CSV', [false, true, true]],
  ]],
  ['Büro', [
    ['Teamarbeit', [false, true, true]],
    ['SSO', [false, false, true]],
    ['Persönlicher Support', [false, false, true]],
    ['Eigene Datenanbindungen', [false, false, true]],
  ]],
];

function Zelle({ w }: { w: boolean | string }) {
  if (w === true) return <Ic n="haken" k="s-pt-ja" label="enthalten" />;
  if (w === false) return <span className="s-pt-nein" role="img" aria-label="nicht enthalten"></span>;
  return <>{w}</>;
}

export default function Preise() {
  return (
    <>
      <Kopfband titel="Kostenlos anfangen." satz="Free mit einem Projekt und 50 Credits am Tag. Pro ab 25 € im Monat mit Grundrissen, allen Exporten und Projekten ohne Grenze. Credits bezahlen die Rechenarbeit: Grundrisse, Renderings, Assistent.">
        <div className="s-tf">
          {TARIFE.map((t) => (
            <section key={t.name} className={t.pro ? 's-tf-spalte s-tf-spalte--pro' : 's-tf-spalte'} aria-labelledby={`tarif-${t.name}`}>
              {t.pro ? <><i className="s-griff" aria-hidden="true"></i><i className="s-griff" aria-hidden="true"></i><i className="s-griff" aria-hidden="true"></i><i className="s-griff" aria-hidden="true"></i></> : null}
              <h2 className="s-tf-name" id={`tarif-${t.name}`}>{t.name}{t.pro ? <span className="s-tf-marke">ab 25 €</span> : null}</h2>
              <p className="s-tf-satz">{t.satz}</p>
              <div className="s-tf-preiszeile">{t.pro ? <ProTarif /> : <p className={t.preis === '0 €' ? 's-tf-preis' : 's-tf-preis s-tf-preis--text'}>{t.preis}</p>}</div>
              <a className={t.pro ? 's-tf-knopf s-tf-knopf--haupt' : 's-tf-knopf'} href={t.href}>{t.knopf}</a>
              <dl className="s-tf-eckdaten">{t.eckdaten.map(([n, w]) => <div key={n}><dt>{n}</dt><dd data-leer={w === '–' ? '' : undefined}>{w === '–' ? <><span aria-hidden="true">–</span><span className="nur-vorlesen">nicht enthalten</span></> : w}</dd></div>)}</dl>
            </section>
          ))}
        </div>
      </Kopfband>

      <section className="s-ck" aria-labelledby="s-ck-titel">
        <div className="s-ck-innen">
          <div className="s-ck-kopf">
            <h2 className="s-ck-titel" id="s-ck-titel">Was ein Credit bewegt.</h2>
            <p className="s-ab-satz">Credits zahlen die Rechenarbeit und das Speichern von Varianten. Im Tarif Free kommen jeden Tag 50 neue, in Pro zu Beginn jedes Abrechnungszeitraums.</p>
          </div>
          <dl className="s-ck-liste">
            {KOSTEN.map(([name, wert, zusatz]) => (
              <div key={name}>
                <dt>{name}<small>{zusatz}</small></dt>
                <dd><b>{wert}</b> {wert === '1' ? 'Credit' : 'Credits'}</dd>
              </div>
            ))}
          </dl>
        </div>
      </section>

      <section className="s-pp" aria-labelledby="s-pp-titel">
        <div className="s-pp-innen">
          <div className="s-pp-bilder">
            <Ausschnitt k="s-as--plan" c={RAUM_WOHNKUECHE} alt="Grundrissausschnitt aus PLOTRA: Wohnküche mit 35,2 m², Esstisch, Küchenzeile und Balkon" />
            <Ausschnitt k="s-as--plan" c={RAUM_BAD_SCHLAFEN} alt="Grundrissausschnitt aus PLOTRA: Bad mit 4,3 m² und Schlafzimmer mit 15,2 m²" />
          </div>
          <div className="s-pp-text">
            <h2 className="s-pp-titel" id="s-pp-titel">Grundrisse ab Pro.</h2>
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
                  <tr className="s-pt-gruppe"><th scope="colgroup" colSpan={4}>{gruppe}</th></tr>
                  {zeilen.map(([name, werte]) => (
                    <tr key={name}><th scope="row">{name}</th>{werte.map((w, i) => <td key={i} data-pro={i === 1 ? '' : undefined}><Zelle w={w} /></td>)}</tr>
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
            <details><summary>Was ist ein Credit?<Ic n="plus" /></summary><p>Credits bezahlen die Rechenarbeit in PLOTRA: Grundrisse berechnen kostet 2 Credits je Gebäude, ein KI-Rendering 3, eine Nachricht an den Assistenten 1, eine gespeicherte Variante 1.</p></details>
            <details><summary>Wann kommen neue Credits?<Ic n="plus" /></summary><p>Im Tarif Free jeden Tag 50 neue. In Pro zu Beginn jedes Abrechnungszeitraums, je nach Stufe 500, 1.000 oder 2.500.</p></details>
            <details><summary>Was kann ich exportieren?<Ic n="plus" /></summary><p>Ab Pro: Präsentationsblätter in A3 und A4 als PDF, Kurzbericht, PNG, DXF, SVG, Rhino 3DM, OBJ, XLSX und CSV. Im Tarif Free gibt es keinen Export.</p></details>
            <details><summary>Ab welchem Tarif gibt es Grundrisse?<Ic n="plus" /></summary><p>Ab Pro. Grundstück, Baukörper und Auswertung sind schon im Tarif Free enthalten.</p></details>
            <details><summary>Was kostet Enterprise?<Ic n="plus" /></summary><p>Enterprise hat keinen Listenpreis: Credits, Anmeldung per SSO und Datenanbindungen richten wir nach Ihrem Büro. Schreiben Sie uns an <a href="mailto:hello@plotra.ai">hello@plotra.ai</a>.</p></details>
          </div>
        </div>
      </section>

    </>
  );
}
