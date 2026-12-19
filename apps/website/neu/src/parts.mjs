// Kleine Bausteine: Zeichen, Icons, isometrische Baukörper, Pläne.

export const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// *zweiter Teil* -> Zweittext-Farbe (Brand: Titel zweiteilig)
export const em = (s) => esc(s).replace(/\*(.+?)\*/g, '<span class="mute">$1</span>');

const SHARD = 'M17.2 14.8V1L20.4 11.6L31 14.8Z';
export const mark = (cls = '', extra = '') =>
  `<svg class="mark ${cls}" viewBox="0 0 32 32" aria-hidden="true" ${extra}><g fill="currentColor">${[0, 90, 180, 270]
    .map((a) => `<g class="mark__s"><path d="${SHARD}"${a ? ` transform="rotate(${a} 16 16)"` : ''}/></g>`)
    .join('')}</g></svg>`;

// Wortmarke „Plotra.“ (19.12.2026) als feste Kontur, Kopie von packages/marke/wortmarke.svg (das CMS checkt nur
// apps/website aus). Nie als Schrift setzen. Höhe = Versalhöhe × 822/810; Regeln in packages/marke/DESIGN.md.
const WORT_D = 'M0 810V0H372.7Q508.7 0 583 67.6Q657.3 135.3 657.3 253Q657.3 369.7 582.7 437.9Q508.1 506 372.7 506H138.9V810H0ZM138.9 386.8H365Q440.2 386.8 479.3 350.9Q518.4 315 518.4 253Q518.4 190 479.3 154.6Q440.2 119.2 365 119.2H138.9V386.8ZM749.3 810V0H885.3V810H749.3ZM1300 822Q1204.7 822 1134 783.5Q1063.3 744.9 1024.3 674.8Q985.3 604.8 985.3 509.6Q985.3 414.5 1023.9 344.5Q1062.6 274.5 1133.7 236.3Q1204.9 198 1300.4 198Q1397.2 198 1467.1 236Q1537.1 274 1575.4 344Q1613.7 414 1613.7 510Q1613.7 605 1575.4 675.5Q1537.1 746 1466.7 784Q1396.3 822 1300 822ZM1300 703.6Q1385 703.6 1431.3 652Q1477.7 600.3 1477.7 509.7Q1477.7 418.2 1431.3 367.3Q1385 316.4 1300 316.4Q1215 316.4 1168.2 367.6Q1121.3 418.7 1121.3 509.5Q1121.3 600.3 1168.2 652Q1215 703.6 1300 703.6ZM1899.8 810Q1844.7 810 1814.2 782Q1783.7 753.9 1783.7 696.9V315.6H1675.7V210H1785.2V30H1918.2V210H2067.3V315.6H1919.7V703.3H2082.4V810H1899.8ZM2229.1 810V347.3H2160.4V210H2301.8V324.7H2343.8Q2368.4 266.1 2420.6 235.1Q2472.9 204.1 2541.2 204.1H2591.1V321.5H2534.8Q2450.1 321.5 2406.7 370.5Q2363.2 419.5 2363.2 501.5V810H2229.1ZM2871.2 821Q2767.5 821 2708.3 770Q2649.1 719.1 2649.1 636.3Q2649.1 548.9 2708.9 501.2Q2768.7 453.5 2880.8 453.5H3071.1V428.3Q3071.1 307.9 2934.6 307.9Q2820.2 307.9 2796.5 391.2H2660.3Q2677.6 297.7 2749.2 247.9Q2820.8 198 2935.7 198Q3064.7 198 3133 257.4Q3201.3 316.9 3201.3 429.7V672.7H3265.9V810H3124.6V715.3H3082.6Q3051.6 765.1 2998.5 793Q2945.3 821 2871.2 821ZM2890.7 715Q2941.6 715 2982.6 695.2Q3023.5 675.4 3047.3 641.7Q3071.1 607.9 3071.1 566.9V547.9H2888.3Q2778.2 547.9 2778.2 629.9Q2778.2 669.6 2808.2 692.3Q2838.3 715 2890.7 715Z';
const PUNKT_D = 'M3331.9 810h137v-137h-137z'; // eckiger Punkt eigener Pfad: fällt im Vorspann zuletzt ein (19.12.2026)
export const wort = (cls = '') =>
  `<svg class="wort ${cls}" viewBox="0 0 3469 822" aria-hidden="true"><path fill="currentColor" d="${WORT_D}"/><path class="wort__punkt" fill="currentColor" d="${PUNKT_D}"/></svg>`;

export const logo = (href, cls = '') =>
  `<a class="logo ${cls}" href="${href}" aria-label="Plotra">${mark()}<span class="logo__word">${wort()}</span></a>`;

export const arrow = '<svg class="ico" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 8h9.5M8.5 4l4 4-4 4" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';
export const plus = '<svg class="ico" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3v10M3 8h10" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>';
export const check = '<svg class="ico" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 8.5l3.2 3L13 4.5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';
export const spin = '<svg class="ico ico--spin" viewBox="0 0 16 16" aria-hidden="true"><path d="M13 8a5 5 0 1 1-1.6-3.7M13 2.5v2.4h-2.4" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';

// Korn: einmal gerechnetes Rauschbild (assets/img/korn.svg, gleicher feTurbulence-Filter) als Kachel statt eines
// Live-Filters je Fläche. Sieht gleich aus, wird aber nicht bei jedem Bild der darunterliegenden Animation neu gerechnet.
export const grain = () => '<i class="grain" aria-hidden="true"></i>';

// ---------- Isometrie ----------
const iso = (x, y, z) => [(x - y) * 0.866, (x + y) * 0.5 - z];
const pt = (x, y, z) => iso(x, y, z).map((n) => n.toFixed(1)).join(',');

export function isoBox([x, y, w, d, h], cls = '') {
  const T = [pt(x, y, h), pt(x + w, y, h), pt(x + w, y + d, h), pt(x, y + d, h)].join(' ');
  const L = [pt(x, y + d, h), pt(x + w, y + d, h), pt(x + w, y + d, 0), pt(x, y + d, 0)].join(' ');
  const R = [pt(x + w, y, h), pt(x + w, y + d, h), pt(x + w, y + d, 0), pt(x + w, y, 0)].join(' ');
  let floors = '';
  for (let z = 3.2; z < h - 0.5; z += 3.2) {
    floors += `<path class="ib-f" d="M${pt(x, y + d, z)}L${pt(x + w, y + d, z)}L${pt(x + w, y, z)}"/>`;
  }
  return `<g class="ib ${cls}"><polygon class="ib-l" points="${L}"/><polygon class="ib-r" points="${R}"/><polygon class="ib-t" points="${T}"/>${floors}</g>`;
}

export const VARIANTS = [
  [[4, 4, 44, 12, 16], [4, 30, 28, 12, 16], [40, 28, 16, 14, 16]],
  [[4, 4, 52, 12, 16], [4, 22, 12, 20, 16], [16, 30, 26, 12, 16]],
  [[4, 4, 52, 11, 16], [4, 15, 11, 27, 16], [45, 15, 11, 27, 16]],
  [[6, 6, 15, 15, 22], [34, 4, 15, 15, 16], [20, 26, 15, 15, 19]],
  [[4, 4, 12, 38, 16], [24, 4, 12, 38, 13], [44, 4, 12, 38, 16]],
  [[4, 4, 52, 11, 19], [4, 15, 11, 27, 13], [45, 15, 11, 27, 16], [15, 31, 30, 11, 10]],
  [[4, 4, 30, 12, 13], [4, 16, 12, 26, 13], [40, 22, 16, 20, 22]],
  [[4, 6, 24, 12, 16], [32, 6, 24, 12, 16], [4, 28, 24, 12, 13], [32, 28, 24, 12, 13]],
];

export function isoScene(boxes, { cls = '', plot = [0, 0, 60, 46], pad = 4 } = {}) {
  const [px, py, pw, pd] = plot;
  // Zeichenreihenfolge von hinten nach vorn: ein Körper liegt hinter einem anderen, wenn er in x oder y vollständig davor endet.
  // Der Vergleich über Mittelpunkte reicht nicht: ein langer Riegel hat einen größeren Mittelwert als der Flügel, der vor ihm steht.
  const behind = (a, b) => a[0] + a[2] <= b[0] || a[1] + a[3] <= b[1];
  const rest = [...boxes].sort((a, b) => a[0] + a[1] - (b[0] + b[1]));
  const sorted = [];
  while (rest.length) {
    let i = rest.findIndex((c) => rest.every((o) => o === c || !(behind(o, c) && !behind(c, o))));
    if (i < 0) i = 0;
    sorted.push(rest.splice(i, 1)[0]);
  }
  const corners = [iso(px, py, 0), iso(px + pw, py, 0), iso(px + pw, py + pd, 0), iso(px, py + pd, 0)];
  const maxH = Math.max(...boxes.map((b) => b[4]));
  const xs = corners.map((c) => c[0]);
  const ys = corners.map((c) => c[1]);
  const minX = Math.min(...xs) - pad, maxX = Math.max(...xs) + pad;
  const minY = Math.min(...ys) - maxH - pad, maxY = Math.max(...ys) + pad;
  const plotPts = [pt(px, py, 0), pt(px + pw, py, 0), pt(px + pw, py + pd, 0), pt(px, py + pd, 0)].join(' ');
  return `<svg class="iso ${cls}" viewBox="${minX.toFixed(1)} ${minY.toFixed(1)} ${(maxX - minX).toFixed(1)} ${(maxY - minY).toFixed(1)}" aria-hidden="true"><polygon class="iso-plot" points="${plotPts}"/>${sorted.map((b) => isoBox(b)).join('')}</svg>`;
}

// Draufsicht einer Variante (für Chat-Ergebnis, Lageplan)
export function topPlan(boxes, cls = '') {
  return `<svg class="topplan ${cls}" viewBox="-6 -6 72 58" aria-hidden="true"><rect class="tp-plot" x="0" y="0" width="60" height="46"/>${boxes
    .map(([x, y, w, d]) => `<rect class="tp-b" x="${x}" y="${y}" width="${w}" height="${d}"/>`)
    .join('')}<path class="tp-n" d="M62 -1l2 -4 2 4z"/></svg>`;
}

// Grundriss eines Geschosses: vier Wohnungen an einem Spänner
export function floorPlan(cls = '') {
  // [x,y,w,h,typ]
  const rooms = [
    [0, 0, 44, 30, 'living'], [44, 0, 30, 30, 'sleep'], [0, 30, 26, 22, 'kitchen'], [26, 30, 18, 22, 'bath'], [44, 30, 30, 22, 'hall'],
    [80, 0, 40, 30, 'living'], [120, 0, 30, 30, 'sleep'], [80, 30, 22, 22, 'bath'], [102, 30, 48, 22, 'hall'],
    [174, 0, 30, 30, 'sleep'], [204, 0, 40, 30, 'living'], [174, 30, 48, 22, 'hall'], [222, 30, 22, 22, 'bath'],
    [250, 0, 30, 30, 'sleep'], [280, 0, 44, 30, 'living'], [250, 30, 30, 22, 'hall'], [280, 30, 18, 22, 'bath'], [298, 30, 26, 22, 'kitchen'],
  ];
  const furn = [
    'M6 6h18v10H6z M30 8h8v14h-8z', 'M50 6h18v14H50z', 'M4 34h18v5H4z', 'M30 34h10v6H30z',
    'M86 6h18v10H86z M110 8h6v14h-6z', 'M126 6h18v14h-18z', 'M84 34h10v6H84z',
    'M180 6h18v14h-18z', 'M210 6h18v10h-18z M232 8h6v14h-6z', 'M228 34h10v6h-10z',
    'M256 6h18v14h-18z', 'M286 6h18v10h-18z M310 8h8v14h-8z', 'M284 34h10v6h-10z', 'M302 34h18v5h-18z',
  ];
  return `<svg class="fplan ${cls}" viewBox="-4 -4 332 64" aria-hidden="true">
    ${rooms.map(([x, y, w, h, t], i) => `<rect class="fp-r fp-${t}" style="--i:${i}" x="${x}" y="${y}" width="${w}" height="${h}"/>`).join('')}
    <rect class="fp-core" x="150" y="0" width="24" height="52"/>
    <path class="fp-stair" d="M154 6h16M154 11h16M154 16h16M154 21h16M154 26h16M162 6v24"/>
    <path class="fp-furn" d="${furn.join(' ')}"/>
    <path class="fp-wall" d="M0 0h324v52H0z M74 0v52 M80 0v52 M150 0v52 M174 0v52 M244 0v52 M250 0v52"/>
  </svg>`;
}
