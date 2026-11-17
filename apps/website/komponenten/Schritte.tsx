import { PRODUKT } from '@/inhalt/seiten';

/** Kante mit Grenzpunkt: zeigt die Richtung zum Nachbarschritt. */
function Kante({ zurueck }: { zurueck?: boolean }) {
  return (
    <svg className={zurueck ? 'nachbar__kante nachbar__kante--zurueck' : 'nachbar__kante'} viewBox="0 0 64 16" aria-hidden="true">
      <path d="M2 8H54" fill="none" stroke="#5B4BA3" strokeWidth="2" strokeDasharray="5 4" />
      <circle cx="56" cy="8" r="5.5" fill="#16332F" />
    </svg>
  );
}

/** „Davor / Danach“ am Ende der Produktseiten. Namen sind die Piktogramm-Namen aus dem Seitenbaum. */
export function Nachbarn({ davor, danach }: { davor?: string; danach?: string }) {
  const finde = (z?: string) => PRODUKT.find((p) => p.zeichen === z);
  const a = finde(davor), b = finde(danach);
  return (
    <section className="nachbarband">
      <div className="rahmen nachbarn">
        {a ? (
          <a className="karte nachbar" href={a.href}><Kante zurueck /><span><span className="beschriftung">Davor</span><span className="untertitel">{a.name}</span></span></a>
        ) : <span />}
        {b ? (
          <a className="karte nachbar nachbar--danach" href={b.href}><span><span className="beschriftung">Danach</span><span className="untertitel">{b.name}</span></span><Kante /></a>
        ) : null}
      </div>
    </section>
  );
}
