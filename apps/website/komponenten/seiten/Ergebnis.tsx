import { produkt } from '@/inhalt/seiten';
import type { Sprache } from '@/inhalt/sprache';

/*
 * Unterer Teil der Lösungsseiten (29.11.2026) statt der Werteleiste „Was auf dem Blatt steht“:
 * die Zahlen des Beispiels in der Form, die zum Inhalt passt (Kette, Vergleich oder Kacheln), danach die passenden Produktschritte.
 */

type Zeile = { name: string; zusatz?: string; werte: [string, string][] };

/** Eine Zeile: der Weg der Zahlen als Kette (Grundstück → … → Nutzfläche) */
function Kette({ zeile }: { zeile: Zeile }) {
  return (
    <ol className="eg-kette">
      {zeile.werte.map(([n, w], i) => (
        <li key={n}>
          {i > 0 && <span className="eg-pfeil" aria-hidden="true">→</span>}
          <span className="eg-wert"><small>{n}</small><b>{w}</b></span>
        </li>
      ))}
    </ol>
  );
}

/** Mehrere Zeilen mit denselben Größen: nebeneinander als Vergleich, Abweichungen zur ersten Zeile hervorgehoben */
function Vergleich({ zeilen }: { zeilen: Zeile[] }) {
  const basis = zeilen[0].werte;
  return (
    <div className="eg-vergleich">
      {zeilen.map((z, zi) => (
        <section key={z.name} className="eg-karte" aria-label={`${z.name} ${z.zusatz ?? ''}`}>
          <p className="eg-karte-kopf"><b>{z.name}</b>{z.zusatz ? <span>{z.zusatz}</span> : null}</p>
          <dl>
            {z.werte.map(([n, w], i) => (
              <div key={n} className={zi > 0 && basis[i]?.[1] !== w ? 'eg-anders' : undefined}><dt>{n}</dt><dd>{w}</dd></div>
            ))}
          </dl>
        </section>
      ))}
    </div>
  );
}

/** Zeilen mit verschiedenen Größen: je Zeile eine Gruppe Kacheln */
function Kacheln({ zeilen }: { zeilen: Zeile[] }) {
  return (
    <div className="eg-kacheln">
      {zeilen.map((z) => (
        <section key={z.name} className="eg-gruppe" aria-label={z.name}>
          <p className="eg-gruppe-name"><b>{z.name}</b>{z.zusatz ? <span>{z.zusatz}</span> : null}</p>
          <dl>{z.werte.map(([n, w]) => <div key={n}><dt>{n}</dt><dd>{w}</dd></div>)}</dl>
        </section>
      ))}
    </div>
  );
}

export function Ergebnis({ titel, grau, satz, zeilen }: { titel: string; grau?: string; satz?: string; zeilen: Zeile[] }) {
  const schluessel = (z: Zeile) => z.werte.map((w) => w[0]).join('|');
  const gleich = zeilen.length > 1 && zeilen.every((z) => schluessel(z) === schluessel(zeilen[0]));
  return (
    <section className="ergebnis" data-ton="hell">
      <div className="site-container site-container-wide">
        <div className="ub-kopf">
          <h2 className="ub-titel">{titel}{grau ? <> <span>{grau}</span></> : null}</h2>
          {satz ? <p className="ub-lead">{satz}</p> : null}
        </div>
        {zeilen.length === 1 ? <Kette zeile={zeilen[0]} /> : gleich ? <Vergleich zeilen={zeilen} /> : <Kacheln zeilen={zeilen} />}
      </div>
    </section>
  );
}

/** Die passenden Produktschritte einer Zielgruppe als Link-Karten */
export function SchrittLinks({ zeichen, lang = 'de' }: { zeichen: string[]; lang?: Sprache }) {
  const liste = produkt(lang);
  const schritte = zeichen.map((z) => liste.find((p) => p.zeichen === z)).filter((p): p is (typeof liste)[number] => !!p);
  return (
    <section className="schritt-links" data-ton="hell">
      <div className="site-container site-container-wide">
        <div className="ub-kopf">
          <h2 className="ub-titel">{lang === 'en' ? <>The matching steps. <span>See them in the product.</span></> : <>Die passenden Schritte. <span>Im Produkt ansehen.</span></>}</h2>
        </div>
        <ul className="sl-karten">
          {schritte.map((s) => (
            <li key={s.href}>
              <a href={s.href} className="sl-karte">
                <b>{s.name}</b>
                <span>{s.zeile}</span>
                <i aria-hidden="true">→</i>
              </a>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
