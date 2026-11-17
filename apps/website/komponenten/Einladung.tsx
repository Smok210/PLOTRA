import type { ReactNode } from 'react';
import { APP_URL, KONTAKT_URL } from '@/inhalt/seiten';

/** Abschluss jeder Seite: dunkles Band mit dem Aufruf. Es geht ohne Absatz in die Fußzeile über. */
export function Einladung({ titel, satz }: { titel: ReactNode; satz: string }) {
  return (
    <section className="einladung">
      <div className="rahmen einladung__zeile">
        <h2 className="einladung__titel">{titel}</h2>
        <div className="einladung__text">
          <p>{satz}</p>
          <div className="knopfreihe">
            <a className="knopf knopf--hell knopf--gross" href={APP_URL}>Kostenlos testen</a>
            <a className="knopf knopf--umriss knopf--gross" href={KONTAKT_URL}>Demo-Termin vereinbaren</a>
          </div>
        </div>
      </div>
    </section>
  );
}
