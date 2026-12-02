/*
 * Bausteine der Website in der Optik der App (Stile: packages/marke/komponenten.css, Kopie app/stil/komponenten.css). Alle Maße als Vielfache von --p-px, damit dieselben
 * Teile auf der Seite (1 px) und in den skalierten Szenen (1/13 der Schrift) passen. Reine Darstellung: nichts hier lässt sich bedienen,
 * die Bausteine zeigen den Zustand, den eine Szene gerade vorführt.
 */
import type { CSSProperties, ReactNode } from 'react';

const kl = (...namen: (string | false | undefined | null)[]) => namen.filter(Boolean).join(' ');

type PanelArt = 'karte' | 'schwebend' | 'seite' | 'seite-rechts' | 'flach';

export function Panel({ titel, zusatz, art = 'flach', className, style, children }: {
  titel?: ReactNode; zusatz?: ReactNode; art?: PanelArt; className?: string; style?: CSSProperties; children?: ReactNode;
}) {
  return (
    <div className={kl('ui-panel', art !== 'flach' && `ui-panel--${art}`, className)} style={style}>
      {titel && <p className="ui-panel-kopf"><b>{titel}</b>{zusatz && <span>{zusatz}</span>}</p>}
      {children}
    </div>
  );
}

export function Gruppe({ children }: { children: ReactNode }) {
  return <p className="ui-gruppe">{children}</p>;
}

/* Segment: Optionen auf grauer Spur, `an` = Index der gewählten */
export function Segment({ optionen, an = 0, leise }: { optionen: ReactNode[]; an?: number; leise?: boolean }) {
  return (
    <div className={kl('ui-segment', leise && 'ui-segment--leise')}>
      {optionen.map((o, i) => <span key={i} className={i === an ? 'ist-an' : undefined}>{o}</span>)}
    </div>
  );
}

/* Kachelwahl: umrandete Kacheln, optional mit Zeichen (SVG-Pfad im 24er-Raster) */
export function Kachelwahl({ optionen, an = 0, spalten = 3, voll }: {
  optionen: { name: ReactNode; zeichen?: string }[]; an?: number; spalten?: number; voll?: boolean;
}) {
  return (
    <div className={kl('ui-wahl', voll && 'ui-wahl--voll')} style={{ ['--spalten' as string]: spalten }}>
      {optionen.map((o, i) => (
        <span key={i} className={i === an ? 'ist-an' : undefined}>
          {o.zeichen && <svg viewBox="0 0 24 24" aria-hidden="true"><path d={o.zeichen} fillRule="evenodd" /></svg>}
          {o.name}
        </span>
      ))}
    </div>
  );
}

export function Kipp({ an }: { an: boolean }) {
  return <i className={kl('ui-kipp', an && 'ist-an')} />;
}

/* Schalter: Name (optional mit Quelle darunter) und Kippschalter */
export function Schalter({ name, quelle, an }: { name: ReactNode; quelle?: ReactNode; an: boolean }) {
  return (
    <div className="ui-schalter">
      <span className="ui-schalter-text"><b>{name}</b>{quelle && <em>{quelle}</em>}</span>
      <Kipp an={an} />
    </div>
  );
}

/* Regler: `von`/`bis` in Prozent; mit `von` zwei Griffe. wandert = pendelt langsam (Sonne) */
export function Regler({ von, bis, wandert }: { von?: number; bis: number; wandert?: boolean }) {
  const links = von ?? 0;
  return (
    <div className={kl('ui-regler', wandert && 'ui-regler--wandert')}>
      {/* wandert: Lage kommt aus komponenten.css (transform), nicht aus left/width (02.12.2026) */}
      <i style={wandert ? undefined : { left: `${links}%`, width: `${bis - links}%` }} />
      {von !== undefined && <em style={wandert ? undefined : { left: `${von}%` }} />}
      <em style={wandert ? undefined : { left: `${bis}%` }} />
    </div>
  );
}

export function Zeile({ name, wert }: { name: ReactNode; wert: ReactNode }) {
  return <div className="ui-zeile"><span>{name}</span><b>{wert}</b></div>;
}

/* Liste: Name · Wert · Zusatz, mit Trennlinien; zeichen = vorangestelltes Symbol (z. B. Haken) */
export function Liste({ eintraege, dunkel, folge, className }: {
  eintraege: { name: ReactNode; wert?: ReactNode; zusatz?: ReactNode; zeichen?: ReactNode; style?: CSSProperties }[];
  dunkel?: boolean; folge?: boolean; className?: string;
}) {
  return (
    <ul className={kl('ui-liste', dunkel && 'ui-liste--dunkel', folge && 'ui-folge', className)}>
      {eintraege.map((e, i) => (
        <li key={i} style={{ ['--i' as string]: i, ...e.style }}>
          {e.zeichen}<span className="ui-liste-name">{e.name}</span>{e.wert !== undefined && <b>{e.wert}</b>}{e.zusatz !== undefined && <em>{e.zusatz}</em>}
        </li>
      ))}
    </ul>
  );
}

/* Zahlen: große Werte mit Einheit; kasten = je Wert ein Feld */
export function Zahlen({ werte, spalten = 2, kasten }: { werte: { wert: ReactNode; einheit: ReactNode }[]; spalten?: number; kasten?: boolean }) {
  return (
    <dl className={kl('ui-zahlen', kasten && 'ui-zahlen--kasten')} style={{ ['--spalten' as string]: spalten }}>
      {werte.map((w, i) => <div key={i}><dd>{w.wert}</dd><dt>{w.einheit}</dt></div>)}
    </dl>
  );
}

/* Ziel: Kennzahl gegen Zielwert; anteil = Balkenfüllung in Prozent, marken = Zielwerte in Prozent */
export function Ziel({ name, wert, ziel, anteil, marken }: { name: ReactNode; wert: ReactNode; ziel?: ReactNode; anteil: number; marken: number[] }) {
  return (
    <div className="ui-ziel">
      <div className="ui-ziel-kopf"><span>{name}</span><b>{wert}</b>{ziel && <em>{ziel}</em>}</div>
      <div className="ui-ziel-balken"><i style={{ ['--a' as string]: anteil / 100 }} />{marken.map((m) => <u key={m} style={{ left: `${m}%` }} />)}</div>
    </div>
  );
}

export function Reiter({ optionen, an = 0 }: { optionen: ReactNode[]; an?: number }) {
  return <div className="ui-reiter">{optionen.map((o, i) => <span key={i} className={i === an ? 'ist-an' : undefined}>{o}</span>)}</div>;
}

export function Marke({ children, className, style }: { children: ReactNode; className?: string; style?: CSSProperties }) {
  return <span className={kl('ui-marke', className)} style={style}>{children}</span>;
}

export function Marken({ namen, folge, className }: { namen: ReactNode[]; folge?: boolean; className?: string }) {
  return (
    <ul className={kl('ui-marken', folge && 'ui-folge', className)}>
      {namen.map((n, i) => <li key={i} className="ui-marke" style={{ ['--i' as string]: i }}>{n}</li>)}
    </ul>
  );
}

/* Knopf: haupt = Graphit (genau einer je Ansicht), sonst Zweitknopf; voll = ganze Breite */
export function Knopf({ children, haupt, voll }: { children: ReactNode; haupt?: boolean; voll?: boolean }) {
  return <span className={kl('ui-knopf', haupt && 'ui-knopf--haupt', voll && 'ui-knopf--voll')}>{children}</span>;
}
