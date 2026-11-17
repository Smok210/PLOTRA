import type { Metadata } from 'next';
import { Seitenkopf } from '@/komponenten/Produkt';
import { ANBIETER } from '@/inhalt/recht';
import { APP_URL } from '@/inhalt/seiten';

export const metadata: Metadata = { title: 'Kontakt und Demo-Termin', description: 'Demo-Termin für PLOTRA vereinbaren oder eine Frage stellen.' };

export default function Kontakt() {
  return (
    <div className="kontaktseite">
      <Seitenkopf titel="Demo-Termin" satz="Schreiben Sie uns die Adresse Ihres Grundstücks. Wir melden uns mit einem Termin.">
        <p className="kontakt__adresse"><a href={`mailto:${ANBIETER.email}`}>{ANBIETER.email}</a></p>
        <a className="textlink" href={APP_URL}>Oder gleich kostenlos testen</a>
      </Seitenkopf>
    </div>
  );
}
