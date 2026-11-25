import type { Metadata } from 'next';
import { Fuss } from '@/komponenten/Fuss';
import { Piktogramme } from '@/komponenten/Ic';
import { Kopf } from '@/komponenten/Kopf';
import { schriftKlassen } from '@/komponenten/schriften';
import './stil/neu.css';

/* Gemeinsame 404-Seite für beide Wurzel-Layouts (Deutsch und Englisch). */
export const metadata: Metadata = { title: 'Seite nicht gefunden – PLOTRA', robots: { index: false, follow: true } };

export default function GlobalNotFound() {
  return (
    <html lang="de" className={schriftKlassen}>
      <body>
        <Piktogramme />
        <Kopf lang="de" />
        <main>
          <section className="seitenkopf platzhalter-seite">
            <div className="rahmen">
              <div className="seitenkopf__text">
                <h1 className="hauptzeile">Seite nicht gefunden</h1>
                <p className="vorspann">Diese Adresse gibt es nicht (mehr). <span lang="en">This page does not exist.</span></p>
                <p className="knopfreihe">
                  <a className="knopf knopf--haupt" href="/">Zur Startseite</a>
                  <a className="knopf knopf--zweit" href="/de/blog/">Zum Blog</a>
                  <a className="knopf knopf--zweit" href="/en/blog/" lang="en">English blog</a>
                </p>
              </div>
            </div>
          </section>
        </main>
        <Fuss lang="de" />
      </body>
    </html>
  );
}
