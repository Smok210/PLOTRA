import type { Metadata } from 'next';
import { Ic } from '@/komponenten/Ic';
import { Kopfband } from '@/komponenten/Produkt';
import { ANBIETER } from '@/inhalt/recht';
import { APP_URL } from '@/inhalt/seiten';

export const metadata: Metadata = { title: 'Kontakt', description: 'PLOTRA erreichen: Adresse oder Flurstück an hello@plotra.ai, wir melden uns mit einem Demo-Termin. Auch für Fragen zum Tarif Enterprise.' };

/* Vorlage für die Mail: was wir brauchen, um ein Grundstück vorzubereiten. */
const BETREFF = 'Grundstück für PLOTRA';
const TEXT = 'Adresse oder Flurstück:\nBundesland:\nWas Sie wissen möchten:\n';
const MAILTO = `mailto:${ANBIETER.email}?subject=${encodeURIComponent(BETREFF)}&body=${encodeURIComponent(TEXT)}`;

const ZEILEN: [string, string][] = [
  ['Adresse oder Flurstück', 'Leipziger Straße 1, Dresden oder 848/a'],
  ['Bundesland', 'bestimmt die Landesbauordnung, im Beispiel die Sächsische'],
  ['Ihre Frage', 'Termin oder Tarif Enterprise'],
];

export default function Kontakt() {
  return (
    <>
      <Kopfband
        titel="Demo an Ihrem Grundstück."
        satz="Schicken Sie uns Adresse oder Flurstück, wir melden uns mit einem Termin. Fragen zu Enterprise gehen an dieselbe Adresse."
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
            <h2 className="s-ab-titel">Selbst ausprobieren.</h2>
            <p className="s-ab-satz">Free: ein Projekt und 50 Credits im Monat, von der Adresse bis zur Auswertung. Läuft im Browser.</p>
            <a className="s-kn-link" href={APP_URL}>Kostenlos starten<Ic n="pfeil" /></a>
            <address className="s-kn-anschrift">PLOTRA, {ANBIETER.name}<br />{ANBIETER.strasse}, {ANBIETER.ort}</address>
          </div>
        </div>
      </section>
    </>
  );
}
