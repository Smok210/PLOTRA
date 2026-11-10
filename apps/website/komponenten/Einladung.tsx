import type { ReactNode } from 'react';
import { APP_URL, KONTAKT_URL } from '@/inhalt/seiten';

/** Abschluss jeder Seite: eine ruhige Fläche mit dem freigestellten Grundstück und den möglichen Baukörpern als Umriss. */
export function Einladung({ titel, satz }: { titel: ReactNode; satz: string }) {
  return (
    <section className="abschnitt">
      <div className="rahmen">
        <div className="einladung">
          <div className="einladung__text">
            <h2 className="titel">{titel}</h2>
            <p className="vorspann">{satz}</p>
            <div className="knopfreihe">
              <a className="knopf knopf--haupt knopf--gross" href={APP_URL}>Kostenlos testen</a>
              <a className="knopf knopf--zweit knopf--gross" href={KONTAKT_URL}>Demo-Termin vereinbaren</a>
            </div>
          </div>
          <img className="einladung__bild" src="/img/einladung.svg" width={452} height={325} alt="" />
        </div>
      </div>
    </section>
  );
}
