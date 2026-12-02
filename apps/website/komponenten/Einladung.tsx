import type { ReactNode } from 'react';
import { APP_URL } from '@/inhalt/seiten';

/** Abschluss jeder Seite: dunkelgrüne Bühne mit einem Satz und einem Knopf. Sie geht ohne Absatz in die Fußzeile über. */
export function Einladung({ titel, satz }: { titel: ReactNode; satz?: string }) {
  return (
    <section className="einladung ea">
      <div className="ea-zeile">
        <h2 className="ea-titel">{titel}</h2>
        <div className="ea-text">
          {satz ? <p>{satz}</p> : null}
          <a className="ea-knopf" href={APP_URL}>Kostenlos starten</a>
        </div>
      </div>
    </section>
  );
}
