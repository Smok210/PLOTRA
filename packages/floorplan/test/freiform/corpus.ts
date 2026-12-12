/**
 * Prüfstand Freiformen (Nutzer 11.12.2026: jede frei gezeichnete Form bekommt eine Wohnungsteilung und Grundrisse, abgeleitet aus den
 * bekannten Typologien). Umrisse in Metern, gegen den Uhrzeigersinn, um den Ursprung.
 */
export type Pt = { x: number; y: number };
const P = (pts: [number, number][]): Pt[] => pts.map(([x, y]) => ({ x, y }));
const ngon = (n: number, r: number, rot = 0): Pt[] => Array.from({ length: n }, (_, i) => { const t = rot + (2 * Math.PI * i) / n; return { x: r * Math.cos(t), y: r * Math.sin(t) }; });
const rot = (pts: Pt[], deg: number): Pt[] => { const c = Math.cos((deg * Math.PI) / 180), s = Math.sin((deg * Math.PI) / 180); return pts.map((p) => ({ x: p.x * c - p.y * s, y: p.x * s + p.y * c })); };

export const FREIFORMEN: [string, Pt[]][] = [
  ['Riegel 50×13,5', P([[-25, -6.75], [25, -6.75], [25, 6.75], [-25, 6.75]])],
  ['L 45/35', P([[0, 0], [45, 0], [45, 13.5], [13.5, 13.5], [13.5, 35], [0, 35]])],
  ['T', P([[-25, 0], [25, 0], [25, 13], [6.5, 13], [6.5, 36], [-6.5, 36], [-6.5, 13], [-25, 13]])],
  ['X', P([[-25, -6.5], [-6.5, -6.5], [-6.5, -25], [6.5, -25], [6.5, -6.5], [25, -6.5], [25, 6.5], [6.5, 6.5], [6.5, 25], [-6.5, 25], [-6.5, 6.5], [-25, 6.5]])],
  ['Y 120°', (() => { const out: Pt[] = []; for (const a of [90, 210, 330]) { const r = (a * Math.PI) / 180, d = { x: Math.cos(r), y: Math.sin(r) }, n = { x: -d.y, y: d.x }, L = 28, h = 6.5; out.push({ x: d.x * L - n.x * h, y: d.y * L - n.y * h }, { x: d.x * L + n.x * h, y: d.y * L + n.y * h }); const b = r + Math.PI / 3; out.push({ x: 7.5 * Math.cos(b), y: 7.5 * Math.sin(b) }); } return out; })()],
  ['Versatz (kurzer Steg)', P([[0, 0], [30, 0], [30, 20], [55, 20], [55, 33.5], [16.5, 33.5], [16.5, 13.5], [0, 13.5]])],
  ['Z', P([[0, 0], [30, 0], [30, 40], [55, 40], [55, 53.5], [16.5, 53.5], [16.5, 13.5], [0, 13.5]])],
  ['Punkthaus tief 16×22', P([[0, 0], [16, 0], [16, 22], [0, 22]])],
  ['U', P([[0, 0], [50, 0], [50, 35], [36.5, 35], [36.5, 13.5], [13.5, 13.5], [13.5, 35], [0, 35]])],
  ['E/Kamm', P([[0, 0], [60, 0], [60, 30], [47, 30], [47, 13], [36.5, 13], [36.5, 30], [23.5, 30], [23.5, 13], [13, 13], [13, 30], [0, 30]])],
  ['Riegel + schräger Kopf', P([[-8.298, -38.416], [5.006, -40.712], [15.985, 22.886], [1.545, 33.939], [-13.206, 18.631], [-1.033, 3.672]])],
  // Nutzer 12.12.2026 (Darmstadt Haus 2): Winkel 95° mit 23 m Mittelschenkel und stumpfem Knick 32° – „zu kurz für einen Blockplan“
  ['Winkel + stumpfer Knick', P([[19.703,20.423],[-0.958,1.386],[2.393,-1.666],[16.438,-4.066],[14.164,-17.373],[-3.776,-14.307],[-20.943,1.328],[10.555,30.351]])],
  ['Trapez 40/26×14', P([[-20, -7], [20, -7], [13, 7], [-13, 7]])],
  ['Parallelogramm 45×14 /60°', P([[-22.5, -7], [22.5, -7], [30.6, 7], [-14.4, 7]])],
  ['Keil 12→20 m', P([[0, -6], [50, -10], [50, 10], [0, 6]])],
  ['Dreieck 30 m', ngon(3, 17.3, Math.PI / 2)],
  ['Quadrat 30×30', P([[-15, -15], [15, -15], [15, 15], [-15, 15]])],
  ['Rechteck 32×22', P([[-16, -11], [16, -11], [16, 11], [-16, 11]])],
  ['Achteck Ø 30', ngon(8, 15 / Math.cos(Math.PI / 8), Math.PI / 8)],
  ['Rundbau Ø 36', ngon(24, 18)],
  ['Unregelmäßig 7-eck', P([[-14, -10], [6, -13], [16, -4], [14, 9], [2, 14], [-11, 11], [-17, 1]])],
  ['Winkel stumpf 135°', P([[0, 0], [35, 0], [35 + 23.3, 23.3], [35 + 23.3 - 9.55, 23.3 + 9.55], [35 - 5.6, 13.5], [0, 13.5]])],
  ['Bumerang spitz 60°', P([[0, 0], [40, 0], [40 + 20, 34.6], [40 + 20 - 11.7, 34.6 + 6.75], [40 - 7.8, 13.5], [0, 13.5]])],
];

/**
 * Weiter Satz (12.12.2026): kompakte Umrisse in Größenreihen – Quadrate, Rechtecke, Vielecke und Rundbauten von klein bis groß. Hier
 * entscheidet die Fläche, ob Kreuz/Windmühle (4 Wohnungen), ein Fächer mit 3/5/6 Wohnungen oder der Flurring entsteht.
 * Auswahl mit FREIFORM_SET=weit.
 */
const sq = (a: number, b = a): Pt[] => P([[-a / 2, -b / 2], [a / 2, -b / 2], [a / 2, b / 2], [-a / 2, b / 2]]);
const inr = (n: number, d: number, r0 = 0): Pt[] => ngon(n, d / 2 / Math.cos(Math.PI / n), r0);
export const FREIFORMEN_WEIT: [string, Pt[]][] = [
  ...[15, 16, 17, 18, 20, 22, 24, 26, 27, 28, 30, 32, 34].map((a): [string, Pt[]] => [`Quadrat ${a}`, sq(a)]),
  ...([[20, 16], [24, 18], [26, 20], [30, 22], [30, 26], [32, 24], [34, 22], [34, 24], [36, 22], [36, 26], [36, 28]] as const).map(([a, b]): [string, Pt[]] => [`Rechteck ${a}×${b}`, sq(a, b)]),
  ...[18, 22, 26, 30, 34].map((d): [string, Pt[]] => [`Fünfeck Ø ${d}`, inr(5, d, Math.PI / 2)]),
  ...[18, 22, 26, 30, 34].map((d): [string, Pt[]] => [`Sechseck Ø ${d}`, inr(6, d)]),
  ...[18, 22, 26, 34, 38].map((d): [string, Pt[]] => [`Achteck Ø ${d}`, inr(8, d, Math.PI / 8)]),
  ...[18, 22, 26, 30, 40, 44].map((d): [string, Pt[]] => [`Rundbau Ø ${d}`, ngon(24, d / 2)]),
  ['Dreieck 24 m', ngon(3, 13.9, Math.PI / 2)],
  ['Dreieck 40 m', ngon(3, 23.1, Math.PI / 2)],
  ['Trapez 26/18×18', P([[-13, -9], [13, -9], [9, 9], [-9, 9]])],
  ['Raute 26 /70°', P([[-15, -10], [11, -10], [15, 10], [-11, 10]])],
  ['Drachen', P([[0, -14], [12, 0], [0, 10], [-12, 0]])],
  ['Fünfeck schief', P([[-12, -9], [10, -11], [15, 2], [3, 13], [-13, 7]])],
  ['Quadrat 24 gedreht 30°', rot(sq(24), 30)],
  ['Rechteck 30×22 gedreht 17°', rot(sq(30, 22), 17)],
];
