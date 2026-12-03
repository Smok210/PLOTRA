/*
 * Vorspann (Preloader, Nutzer 03.12.2026: „nur mit dem Logo selbst … als Preloader eventuell auch mit dem Schriftbild des Logos“):
 * die vier Baufeld-Ecken des Zeichens schwenken nacheinander im Uhrzeigersinn ein, das Zeichen macht eine Vierteldrehung und
 * rückt nach links, daneben richten sich die Buchstaben der Wortmarke P-L-O-T-R-A auf – das Logo wie im Kopf der Seite. Danach hebt
 * sich die Fläche wie ein Vorhang (ca. 2 s insgesamt). Reine CSS-Animation ohne Client-JavaScript: das Kopf-Skript (VORSPANN_SKRIPT)
 * setzt vor dem ersten Bild `mit-vorspann` (erster Aufruf der Sitzung) bzw. `ohne-vorspann` (schon gesehen, reduzierte Bewegung).
 * Gleiches Zeichen und gleiche Bewegung wie das Ladezeichen der App (apps/web LoaderMark).
 */
const ECKE = 'M17.2 14.8V1L20.4 11.6L31 14.8Z';
const ECKEN = [0, 90, 180, 270];
const WORT = ['P', 'L', 'O', 'T', 'R', 'A'];

/** Kopf-Skript: Vorspann nur beim ersten Aufruf der Sitzung und ohne reduzierte Bewegung */
export const VORSPANN_SKRIPT =
  "try{var d=document.documentElement;if(sessionStorage.getItem('plotra-vorspann')||matchMedia('(prefers-reduced-motion: reduce)').matches){d.classList.add('ohne-vorspann')}else{sessionStorage.setItem('plotra-vorspann','1');d.classList.add('mit-vorspann')}}catch(e){document.documentElement.classList.add('ohne-vorspann')}";

export function Vorspann() {
  return (
    <div className="ff-vorspann ff-korn" aria-hidden="true">
      <div className="vs-feld" />
      <div className="vs-logo">
        <svg className="vs-zeichen" viewBox="0 0 32 32">
          <g className="vs-marke">
            {ECKEN.map((w, i) => (
              <g key={w} className="vs-ecke" style={{ '--i': i } as React.CSSProperties}>
                <path d={ECKE} transform={w ? `rotate(${w} 16 16)` : undefined} />
              </g>
            ))}
          </g>
        </svg>
        <span className="vs-wort">
          {WORT.map((b, i) => (
            <span key={i} className="vs-b" style={{ '--i': i } as React.CSSProperties}>
              <span>{b}</span>
            </span>
          ))}
        </span>
      </div>
    </div>
  );
}
