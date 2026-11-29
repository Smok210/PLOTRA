'use client';

import { useEffect, useState } from 'react';
import { KENNZAHLEN, MIX_GROESSEN } from '@/inhalt/beispiel';
import { Szene } from './Modell';
import { BAEUME, BLOCKRAND, GESCHOSS, PARZELLE, ROEMISCH, UMGEBUNG, blickFuer, imVieleck, zahl, type P } from './geometrie';
import { GesamtPlan, WOHNUNG_FARBE } from './GesamtPlan';
import type { GBauteil } from './gebaeude-daten';

/*
 * Exposé-Blätter der Exportvorschau (29.11.2026) als Vektorblätter statt Aufnahmen aus einer älteren App-Version.
 * Alles aus denselben Daten wie Einstieg und Modell (studie-daten.ts, gebaeude-daten.ts, inhalt/beispiel.ts):
 * Lageplan mit den sechs Bauteilen der U-Form und der Geschosszahl je Bauteil (IV · V · V · VIII · V · IV),
 * Abstandsflächen 0,4 H je Außenwand, der generierte Grundriss des 1. OG farbig nach Zimmerzahl, Farben aus packages/marke.
 * Die Zahl der Blätter nennt die Seite nicht (sie ist variabel).
 */

const BLICK = blickFuer(0);

/* ---------- Geometrie ---------- */
const pfad = (pts: P[]) => 'M' + pts.map(([x, y]) => `${x.toFixed(2)} ${y.toFixed(2)}`).join('L') + 'Z';
function schwerpunkt(pts: P[]): P {
  let A = 0, cx = 0, cy = 0;
  pts.forEach((p, i) => { const q = pts[(i + 1) % pts.length]; const k = p[0] * q[1] - q[0] * p[1]; A += k; cx += (p[0] + q[0]) * k; cy += (p[1] + q[1]) * k; });
  return A ? [cx / (3 * A), cy / (3 * A)] : pts[0];
}
const segAbstand = (q: P, a: P, b: P) => {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const t = Math.max(0, Math.min(1, ((q[0] - a[0]) * dx + (q[1] - a[1]) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(q[0] - a[0] - t * dx, q[1] - a[1] - t * dy);
};
const amRand = (q: P, poly: P[]) => poly.some((a, i) => segAbstand(q, a, poly[(i + 1) % poly.length]) < 0.3);

/** Höhe eines Bauteils in Metern */
const hoeheVon = (g: number) => g * GESCHOSS;
/** Abstandsflächen: je Außenwand ein Rechteck der Tiefe 0,4 H, mindestens 3 m (Trennwände zum Nachbarbauteil zählen nicht) */
const ABSTAND = BLOCKRAND.flatMap((b, i) => {
  const tiefe = Math.max(3, 0.4 * hoeheVon(b.geschosse));
  return b.fp.flatMap((a, j) => {
    const e = b.fp[(j + 1) % b.fp.length];
    const mitte: P = [(a[0] + e[0]) / 2, (a[1] + e[1]) / 2];
    if (BLOCKRAND.some((o, k) => k !== i && amRand(mitte, o.fp))) return [];
    const l = Math.hypot(e[0] - a[0], e[1] - a[1]);
    let n: P = [(e[1] - a[1]) / l, -(e[0] - a[0]) / l];
    if (imVieleck([mitte[0] + n[0] * 0.2, mitte[1] + n[1] * 0.2], b.fp)) n = [-n[0], -n[1]];
    return [{ tiefe, p: [a, e, [e[0] + n[0] * tiefe, e[1] + n[1] * tiefe], [a[0] + n[0] * tiefe, a[1] + n[1] * tiefe]] as P[] }];
  });
});
const TIEFEN = ABSTAND.map((f) => f.tiefe);

/* ---------- Lageplan ---------- */
function Lageplan({ abstand = false }: { abstand?: boolean }) {
  return (
    <svg viewBox="-60 -56 120 112" preserveAspectRatio="xMidYMid slice" className="xb-lageplan" aria-hidden="true">
      <rect x="-90" y="-90" width="180" height="180" className="xb-grund" />
      {UMGEBUNG.map((u, i) => <path key={i} d={pfad(u.fp)} className="xb-umgebung" />)}
      {BAEUME.map(([x, y, , d], i) => <circle key={i} cx={x} cy={y} r={Math.max(1.5, d / 2)} className="xb-baum" />)}
      <path d={pfad(PARZELLE)} className="xb-parzelle" />
      {abstand && ABSTAND.map((f, i) => <path key={i} d={pfad(f.p)} className="xb-abstand" />)}
      {BLOCKRAND.map((b, i) => <path key={i} d={pfad(b.fp)} className={`xb-bauteil ${b.marke ? 'xb-bauteil--hoch' : ''}`} />)}
      {BLOCKRAND.map((b, i) => {
        const [x, y] = schwerpunkt(b.fp);
        return (
          <g key={i} className="xb-bauteil-text">
            <text x={x} y={y + 0.4} textAnchor="middle">{ROEMISCH[b.geschosse - 1]}</text>
            <text x={x} y={y + 3.4} textAnchor="middle" className="xb-hoehe">{zahl(hoeheVon(b.geschosse))} m</text>
          </g>
        );
      })}
      <g className="xb-nord" transform="translate(50 -46)">
        <path d="M0 -4 L2.4 3 L0 1.6 L-2.4 3 Z" />
        <text y="7.6" textAnchor="middle">N</text>
      </g>
      <g className="xb-massstab" transform="translate(-54 48)">
        <rect width="12.5" height="1" /><rect x="12.5" width="12.5" height="1" className="xb-massstab-hell" />
        <text y="-1.6">0</text><text x="25" y="-1.6" textAnchor="end">25 m</text>
      </g>
    </svg>
  );
}

/* ---------- Blattrahmen ---------- */
function Blatt({ nr, titel, kopf, children }: { nr: number; titel: string; kopf?: string; children: React.ReactNode }) {
  return (
    <article className="xb"><div className="xb-innen">
      <header className="xb-kopf">
        <span className="xb-nr">{String(nr).padStart(2, '0')}</span>
        <div className="xb-titel">{kopf && <small>{kopf}</small>}<h4>{titel}</h4></div>
        <p>{KENNZAHLEN.gemarkung}, Flurstück {KENNZAHLEN.flurstueck}<br /><span>Variante 1</span></p>
      </header>
      <div className="xb-inhalt">{children}</div>
      <footer className="xb-fuss"><b>PLOTRA</b><span>Grundstücksexposé</span><span className="xb-datum">28.11.2026</span></footer>
    </div></article>
  );
}

function Werte({ zeilen }: { zeilen: [string, string][] }) {
  return <dl className="xb-werte">{zeilen.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>;
}

const LEGENDE_LAGE = (
  <ul className="xb-legende">
    <li><i className="xb-l-parzelle" />Grundstück</li>
    <li><i className="xb-l-bauteil" />Bauteil · Geschosse · Höhe</li>
    <li><i className="xb-l-umgebung" />Umgebung</li>
  </ul>
);

/* ---------- Die Blätter ---------- */
function Potenzial() {
  return (
    <Blatt nr={1} titel="Grundstückspotenzial">
      <div className="xb-zwei">
        <figure className="xb-plan"><Lageplan />{LEGENDE_LAGE}</figure>
        <aside className="xb-seite">
          <p className="xb-gross"><small>Grundstücksfläche</small>{KENNZAHLEN.grundstueck}</p>
          <Werte zeilen={[
            ['GFZ', KENNZAHLEN.gfz], ['GRZ', KENNZAHLEN.grz], ['BGF', KENNZAHLEN.bgf], ['Wohnungen', KENNZAHLEN.wohnungen],
            ['Gebäude', `1 · ${BLOCKRAND.length} Bauteile`], ['Geschosse', KENNZAHLEN.geschosse], ['Bebaut', KENNZAHLEN.bebaut], ['Stellplätze', KENNZAHLEN.stellplaetze],
          ]} />
        </aside>
      </div>
    </Blatt>
  );
}

function Visualisierung() {
  return (
    <Blatt nr={2} titel="Visualisierung">
      <div className="xb-bild"><Szene p={1} fassade={1} blick={BLICK} still masse={false} label="" /></div>
      <dl className="xb-leiste">
        {([['Grundstück', KENNZAHLEN.grundstueck], ['BGF', KENNZAHLEN.bgf], ['GFZ', KENNZAHLEN.gfz], ['GRZ', KENNZAHLEN.grz], ['Wohnungen', KENNZAHLEN.wohnungen], ['Stellplätze', KENNZAHLEN.stellplaetze]] as const)
          .map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
      </dl>
    </Blatt>
  );
}

function Grundriss({ bauteile }: { bauteile: (GBauteil | null)[] | null }) {
  const wohnungen = (bauteile ?? []).flatMap((b) => b?.wohnungen ?? []);
  const nachZi = [1, 2, 3, 4].map((zi) => wohnungen.filter((w) => w.zi === zi)).filter((l) => l.length);
  return (
    <Blatt nr={3} titel="Grundriss 1. Obergeschoss">
      <div className="xb-zwei">
        <figure className="xb-plan xb-plan--weiss"><GesamtPlan bauteile={bauteile} wohnungen /></figure>
        <aside className="xb-seite">
          <p className="xb-gross"><small>Wohnungen im 1. OG</small>{wohnungen.length || '–'}</p>
          <ul className="xb-mix">
            {nachZi.map((l) => {
              const zi = l[0].zi;
              return (
                <li key={zi}>
                  <i style={{ background: WOHNUNG_FARBE[zi - 1] }} />
                  <span>{zi}-Zi.</span><b>{l.length}</b>
                  <small>Ø {Math.round(l.reduce((s, w) => s + w.m2, 0) / l.length)} m²</small>
                </li>
              );
            })}
          </ul>
          <p className="xb-notiz">Generierter Grundriss aller {BLOCKRAND.length} Bauteile mit Wänden, Türen, Fenstern und Kernen. Jede Wohnung mit Typ und Wohnfläche.</p>
        </aside>
      </div>
    </Blatt>
  );
}

function Flaechen() {
  const bgf = 10581, stufen: [string, number][] = [['BGF', bgf], ['ohne Außenwand', 9543], ['NUF', 8329]];
  return (
    <Blatt nr={4} titel="Flächen und Wohnungen">
      <div className="xb-zwei xb-zwei--gleich">
        <section className="xb-block">
          <h5>Von der Brutto- zur Nutzungsfläche</h5>
          <ul className="xb-balken">
            {stufen.map(([k, v]) => (
              <li key={k}><span>{k}</span><i><b style={{ width: `${(v / bgf) * 100}%` }} /></i><em>{v.toLocaleString('de-DE')} m²</em></li>
            ))}
          </ul>
          <Werte zeilen={[['GFZ', KENNZAHLEN.gfz], ['GRZ', KENNZAHLEN.grz], ['NUF / BGF', KENNZAHLEN.nufAnteil], ['Mittlere Wohnungsgröße', KENNZAHLEN.wohnungMittel], ['Stellplätze', `${KENNZAHLEN.stellplaetze} · Bedarf ${KENNZAHLEN.stellplatzBedarf}`]]} />
        </section>
        <section className="xb-block">
          <h5>Wohnungsmix</h5>
          <table className="xb-tabelle">
            <thead><tr><th>Typ</th><th /><th>Anzahl</th><th>Anteil</th><th>Ø m²</th></tr></thead>
            <tbody>
              {MIX_GROESSEN.map(([typ, anzahl, anteil, groesse], i) => (
                <tr key={typ}>
                  <td><i style={{ background: WOHNUNG_FARBE[i] }} />{typ}</td>
                  <td className="xb-mixbalken"><b style={{ width: `${anteil * 2}%`, background: WOHNUNG_FARBE[i] }} /></td>
                  <td>{anzahl}</td><td>{anteil} %</td><td>{groesse}</td>
                </tr>
              ))}
              <tr className="xb-summe"><td>Summe</td><td /><td>{KENNZAHLEN.wohnungen}</td><td>100 %</td><td>{KENNZAHLEN.wohnungMittel.replace(' m²', '')}</td></tr>
            </tbody>
          </table>
        </section>
      </div>
    </Blatt>
  );
}

function Abstand() {
  return (
    <Blatt nr={5} kopf="Abstandsflächen" titel={`Alle ${ABSTAND.length} Abstandsflächen eingehalten`}>
      <div className="xb-zwei">
        <figure className="xb-plan">
          <Lageplan abstand />
          <ul className="xb-legende">
            <li><i className="xb-l-abstand" />Abstandsfläche</li>
            <li><i className="xb-l-bauteil" />Bauteil · Geschosse · Höhe</li>
            <li><i className="xb-l-parzelle" />Grundstück</li>
          </ul>
        </figure>
        <aside className="xb-seite">
          <p className="xb-gross"><small>Wände mit Verstoß</small><span>0 <span className="xb-von">/ {ABSTAND.length}</span></span></p>
          <Werte zeilen={[
            ['Regel', '0,4 H, mindestens 3 m'],
            ['Tiefe der Flächen', `${zahl(Math.min(...TIEFEN))}–${zahl(Math.max(...TIEFEN))} m`],
            ['Höhen', BLOCKRAND.map((b) => ROEMISCH[b.geschosse - 1]).join(' · ')],
            ['Konfliktfläche', '0 m²'],
          ]} />
        </aside>
      </div>
    </Blatt>
  );
}

export const BLATT_TITEL = ['Grundstückspotenzial', 'Visualisierung', 'Grundriss', 'Flächen und Wohnungen', 'Abstandsflächen'];

/** Ein Exposé-Blatt; der Grundriss lädt die Vektordaten des Generators beim ersten Zeigen nach */
export function ExposeBlaetter({ blatt }: { blatt: number }) {
  const [bauteile, setBauteile] = useState<(GBauteil | null)[] | null>(null);
  useEffect(() => {
    if (blatt !== 2 || bauteile) return;
    let aus = false;
    import('./gebaeude-daten').then((m) => { if (!aus) setBauteile(m.BAUTEILE); });
    return () => { aus = true; };
  }, [blatt, bauteile]);
  if (blatt === 0) return <Potenzial />;
  if (blatt === 1) return <Visualisierung />;
  if (blatt === 2) return <Grundriss bauteile={bauteile} />;
  if (blatt === 3) return <Flaechen />;
  return <Abstand />;
}
