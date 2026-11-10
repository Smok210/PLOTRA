import { Ic } from './Ic';
import { PRODUKT, SCHRITTE } from '@/inhalt/seiten';

/** Leiste mit den vier Schritten im Kopf der Produktseiten. */
export function Schrittleiste({ aktiv }: { aktiv: string }) {
  return (
    <ol className="schrittleiste" aria-label="Schritte im Produkt">
      {SCHRITTE.map((s) => (
        <li key={s.href}>
          <a href={s.href} aria-current={s.zeichen === aktiv ? 'page' : undefined}><Ic n={s.zeichen!} /><span>{s.name}</span></a>
        </li>
      ))}
    </ol>
  );
}

/** „Davor / Danach“ am Ende der Produktseiten. Namen sind die Piktogramm-Namen aus dem Seitenbaum. */
export function Nachbarn({ davor, danach }: { davor?: string; danach?: string }) {
  const finde = (z?: string) => PRODUKT.find((p) => p.zeichen === z);
  const a = finde(davor), b = finde(danach);
  return (
    <section className="abschnitt abschnitt--ruhig" style={{ paddingBlock: 48 }}>
      <div className="rahmen nachbarn">
        {a ? (
          <a className="karte nachbar" href={a.href}><Ic n={a.zeichen!} /><span><span className="beschriftung">Davor</span><span className="untertitel">{a.name}</span></span></a>
        ) : <span />}
        {b ? (
          <a className="karte nachbar nachbar--danach" href={b.href}><span><span className="beschriftung">Danach</span><span className="untertitel">{b.name}</span></span><Ic n={b.zeichen!} /></a>
        ) : null}
      </div>
    </section>
  );
}
