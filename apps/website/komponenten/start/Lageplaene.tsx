/*
 * Lagepläne der beiden Varianten als Vektorzeichnung (18.11.2026), nachgezeichnet nach den Vorschaubildern im
 * Variantenvergleich der App (Rohaufnahme redesign_2026-11-17/aufnahmen/roh/_bilder/vergleich-0.png): gleiche Lage,
 * gleicher Maßstab, deshalb deckungsgleich. Vereinfacht, damit sie in jeder Größe scharf bleiben.
 * Farben nach Markenregel: Grundstücksgrenze violett, Gebäude weiß mit dunkler Kante, Tiefgarage grau.
 */
const GRUNDSTUECK = '322,36 632,472 350,676 78,200';
const TIEFGARAGE = '340,240 476,436 402,490 266,294';

function Rahmen({ titel, children }: { titel: string; children: React.ReactNode }) {
  return (
    <svg className="lp" viewBox="0 0 712 712" role="img" aria-label={titel} preserveAspectRatio="xMidYMid meet">
      <rect width="712" height="712" fill="#F1F6F4" />
      <polygon points={GRUNDSTUECK} fill="#E6E0F4" fillOpacity="0.55" stroke="#5B4BA3" strokeWidth="3" strokeLinejoin="round" />
      <polygon points={TIEFGARAGE} fill="#D3DBD8" />
      {children}
      <g fill="#FFFFFF" stroke="#16332F" strokeWidth="3.5">
        {GRUNDSTUECK.split(' ').map((p) => { const [x, y] = p.split(','); return <circle key={p} cx={x} cy={y} r="7" />; })}
      </g>
    </svg>
  );
}

const KANTE = { fill: '#FFFFFF', stroke: '#16332F', strokeWidth: 5, strokeLinejoin: 'round' as const };

export function LageplanV1() {
  return (
    <Rahmen titel="Lageplan Variante 1: geschlossener Blockrand mit Innenhof auf dem Flurstück">
      <path d="M352 92 L630 474 L362 662 L128 252 Z M332 218 L248 278 L392 532 L500 456 Z" fillRule="evenodd" {...KANTE} />
    </Rahmen>
  );
}

export function LageplanV2() {
  return (
    <Rahmen titel="Lageplan Variante 2: drei Zeilen auf demselben Flurstück">
      <polygon points="358,100 410,174 186,334 134,262" {...KANTE} />
      <polygon points="472,260 628,474 554,526 400,312" {...KANTE} />
      <polygon points="310,388 436,608 356,656 232,432" {...KANTE} />
    </Rahmen>
  );
}
