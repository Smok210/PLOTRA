import { RECHT } from '@/inhalt/seiten';

/* Fußzeile ohne Menüspalten (17.11.2026): nur Rechtliches und das große Wortzeichen. */
export function Fuss() {
  return (
    <footer className="fuss">
      <div className="rahmen">
        <div className="fuss__unten">
          <p className="klein fuss__notiz">Alle Werte stammen aus dem Beispielprojekt Leipziger Straße 1, Dresden.</p>
          <ul className="fuss__recht">{RECHT.map((e) => <li key={e.href}><a href={e.href}>{e.name}</a></li>)}</ul>
        </div>
        <div className="fuss__wort" aria-hidden="true">PLOTRA</div>
      </div>
    </footer>
  );
}
