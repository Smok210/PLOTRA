import { VERGLEICH } from '@/inhalt/beispiel';

/*
 * Die vier Präsentationsblätter der Variante 1, wie die App sie ausgibt (Aufnahmen
 * plotra_website/redesign_2026-11-17/aufnahmen/blatt-voll-1..4.jpg, auf 1200 px verkleinert nach public/img/start/blatt-1..4.jpg).
 */
const BLAETTER: [string, string][] = [
  ['Grundstückspotenzial', 'Blatt 1: Lageplan mit Baufeld und Gebäude, Grundstücksfläche 3.566 m², GFZ 3,08, GRZ 0,62, Flächennutzung'],
  ['Flächen und Wohnungen', 'Blatt 2: BGF 10.965 m², NUF 8.471 m², 108 Wohnungen, 30 Stellplätze, Wohnungsmix nach Typ'],
  ['Visualisierung', 'Blatt 3: 3D-Ansicht des Blockrands in der Umgebung mit Kennzahlen'],
  ['Grundriss', 'Blatt 4: Grundriss des 1. Obergeschosses mit Wohnungen je Typ'],
];

/** Die vier Präsentationsblätter als echte Blätter. Werte aus dem Beispielprojekt. */
export function Boegen() {
  return (
    <div className="boegen boegen--echt">
      {BLAETTER.map(([name, alt], i) => (
        <figure className="bogen-echt" key={name}>
          <img src={`/img/start/blatt-${i + 1}.jpg`} width={1200} height={848} loading="lazy" alt={alt} />
          <figcaption><span>Blatt {i + 1}</span>{name}</figcaption>
        </figure>
      ))}
    </div>
  );
}

/** Variantenvergleich als Streifen mit zwei Balkenpaaren. */
export function Vergleichsstreifen() {
  return (
    <div className="vergleich-streifen">
      <div className="vergleich-streifen__kopf">
        <h3>Variantenvergleich</h3>
        <ul>
          <li><span className="vergleich-streifen__farbe vergleich-streifen__farbe--1" aria-hidden="true"></span>Variante 1, Blockrand</li>
          <li><span className="vergleich-streifen__farbe vergleich-streifen__farbe--2" aria-hidden="true"></span>Variante 2, Zeilen</li>
        </ul>
      </div>
      {VERGLEICH.map(([name, w1, a1, w2, a2]) => (
        <div className="vergleich-streifen__wert" key={name}>
          <span className="vergleich-streifen__name">{name}</span>
          <div className="vergleich-streifen__zeile"><span className="vergleich-streifen__spur"><span className="vergleich-streifen__farbe--1" style={{ width: `${a1}%` }}></span></span><strong>{w1}</strong></div>
          <div className="vergleich-streifen__zeile"><span className="vergleich-streifen__spur"><span className="vergleich-streifen__farbe--2" style={{ width: `${a2}%` }}></span></span><span>{w2}</span></div>
        </div>
      ))}
    </div>
  );
}
