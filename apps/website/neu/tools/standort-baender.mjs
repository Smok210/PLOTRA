// Zerlegt die Standortkarten Erreichbarkeit und Wege in Wachstumsbänder für den Ablauf (assets/js/proc.js, Szene 2).
// Erreichbarkeit: die echten Isochronen wachsen vom Grundstück aus, erst 5, dann 10, dann 15 Minuten, jeweils nur innerhalb ihrer Grenze.
// Wege: jede Linie wächst entlang ihres Verlaufs vom Grundstück bis zum Ziel (Abstand entlang der Linie, nicht Luftlinie).
// Aufruf aus apps/website: node neu/tools/standort-baender.mjs  →  neu/assets/scene/std/{reach,wege}-NN[-2x].webp
import sharp from 'sharp';
import { mkdirSync } from 'node:fs';

const DIR = new URL('../assets/scene/', import.meta.url).pathname, OUT = DIR + 'std/';
const PLOT = [774, 504]; // Grundstück im 1x-Bild (1680 × 977)
export const BANDS = { reach: 24, wege: 16 };
mkdirSync(OUT, { recursive: true });

const load = async (n) => { const { data, info } = await sharp(DIR + n).removeAlpha().raw().toBuffer({ resolveWithObject: true }); return { d: data, w: info.width, h: info.height }; };
const diffMax = (a, b, i) => Math.max(Math.abs(a.d[i] - b.d[i]), Math.abs(a.d[i + 1] - b.d[i + 1]), Math.abs(a.d[i + 2] - b.d[i + 2]));
const NB = [-1, 0, 1].flatMap((dy) => [-1, 0, 1].map((dx) => [dx, dy])).filter(([x, y]) => x || y);

// Breitensuche (8 Nachbarn) über erlaubte Pixel; seeds = Liste von Indizes mit Startwert
function bfs(w, h, ok, seeds) {
  const D = new Float32Array(w * h).fill(-1), q = new Int32Array(w * h); let a = 0, b = 0;
  for (const [i, v] of seeds) { if (D[i] < 0) { D[i] = v; q[b++] = i; } }
  while (a < b) {
    const i = q[a++], x = i % w, y = (i / w) | 0;
    for (const [dx, dy] of NB) { const X = x + dx, Y = y + dy; if (X < 0 || Y < 0 || X >= w || Y >= h) continue; const j = Y * w + X; if (D[j] >= 0 || !ok(j)) continue; D[j] = D[i] + (dx && dy ? 1.414 : 1); q[b++] = j; }
  }
  return D;
}
// jedem Pixel den Wert des nächsten Pixels mit Wert geben (für 2x und abgetrennte Beschriftungen)
function spread(w, h, V) {
  const out = Float32Array.from(V), q = new Int32Array(w * h); let a = 0, b = 0;
  for (let i = 0; i < w * h; i++) if (V[i] >= 0) q[b++] = i;
  while (a < b) { const i = q[a++], x = i % w, y = (i / w) | 0; for (const [dx, dy] of NB) { const X = x + dx, Y = y + dy; if (X < 0 || Y < 0 || X >= w || Y >= h) continue; const j = Y * w + X; if (out[j] >= 0) continue; out[j] = out[i]; q[b++] = j; } }
  return out;
}
const near = (w, i, r) => { const x = i % w, y = (i / w) | 0; return Math.hypot(x - PLOT[0], y - PLOT[1]) <= r; };

async function write(name, K, T1, w1, inMask1, img1, img2) {
  for (const [img, sfx, s] of [[img1, '', 1], [img2, '-2x', 2]]) {
    const { w, h } = img;
    for (let k = 0; k < K; k++) {
      const px = Buffer.alloc(w * h * 4);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const j = ((y / s) | 0) * w1 + ((x / s) | 0), i = y * w + x;
        if (!inMask1(j, img, i)) continue;
        if (Math.min(K - 1, Math.floor(T1[j] * K)) !== k) continue;
        px[i * 4] = img.d[i * 3]; px[i * 4 + 1] = img.d[i * 3 + 1]; px[i * 4 + 2] = img.d[i * 3 + 2]; px[i * 4 + 3] = 255;
      }
      await sharp(px, { raw: { width: w, height: h, channels: 4 } }).webp({ quality: 86, alphaQuality: 100, effort: 5 }).toFile(`${OUT}${name}-${String(k).padStart(2, '0')}${sfx}.webp`);
    }
  }
}

const base = await load('site-base.webp'), base2 = await load('site-base-2x.webp');
const { w, h } = base, N = w * h;

// ---------- Erreichbarkeit ----------
{
  const r1 = await load('site-reach.webp'), r2 = await load('site-reach-2x.webp');
  const lum = (D, i) => 0.3 * D[i] + 0.59 * D[i + 1] + 0.11 * D[i + 2];
  // dunkle Linien: Grenzen der Isochronen, Ränder der Schilder, Punkte
  const line = new Uint8Array(N); for (let i = 0; i < N; i++) line[i] = diffMax(base, r1, i * 3) > 22 && lum(r1.d, i * 3) < 135 ? 1 : 0;
  // Fläche der 15 Minuten: getönte oder überzeichnete Pixel, geschlossen (14 px überbrücken die Lücken, wo Beschriftungen
  // auf der Grenze sitzen), Löcher gefüllt, nur das Stück am Grundstück
  const tint = (D, i) => Math.min(D[i + 1], D[i + 2]) - D[i];
  const box = (src, r, val) => { // val 1: Dilatation, val 0: Erosion (Quadrat, getrennt in x und y)
    const t = new Uint8Array(N), o = new Uint8Array(N);
    for (let y = 0; y < h; y++) { let c = 0; for (let x = -r; x < w + r; x++) { if (x + r < w && x + r >= 0 && src[y * w + x + r] === val) c++; if (x - r - 1 >= 0 && src[y * w + x - r - 1] === val) c--; if (x >= 0 && x < w) t[y * w + x] = c > 0 ? val : 1 - val; } }
    for (let x = 0; x < w; x++) { let c = 0; for (let y = -r; y < h + r; y++) { if (y + r < h && y + r >= 0 && t[(y + r) * w + x] === val) c++; if (y - r - 1 >= 0 && t[(y - r - 1) * w + x] === val) c--; if (y >= 0 && y < h) o[y * w + x] = c > 0 ? val : 1 - val; } }
    return o;
  };
  const raw = new Uint8Array(N); for (let i = 0; i < N; i++) raw[i] = diffMax(base, r1, i * 3) > 22 || tint(r1.d, i * 3) - tint(base.d, i * 3) > 2 ? 1 : 0;
  const closed = box(box(raw, 14, 1), 14, 0);
  const seeds = []; for (let x = 0; x < w; x++) seeds.push([x, 0], [(h - 1) * w + x, 0]); for (let y = 0; y < h; y++) seeds.push([y * w, 0], [y * w + w - 1, 0]);
  const outside = bfs(w, h, (j) => !closed[j], seeds.filter(([i]) => !closed[i]));
  const pi = PLOT[1] * w + PLOT[0], inner = bfs(w, h, (j) => outside[j] < 0, [[pi, 0]]);
  const M = new Uint8Array(N); for (let i = 0; i < N; i++) M[i] = inner[i] >= 0 ? 1 : 0;
  // Stufe je Pixel aus der Tönung der Fläche (Teal: Rot sinkt gegenüber Grün/Blau); Schilder, Linien und Punkte (keine Tönung)
  // bekommen die Stufe der nächsten getönten Fläche, danach ein Mehrheitsfilter 9 × 9 gegen Kantenrauschen
  // Schilder: kleine, von farbigen oder dunklen Rändern eingeschlossene Flächen; sie bekommen die Stufe ihrer Umgebung
  const sat = (D, i) => Math.max(D[i], D[i + 1], D[i + 2]) - Math.min(D[i], D[i + 1], D[i + 2]);
  const rim = new Uint8Array(N); for (let i = 0; i < N; i++) rim[i] = diffMax(base, r1, i * 3) > 22 && (lum(r1.d, i * 3) < 150 || sat(r1.d, i * 3) > 60) ? 1 : 0;
  const small = new Uint8Array(N);
  { const lb = new Uint8Array(N), q = new Int32Array(N);
    for (let s0 = 0; s0 < N; s0++) { if (!M[s0] || rim[s0] || lb[s0]) continue; let a = 0, b = 0; q[b++] = s0; lb[s0] = 1;
      while (a < b) { const i = q[a++], x = i % w, y = (i / w) | 0;
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const X = x + dx, Y = y + dy; if (X < 0 || Y < 0 || X >= w || Y >= h) continue; const j = Y * w + X; if (!M[j] || rim[j] || lb[j]) continue; lb[j] = 1; q[b++] = j; } }
      if (b < 3000) for (let k = 0; k < b; k++) small[q[k]] = 1; } }
  // Säume an Linien und Schilderrändern (Kantenglättung) zählen nicht, ebenso Weiß der Schilder und bunte Punkte
  const near2 = box(Uint8Array.from(rim, (v, i) => v | line[i]), 3, 1);
  const V = new Float32Array(N).fill(-1);
  for (let i = 0; i < N; i++) { if (!M[i] || near2[i] || small[i]) continue; const r = r1.d, k = i * 3; if (Math.min(r[k], r[k + 1], r[k + 2]) >= 246 || sat(r, k) > 45) continue;
    const dt = tint(r, k) - tint(base.d, k); V[i] = dt > 27 ? 0 : dt > 12 ? 1 : dt > 3 ? 2 : -1; }
  const S = spread(w, h, V), cls = new Int8Array(N).fill(-1);
  { const R = 4, I = [0, 1, 2].map(() => new Int32Array((w + 1) * (h + 1)));
    for (let c = 0; c < 3; c++) for (let y = 0; y < h; y++) { let s = 0; for (let x = 0; x < w; x++) { s += S[y * w + x] === c ? 1 : 0; I[c][(y + 1) * (w + 1) + x + 1] = I[c][y * (w + 1) + x + 1] + s; } }
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * w + x; if (!M[i]) continue;
      const x0 = Math.max(0, x - R), x1 = Math.min(w, x + R + 1), y0 = Math.max(0, y - R), y1 = Math.min(h, y + R + 1);
      let best = 2, bn = -1; for (let c = 0; c < 3; c++) { const n = I[c][y1 * (w + 1) + x1] - I[c][y0 * (w + 1) + x1] - I[c][y1 * (w + 1) + x0] + I[c][y0 * (w + 1) + x0]; if (n > bn) { bn = n; best = c; } }
      cls[i] = best; } }
  // Schilder als Ganzes: kleine zusammenhängende Stücke ohne eigene Tönung (Umriss kleiner als 70 px) bekommen die Stufe der meisten getönten Nachbarn
  { const lb = new Uint8Array(N), q = new Int32Array(N);
    for (let s0 = 0; s0 < N; s0++) { if (!M[s0] || V[s0] >= 0 || lb[s0]) continue; let a = 0, b = 0, x0 = 1e9, x1 = -1, y0 = 1e9, y1 = -1; const vote = [0, 0, 0]; q[b++] = s0; lb[s0] = 1;
      while (a < b) { const i = q[a++], x = i % w, y = (i / w) | 0; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
        for (const [dx, dy] of NB) { const X = x + dx, Y = y + dy; if (X < 0 || Y < 0 || X >= w || Y >= h) continue; const j = Y * w + X; if (!M[j]) continue; if (V[j] >= 0) { vote[V[j]]++; continue; } if (lb[j]) continue; lb[j] = 1; q[b++] = j; } }
      const best = vote.indexOf(Math.max(...vote)); if (x1 - x0 < 70 && y1 - y0 < 70 && vote[best] > 0) for (let k = 0; k < b; k++) cls[q[k]] = best; } }
  const T = new Float32Array(N).fill(-1);
  let prev = []; for (let i = 0; i < N; i++) if (M[i] && near(w, i, 14)) prev.push([i, 0]);
  for (let st = 0; st < 3; st++) {
    const D = bfs(w, h, (j) => M[j] && cls[j] <= st, prev);
    let mx = 1; for (let i = 0; i < N; i++) if (cls[i] === st && D[i] > mx) mx = D[i];
    for (let i = 0; i < N; i++) if (M[i] && cls[i] === st) T[i] = (st + (D[i] >= 0 ? D[i] / mx : 0.98)) / 3;
    prev = []; for (let i = 0; i < N; i++) if (M[i] && cls[i] <= st) prev.push([i, 0]);
  }
  const cnt = [0, 0, 0]; for (let i = 0; i < N; i++) if (cls[i] >= 0) cnt[cls[i]]++;
  console.log('reach: Fläche', M.reduce((a, b) => a + b, 0), 'Klassen', cnt);
  await write('reach', BANDS.reach, T, w, (j) => M[j] === 1, r1, r2);
}

// ---------- Wege ----------
{
  const g1 = await load('site-wege.webp'), g2 = await load('site-wege-2x.webp');
  const C = new Uint8Array(N); for (let i = 0; i < N; i++) C[i] = diffMax(base, g1, i * 3) > 14 ? 1 : 0;
  // Inneres der Schilder und Buchstaben mitnehmen: kleine, rundum eingeschlossene Lücken gehören zur Linie
  { const lb = new Int32Array(N).fill(-1), q = new Int32Array(N);
    for (let s0 = 0; s0 < N; s0++) { if (C[s0] || lb[s0] >= 0) continue; let a = 0, b = 0, edge = false; q[b++] = s0; lb[s0] = 1;
      while (a < b) { const i = q[a++], x = i % w, y = (i / w) | 0; if (!x || !y || x === w - 1 || y === h - 1) edge = true;
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const X = x + dx, Y = y + dy; if (X < 0 || Y < 0 || X >= w || Y >= h) continue; const j = Y * w + X; if (C[j] || lb[j] >= 0) continue; lb[j] = 1; q[b++] = j; } }
      if (!edge && b < 2500) for (let k = 0; k < b; k++) C[q[k]] = 2; } }
  // Lücken gestrichelter Linien überbrücken: 3 px aufweiten, nur für die Wegsuche
  const Dl = new Uint8Array(N); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (C[y * w + x]) for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) { const X = x + dx, Y = y + dy; if (X >= 0 && Y >= 0 && X < w && Y < h) Dl[Y * w + X] = 1; }
  const seeds = []; for (let i = 0; i < N; i++) if (Dl[i] && near(w, i, 16)) seeds.push([i, 0]);
  const D = bfs(w, h, (j) => Dl[j], seeds);
  let mx = 1; for (let i = 0; i < N; i++) if (C[i] === 1 && D[i] > mx) mx = D[i];
  const V = new Float32Array(N).fill(-1); for (let i = 0; i < N; i++) if (C[i] === 1 && D[i] >= 0) V[i] = Math.pow(D[i] / mx, 0.8);
  const T = spread(w, h, V);
  let un = 0; for (let i = 0; i < N; i++) if (C[i] && D[i] < 0) un++;
  console.log('wege: Linienpixel', C.reduce((a, b) => a + b, 0), 'ohne Verbindung', un, 'längster Weg px', Math.round(mx));
  // 2x: Pixel nach eigener Abweichung (schärfere Kanten), Wert vom 1x-Bild
  await write('wege', BANDS.wege, T, w, (j, img, i) => (img === g1 ? C[j] > 0 : C[j] === 2 || diffMax(base2, g2, i * 3) > 14), g1, g2);
}
