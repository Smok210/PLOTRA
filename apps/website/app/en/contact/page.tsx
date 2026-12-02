import type { Metadata } from 'next';
import { Ic } from '@/komponenten/Ic';
import { Kopfband } from '@/komponenten/Produkt';
import { ANBIETER } from '@/inhalt/recht';
import { APP_URL } from '@/inhalt/seiten';

export const metadata: Metadata = {
  title: 'Contact',
  description: 'Reach PLOTRA: send an address or parcel to hello@plotra.ai and we will get back to you with a demo appointment. Also for questions about the Enterprise plan.',
  alternates: { languages: { de: '/unternehmen/kontakt/', en: '/en/contact/' } },
};

const BETREFF = 'Plot for PLOTRA';
const TEXT = 'Address or parcel:\nFederal state:\nWhat you would like to know:\n';
const MAILTO = `mailto:${ANBIETER.email}?subject=${encodeURIComponent(BETREFF)}&body=${encodeURIComponent(TEXT)}`;

const ZEILEN: [string, string][] = [
  ['Address or parcel', 'Leipziger Straße 1, Dresden or 848/a'],
  ['Federal state', 'determines the state building code, Saxony in the example'],
  ['Your question', 'appointment or Enterprise plan'],
];

export default function Contact() {
  return (
    <>
      <Kopfband
        titel="A demo on your plot."
        satz="Send us an address or parcel and we will get back to you with an appointment. Questions about Enterprise go to the same address."
        nachSatz={<a className="s-kn-mail" href={`mailto:${ANBIETER.email}`}>{ANBIETER.email}</a>}
      />
      <section className="s-ab">
        <div className="s-ab-innen s-kn">
          <div className="s-kn-entwurf">
            <div className="s-kn-zeile"><span>To</span><b>{ANBIETER.email}</b></div>
            <div className="s-kn-zeile"><span>Subject</span><b>{BETREFF}</b></div>
            <dl className="s-kn-felder">
              {ZEILEN.map(([n, b]) => <div key={n}><dt>{n}</dt><dd>{b}</dd></div>)}
            </dl>
            <a className="s-kn-knopf" href={MAILTO}>Open an email with this template<Ic n="pfeil" /></a>
          </div>
          <div className="s-kn-seite">
            <h2 className="s-ab-titel">Try it yourself.</h2>
            <p className="s-ab-satz">Free: one project and 50 credits per month, from the address to the review. Runs in the browser.</p>
            <a className="s-kn-link" href={APP_URL}>Start for free<Ic n="pfeil" /></a>
            <address className="s-kn-anschrift">PLOTRA, {ANBIETER.name}<br />{ANBIETER.strasse}, {ANBIETER.ort}</address>
          </div>
        </div>
      </section>
    </>
  );
}
