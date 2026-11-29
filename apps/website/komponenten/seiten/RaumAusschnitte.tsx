import { BAUTEIL } from '../neu/grundriss-daten';

/*
 * „Jeder Raum mit Fläche“ (Produktseite Grundrisse, 29.11.2026): vier Ausschnitte aus dem Grundriss von Bauteil 1 als Vektorzeichnung
 * statt Bildausschnitten. Alle Ausschnitte sind gleich hoch (HOEHE Meter) und stehen im gleichen Maßstab nebeneinander, die Breite der
 * Karte folgt der Breite des Ausschnitts. Dadurch ist die Beschriftung überall gleich klein (Schrift in Metern im Plan).
 */

type P = [number, number];
const HOEHE = 7.2;
const SCHRIFT = 0.36; // Raumname, m
const SCHRIFT_M2 = 0.3; // Fläche, m

const RAUM_FARBE: Record<string, string> = { WOHNKUECHE: '#DCE6E2', WOHNEN: '#DCE6E2', SCHLAFEN: '#EEF2F0', ZIMMER: '#EEF2F0', BAD: '#CBDAD4', DIELE: '#F8F9F9', ABSTELL: '#F1F3F2' };

const zuPunkte = (p: number[]): P[] => Array.from({ length: p.length / 2 }, (_, i) => [p[i * 2], p[i * 2 + 1]]);
const zug = (pts: P[], zu: boolean) => 'M' + pts.map((q) => `${q[0]} ${q[1]}`).join('L') + (zu ? 'Z' : '');
const mitte = (pts: P[]): P => [pts.reduce((s, q) => s + q[0], 0) / pts.length, pts.reduce((s, q) => s + q[1], 0) / pts.length];
const fmt = (v: number) => v.toLocaleString('de-DE', { minimumFractionDigits: 1, maximumFractionDigits: 1 });

/** Rahmen eines Ausschnitts: x-Bereich vorgeben, y wird auf HOEHE um die Mitte gelegt */
function rahmen(x0: number, x1: number, ym: number) {
  return { x: x0, y: ym - HOEHE / 2, w: x1 - x0, h: HOEHE };
}

const kern = (() => {
  const pts = BAUTEIL.zeichnung.filter((z) => z.s === 'core').flatMap((z) => zuPunkte(z.p));
  const xs = pts.map((q) => q[0]), ys = pts.map((q) => q[1]);
  return { x0: Math.min(...xs), x1: Math.max(...xs), ym: (Math.min(...ys) + Math.max(...ys)) / 2 };
})();

const AUSSCHNITTE = [
  { name: 'Wohnküche', wert: '26,0 m²', v: rahmen(15.8, 21.6, 9.3), alt: 'Grundrissausschnitt: Wohnküche mit 26,0 m², Küchenzeile und Esstisch' },
  { name: 'Bad und Zimmer', wert: '5,3 m² · 11,5 m²', v: rahmen(15.1, 20.7, 2.9), alt: 'Grundrissausschnitt: Bad mit 5,3 m² und Zimmer mit 11,5 m², davor die Diele' },
  { name: 'Treppenhaus', wert: 'mit Aufzug', v: rahmen(kern.x0 - 0.4, kern.x1 + 0.4, kern.ym), alt: 'Grundrissausschnitt: Treppenhaus mit Treppe und Aufzug' },
  { name: 'Zwei Schlafzimmer', wert: '17,3 m² · 16,0 m²', v: rahmen(8.9, 16.1, 9.3), alt: 'Grundrissausschnitt: zwei Schlafzimmer mit 17,3 m² und 16,0 m²' },
];

/** Beschriftung nur für Räume, die ganz im Ausschnitt liegen (sonst würde sie am Rand abgeschnitten) */
const imAusschnitt = (pts: P[], v: { x: number; y: number; w: number; h: number }) =>
  pts.every(([x, y]) => x >= v.x - 0.25 && x <= v.x + v.w + 0.25 && y >= v.y - 0.25 && y <= v.y + v.h + 0.25);

function Plan({ v }: { v: { x: number; y: number; w: number; h: number } }) {
  return (
    <svg viewBox={`${v.x} ${v.y} ${v.w} ${v.h}`} aria-hidden="true" className="ra-plan">
      <rect x={v.x} y={v.y} width={v.w} height={v.h} fill="#fff" />
      {BAUTEIL.raeume.map((r, i) => <path key={i} d={zug(r.p, true)} fill={RAUM_FARBE[r.t] ?? '#F4F6F5'} />)}
      {BAUTEIL.balkone.map((b, i) => <path key={i} d={zug(b.p, true)} className="pl-balkon" />)}
      {BAUTEIL.zeichnung.map((z, i) => {
        if (z.s.startsWith('wall') && z.k === 'l') return null;
        const cls = z.s.startsWith('wall') ? 'pl-wand' : `pl-${z.s}`;
        return <path key={i} d={zug(zuPunkte(z.p), z.k === 'p')} className={`${cls} ${z.k === 'l' ? 'pl-linie' : ''}`} />;
      })}
      {BAUTEIL.raeume.filter((r) => r.m2 > 3 && imAusschnitt(r.p, v)).map((r, i) => {
        const [cx, cy] = mitte(r.p);
        return (
          <g key={i}>
            <text x={cx} y={cy - 0.06} textAnchor="middle" className="pl-text" style={{ fontSize: SCHRIFT }}>{r.n}</text>
            <text x={cx} y={cy + SCHRIFT_M2 + 0.08} textAnchor="middle" className="pl-m2" style={{ fontSize: SCHRIFT_M2 }}>{fmt(r.m2)} m²</text>
          </g>
        );
      })}
    </svg>
  );
}

export function RaumAusschnitte() {
  return (
    <ul className="ra-reihe">
      {AUSSCHNITTE.map((a) => (
        <li key={a.name} style={{ flexGrow: a.v.w, flexBasis: 0 }}>
          <div className="ra-bild" style={{ aspectRatio: `${a.v.w} / ${a.v.h}` }} role="img" aria-label={a.alt}><Plan v={a.v} /></div>
          <p><span>{a.name}</span><b>{a.wert}</b></p>
        </li>
      ))}
    </ul>
  );
}
