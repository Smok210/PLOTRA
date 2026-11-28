import type { Metadata } from 'next';
import { NewsletterFormular } from '@/komponenten/newsletter/NewsletterFormular';

export const metadata: Metadata = {
  title: 'Newsletter',
  description: 'Neue Funktionen von PLOTRA und Fachartikel zu Machbarkeitsstudien und Baurecht – höchstens etwa einmal im Monat, jederzeit abbestellbar.',
  alternates: { canonical: '/newsletter/', languages: { en: '/en/newsletter/' } },
};

/* Anmeldung zum Newsletter (Double-Opt-in über die App, siehe komponenten/newsletter) */
export default function Seite() {
  return (
    <>
      <section className="seitenkopf" data-ton="dunkel">
        <div className="rahmen">
          <div className="seitenkopf__text">
            <h1 className="hauptzeile">Newsletter</h1>
            <p className="vorspann">Was es Neues in PLOTRA gibt und was wir über Machbarkeitsstudien, Abstandsflächen und Grundrisse lernen.</p>
          </div>
        </div>
      </section>
      <section className="newsletter-koerper">
        <div className="rahmen"><NewsletterFormular lang="de" /></div>
      </section>
    </>
  );
}
