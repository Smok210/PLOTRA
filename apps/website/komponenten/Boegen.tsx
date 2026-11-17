import { VERGLEICH, WOHNUNGSMIX } from '@/inhalt/beispiel';

/** Die vier Präsentationsblätter, vereinfacht. Werte aus dem Beispielprojekt. */
export function Boegen() {
  return (
    <div className="boegen">
      <figure className="bogen">
        <figcaption><span>01</span>Grundstückspotenzial</figcaption>
        <div className="bogen__inhalt bogen__inhalt--plan">
          <svg viewBox="0 0 160 120" role="img" aria-label="Vereinfachter Lageplan: Grundstück mit Blockrand und Nachbargebäuden">
            <rect width="160" height="120" fill="#F5F7F6" />
            <path d="M0 96H160M112 0V120" stroke="#FFFFFF" strokeWidth="9" />
            <path d="M8 10h44v20H8zM60 8h40v16H60zM10 40h30v40H10zM124 14h28v52h-28zM124 104h30v16h-30zM20 106h60v14H20z" fill="#ECEEED" stroke="#B9C3BF" strokeWidth="0.8" />
            <path d="M48 36l56 4l-3 50l-56-3z" fill="#E6E0F4" stroke="#5B4BA3" strokeWidth="1.6" />
            <path d="M53 41l46 3l-2.6 41l-46-2.6zM64 52l-1.4 21l23 1.3l1.4-21z" fill="#FFFFFF" fillRule="evenodd" stroke="#16332F" strokeWidth="1.4" strokeLinejoin="round" />
          </svg>
          <dl className="bogen__werte">
            <div><dd>3.566 m²</dd><dt>Grundstück</dt></div>
            <div><dd>3,08</dd><dt>GFZ</dt></div>
            <div><dd>0,62</dd><dt>GRZ</dt></div>
          </dl>
        </div>
      </figure>
      <figure className="bogen">
        <figcaption><span>02</span>Flächen und Wohnungen</figcaption>
        <div className="bogen__inhalt bogen__inhalt--zahlen">
          <dl className="bogen__werte bogen__werte--reihe">
            <div><dd>10.965 m²</dd><dt>BGF</dt></div>
            <div><dd>77 %</dd><dt>Nutzfläche</dt></div>
          </dl>
          <div className="bogen__mix">
            <div className="bogen__mixbalken" role="img" aria-label="Wohnungsmix: 22 % mit 1 Zimmer, 41 % mit 2, 33 % mit 3 und 4 % mit 4 Zimmern">
              {WOHNUNGSMIX.map(([name, , anteil, farbe]) => <span key={name} style={{ flexGrow: anteil, background: farbe }}></span>)}
            </div>
            <span>Wohnungsmix, 1 bis 4 Zimmer</span>
          </div>
        </div>
      </figure>
      <figure className="bogen">
        <figcaption><span>03</span>Visualisierung</figcaption>
        <img className="bogen__bild bogen__bild--szene" src="/img/start/szene-2-1600.jpg" width={1600} height={750} loading="lazy" alt="3D-Ansicht des Blockrands in der Umgebung" />
      </figure>
      <figure className="bogen">
        <figcaption><span>04</span>Grundriss</figcaption>
        <img className="bogen__bild" src="/img/start/grundriss.jpg" width={1040} height={790} loading="lazy" alt="Grundriss des 1. Obergeschosses" />
      </figure>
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
