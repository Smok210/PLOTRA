/*
 * Vorspann (Preloader, Nutzer 03.12.2026): beim ersten Aufruf je Sitzung zeichnet sich „Vom Grundstück zum Grundriss“ –
 * Flurstück, Baufeld mit Petrol-Hauch, Grundrisslinien, dann setzen sich die vier Ecken des PLOTRA-Zeichens zusammen; der Claim
 * steht darunter. Danach hebt sich die Fläche wie ein Vorhang (ca. 1,9 s insgesamt). Reine CSS-Animation ohne Client-JavaScript:
 * das Kopf-Skript (VORSPANN_SKRIPT) setzt vor dem ersten Bild `mit-vorspann` (erster Aufruf) bzw. `ohne-vorspann` (schon gesehen,
 * reduzierte Bewegung, kein Speicher). Ohne JavaScript erscheint er nicht. Gleiche Zeichnung wie das Ladezeichen der App.
 */
const ECKE = 'M17.2 14.8V1L20.4 11.6L31 14.8Z';
const ECKEN = [
  { w: 0, dx: 11, dy: -9 },
  { w: 90, dx: 11, dy: 9 },
  { w: 180, dx: -11, dy: 9 },
  { w: 270, dx: -11, dy: -9 },
];

/** Kopf-Skript: Vorspann nur beim ersten Aufruf der Sitzung und ohne reduzierte Bewegung */
export const VORSPANN_SKRIPT =
  "try{var d=document.documentElement;if(sessionStorage.getItem('plotra-vorspann')||matchMedia('(prefers-reduced-motion: reduce)').matches){d.classList.add('ohne-vorspann')}else{sessionStorage.setItem('plotra-vorspann','1');d.classList.add('mit-vorspann')}}catch(e){document.documentElement.classList.add('ohne-vorspann')}";

export function Vorspann({ lang }: { lang: 'de' | 'en' }) {
  const claim = lang === 'en' ? 'From plot to potential.' : 'Vom Grundstück zum Grundriss.';
  return (
    <div className="ff-vorspann ff-korn" aria-hidden="true">
      <div className="vs-feld" />
      <div className="vs-inhalt">
        <svg className="vs-zeichen" viewBox="0 0 64 64">
          <path className="vs-flur" pathLength={100} d="M7 15L53 6L59 51L11 58Z" />
          <rect className="vs-baufeld" x="17" y="19" width="30" height="27" pathLength={100} />
          <path className="vs-wand" pathLength={100} d="M31 19V46" />
          <path className="vs-wand vs-w2" pathLength={100} d="M31 33H47" />
          <path className="vs-wand vs-w3" pathLength={100} d="M39 33V46" />
          <g transform="translate(32 32) scale(0.86) translate(-16 -16)">
            {ECKEN.map((e, i) => (
              <g key={e.w} className="vs-ecke" style={{ '--dx': `${e.dx}px`, '--dy': `${e.dy}px`, '--i': i } as React.CSSProperties}>
                <path d={ECKE} transform={e.w ? `rotate(${e.w} 16 16)` : undefined} />
              </g>
            ))}
          </g>
        </svg>
        <p className="vs-claim">{claim}</p>
      </div>
    </div>
  );
}
