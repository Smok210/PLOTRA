import type { ReactNode } from 'react';
import { Ic } from './Ic';
import { Schrittleiste } from './Schritte';

/** Kopf einer Produktseite: Schrittleiste, Titel, ein Satz. Die Darstellung steht darunter oder, mit „daneben“, rechts. */
export function Seitenkopf({ aktiv, titel, satz, daneben, children }: { aktiv: string; titel: string; satz: string; daneben?: boolean; children: ReactNode }) {
  return (
    <section className="seitenkopf">
      <div className={daneben ? 'rahmen seitenkopf__raster seitenkopf__raster--bild' : 'rahmen seitenkopf__raster'}>
        <div className="seitenkopf__text">
          <Schrittleiste aktiv={aktiv} />
          <h1 className="hauptzeile">{titel}</h1>
          <p className="vorspann">{satz}</p>
        </div>
        <div>{children}</div>
      </div>
    </section>
  );
}

/** Funktionsblock: Text und Darstellung im Wechsel. */
export function Block({ titel, text, gedreht, children }: { titel: string; text: ReactNode; gedreht?: boolean; children: ReactNode }) {
  return (
    <div className={gedreht ? 'block block--gedreht' : 'block'}>
      <div className="block__text">
        <h2 className="titel">{titel}</h2>
        <p>{text}</p>
      </div>
      <div className="block__bild">{children}</div>
    </div>
  );
}

/** Schematisches App-Fenster: Plan links, Kennwerte rechts. */
export function Fenster({ titel, schritt, bild, alt, gross, children }: { titel?: string; schritt?: number; bild: string; alt: string; gross?: boolean; children?: ReactNode }) {
  return (
    <div className={gross ? 'fenster fenster--gross' : 'fenster'}>
      {titel ? (
        <div className="fenster__leiste" aria-hidden="true">
          <img src="/brand/plotra_symbol.svg" alt="" />
          <span>{titel}</span>
          <span className="fenster__reiter">{[1, 2, 3, 4].map((n) => <span key={n} className={n === schritt ? 'aktiv' : undefined} />)}</span>
        </div>
      ) : null}
      <div className="fenster__inhalt">
        <div className="fenster__plan"><img src={bild} width={gross ? 686 : 312} height={gross ? 430 : 224} alt={alt} /></div>
        {children ? <div className="fenster__seite">{children}</div> : null}
      </div>
    </div>
  );
}

export function Feld({ name, wert, gut }: { name: string; wert: string; gut?: boolean }) {
  return (
    <div className={gut ? 'feld feld--gut' : 'feld'}>
      <span>{name}</span>
      <span>{gut ? <Ic n="haken" k="ic--klein" /> : null}{wert}</span>
    </div>
  );
}

export function Balken({ name, breite, zahl }: { name: string; breite: number; zahl: number }) {
  return <div className="balken"><span>{name}</span><i style={{ width: `${breite}%` }} /><span>{zahl}</span></div>;
}

export function Marken({ liste }: { liste: string[] }) {
  return <p className="markenreihe">{liste.map((m) => <span className="marke marke--still" key={m}>{m}</span>)}</p>;
}
