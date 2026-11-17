import type { ReactNode } from 'react';
import { Ic } from './Ic';
import { SZENEN, type Zeile } from '@/inhalt/beispiel';

/* Bausteine der Unterseiten im Stil der Startseite (Entwurf H): Szene als Seitenkopf, echte Aufnahmen aus der App, Datenkarten mit den Werten des Beispielprojekts. */

/** Weiße Karte mit Wertzeilen, wie die Karte in der Szene der Startseite. */
export function Datenkarte({ titel, zeilen, children }: { titel: string; zeilen: Zeile[]; children?: ReactNode }) {
  return (
    <div className="datenkarte">
      <p className="datenkarte__titel">{titel}</p>
      {children}
      <dl>{zeilen.map(([name, wert]) => <div key={name}><dt>{name}</dt><dd>{wert}</dd></div>)}</dl>
    </div>
  );
}

/** Kopf einer Produktseite: die Szene der Startseite, angehalten im Zustand dieses Schritts. Die vier Schritte sind Links. */
export function Szenenkopf({ schritt, titel, satz }: { schritt: 1 | 2 | 3 | 4; titel: string; satz: string }) {
  const s = SZENEN[schritt - 1];
  return (
    <section className="szene szene--seite">
      <div className="szene__buehne">
        <img
          className="szene__bild ist-da"
          src={`/img/start/szene-${schritt}.jpg`}
          srcSet={`/img/start/szene-${schritt}-1600.jpg 1600w, /img/start/szene-${schritt}.jpg 3200w`}
          sizes="100vw"
          width={3200}
          height={1500}
          fetchPriority="high"
          alt={`3D-Szene aus PLOTRA: das Beispielgrundstück in Dresden im Schritt ${s.name}`}
        />
        <div className="szene__schleier" aria-hidden="true"></div>
      </div>
      <div className="rahmen szene__inhalt">
        <div className="szene__einstieg">
          <p className="kennung szene__kennung">Schritt {schritt} von 4 · Flurstück 848/a</p>
          <h1 className="hauptzeile">{titel}</h1>
          <p className="szene__satz">{satz}</p>
        </div>
        <div className="szene__karte">
          <p className="szene__kartentitel">Leipziger Straße 1, Dresden</p>
          {s.bild ? <img className="szene__kartenbild" src="/img/start/grundriss.jpg" width={1040} height={790} alt="Grundriss des 1. Obergeschosses mit Wänden, Türen und Möbeln" /> : null}
          <dl>{s.zeilen.map(([name, wert]) => <div key={name}><dt>{name}</dt><dd>{wert}</dd></div>)}</dl>
        </div>
      </div>
      <nav className="szene__schritte" aria-label="Die vier Schritte">
        {SZENEN.map((x, i) => <a key={x.href} href={x.href} aria-current={i + 1 === schritt ? 'page' : undefined}><span>{i + 1}</span>{x.name}</a>)}
      </nav>
    </section>
  );
}

/** Schlichter Seitenkopf ohne Szene: Hauptzeile, ein Satz, bei Bedarf etwas daneben. */
export function Seitenkopf({ kennung, titel, satz, children, daneben }: { kennung?: string; titel: string; satz: string; children?: ReactNode; daneben?: ReactNode }) {
  return (
    <section className="seitenkopf">
      <div className={daneben ? 'rahmen seitenkopf__raster seitenkopf__raster--bild' : 'rahmen seitenkopf__raster'}>
        <div className="seitenkopf__text">
          {kennung ? <p className="kennung seitenkopf__kennung">{kennung}</p> : null}
          <h1 className="hauptzeile">{titel}</h1>
          <p className="vorspann">{satz}</p>
          {children}
        </div>
        {daneben ? <div>{daneben}</div> : null}
      </div>
    </section>
  );
}

/** Rahmen um die Teile einer Seite. */
export function Teile({ children }: { children: ReactNode }) {
  return <section className="teile"><div className="rahmen">{children}</div></section>;
}

/** Ein Teil: kurzer Text links, Aufnahme oder Datenkarte rechts (mit „gedreht“ umgekehrt). */
export function Teil({ titel, text, punkte, link, gedreht, children }: { titel: string; text?: string; punkte?: string[]; link?: { name: string; href: string }; gedreht?: boolean; children: ReactNode }) {
  return (
    <div className={gedreht ? 'teil teil--gedreht' : 'teil'}>
      <div className="start-text">
        <h2 className="titel">{titel}</h2>
        {text ? <p>{text}</p> : null}
        {punkte ? <ul className="punkte">{punkte.map((p) => <li key={p}>{p}</li>)}</ul> : null}
        {link ? <a className="textlink" href={link.href}>{link.name} <Ic n="pfeil" k="ic--klein" /></a> : null}
      </div>
      <div className="teil__bild">{children}</div>
    </div>
  );
}

/** Aufnahme aus der App (public/img/app, 1600 × 850, ohne Kopfzeile der App). */
export function Aufnahme({ name, alt }: { name: string; alt: string }) {
  return <img className="aufnahme" src={`/img/app/${name}.jpg`} width={1600} height={850} loading="lazy" alt={alt} />;
}

export function Marken({ liste }: { liste: string[] }) {
  return <p className="markenreihe">{liste.map((m) => <span className="marke marke--still" key={m}>{m}</span>)}</p>;
}
