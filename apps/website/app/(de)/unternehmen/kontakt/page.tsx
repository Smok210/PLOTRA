import type { Metadata } from 'next';
import { Ic } from '@/komponenten/Ic';
import { Kopfband } from '@/komponenten/Produkt';
import { ANBIETER } from '@/inhalt/recht';
import { APP_URL } from '@/inhalt/seiten';

export const metadata: Metadata = { title: 'Kontakt', description: 'PLOTRA erreichen: Schreiben Sie die Adresse Ihres Grundstücks an hello@plotra.ai, wir melden uns mit einem Termin. Fragen zu Business und Einführung für das Büro.' };

/* Vorlage für die Mail: was wir brauchen, um ein Grundstück vorzubereiten. */
const BETREFF = 'Grundstück für PLOTRA';
const TEXT = 'Adresse oder Flurstück:\nBundesland:\nWas Sie wissen möchten:\n';
const MAILTO = `mailto:${ANBIETER.email}?subject=${encodeURIComponent(BETREFF)}&body=${encodeURIComponent(TEXT)}`;

const ZEILEN: [string, string][] = [
  ['Adresse oder Flurstück', 'Leipziger Straße 1, Dresden oder 848/a'],
  ['Bundesland', 'bestimmt die Landesbauordnung, etwa SächsBO oder BayBO'],
  ['Ihre Frage', 'Termin, Tarif Business, Einführung für das Büro'],
];

export default function Kontakt() {
  return (
    <>
      <Kopfband
        titel="Schreiben Sie uns die Adresse Ihres Grundstücks."
        satz="Wir melden uns mit einem Termin. Fragen zum Tarif Business und zur Einführung für Ihr Büro gehen an dieselbe Adresse."
        nachSatz={<a className="s-kn-mail" href={`mailto:${ANBIETER.email}`}>{ANBIETER.email}</a>}
      />
      <section className="s-ab">
        <div className="s-ab-innen s-kn">
          <div className="s-kn-entwurf">
            <div className="s-kn-zeile"><span>An</span><b>{ANBIETER.email}</b></div>
            <div className="s-kn-zeile"><span>Betreff</span><b>{BETREFF}</b></div>
            <dl className="s-kn-felder">
              {ZEILEN.map(([n, b]) => <div key={n}><dt>{n}</dt><dd>{b}</dd></div>)}
            </dl>
            <a className="s-kn-knopf" href={MAILTO}>Mail mit dieser Vorlage öffnen<Ic n="pfeil" /></a>
          </div>
          <div className="s-kn-seite">
            <h2 className="s-ab-titel">Lieber gleich selbst?</h2>
            <p className="s-ab-satz">Der Tarif Free hat ein Projekt für 0 €, von der Adresse bis zur Auswertung. Ohne Installation.</p>
            <a className="s-kn-link" href={APP_URL}>Kostenlos testen<Ic n="pfeil" /></a>
            <address className="s-kn-anschrift">PLOTRA, {ANBIETER.name}<br />{ANBIETER.strasse}, {ANBIETER.ort}</address>
          </div>
        </div>
      </section>
    </>
  );
}
