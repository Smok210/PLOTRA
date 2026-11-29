import type { CSSProperties, ReactNode } from 'react';
import type { Crop } from './seiten/bilder';

/*
 * Bausteine der Unterseiten (Neugestaltung 17.11.2026). Jede Produktseite öffnet „ihren“ Reiter der App:
 * Seitenkopf in Graphit mit Korn und Licht wie der Einstieg der Startseite, darunter das idealisierte App-Fenster mit echten Aufnahmen,
 * danach wenige Abschnitte, die je ein echtes Stück des Schritts zeigen. Stile in app/stil/seiten.css.
 */

/** Zeigt genau das Rechteck `c` aus einer App-Aufnahme (siehe seiten/bilder.ts). */
export function Ausschnitt({ c, alt, eager, k, an }: { c: Crop; alt: string; eager?: boolean; k?: string; an?: boolean }) {
  const stil: CSSProperties = { width: `${(c.w / c.cw) * 100}%`, left: `${(-c.x / c.cw) * 100}%`, top: `${(-c.y / c.ch) * 100}%` };
  return (
    <div className={k ? `s-as ${k}` : 's-as'} style={{ aspectRatio: `${c.cw} / ${c.ch}` }} data-da={an === undefined ? undefined : an ? '' : undefined} aria-hidden={an === false ? true : undefined}>
      <img src={c.src} width={c.w} height={c.h} alt={an === false ? '' : alt} loading={eager ? 'eager' : 'lazy'} fetchPriority={eager ? 'high' : undefined} style={stil} />
    </div>
  );
}

/** Seitenkopf in Graphit: Hauptzeile, ein Satz, darunter (optional) das App-Fenster, das in die weiße Fläche ragt. */
export function Kopfband({ titel, grau, satz, children, nachSatz }: { titel: ReactNode; grau?: ReactNode; satz: string; children?: ReactNode; nachSatz?: ReactNode }) {
  return (
    <section className={children ? 's-sk s-sk--buehne' : 's-sk'} data-ton="dunkel">
      <div className="s-sk-kopf">
        <h1 className="s-sk-titel">{titel}{grau ? <> <span>{grau}</span></> : null}</h1>
        <div className="s-sk-rechts">
          <p className="s-sk-satz">{satz}</p>
          {nachSatz}
        </div>
      </div>
      {children ? <div className="s-sk-buehne">{children}</div> : null}
    </section>
  );
}

/* ---------- Bausteine im Panel (Sprache der App) ---------- */

export type Wert = [string, ReactNode];

export function Titel({ children, rechts }: { children: ReactNode; rechts?: ReactNode }) {
  return <p className="wb-panel__titel s-fp-titel"><span>{children}</span>{rechts ? <span className="s-fp-titel__rechts">{rechts}</span> : null}</p>;
}

export function Werte({ zeilen }: { zeilen: Wert[] }) {
  // Mono nur für Zahlen und Werte; Wörter wie „aus der Lärmkarte“ stehen in DM Sans
  const text = (w: ReactNode) => typeof w === 'string' && !/^[\d−+–]/.test(w);
  return <dl className="wb-werte">{zeilen.map(([n, w]) => <div key={n}><dt>{n}</dt><dd data-text={text(w) ? '' : undefined}>{w}</dd></div>)}</dl>;
}

export function Pruef({ children }: { children: ReactNode }) {
  return <p className="wb-pruef"><span aria-hidden="true"></span>{children}</p>;
}


/* ---------- Abschnitte ---------- */

/** Ein Abschnitt: Überschrift und ein Satz, darunter ein echtes Stück des Schritts. */
export function Abschnitt({ titel, satz, children, ruhig }: { titel: ReactNode; satz?: ReactNode; children: ReactNode; ruhig?: boolean }) {
  return (
    <section className={ruhig ? 's-ab s-ab--ruhig' : 's-ab'}>
      <div className="s-ab-innen">
        <div className="s-ab-kopf">
          <h2 className="s-ab-titel">{titel}</h2>
          {satz ? <p className="s-ab-satz">{satz}</p> : null}
        </div>
        {children}
      </div>
    </section>
  );
}

/** Rahmen um ein nachgebautes Stück Oberfläche: Panel links, Arbeitsfläche rechts. */
export function Feld({ panel, children, breit }: { panel?: ReactNode; children: ReactNode; breit?: boolean }) {
  return (
    <div className={panel ? (breit ? 's-fe s-fe--breit' : 's-fe') : 's-fe s-fe--ohne'}>
      {panel ? <div className="s-fe-panel">{panel}</div> : null}
      <div className="s-fe-flaeche">{children}</div>
    </div>
  );
}

/**
 * Vollflächige Bühne: eine App-Aufnahme über die ganze Breite (links um das Seitenpanel der App beschnitten, `x` Bildpunkte),
 * das Panel liegt darüber wie in der App. `kopf` steht im Panel über den Werten, `ueber` liegt zusätzlich auf der Fläche.
 */
export function Buehne({ bild, alt, kopf, panel, ueber }: { bild: { src: string; w: number; h: number; x: number }; alt: string; kopf: ReactNode; panel?: ReactNode; ueber?: ReactNode }) {
  const breite = bild.w - bild.x;
  return (
    <section className="s-bu">
      <div className="s-bu-flaeche" style={{ ['--s-bu-v' as string]: `${breite} / ${bild.h}` }}>
        <img src={bild.src} width={bild.w} height={bild.h} alt={alt} loading="lazy" style={{ width: `${(bild.w / breite) * 100}%`, left: `${(-bild.x / breite) * 100}%` }} />
        {ueber}
      </div>
      <div className="s-bu-innen">
        <div className="s-bu-panel">
          <div className="s-bu-kopf">{kopf}</div>
          {panel}
        </div>
      </div>
    </section>
  );
}

/** Dunkles Band mit einer Werteleiste: je Zeile ein Name und große Werte nebeneinander (dritte Schriftgröße der Seite). */
export function Leiste({ titel, satz, zeilen }: { titel: ReactNode; satz?: ReactNode; zeilen: { name: ReactNode; werte: [string, string][]; an?: boolean }[] }) {
  return (
    <section className="s-le s-le--hell" data-ton="hell">
      <div className="s-le-innen">
        <div className="s-le-kopf">
          <h2 className="s-le-titel">{titel}</h2>
          {satz ? <p className="s-le-satz">{satz}</p> : null}
        </div>
        <div className="s-le-zeilen">
          {zeilen.map((z, i) => (
            <div className={z.an ? 's-le-zeile s-le-zeile--an' : 's-le-zeile'} key={i}>
              <p className="s-le-name">{z.name}</p>
              <dl>{z.werte.map(([n, w]) => <div key={n}><dt>{n}</dt><dd>{w}</dd></div>)}</dl>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

/* ---------- Bausteine im Stil der Startseite (29.11.2026) ---------- */

/** Bühne im Seitenkopf: helle Karte mit einer Live-Szene (SzenenBild), ragt wie bisher das App-Fenster in die helle Fläche. */
export function KopfBuehne({ children }: { children: ReactNode }) {
  return <div className="sb-karte">{children}</div>;
}

export type Merkmal = { titel: string; text: ReactNode };

/** Kapitel nach dem Vorbild Linear: Titel links (zweite Zeile grau), Satz und Link rechts, ein großes Bild, darunter Merkmale. */
export function Kapitel({ titel, grau, satz, link, merkmale, children, ruhig }: { titel: ReactNode; grau?: ReactNode; satz?: ReactNode; link?: { name: string; href: string }; merkmale?: Merkmal[]; children: ReactNode; ruhig?: boolean }) {
  return (
    <section className={ruhig ? 'kapitel-linear kapitel-linear--ruhig' : 'kapitel-linear'} data-ton="hell">
      <div className="site-container site-container-wide">
        <div className="ub-kopf">
          <h2 className="ub-titel">{titel}{grau ? <> <span>{grau}</span></> : null}</h2>
          {(satz || link) && (
            <div className="kl-lead">
              {satz ? <p>{satz}</p> : null}
              {link ? <a href={link.href} className="kl-mehr">{link.name}<span aria-hidden="true"> →</span></a> : null}
            </div>
          )}
        </div>
        <div className="kl-buehne">{children}</div>
        {merkmale?.length ? (
          <ul className="kl-merkmale">{merkmale.map((m) => <li key={m.titel}><h3>{m.titel}</h3><p>{m.text}</p></li>)}</ul>
        ) : null}
      </div>
    </section>
  );
}

export type Karte = { titel: string; satz: ReactNode; bild: ReactNode };

/** Zwei (oder drei) Karten nach dem Vorbild Snaptrude: je ein Bild, Titel und Satz, alles auf einen Blick. */
export function Karten({ titel, grau, satz, karten, ruhig }: { titel: ReactNode; grau?: ReactNode; satz?: ReactNode; karten: Karte[]; ruhig?: boolean }) {
  return (
    <section className={ruhig ? 'standort-zwei standort-zwei--ruhig' : 'standort-zwei'} data-ton="hell">
      <div className="site-container site-container-wide">
        <div className="ub-kopf">
          <h2 className="ub-titel">{titel}{grau ? <> <span>{grau}</span></> : null}</h2>
          {satz ? <p className="ub-lead">{satz}</p> : null}
        </div>
        <ul className={karten.length === 3 ? 'st2-karten st2-karten--drei' : 'st2-karten'}>
          {karten.map((k) => (
            <li key={k.titel} className="st2-karte">
              <div className="st2-bild">{k.bild}</div>
              <div className="ub-text"><h3 className="ub-name">{k.titel}</h3><p className="ub-satz">{k.satz}</p></div>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
