// Kleine Bausteine: Zeichen, Icons, isometrische Baukörper, Pläne.

export const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// *zweiter Teil* -> Zweittext-Farbe (Brand: Titel zweiteilig)
export const em = (s) => esc(s).replace(/\*(.+?)\*/g, '<span class="mute">$1</span>');

const SHARD = 'M17.2 14.8V1L20.4 11.6L31 14.8Z';
export const mark = (cls = '', extra = '') =>
  `<svg class="mark ${cls}" viewBox="0 0 32 32" aria-hidden="true" ${extra}><g fill="currentColor">${[0, 90, 180, 270]
    .map((a) => `<g class="mark__s"><path d="${SHARD}"${a ? ` transform="rotate(${a} 16 16)"` : ''}/></g>`)
    .join('')}</g></svg>`;

export const logo = (href, cls = '') =>
  `<a class="logo ${cls}" href="${href}" aria-label="PLOTRA">${mark()}<span class="logo__word">PLOTRA</span></a>`;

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
