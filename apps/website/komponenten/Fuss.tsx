import { LOESUNGEN, PRODUKT, RECHT, RESSOURCEN, UNTERNEHMEN, type Eintrag } from '@/inhalt/seiten';

function Spalte({ titel, liste }: { titel: string; liste: Eintrag[] }) {
  return (
    <div>
      <p className="beschriftung fuss__titel">{titel}</p>
      <ul>{liste.map((e) => <li key={e.href}><a href={e.href}>{e.name}</a></li>)}</ul>
    </div>
  );
}

export function Fuss() {
  return (
    <footer className="fuss">
      <div className="rahmen">
        <div className="fuss__spalten">
          <div className="fuss__marke">
            <a className="logo" href="/" aria-label="PLOTRA, zur Startseite">
              <img src="/brand/plotra_symbol.svg" alt="" width={17} height={25} /><span>PLOTRA</span>
            </a>
            <p className="klein">Sehen, was ein Grundstück kann.</p>
          </div>
          <Spalte titel="Produkt" liste={[...PRODUKT, { name: 'Preise', href: '/preise/' }]} />
          <Spalte titel="Lösungen" liste={LOESUNGEN} />
          <Spalte titel="Ressourcen" liste={RESSOURCEN} />
          <Spalte titel="Unternehmen" liste={UNTERNEHMEN} />
        </div>
        <div className="fuss__unten">
          <div className="sprache" role="group" aria-label="Sprache">
            <a href="/" aria-current="true">DE</a>
            <a href="/">EN</a>
          </div>
          <p className="klein fuss__notiz">Darstellungen schematisch, Werte sind Beispiele.</p>
          <ul className="fuss__recht">{RECHT.map((e) => <li key={e.href}><a href={e.href}>{e.name}</a></li>)}</ul>
        </div>
      </div>
    </footer>
  );
}
