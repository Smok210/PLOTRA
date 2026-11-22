/*
 * Das Zeichen groß (18.11.2026, Nutzer: „Das Logo soll sich einprägen“): P als Flurstück mit sechs Grenzpunkten,
 * Geometrie wie public/brand/plotra_symbol_weiss.svg. Es baut sich in der Reihenfolge des Systems auf –
 * Punkte, dann Kanten, dann Fläche –, sobald es ins Bild kommt. Ohne Unterstützung oder bei „weniger Bewegung“ steht es fertig da.
 */
const PUNKTE: [number, number][] = [[12, 12], [88, 12], [88, 74], [48, 74], [48, 128], [12, 128]];

export function Zeichen({ k }: { k?: string }) {
  return (
    <svg className={k ? `zeichen ${k}` : 'zeichen'} viewBox="0 0 100 140" aria-hidden="true">
      <path className="zeichen__flaeche" d="M12 12L88 12L88 74L48 74L48 128L12 128Z" fill="#C8AEFA" fillOpacity="0.22" />
      <path className="zeichen__kante" d="M12 12L88 12L88 74L48 74L48 128L12 128Z" fill="none" stroke="#C8AEFA" strokeWidth="6" strokeLinejoin="round" pathLength={1} />
      <g fill="#16332D" stroke="#FFFFFF" strokeWidth="4.5">
        {PUNKTE.map(([x, y], i) => <circle key={i} className="zeichen__punkt" cx={x} cy={y} r="7.5" style={{ ['--i' as string]: i }} />)}
      </g>
    </svg>
  );
}
