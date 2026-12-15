// Freiraumplan eines Ensembles (Dok. 121 §12.25, Jury 15.12.2026): Freiräume unabhängig von der Bewertung gemessen und gezeichnet.
//   Mitte (größter Raum ≥ 6 m von Häusern, 3 m vom Rand, um 6 m zurückgewachsen), Randräume (weitere Räume ≥ 150 m²),
//   Vorzone (Streifen ≤ 10 m an der Straße), Abstandsgrün/Wege (Rest).
// Je Raum: Fläche, größter Kreis (Ø), Fassung (Anteil des Raumrands an Hauswänden), Besonnung am 21. März (50° N, 8–16 Uhr,
// halbstündlich): Anteil der Fläche mit mindestens 2 Stunden Sonne – das Kriterium der BRE-Richtlinie für Freiflächen (≥ 50 %).
type P = { x: number; y: number };
export type PlanHouse = { bars: P[][]; floors: number };
export type PlanSpace = { kind: 'mitte' | 'rand' | 'vorzone' | 'rest'; area: number; dia: number; sun2h: number; framed: number; centre: P };
export type Plan = { idea: { kind: string; title: string; text: string[] }; spaces: PlanSpace[]; svg: string; free: number; zoneArea: number; access: { streets: number; reached: number; gates: number }; uses: { gardens: number; play: number; trees: number; units: number; bins: number; binsIn: number; bikes: number; fire: number; fireOk: number; hofWege: number; terrace: number; swale: number; swaleNeed: number } };

const pip = (p: P, q: P[]) => {
  let c = false;
  for (let i = 0, j = q.length - 1; i < q.length; j = i++)
    if (q[i].y > p.y !== q[j].y > p.y && p.x < ((q[j].x - q[i].x) * (p.y - q[i].y)) / (q[j].y - q[i].y) + q[i].x) c = !c;
  return c;
};
const segD = (p: P, a: P, b: P) => {
  const dx = b.x - a.x, dy = b.y - a.y, L = dx * dx + dy * dy;
  const t = L > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / L)) : 0;
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
};
/** Abstand entlang des Strahls o + t·d bis in das Vieleck (erste Kante), Infinity ohne Treffer */
const rayIn = (o: P, d: P, q: P[]) => {
  let best = Infinity;
  for (let k = 0; k < q.length; k++) {
    const a = q[k], b = q[(k + 1) % q.length];
    const ex = b.x - a.x, ey = b.y - a.y;
    const den = d.x * ey - d.y * ex;
    if (Math.abs(den) < 1e-9) continue;
    const wx = a.x - o.x, wy = a.y - o.y;
    const t = (wx * ey - wy * ex) / den, u = (wx * d.y - wy * d.x) / den;
    if (t > 0 && u >= 0 && u <= 1 && t < best) best = t;
  }
  return best;
};

export function freiraumPlan(
  zone: P[],
  streets: { a: P; b: P }[],
  houses: PlanHouse[],
  context: { polygon: P[]; height: number }[],
  opts: { cell?: number; north?: P; fh?: { first: number; floor: number }; title?: string } = {},
): Plan {
  const cell = opts.cell ?? 1;
  const fh = opts.fh ?? { first: 3.5, floor: 3 };
  const north = opts.north ?? { x: 0, y: 1 };
  const xs = zone.map((p) => p.x), ys = zone.map((p) => p.y);
  const x0 = Math.min(...xs), y0 = Math.min(...ys);
  const nx = Math.ceil((Math.max(...xs) - x0) / cell), ny = Math.ceil((Math.max(...ys) - y0) / cell);
  const N = nx * ny;
  const at = (k: number): P => ({ x: x0 + ((k % nx) + 0.5) * cell, y: y0 + (((k / nx) | 0) + 0.5) * cell });
  const parts = houses.flatMap((h) => h.bars.map((q) => ({ q, H: fh.first + (h.floors - 1) * fh.floor })));
  const obst = [...parts, ...context.map((c) => ({ q: c.polygon, H: c.height }))];
  // 0 außen, 1 frei, 2 Haus
  const g = new Uint8Array(N);
  for (let k = 0; k < N; k++) {
    const p = at(k);
    if (!pip(p, zone)) continue;
    g[k] = parts.some((o) => pip(p, o.q)) ? 2 : 1;
  }
  // Abstand zu Häusern (Chamfer 3-4 auf dem Raster) und zum Zonenrand (genau)
  const dB = new Float32Array(N).fill(1e9);
  for (let k = 0; k < N; k++) if (g[k] === 2) dB[k] = 0;
  const a1 = cell, a2 = cell * Math.SQRT2;
  for (let j = 0; j < ny; j++)
    for (let i = 0; i < nx; i++) {
      const k = j * nx + i;
      if (i > 0) dB[k] = Math.min(dB[k], dB[k - 1] + a1);
      if (j > 0) dB[k] = Math.min(dB[k], dB[k - nx] + a1);
      if (i > 0 && j > 0) dB[k] = Math.min(dB[k], dB[k - nx - 1] + a2);
      if (i < nx - 1 && j > 0) dB[k] = Math.min(dB[k], dB[k - nx + 1] + a2);
    }
  for (let j = ny - 1; j >= 0; j--)
    for (let i = nx - 1; i >= 0; i--) {
      const k = j * nx + i;
      if (i < nx - 1) dB[k] = Math.min(dB[k], dB[k + 1] + a1);
      if (j < ny - 1) dB[k] = Math.min(dB[k], dB[k + nx] + a1);
      if (i < nx - 1 && j < ny - 1) dB[k] = Math.min(dB[k], dB[k + nx + 1] + a2);
      if (i > 0 && j < ny - 1) dB[k] = Math.min(dB[k], dB[k + nx - 1] + a2);
    }
  const dE = new Float32Array(N), nearStreet = new Uint8Array(N);
  for (let k = 0; k < N; k++) {
    if (g[k] !== 1) continue;
    const p = at(k);
    let best = Infinity;
    for (let i = 0; i < zone.length; i++) best = Math.min(best, segD(p, zone[i], zone[(i + 1) % zone.length]));
    dE[k] = best;
    const ds = Math.min(...streets.map((s) => segD(p, s.a, s.b)), Infinity);
    // Vorzone: an der Straße und näher an ihr als an jedem Haus dahinter
    nearStreet[k] = ds <= 10 && ds <= best + 0.01 && ds < dB[k] + 0.01 ? 1 : 0;
  }
  // Räume: Kerne (≥ 6 m von Häusern, ≥ 3 m vom Rand, keine Vorzone), Komponenten, um 6 m zurückgewachsen
  const label = new Int32Array(N).fill(-1);
  const comps: number[] = [];
  for (let k0 = 0; k0 < N; k0++) {
    const core = (k: number) => g[k] === 1 && !nearStreet[k] && dB[k] >= 6 && dE[k] >= 3;
    if (!core(k0) || label[k0] >= 0) continue;
    const id = comps.length;
    let n = 0;
    const st = [k0];
    label[k0] = id;
    while (st.length) {
      const k = st.pop()!;
      n++;
      const i = k % nx;
      for (const m of [i > 0 ? k - 1 : -1, i < nx - 1 ? k + 1 : -1, k - nx, k + nx]) if (m >= 0 && m < N && label[m] < 0 && core(m)) { label[m] = id; st.push(m); }
    }
    comps.push(n);
  }
  // zurückwachsen: Wellenfront über freie Zellen (ohne Vorzone) bis 6 m
  const grow = new Float32Array(N).fill(Infinity);
  let front: number[] = [];
  for (let k = 0; k < N; k++) if (label[k] >= 0) { grow[k] = 0; front.push(k); }
  for (let step = 1; step <= Math.round(6 / cell) && front.length; step++) {
    const next: number[] = [];
    for (const k of front) {
      const i = k % nx;
      for (const m of [i > 0 ? k - 1 : -1, i < nx - 1 ? k + 1 : -1, k - nx, k + nx])
        if (m >= 0 && m < N && g[m] === 1 && !nearStreet[m] && label[m] < 0) { label[m] = label[k]; grow[m] = step; next.push(m); }
    }
    front = next;
  }
  const sizes = new Map<number, number>();
  for (let k = 0; k < N; k++) if (label[k] >= 0) sizes.set(label[k], (sizes.get(label[k]) ?? 0) + 1);
  const order = [...sizes.entries()].sort((a, b) => b[1] - a[1]).map(([id]) => id);
  const kindOf = new Map<number, PlanSpace['kind']>();
  order.forEach((id, r) => kindOf.set(id, r === 0 ? 'mitte' : sizes.get(id)! * cell * cell >= 150 ? 'rand' : 'rest'));
  // Besonnung 21. März, 50° N: Deklination 0, Stundenwinkel 15° je Stunde
  const lat = (50 * Math.PI) / 180;
  const east = { x: north.y, y: -north.x };
  const suns: { d: P; tan: number }[] = [];
  for (let t = 8; t <= 16.001; t += 0.5) {
    const h = ((t - 12) * 15 * Math.PI) / 180;
    const alt = Math.asin(Math.cos(lat) * Math.cos(h));
    if (alt <= 0.02) continue;
    // Azimut von Süden, positiv nach Westen
    const az = Math.atan2(Math.sin(h), Math.cos(h) * Math.sin(lat));
    const south = { x: -north.x, y: -north.y };
    const d = { x: south.x * Math.cos(az) - east.x * Math.sin(az), y: south.y * Math.cos(az) - east.y * Math.sin(az) };
    suns.push({ d, tan: Math.tan(alt) });
  }
  const sunH = new Float32Array(N);
  for (let k = 0; k < N; k++) {
    if (g[k] !== 1) continue;
    const p = at(k);
    let n = 0;
    for (const s of suns) {
      let lit = true;
      for (const o of obst) {
        const t = rayIn(p, s.d, o.q);
        if (t < Infinity && o.H > t * s.tan) { lit = false; break; }
      }
      if (lit) n++;
    }
    sunH[k] = n * 0.5;
  }
  // Kennwerte je Raum
  type Acc = { kind: PlanSpace['kind']; n: number; sun: number; peak: number; edge: number; framedEdge: number; sx: number; sy: number };
  const acc = new Map<string, Acc>();
  const keyOf = (k: number) => (g[k] !== 1 ? null : nearStreet[k] ? 'vorzone' : label[k] >= 0 ? (kindOf.get(label[k]) === 'rest' ? 'rest' : `r${label[k]}`) : 'rest');
  for (let k = 0; k < N; k++) {
    const key = keyOf(k);
    if (!key) continue;
    const kind = key === 'vorzone' ? 'vorzone' : key === 'rest' ? 'rest' : kindOf.get(label[k])!;
    const a = acc.get(key) ?? { kind, n: 0, sun: 0, peak: 0, edge: 0, framedEdge: 0, sx: 0, sy: 0 };
    a.n++;
    if (sunH[k] >= 2) a.sun++;
    a.peak = Math.max(a.peak, Math.min(dB[k], dE[k] + (nearStreet[k] ? 10 : 0)));
    const p = at(k);
    a.sx += p.x;
    a.sy += p.y;
    const i = k % nx;
    for (const m of [i > 0 ? k - 1 : -1, i < nx - 1 ? k + 1 : -1, k - nx, k + nx]) {
      if (m < 0 || m >= N || keyOf(m) === key) continue;
      a.edge++;
      if (g[m] === 2) a.framedEdge++;
    }
    acc.set(key, a);
  }
  const spaceKey = new Map<PlanSpace, string>();
  const spaces: PlanSpace[] = [...acc.entries()].map(([key, a]) => { const sp: PlanSpace = {
    kind: a.kind,
    area: a.n * cell * cell,
    dia: 2 * a.peak,
    sun2h: a.n ? a.sun / a.n : 0,
    framed: a.edge ? a.framedEdge / a.edge : 0,
    centre: { x: a.sx / a.n, y: a.sy / a.n },
  }; spaceKey.set(sp, key); return sp; });
  spaces.sort((a, b) => ['mitte', 'rand', 'vorzone', 'rest'].indexOf(a.kind) - ['mitte', 'rand', 'vorzone', 'rest'].indexOf(b.kind) || b.area - a.area);
  const zoneArea = Math.abs(zone.reduce((s, p, i) => s + p.x * zone[(i + 1) % zone.length].y - zone[(i + 1) % zone.length].x * p.y, 0) / 2);
  const free = spaces.reduce((s, x) => s + x.area, 0);

  // Durchwegung (Jury 15.12.2026: „Adresse, Durchwegung“): öffentliche Wege von jeder Straße in die Mitte – begehbar sind freie
  // Zellen mit ≥ 2,5 m zu Häusern (Durchgang ≥ 5 m); je Straße der kürzeste Weg aus der Mitte zu ihrer Vorzone
  const mitteId = [...kindOf.entries()].find(([, k]) => k === 'mitte')?.[0];
  const walk = (k: number) => g[k] === 1 && dB[k] >= 2.5;
  const par = new Int32Array(N).fill(-2);
  const paths: P[][] = [];
  let reached = 0;
  const unreached: { a: P; b: P }[] = [];
  const gates: P[][] = [];
  const streetPts: P[] = []; // Zugangspunkt je erreichter Straße
  const streetOf: { a: P; b: P }[] = [];
  const longStreets = streets.filter((st) => Math.hypot(st.b.x - st.a.x, st.b.y - st.a.y) >= 4);
  if (mitteId !== undefined) {
    const q: number[] = [];
    for (let k = 0; k < N; k++) if (label[k] === mitteId && walk(k)) { par[k] = -1; q.push(k); }
    for (let h = 0; h < q.length; h++) {
      const k = q[h], i = k % nx;
      for (const m of [i > 0 ? k - 1 : -1, i < nx - 1 ? k + 1 : -1, k - nx, k + nx]) if (m >= 0 && m < N && par[m] === -2 && walk(m)) { par[m] = k; q.push(m); }
    }
    const order = new Int32Array(N).fill(-1);
    q.forEach((k, idx) => (order[k] = idx));
    for (const st of longStreets) {
      let best = -1;
      for (let k = 0; k < N; k++) if (order[k] >= 0 && segD(at(k), st.a, st.b) <= 4 && (best < 0 || order[k] < order[best])) best = k;
      if (best < 0) { unreached.push(st); continue; }
      reached++;
      streetPts.push(at(best)); streetOf.push(st);
      const path: P[] = [];
      for (let k = best; k >= 0; k = par[k]) path.push(at(k));
      if (path.length > 1) paths.push(path);
    }
  }
  // geschlossener Block: Durchgang im EG – günstigster Weg, der Hauszellen (Kosten 6, also kürzeste Hausquerung) kreuzen darf
  if (mitteId !== undefined && unreached.length) {
    const cost = new Float32Array(N).fill(Infinity);
    const from = new Int32Array(N).fill(-1);
    const heap: [number, number][] = [];
    const push = (c: number, k: number) => {
      heap.push([c, k]);
      for (let i = heap.length - 1; i > 0; ) { const j = (i - 1) >> 1; if (heap[j][0] <= heap[i][0]) break; [heap[i], heap[j]] = [heap[j], heap[i]]; i = j; }
    };
    const pop = () => {
      const top = heap[0], last = heap.pop()!;
      if (heap.length) { heap[0] = last; for (let i = 0; ; ) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (r < heap.length && heap[r][0] < heap[m][0]) m = r; if (m === i) break; [heap[i], heap[m]] = [heap[m], heap[i]]; i = m; } }
      return top;
    };
    for (let k = 0; k < N; k++) if (label[k] === mitteId && walk(k)) { cost[k] = 0; push(0, k); }
    while (heap.length) {
      const [c, k] = pop();
      if (c > cost[k]) continue;
      const i = k % nx;
      for (const m of [i > 0 ? k - 1 : -1, i < nx - 1 ? k + 1 : -1, k - nx, k + nx]) {
        if (m < 0 || m >= N || !g[m]) continue;
        const w = g[m] === 2 ? 6 : walk(m) ? 1 : 3;
        if (c + w < cost[m]) { cost[m] = c + w; from[m] = k; push(c + w, m); }
      }
    }
    for (const st of unreached) {
      let best = -1;
      for (let k = 0; k < N; k++) if (g[k] === 1 && cost[k] < Infinity && segD(at(k), st.a, st.b) <= 4 && (best < 0 || cost[k] < cost[best])) best = k;
      if (best < 0) continue;
      reached++;
      streetPts.push(at(best)); streetOf.push(st);
      const path: P[] = [];
      let gate: P[] = [];
      for (let k = best; k >= 0; k = from[k]) {
        path.push(at(k));
        if (g[k] === 2) gate.push(at(k));
        else if (gate.length) { gates.push(gate); gate = []; }
      }
      if (gate.length) gates.push(gate);
      if (path.length > 1) paths.push(path);
    }
  }
  const access = { streets: longStreets.length, reached, gates: gates.length };

  // ---------------------------------------------------------------------------------------------------------------------------
  // Leitidee je Ort (Jury 15.12.2026: „eigene Freiraumidee statt Stempel“). Aus den Ortsmerkmalen eine Idee, die Lage und Art
  // der Elemente bestimmt: Gartenband (gestreckt), Hain (Mitte schattig), Eckplatz (freie Straßenecke), Quartiersweg (zwei
  // Straßen erreichbar), Anger (große gefasste Mitte)
  type IdeaKind = 'band' | 'hain' | 'eck' | 'weg' | 'anger' | 'gartenhof' | 'kette' | 'allee' | 'obst' | 'rund';
  const reserve = new Uint8Array(N); // keine Gärten, Bäume, Mulden, Spielplatz außer der Idee
  const paved = new Uint8Array(N); // Platzflächen
  const noSwale = new Uint8Array(N); // Südöffnung, Adressplatz: keine Mulden, keine Senke (Jury B, Runde 4)
  const ideaTrees: P[] = [];
  const obstTrees: P[] = [];
  const ideaPaths: { pts: P[]; w: number; main?: boolean }[] = [];
  const ideaLabels: { p: P; t: string }[] = [];
  const beds: P[] = [];
  let playHint: P | null = null;
  let sunTerrace: P | null = null;
  let terraceText = '';
  let southOpen: { c: P; r: number } | null = null;
  let spitzC: P | null = null;
  let ringAt: { c: P; R: number } | null = null;
  const mSp = spaces.find((x) => x.kind === 'mitte');
  // Hauptachse und Streckung der Zone
  let cx = 0, cy = 0, cn = 0;
  for (let k = 0; k < N; k++) if (g[k]) { const p = at(k); cx += p.x; cy += p.y; cn++; }
  cx /= Math.max(1, cn); cy /= Math.max(1, cn);
  let sxx = 0, syy = 0, sxy = 0;
  for (let k = 0; k < N; k++) if (g[k]) { const p = at(k); sxx += (p.x - cx) ** 2; syy += (p.y - cy) ** 2; sxy += (p.x - cx) * (p.y - cy); }
  const tr = sxx + syy, det = sxx * syy - sxy * sxy, l1 = tr / 2 + Math.sqrt(Math.max(0, (tr * tr) / 4 - det)), l2 = Math.max(1e-6, tr - l1);
  const ax = Math.abs(sxy) > 1e-9 ? { x: l1 - syy, y: sxy } : sxx >= syy ? { x: 1, y: 0 } : { x: 0, y: 1 };
  const al = Math.hypot(ax.x, ax.y); const u = { x: ax.x / al, y: ax.y / al };
  const stretch = Math.sqrt(l1 / l2);
  // freie Straßenecke: zwei Straßenkanten mit gemeinsamem Punkt
  let corner: P | null = null, cornerFree = 0;
  for (let i = 0; i < streets.length; i++) for (let j = 0; j < streets.length; j++) {
    if (i === j) continue;
    const a = streets[i], b = streets[j];
    // gemeinsame Ecke: Endpunkte bis 25 m auseinander → Schnittpunkt der Geraden
    let c: P | null = null;
    for (const e1 of [a.a, a.b]) for (const e2 of [b.a, b.b]) if (!c && Math.hypot(e1.x - e2.x, e1.y - e2.y) < 25) {
      const d1 = { x: a.b.x - a.a.x, y: a.b.y - a.a.y }, d2 = { x: b.b.x - b.a.x, y: b.b.y - b.a.y };
      const den = d1.x * d2.y - d1.y * d2.x;
      if (Math.abs(den) < 1e-6) continue;
      const t = ((b.a.x - a.a.x) * d2.y - (b.a.y - a.a.y) * d2.x) / den;
      c = { x: a.a.x + t * d1.x, y: a.a.y + t * d1.y };
    }
    if (!c) continue;
    let n = 0;
    for (let k = 0; k < N; k++) if (g[k] === 1 && dB[k] >= 3 && Math.hypot(at(k).x - c.x, at(k).y - c.y) < 18) n++;
    if (n * cell * cell > cornerFree) { cornerFree = n * cell * cell; corner = c; }
  }
  const fmt0 = (x: number) => Math.round(x).toLocaleString('de-DE');
  let ideaKind: IdeaKind = 'anger';
  // Vorrang nach Jury B (15.12.): Schatten → Hain vor Gartenband; ≥ 85 % Sonne → Obstwiese vor Quartiersweg
  if (mSp && mSp.sun2h < 0.55) ideaKind = 'hain';
  else if (stretch >= 2.3) ideaKind = 'band';
  else if (mSp && mSp.sun2h >= 0.85 && mSp.area >= 2000) ideaKind = 'obst';
  else if (corner && cornerFree >= 250) ideaKind = 'eck';
  const perim = zone.reduce((t, p, i) => t + Math.hypot(zone[(i + 1) % zone.length].x - p.x, zone[(i + 1) % zone.length].y - p.y), 0);
  const streetShare = streets.reduce((t, st) => t + Math.hypot(st.b.x - st.a.x, st.b.y - st.a.y), 0) / Math.max(1, perim);
  if (ideaKind === 'anger' && reached >= 2 && mSp && streetShare < 0.75) {
    // nur, wenn der Weg abkürzt: Umweg über die Straßen ≥ 1,45 × direkt (rechter Winkel: höchstens 1,41) (Ecke zweier Straßen: kaum Gewinn)
    let gain = 0;
    for (let i = 0; i < streetPts.length; i++) for (let j = i + 1; j < streetPts.length; j++) {
      // Straßenmitten (nicht die Zugangspunkte): gemessen wird der Gewinn für das Quartier
      const sa = streetOf[i], sb = streetOf[j];
      const a = { x: (sa.a.x + sa.b.x) / 2, y: (sa.a.y + sa.b.y) / 2 }, b = { x: (sb.a.x + sb.b.x) / 2, y: (sb.a.y + sb.b.y) / 2 };
      const direct = Math.hypot(a.x - b.x, a.y - b.y);
      if (direct < 30) continue;
      let detour = Infinity;
      // Straßenstücke enden nicht genau in der Ecke: nächste Endpunkte bis 25 m gelten als gemeinsame Ecke
      for (const c of [sa.a, sa.b]) for (const d of [sb.a, sb.b]) if (Math.hypot(c.x - d.x, c.y - d.y) < 25) { const m = { x: (c.x + d.x) / 2, y: (c.y + d.y) / 2 }; detour = Math.min(detour, Math.hypot(a.x - m.x, a.y - m.y) + Math.hypot(m.x - b.x, m.y - b.y)); }
      if (detour === Infinity) detour = 2.5 * direct; // gegenüberliegende Straßen
      gain = Math.max(gain, detour / direct);
    }
    if (gain >= 1.45) ideaKind = 'weg';
  }
  const randBig = spaces.filter((x) => x.kind === 'rand' && x.area >= 150);
  if (ideaKind === 'anger' && mSp && mSp.area < 1500) ideaKind = 'gartenhof';
  else if (ideaKind === 'anger' && randBig.length >= 2) ideaKind = 'kette';
  // Form der Mitte: Streckung aus den Zellen
  let mStretch = 1, mu = { x: 1, y: 0 };
  if (mSp && mitteId !== undefined) {
    let a = 0, b = 0, c = 0;
    for (let k = 0; k < N; k++) if (label[k] === mitteId) { const p = at(k); const dx = p.x - mSp.centre.x, dy = p.y - mSp.centre.y; a += dx * dx; b += dy * dy; c += dx * dy; }
    const t2 = a + b, d2 = a * b - c * c, m1 = t2 / 2 + Math.sqrt(Math.max(0, (t2 * t2) / 4 - d2)), m2 = Math.max(1e-6, t2 - m1);
    mStretch = Math.sqrt(m1 / m2);
    const v = Math.abs(c) > 1e-9 ? { x: m1 - b, y: c } : a >= b ? { x: 1, y: 0 } : { x: 0, y: 1 };
    const vl = Math.hypot(v.x, v.y); mu = { x: v.x / vl, y: v.y / vl };
  }
  // Rundhof: Zone selbst rund oder vieleckig (≥ 6 Ecken) und kaum gestreckt
  const roundZone = zone.length >= 6 && stretch < 1.35;
  if ((ideaKind === 'anger' || ideaKind === 'obst') && roundZone && mSp && mSp.area >= 2500) ideaKind = 'rund';
  else if (ideaKind === 'anger' && mStretch >= 1.6) ideaKind = 'allee';
  else if (ideaKind === 'anger' && mSp && mSp.sun2h >= 0.75) ideaKind = 'obst';
  const ideaText: string[] = [];
  let ideaTitle = '';
  const nb4 = (k: number) => { const i = k % nx; return [i > 0 ? k - 1 : -1, i < nx - 1 ? k + 1 : -1, k - nx, k + nx]; };
  const bfsPath = (from: number[], to: (k: number) => boolean, ok: (k: number) => boolean): P[] | null => {
    const pr = new Int32Array(N).fill(-2);
    const q: number[] = [];
    for (const f of from) if (f >= 0 && f < N) { pr[f] = -1; q.push(f); }
    for (let h = 0; h < q.length; h++) { const k = q[h]; if (to(k)) { const out: P[] = []; for (let x = k; x >= 0; x = pr[x]) out.push(at(x)); return out; } for (const m of nb4(k)) if (m >= 0 && m < N && pr[m] === -2 && ok(m)) { pr[m] = k; q.push(m); } }
    return null;
  };
  const cellOf = (p: P) => { const i = Math.floor((p.x - x0) / cell), j = Math.floor((p.y - y0) / cell); return i < 0 || j < 0 || i >= nx || j >= ny ? -1 : j * nx + i; };
  const smooth = (pts: P[], w: number) => pts.map((_, i) => { let sx = 0, sy = 0, n = 0; for (let j = Math.max(0, i - w); j <= Math.min(pts.length - 1, i + w); j++) { sx += pts[j].x; sy += pts[j].y; n++; } return { x: sx / n, y: sy / n }; });
  const alley = (pts: P[], off: number, step: number) => {
    let acc = step / 2;
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1], b = pts[i], L = Math.hypot(b.x - a.x, b.y - a.y);
      if (L < 1e-6) continue;
      acc += L;
      if (acc < step) continue;
      acc = 0;
      const n = { x: -(b.y - a.y) / L, y: (b.x - a.x) / L };
      for (const sgn of [1, -1]) { const t = { x: b.x + sgn * off * n.x, y: b.y + sgn * off * n.y }; const k = cellOf(t); if (k >= 0 && g[k] === 1 && dB[k] >= 3 && dE[k] >= 1.5 && !paved[k]) ideaTrees.push(t); }
    }
  };
  const markBand = (pts: P[], w: number, arr: Uint8Array) => { for (const p of pts) { const i0 = Math.floor((p.x - x0) / cell), j0 = Math.floor((p.y - y0) / cell); const R = Math.ceil(w / 2 / cell); for (let dj = -R; dj <= R; dj++) for (let di = -R; di <= R; di++) { const m = (j0 + dj) * nx + i0 + di; if (m >= 0 && m < N && g[m] === 1) arr[m] = 1; } } };

  if (ideaKind === 'band') {
    // Promenade längs der Hauptachse durch die Mitte des Freiraums, Folge von Gartenzimmern
    const buckets = new Map<number, number>();
    for (let k = 0; k < N; k++) {
      const kd = g[k] === 1 && !nearStreet[k] ? (label[k] >= 0 ? kindOf.get(label[k]) : 'rest') : null;
      if (!kd || dB[k] < 3 || dE[k] < 2) continue;
      const p = at(k), t = Math.round(((p.x - cx) * u.x + (p.y - cy) * u.y) / 3);
      const b0 = buckets.get(t);
      if (b0 === undefined || dB[k] + Math.min(dE[k], 6) > dB[b0] + Math.min(dE[b0], 6)) buckets.set(t, k);
    }
    const keys = [...buckets.keys()].sort((a, b) => a - b);
    let raw = keys.map((t) => at(buckets.get(t)!));
    // Sprünge über Häuser trennen: nur die längste zusammenhängende Kette
    const chains: P[][] = [];
    let cur: P[] = [];
    raw.forEach((p, i) => { if (i && Math.hypot(p.x - raw[i - 1].x, p.y - raw[i - 1].y) > 9) { chains.push(cur); cur = []; } cur.push(p); });
    chains.push(cur);
    raw = chains.sort((a, b) => b.length - a.length)[0] ?? [];
    const prom = smooth(raw, 3);
    if (prom.length > 3) {
      ideaPaths.push({ pts: prom, w: 3 });
      markBand(prom, 3, reserve);
      let L = 0;
      for (let i = 1; i < prom.length; i++) L += Math.hypot(prom[i].x - prom[i - 1].x, prom[i].y - prom[i - 1].y);
      const nRoom = Math.max(2, Math.round(L / 28));
      const rooms: { p: P; sun: number; i0: number; i1: number }[] = [];
      for (let r = 0; r < nRoom; r++) {
        const i0 = Math.floor((r * prom.length) / nRoom), i1 = Math.floor(((r + 1) * prom.length) / nRoom) - 1;
        const mid = prom[(i0 + i1) >> 1];
        let sun = 0, n = 0;
        for (let i = i0; i <= i1; i++) { const k = cellOf(prom[i]); if (k >= 0) { sun += sunH[k]; n++; } }
        rooms.push({ p: mid, sun: sun / Math.max(1, n), i0, i1 });
      }
      const bySun = [...rooms].sort((a, b) => b.sun - a.sun);
      const names = new Map<typeof rooms[0], string>();
      names.set(bySun[0], 'Spielzimmer');
      { let i = 0; for (const r of rooms) { if (names.has(r)) continue; names.set(r, r.sun < 2 ? 'Hain' : i++ % 2 === 0 ? 'Gartenzimmer' : 'Wiese'); } }
      playHint = bySun[0].p;
      for (const r of rooms) {
        const nm = names.get(r)!;
        ideaLabels.push({ p: r.p, t: nm });
        if (nm === 'Hain') for (let i = r.i0; i <= r.i1; i += 3) { const a = prom[i]; const b = prom[Math.min(prom.length - 1, i + 1)]; const L2 = Math.hypot(b.x - a.x, b.y - a.y) || 1; const n = { x: -(b.y - a.y) / L2, y: (b.x - a.x) / L2 }; for (const sgn of [1, -1]) for (const off of [4, 8]) { const t = { x: a.x + sgn * off * n.x, y: a.y + sgn * off * n.y }; const k = cellOf(t); if (k >= 0 && g[k] === 1 && dB[k] >= 4 && dE[k] >= 2 && ideaTrees.every((q) => Math.hypot(q.x - t.x, q.y - t.y) >= 6)) ideaTrees.push(t); } }
        if (nm === 'Gartenzimmer') for (let i = r.i0 + 2; i <= r.i1 - 2; i += 3) { const a = prom[i], b = prom[Math.min(prom.length - 1, i + 1)]; const L2 = Math.hypot(b.x - a.x, b.y - a.y) || 1; const n = { x: -(b.y - a.y) / L2, y: (b.x - a.x) / L2 }; for (const sgn of [1, -1]) { const t = { x: a.x + sgn * 4 * n.x, y: a.y + sgn * 4 * n.y }; const k = cellOf(t); if (k >= 0 && g[k] === 1 && dB[k] >= 4 && dE[k] >= 2) { beds.push(t); reserve[k] = 1; } } }
      }
      ideaTitle = 'Gartenband';
      ideaText.push(`Eine Promenade von ${fmt0(L)} m führt längs durch das gestreckte Grundstück und reiht ${nRoom} Gartenzimmer:`);
      ideaText.push(rooms.map((r) => names.get(r)).join(' – ') + '. Die Folge ersetzt den fehlenden Hof durch eine Raumfolge mit wechselnder Nutzung.');
    }
  }
  if (ideaKind === 'hain') {
    ideaTitle = 'Hain mit Lichtung';
    let litN = 0, n = 0;
    for (let k = 0; k < N; k++) {
      if (label[k] !== mitteId) continue;
      n++;
      if (sunH[k] >= 2) { litN++; continue; }
      const p = at(k);
      // Hain (Jury B, Typregel Hain): nur im Schatten, ≥ 7 m vor den Fassaden, ein Baum je ~80 m²
      if (dB[k] >= 7 && dE[k] >= 3 && ideaTrees.every((q) => Math.hypot(q.x - p.x, q.y - p.y) >= 8.5)) ideaTrees.push(p);
    }
    // zu wenig Platz ≥ 7 m vor den Fassaden (schmale Mitte): dann 5 m, sonst gäbe es keinen Hain
    if (ideaTrees.length < 8) for (let k = 0; k < N; k++) { if (label[k] !== mitteId || sunH[k] >= 2) continue; const p = at(k); if (dB[k] >= 5 && dE[k] >= 3 && ideaTrees.every((q) => Math.hypot(q.x - p.x, q.y - p.y) >= 8)) ideaTrees.push(p); }
    for (let k = 0; k < N; k++) if (label[k] === mitteId && sunH[k] < 2) reserve[k] = 1;
    // Lichtung: größte besonnte Fläche der Mitte, dort der Spielplatz
    // als größte zusammenhängende Sonnenfläche (nicht Schwerpunkt aller Sonnenzellen – der kann im Schatten liegen)
    let bx = 0, by = 0, bn = 0;
    {
      const seen = new Uint8Array(N);
      let best: number[] = [];
      for (let k0 = 0; k0 < N; k0++) {
        if (seen[k0] || label[k0] !== mitteId || sunH[k0] < 2 || dB[k0] < 4) continue;
        const comp = [k0]; seen[k0] = 1;
        for (let h = 0; h < comp.length; h++) { const k = comp[h], i = k % nx, j = (k / nx) | 0; for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const ii = i + di, jj = j + dj; if (ii < 0 || jj < 0 || ii >= nx || jj >= ny) continue; const m = jj * nx + ii; if (!seen[m] && label[m] === mitteId && sunH[m] >= 2 && dB[m] >= 4) { seen[m] = 1; comp.push(m); } } }
        if (comp.length > best.length) best = comp;
      }
      for (const k of best) { const p = at(k); bx += p.x; by += p.y; bn++; }
      const litA = best.length * cell * cell;
      if (bn) {
        // Mittelpunkt auf die Lichtung ziehen (Schwerpunkt einer gebogenen Fläche kann außerhalb liegen)
        const c0 = { x: bx / bn, y: by / bn };
        const kc = best.reduce((b, k) => (dB[k] - 0.3 * Math.hypot(at(k).x - c0.x, at(k).y - c0.y) > dB[b] - 0.3 * Math.hypot(at(b).x - c0.x, at(b).y - c0.y) ? k : b), best[0]);
        playHint = at(kc);
        for (let i = ideaTrees.length - 1; i >= 0; i--) { const m = cellOf(ideaTrees[i]); if (m >= 0 && best.includes(m)) ideaTrees.splice(i, 1); }
        ideaLabels.push({ p: { x: playHint.x, y: playHint.y - 6 }, t: litA >= 400 ? `Lichtung (${fmt0(litA)} m²)` : 'Lichtung' });
      }
    }
    ideaText.push(`Die Mitte liegt zu ${100 - Math.round((litN / Math.max(1, n)) * 100)} % im Schatten der Häuser. Statt Rasen, der dort nicht wächst, ein Hain aus Bäumen`);
    ideaText.push('mit Waldboden; die besonnte Lichtung trägt Spiel und Aufenthalt. Der Schatten wird zur Qualität: kühler Hof im Sommer.');
  }
  if (ideaKind === 'eck' && corner) {
    ideaTitle = 'Eckplatz als Auftakt';
    let area = 0;
    for (let k = 0; k < N; k++) if (g[k] === 1 && Math.hypot(at(k).x - corner.x, at(k).y - corner.y) < 18 && dB[k] >= 1) { paved[k] = 1; reserve[k] = 1; area += cell * cell; }
    // Baumraster 7 m auf dem Platz
    for (let gx = -21; gx <= 21; gx += 7) for (let gy = -21; gy <= 21; gy += 7) { const t = { x: corner.x + gx, y: corner.y + gy }; const k = cellOf(t); if (k >= 0 && paved[k] && dB[k] >= 3 && dE[k] >= 2.5) ideaTrees.push(t); }
    let pc = { x: 0, y: 0 }, pn = 0;
    for (let k = 0; k < N; k++) if (paved[k]) { const p = at(k); pc.x += p.x; pc.y += p.y; pn++; }
    ideaLabels.push({ p: { x: pc.x / Math.max(1, pn), y: pc.y / Math.max(1, pn) }, t: 'Eckplatz' });
    ideaText.push(`An der Ecke der beiden Straßen ein öffentlicher Platz von ${fmt0(area)} m² unter einem Baumdach (Raster 7 m): Adresse des Ensembles,`);
    ideaText.push('Vorplatz für Gewerbe im EG und Eingang in den Hof. Von hier verzweigt sich der Weg in die gemeinschaftliche Mitte.');
  }
  const wegEingang: P[] = []; // Eingangsplätze des Quartierswegs (Müll/Rad halten Abstand)
  if (ideaKind === 'weg' && mSp) {
    // Quartiersweg zwischen den beiden am weitesten auseinanderliegenden Straßenzugängen, mit Platz in der Mitte
    let best: [P, P] | null = null, bd = 0;
    for (let i = 0; i < streetPts.length; i++) for (let j = i + 1; j < streetPts.length; j++) { const a = streetPts[i], b = streetPts[j]; const d = Math.hypot(a.x - b.x, a.y - b.y); if (d > bd) { bd = d; best = [a, b]; } }
    if (best) {
      const gateSet = new Uint8Array(N);
      for (const ga of gates) for (const p of ga) { const k = cellOf(p); if (k >= 0) for (let dj = -2; dj <= 2; dj++) for (let di = -2; di <= 2; di++) { const m = k + dj * nx + di; if (m >= 0 && m < N) gateSet[m] = 1; } }
      const okw = (k: number) => (g[k] === 1 && dB[k] >= 2.5) || !!gateSet[k];
      const tgt = cellOf(best[1]);
      // durch die Mitte: Start → Mitte (tiefste Stelle nahe Schwerpunkt) → Ziel
      let mid = -1, md = -Infinity;
      for (let k = 0; k < N; k++) if (label[k] === mitteId && okw(k)) { const sc = Math.min(dB[k], 15) - 0.3 * Math.hypot(at(k).x - mSp.centre.x, at(k).y - mSp.centre.y); if (sc > md) { md = sc; mid = k; } }
      const r1 = mid >= 0 ? bfsPath([cellOf(best[0])], (k) => k === mid, okw) : null;
      const r2 = mid >= 0 ? bfsPath([mid], (k) => Math.abs(k - tgt) <= 1 || k === tgt, okw) : null;
      const route = r1 && r2 ? [...r1.reverse(), ...r2.slice(1)] : bfsPath([cellOf(best[0])], (k) => Math.abs(k - tgt) <= 1 || k === tgt, okw);
      if (route && route.length > 3) {
        const r = smooth(route, 2);
        ideaPaths.push({ pts: r, w: 4.5, main: true });
        markBand(r, 4.5, reserve);
        alley(r, 4, 9);
        // Platz auf dem Weg nahe der Mitte
        let pi = 0, pd = Infinity;
        r.forEach((p, i) => { const k = cellOf(p); const d = k === -1 ? Infinity : -Math.min(dB[k], 15) + 0.3 * Math.hypot(p.x - mSp.centre.x, p.y - mSp.centre.y); if (d < pd) { pd = d; pi = i; } });
        const pc = r[pi];
        let area = 0;
        for (let k = 0; k < N; k++) if (g[k] === 1 && Math.hypot(at(k).x - pc.x, at(k).y - pc.y) < 9 && dB[k] >= 3) { paved[k] = 1; reserve[k] = 1; area += cell * cell; }
        for (let i = ideaTrees.length - 1; i >= 0; i--) if (Math.hypot(ideaTrees[i].x - pc.x, ideaTrees[i].y - pc.y) < 10) ideaTrees.splice(i, 1);
        // Platzbäume: vier im Quadrat
        for (const [dx, dy] of [[5, 5], [-5, 5], [5, -5], [-5, -5], [7.5, 0], [-7.5, 0], [0, 7.5], [0, -7.5]]) { const t = { x: pc.x + dx, y: pc.y + dy }; const kk = cellOf(t); if (kk >= 0 && paved[kk] && dB[kk] >= 3) ideaTrees.push(t); }
        ideaLabels.push({ p: pc, t: 'Quartiersplatz' });
        // Eingänge des Wegs an der Straße (Jury B, Runde 8: „Quartiersweg ohne Ziel“): kleine Plätze mit Baumpaar, lesbar als öffentlicher Weg
        let gatesN = 0;
        for (const e of [r[0], r[r.length - 1]]) {
          if (Math.hypot(e.x - pc.x, e.y - pc.y) < 25) continue;
          let m = 0;
          for (let k = 0; k < N; k++) if (g[k] === 1 && Math.hypot(at(k).x - e.x, at(k).y - e.y) < 7) { paved[k] = 1; reserve[k] = 1; m++; }
          for (let k = 0; k < N; k++) if (Math.hypot(at(k).x - e.x, at(k).y - e.y) < 16) noSwale[k] = 1; // keine Mulden am Eingang (Jury B)
          if (m * cell * cell < 60) continue;
          gatesN++;
          wegEingang.push(e);
          const i2 = e === r[0] ? Math.min(3, r.length - 1) : Math.max(0, r.length - 4), q = r[i2], dl = Math.hypot(q.x - e.x, q.y - e.y) || 1, nx2 = -(q.y - e.y) / dl, ny2 = (q.x - e.x) / dl;
          for (const sg of [1, -1]) { const t = { x: e.x + sg * 6 * nx2, y: e.y + sg * 6 * ny2 }; const kk = cellOf(t); if (kk >= 0 && g[kk] === 1 && dB[kk] >= 2) ideaTrees.push(t); }
        }
        let L = 0;
        for (let i = 1; i < r.length; i++) L += Math.hypot(r[i].x - r[i - 1].x, r[i].y - r[i - 1].y);
        playHint = null;
        ideaTitle = 'Quartiersweg';
        ideaText.push(`Ein öffentlicher Weg von ${fmt0(L)} m verbindet die Straßen durch das Grundstück – eine neue Abkürzung im Quartier, als Allee`);
        ideaText.push(`gefasst. Wo er die Mitte kreuzt, ein Platz (${fmt0(area)} m²) als Treffpunkt; die Gärten liegen geschützt seitlich davon.`);
        if (gatesN) ideaText.push(`${gatesN === 2 ? 'An beiden Enden markiert' : 'An der Straße markiert'} ein kleiner Platz mit Baumpaar den Eingang – der Weg ist von der Straße aus als öffentlicher Weg zu lesen.`);
      } else ideaKind = 'anger';
    } else ideaKind = 'anger';
  }
  if (ideaKind === 'gartenhof' && mSp) {
    // kleiner Hof: ein gemeinsamer Garten – Beete, ein langer Tisch, Kleinkinderspiel; keine Mulde in der Mitte
    ideaTitle = 'Gartenhof';
    let n = 0;
    for (let k = 0; k < N; k++) if (label[k] === mitteId && dB[k] >= 5 && dE[k] >= 2 && sunH[k] >= 2) { const p = at(k); if (beds.every((b) => Math.hypot(b.x - p.x, b.y - p.y) >= 4.5) && n < Math.max(14, Math.ceil((0.3 * mSp.area) / 20))) { beds.push(p); reserve[k] = 1; noSwale[k] = 1; n++; } } // ≥ 30 % der Mitte (Jury B, Typregel Gartenhof)
    ideaLabels.push({ p: { x: mSp.centre.x, y: mSp.centre.y + 6 }, t: 'Gemeinschaftsgarten' });
    ideaText.push(`Der Hof ist mit ${fmt0(mSp.area)} m² zu klein für Weite – er wird ein gemeinsamer Nutzgarten: ${n} Hochbeete, ein langer Tisch, Kleinkinderspiel.`);
    ideaText.push('Die Hausgemeinschaft gärtnert zusammen; der Garten ersetzt den Abstandsrasen und gibt dem kleinen Ort eine eigene Nutzung.');
  }
  // Gemeinschaftsgarten im sonnigen Randraum (Jury B, Typregel Quartiersweg/Anger: „sonnige Randräume ab 300 m² als Gemeinschaftsgarten“)
  let commGarden: { c: P; n: number; area: number } | null = null;
  if (ideaKind !== 'gartenhof' && ideaKind !== 'kette' && mitteId !== undefined) {
    let bestId = -1, bestSun = 0;
    for (const [id, kd] of kindOf) {
      if (kd !== 'rand' || sizes.get(id)! * cell * cell < 300) continue;
      let sun = 0;
      for (let k = 0; k < N; k++) if (label[k] === id && sunH[k] >= 2 && dB[k] >= 5 && dE[k] >= 2 && !reserve[k]) sun++;
      if (sun * cell * cell >= 120 && sun > bestSun) { bestSun = sun; bestId = id; }
    }
    if (bestId >= 0) {
      const ra = sizes.get(bestId)! * cell * cell;
      const cap = Math.min(16, Math.max(4, Math.round((0.3 * ra) / 20)));
      let n = 0, cx = 0, cy = 0;
      // als ein Garten: Beete um den Schwerpunkt der sonnigen Fläche, nicht über den Randraum verstreut
      const cand: number[] = [];
      for (let k = 0; k < N; k++) if (label[k] === bestId && sunH[k] >= 2 && dB[k] >= 5 && dE[k] >= 2 && !reserve[k]) cand.push(k);
      const mc = cand.reduce((t, k) => ({ x: t.x + at(k).x / cand.length, y: t.y + at(k).y / cand.length }), { x: 0, y: 0 });
      const seed = at(cand.reduce((b, k) => (Math.hypot(at(k).x - mc.x, at(k).y - mc.y) < Math.hypot(at(b).x - mc.x, at(b).y - mc.y) ? k : b)));
      cand.sort((a, b) => Math.hypot(at(a).x - seed.x, at(a).y - seed.y) - Math.hypot(at(b).x - seed.x, at(b).y - seed.y));
      /* dichter (Jury B R16, stumpf-eck: „4 Beete sind kein Garten“): 3,5 m Raster, Beete mit Gang dazwischen */
      for (const k of cand) { if (n >= cap) break; const p = at(k); if (beds.every((b) => Math.hypot(b.x - p.x, b.y - p.y) >= 3.5)) { beds.push(p); n++; cx += p.x; cy += p.y; } }
      if (n >= 4) {
        const c = { x: cx / n, y: cy / n };
        for (let k = 0; k < N; k++) if (label[k] === bestId && Math.hypot(at(k).x - c.x, at(k).y - c.y) < 9) { reserve[k] = 1; noSwale[k] = 1; }
        for (let i = ideaTrees.length - 1; i >= 0; i--) if (Math.hypot(ideaTrees[i].x - c.x, ideaTrees[i].y - c.y) < 7) ideaTrees.splice(i, 1);
        ideaLabels.push({ p: { x: c.x, y: c.y + 5 }, t: 'Gemeinschaftsgarten' });
        commGarden = { c, n, area: ra };
      } else beds.splice(beds.length - n, n);
    }
  }
  if (ideaKind === 'kette' && mSp) {
    // Hofkette: die Mitte und die großen Randräume als Folge eigener Höfe, durch Wege verbunden
    ideaTitle = 'Hofkette';
    const courts = [mSp, ...randBig];
    const names = ['Gemeinschaftshof'];
    randBig.forEach((r) => names.push(r.sun2h >= 0.7 ? 'Gartenhof' : r.sun2h >= 0.4 ? 'Spielhof' : 'Stiller Hof'));
    courts.forEach((c, i) => ideaLabels.push({ p: { x: c.centre.x, y: c.centre.y - 5 }, t: names[i] }));
    const okw = (k: number) => g[k] === 1 && dB[k] >= 2.5;
    for (const r of randBig) {
      const route = bfsPath([cellOf(mSp.centre)], (k) => Math.hypot(at(k).x - r.centre.x, at(k).y - r.centre.y) < 2, okw);
      if (route && route.length > 3) { const sm = smooth(route, 2); ideaPaths.push({ pts: sm, w: 3 }); markBand(sm, 3, reserve); }
    }
    randBig.forEach((r, i) => {
      const nm = names[i + 1];
      if (nm === 'Gartenhof') { let n = 0; for (let k = 0; k < N; k++) if (Math.hypot(at(k).x - r.centre.x, at(k).y - r.centre.y) < 10 && g[k] === 1 && dB[k] >= 4 && !reserve[k]) { const p = at(k); if (beds.every((b) => Math.hypot(b.x - p.x, b.y - p.y) >= 4.5) && n < 8) { beds.push(p); reserve[k] = 1; n++; } } }
      if (nm === 'Stiller Hof') for (let k = 0; k < N; k++) if (Math.hypot(at(k).x - r.centre.x, at(k).y - r.centre.y) < 12 && g[k] === 1 && dB[k] >= 5 && dE[k] >= 2) { const p = at(k); if (ideaTrees.every((q) => Math.hypot(q.x - p.x, q.y - p.y) >= 7)) ideaTrees.push(p); }
      if (nm === 'Spielhof' && !playHint) playHint = r.centre;
    });
    ideaText.push(`Die Häuser gliedern den Freiraum in ${courts.length} Höfe: ${names.join(', ')}. Jeder Hof hat eine eigene Rolle; ein Weg reiht sie`);
    ideaText.push('zu einer Folge – vom belebten Gemeinschaftshof zu ruhigeren Gärten. Die Gliederung durch die Bauten wird zum Thema des Freiraums.');
  }
  if (ideaKind === 'rund' && mSp) {
    // Rundhof: Ringweg um eine runde Wiese, Bäume auf dem Ring – die Figur der Bebauung wird im Freiraum nachgezeichnet
    ideaTitle = 'Rundhof';
    let dMax = 0, ck = -1;
    for (let k = 0; k < N; k++) if (label[k] === mitteId && dB[k] - 0.2 * Math.hypot(at(k).x - mSp.centre.x, at(k).y - mSp.centre.y) > dMax) { dMax = dB[k] - 0.2 * Math.hypot(at(k).x - mSp.centre.x, at(k).y - mSp.centre.y); ck = k; }
    const c = ck >= 0 ? at(ck) : mSp.centre;
    let R = Math.max(10, Math.min(dB[ck] - 7, 26));
    let ring: P[] = [], okRing = 0;
    for (; R >= 10; R -= 2) {
      ring = [];
      for (let i = 0; i <= 72; i++) { const a = (i / 72) * 2 * Math.PI; ring.push({ x: c.x + R * Math.cos(a), y: c.y + R * Math.sin(a) }); }
      okRing = ring.filter((p) => { const k = cellOf(p); return k >= 0 && g[k] === 1 && dB[k] >= 3; }).length / ring.length;
      if (okRing > 0.85) break;
    }
    if (okRing > 0.85) {
      ideaPaths.push({ pts: ring, w: 3, main: true });
      markBand(ring, 3, reserve);
      /* gegliedert (Jury B R12): vier Baumgruppen, dazwischen Lücken von ~20° als Blickachsen und Zugänge */
      for (let i = 0; i < 360; i += Math.max(6, Math.round((360 * 6) / (2 * Math.PI * (R + 3.5))))) { if (i % 90 < 10 || i % 90 > 80) continue; const a = (i * Math.PI) / 180; for (const rr of [R + 3.5, R - 3.5]) { const t = { x: c.x + rr * Math.cos(a), y: c.y + rr * Math.sin(a) }; const k = cellOf(t); if (k >= 0 && g[k] === 1 && dB[k] >= 3 && dE[k] >= 2) { ideaTrees.push(t); break; } } } // außen, sonst innen am Ring (Jury B: Ring schließt den Raum)
      for (let k = 0; k < N; k++) if (g[k] === 1 && Math.hypot(at(k).x - c.x, at(k).y - c.y) < R - 2.5) reserve[k] = 1;
      ringAt = { c, R };
      ideaLabels.push({ p: { x: c.x, y: c.y + R * 0.45 }, t: 'Rundwiese' });
      ideaText.push(`Die Häuser bilden eine Rundform – der Freiraum antwortet mit einem Ring: ein Weg von ${fmt0(2 * Math.PI * R)} m mit vier Baumgruppen ({BAEUME} Bäume) um eine runde Wiese`);
      ideaText.push(`(Ø ${fmt0(2 * R)} m), die frei bleibt. Spiel, Gemeinschaft und Gärten liegen außen am Ring, alle Hauseingänge schließen an ihn an.`);
    } else ideaKind = mSp.sun2h >= 0.75 ? 'obst' : 'anger';
  }
  if (ideaKind === 'allee' && mSp) {
    // Hofallee: Weg längs der gestreckten Mitte, beidseitig Bäume, Rasen dazwischen frei
    ideaTitle = 'Hofallee';
    const buckets = new Map<number, number>();
    for (let k = 0; k < N; k++) {
      if (label[k] !== mitteId || dB[k] < 6) continue;
      const p = at(k), t = Math.round(((p.x - mSp.centre.x) * mu.x + (p.y - mSp.centre.y) * mu.y) / 3);
      const b0 = buckets.get(t);
      if (b0 === undefined || dB[k] > dB[b0]) buckets.set(t, k);
    }
    const ax2 = smooth([...buckets.keys()].sort((a, b) => a - b).map((t) => at(buckets.get(t)!)), 3);
    if (ax2.length > 3) {
      ideaPaths.push({ pts: ax2, w: 3.5 });
      markBand(ax2, 3.5, reserve);
      alley(ax2, 4.5, 10);
      let L = 0;
      for (let i = 1; i < ax2.length; i++) L += Math.hypot(ax2[i].x - ax2[i - 1].x, ax2[i].y - ax2[i - 1].y);
      ideaLabels.push({ p: ax2[(ax2.length / 3) | 0], t: 'Hofallee' });
      ideaText.push(`Die Häuser fassen eine gestreckte Mitte – sie wird zur Hofallee: ein ${fmt0(L)} m langer Weg unter Bäumen, links und rechts Wiese.`);
      ideaText.push('Die Richtung der Bebauung wird im Freiraum fortgesetzt; Spiel und Gemeinschaft liegen als Inseln an der Allee.');
      // Ziel des Wegs (Jury B, Typregel Hofweg): am sonnigeren Ende eine Sonnenterrasse mit der Gemeinschaftsfläche, der Spielplatz am anderen Ende
      {
        const sunAt = (p: P) => { let s0 = 0, n0 = 0; for (let k = 0; k < N; k++) if (label[k] === mitteId && Math.hypot(at(k).x - p.x, at(k).y - p.y) < 8) { s0 += sunH[k]; n0++; } return n0 ? s0 / n0 : 0; };
        const e0 = ax2[0], e1 = ax2[ax2.length - 1];
        const fromHi = sunAt(e0) >= sunAt(e1) ? ax2 : [...ax2].reverse();
        const lo = fromHi[fromHi.length - 1];
        const hi = fromHi.find((p) => { const k = cellOf(p); return k >= 0 && dB[k] >= 8 && dE[k] >= 7; }) ?? fromHi[0];
        let m2 = 0;
        for (let k = 0; k < N; k++) if (g[k] === 1 && label[k] === mitteId && dB[k] >= 3 && Math.hypot(at(k).x - hi.x, at(k).y - hi.y) < 6.5) { paved[k] = 1; reserve[k] = 1; noSwale[k] = 1; m2 += cell * cell; }
        if (m2 >= 50) { sunTerrace = hi; playHint = lo; ideaLabels.push({ p: { x: hi.x, y: hi.y - 8 }, t: 'Sonnenterrasse' }); terraceText = (`Am sonnigen Ende führt der Weg auf eine Sonnenterrasse (${fmt0(m2)} m²) mit Tisch und Bänken für alle; der Spielplatz liegt am anderen Ende – der Hof bekommt eine Richtung.`); }
      }
    } else ideaKind = 'anger';
  }
  if (ideaKind === 'obst' && mSp) {
    // Obstwiese: Raster 12 m aus Obstbäumen, in der Tiefe der Mitte eine freie Festwiese (ab ~60 % der größten Tiefe)
    ideaTitle = 'Obstwiese';
    /* Tiefe in der Mitte: Abstand zu Häusern und zur Grenze (sonst liegt die Festwiese in einer Grundstücksecke, siebeneck) */
    const dI = (k: number) => (mSp.dia >= 45 ? Math.min(dB[k], dE[k] + 4) : dB[k]); /* schmale Mitte (u-foermig Ø 35): Festwiese und Spiel teilen sich sonst die Mitte */
    let dMax = 0; for (let k = 0; k < N; k++) if (label[k] === mitteId) dMax = Math.max(dMax, dI(k));
    let festR = Math.max(12, Math.min(0.6 * dMax, dMax - 8)); /* knappe Mitte: Festwiese ≥ 8 m Radius statt Raster bis in die Mitte (siebeneck, Jury B R12) */
    /* höchstens 30 % der Mitte: daneben brauchen Raster und Spiel Platz (u-foermig) */
    { let mA = 0; for (let k = 0; k < N; k++) if (label[k] === mitteId) mA++; for (let guard = 0; guard < 30; guard++) { let fa = 0; for (let k = 0; k < N; k++) if (label[k] === mitteId && dI(k) > festR + 2) fa++; if (fa <= 0.3 * mA) break; festR += 1; } }
    let n = 0;
    // Gitterpunkte direkt setzen (12 m, bei kleiner Mitte 9 m), gedreht nach der Achse der Mitte
    // Versatz des Gitters (halbe Maschen) frei wählen: das Raster sitzt sonst starr auf dem Mittelpunkt und verliert in
    // schmalen Mitten die Hälfte der Bäume (Jury B, Runde 6, u-foermig: „ohne erkennbares Raster“)
    for (const step of [12, 9]) {
      if (n >= 8) break;
      let bestPts: P[] = [];
      for (const [oa, ob] of [[0, 0], [0.5, 0], [0, 0.5], [0.5, 0.5]]) {
        const got: P[] = [];
        for (let a = -12; a <= 12; a++) for (let b = -12; b <= 12; b++) {
          const A = (a + oa) * step, B = (b + ob) * step;
          const p = { x: mSp.centre.x + A * mu.x - B * mu.y, y: mSp.centre.y + A * mu.y + B * mu.x };
          const k = cellOf(p);
          if (k < 0 || label[k] !== mitteId || dB[k] < 6 || dI(k) > festR || dE[k] < 3 || sunH[k] < 2) continue;
          if ([...ideaTrees, ...got].every((q) => Math.hypot(q.x - p.x, q.y - p.y) >= step - 1)) got.push(p);
        }
        if (got.length > bestPts.length) bestPts = got;
      }
      for (const p of bestPts) { ideaTrees.push(p); obstTrees.push(p); n++; }
    }
    for (let k = 0; k < N; k++) if (label[k] === mitteId && dI(k) > festR + 2) reserve[k] = 1;
    ideaText.push(`Die Mitte ist zu ${Math.round(mSp.sun2h * 100)} % besonnt – genug für eine Obstwiese: {BAEUME} Obstbäume im 12-m-Raster rings um eine freie Festwiese.`);
    ideaText.push('Ernte, Blüte und Schatten im Sommer gehören allen; die Wiese bleibt begehbar, Spiel und Tisch stehen unter den Bäumen, die Festwiese bleibt frei.');
  }
  if (ideaKind === 'anger' && mSp) {
    ideaTitle = 'Anger';
    let lawn = 0;
    for (let k = 0; k < N; k++) if (label[k] === mitteId && dB[k] >= 11 && dE[k] >= 4) { reserve[k] = 1; lawn += cell * cell; }
    // Baumdach am Rand der Wiese
    for (let k = 0; k < N; k++) if (label[k] === mitteId && dB[k] >= 7.5 && dB[k] < 9 && dE[k] >= 3) { const p = at(k); if (ideaTrees.every((q) => Math.hypot(q.x - p.x, q.y - p.y) >= 9)) ideaTrees.push(p); }
    let px = 0, py = 0, pn = 0;
    for (let k = 0; k < N; k++) if (reserve[k]) { const p = at(k); px += p.x; py += p.y; pn++; }
    if (pn) ideaLabels.push({ p: { x: px / pn, y: py / pn + 5 }, t: 'Anger (freie Wiese)' });
    ideaText.push(`Die gefasste Mitte bleibt als Anger frei: ${fmt0(lawn)} m² offene Wiese für alle, gesäumt von einem Baumdach. Spiel, Gemeinschaft und`);
    ideaText.push('Gärten liegen am Rand – die Weite der Mitte ist das gemeinsame Gut, das kein Element verstellt.');
  }
  // Ortsmerkmale als Zusatz: freie spitze Ecke → Spitzgarten; Mitte offen nach Süden (Grenze ohne Haus) → Südöffnung
  const zSigned = zone.reduce((t, p, i) => t + p.x * zone[(i + 1) % zone.length].y - zone[(i + 1) % zone.length].x * p.y, 0);
  const extras: string[] = [];
  {
    let bestTip: P | null = null, bestA = 0;
    zone.forEach((v, i) => {
      const a = zone[(i + zone.length - 1) % zone.length], b = zone[(i + 1) % zone.length];
      const u1 = { x: a.x - v.x, y: a.y - v.y }, u2 = { x: b.x - v.x, y: b.y - v.y };
      const ang = (Math.acos(Math.max(-1, Math.min(1, (u1.x * u2.x + u1.y * u2.y) / (Math.hypot(u1.x, u1.y) * Math.hypot(u2.x, u2.y))))) * 180) / Math.PI;
      const cross = u2.x * u1.y - u2.y * u1.x; // konvex bei gleicher Richtung wie der Umlauf
      if (ang >= 70 || cross * zSigned < 0) return;
      let n = 0;
      for (let k = 0; k < N; k++) if (g[k] === 1 && dB[k] >= 3 && !reserve[k] && Math.hypot(at(k).x - v.x, at(k).y - v.y) < 24) n++;
      if (n * cell * cell > bestA) { bestA = n * cell * cell; bestTip = v; }
    });
    if (bestTip && bestA >= 150) {
      const v = bestTip as P;
      let cxT = 0, cyT = 0, nT = 0;
      for (let k = 0; k < N; k++) if (g[k] === 1 && dB[k] >= 3 && !reserve[k] && Math.hypot(at(k).x - v.x, at(k).y - v.y) < 24) { const p = at(k); cxT += p.x; cyT += p.y; nT++; reserve[k] = 1; noSwale[k] = 1; }
      const c = { x: cxT / nT, y: cyT / nT };
      for (let k = 0; k < N; k++) { if (!reserve[k] || Math.hypot(at(k).x - c.x, at(k).y - c.y) > 9) continue; const p = at(k); if (dB[k] >= 3 && dE[k] >= 2 && ideaTrees.every((q) => Math.hypot(q.x - p.x, q.y - p.y) >= 6)) ideaTrees.push(p); }
      spitzC = c;
      ideaLabels.push({ p: { x: c.x, y: c.y - 4 }, t: 'Spitzgarten' });
      extras.push(`In der spitzen Ecke (${fmt0(bestA)} m²) ein Spitzgarten mit Baumgruppe und Bank – die Restfläche wird zum Aussichtsort.`);
      ideaTitle += ' + Spitzgarten';
    }
  }
  if (mSp && mitteId !== undefined) {
    const south = { x: -north.x, y: -north.y };
    let openLen = 0, ox = 0, oy = 0;
    for (let k = 0; k < N; k++) {
      if (label[k] !== mitteId || dE[k] > 1.5) continue;
      const p = at(k);
      // nächste Zonenkante: auswärts nach Süden und keine Straße
      let bd = Infinity, bn: P | null = null, isStreet = false;
      zone.forEach((a, i) => { const b = zone[(i + 1) % zone.length]; const d = segD(p, a, b); if (d < bd) { bd = d; const L = Math.hypot(b.x - a.x, b.y - a.y) || 1; const sg = zSigned > 0 ? 1 : -1; bn = { x: (sg * (b.y - a.y)) / L, y: (-sg * (b.x - a.x)) / L }; isStreet = streets.some((st) => segD({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, st.a, st.b) < 0.5); } });
      if (!bn || isStreet || (bn as P).x * south.x + (bn as P).y * south.y < 0.5) continue;
      openLen += cell; ox += p.x; oy += p.y;
    }
    if (openLen >= 15) {
      const c = { x: ox / (openLen / cell), y: oy / (openLen / cell) };
      // Rundhof: der Baumring bleibt geschlossen (Jury B, R9: Ring schloss nur ~45 % des Umfangs), die Öffnung liegt außerhalb des Rings
      if (ideaKind !== 'rund') for (let i = ideaTrees.length - 1; i >= 0; i--) if (Math.hypot(ideaTrees[i].x - c.x, ideaTrees[i].y - c.y) < Math.min(openLen / 2, 14)) ideaTrees.splice(i, 1);
      for (let k = 0; k < N; k++) if (label[k] === mitteId && Math.hypot(at(k).x - c.x, at(k).y - c.y) < Math.min(openLen / 2, 14)) reserve[k] = 1;
      for (let k = 0; k < N; k++) if (Math.hypot(at(k).x - c.x, at(k).y - c.y) < Math.max(14, Math.min(openLen / 2 + 8, 32))) noSwale[k] = 1; /* ganze Öffnung frei (raute, Jury B R13) */
      ideaLabels.push({ p: { x: c.x, y: c.y + 3 }, t: 'Südöffnung' });
      southOpen = { c, r: Math.min(openLen / 2, 14) };
      extras.push(`Die Mitte öffnet sich auf ${fmt0(openLen)} m nach Süden: dort keine Bäume und keine Mulden, damit Sonne und Blick tief in den Hof reichen.`);
    }
  }
  // Öffnung der Mitte zur Straße (Freiraumjury B, R15: lang-quer – Spiel und Rad besetzten die Öffnung): als Adressplatz frei halten
  let streetOpen: { c: P; r: number } | null = null;
  let pavilion: { q: P[]; l: number; f: number; set: (f: number) => void; text: number } | null = null;
  if (mSp) {
    let sl = 0, sx = 0, sy = 0;
    const feet: P[] = [];
    for (let k = 0; k < N; k++) {
      /* auch hinter einer Vorzone: die Mitte reicht bis auf 10 m an die Straßenkante */
      if (label[k] !== mitteId || dE[k] > 16) continue;
      const p = at(k);
      let bd = Infinity, st = false, foot: P = p;
      zone.forEach((a, i) => { const b = zone[(i + 1) % zone.length]; const d = segD(p, a, b); if (d < bd) { bd = d; st = streets.some((e) => segD({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, e.a, e.b) < 1); const L2 = (b.x - a.x) ** 2 + (b.y - a.y) ** 2 || 1; const t = Math.max(0, Math.min(1, ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / L2)); foot = { x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y) }; } });
      if (!st) continue;
      /* kein Haus zwischen Mitte und Straße (geschlossener Block mit Durchgängen ist keine Öffnung) */
      let blockedBy = false;
      for (let u = 0.1; u <= 1 && !blockedBy; u += 0.1) { const q = { x: p.x + u * (foot.x - p.x), y: p.y + u * (foot.y - p.y) }; if (houses.some((h) => h.bars.some((b) => pip(q, b)))) blockedBy = true; }
      if (blockedBy) continue;
      sl += cell * cell; sx += p.x; sy += p.y; feet.push(foot);
    }
    sl /= 16;
    if (sl >= 10) streetOpen = { c: { x: sx / ((sl * 16) / (cell * cell)), y: sy / ((sl * 16) / (cell * cell)) }, r: Math.min(Math.max(sl / 2, 10), 20) };
    /* Pavillon (Städtebaujury A, lang-quer): eine Öffnung über 40 m zur Straße fasst ein niedriger Gemeinschaftspavillon (1 G) in der
       Flucht der Häuser, die Öffnung bleibt etwa 25 m breit – der Hof hat eine Torsituation statt einer Lücke in der Straßenwand */
    if (streetOpen && feet.length) {
      let ei = -1, eb = 0;
      zone.forEach((a, i) => { const b = zone[(i + 1) % zone.length]; const n = feet.filter((f) => segD(f, a, b) < 0.5).length; if (n > eb) { eb = n; ei = i; } });
      if (ei >= 0) {
        const a = zone[ei], b = zone[(ei + 1) % zone.length], L = Math.hypot(b.x - a.x, b.y - a.y) || 1;
        const t = { x: (b.x - a.x) / L, y: (b.y - a.y) / L };
        let nn = { x: -t.y, y: t.x };
        if ((streetOpen.c.x - a.x) * nn.x + (streetOpen.c.y - a.y) * nn.y < 0) nn = { x: -nn.x, y: -nn.y };
        const ss = feet.filter((f) => segD(f, a, b) < 0.5).map((f) => (f.x - a.x) * t.x + (f.y - a.y) * t.y);
        const s0 = Math.min(...ss), s1 = Math.max(...ss), openW = s1 - s0;
        /* Jury A (22:40, streifen): schon ab 29 m Lücke – Tor 15 m, Gemeinschaftshaus mindestens 14 m (kürzer ist ein Splitter, parallelogramm) */
        if (openW >= 29) {
          /* Jury A (21:00): Öffnung zu mindestens zwei Dritteln geschlossen, Tor 15–20 m, Gemeinschaftshaus 2 G statt Pavillon 1 G */
          const pl = openW >= 40 ? Math.min(openW - Math.max(15, Math.min(20, openW / 3)), 45) : openW - 15, v0 = 0.5, v1 = 8.5;
          /* an das Ende der Öffnung, das von der Mitte der Straßenkante weiter weg ist – die Öffnung bleibt mittig zur Mitte */
          const mid = (streetOpen.c.x - a.x) * t.x + (streetOpen.c.y - a.y) * t.y;
          const left = Math.abs(s0 - mid) > Math.abs(s1 - mid);
          const u0 = left ? s0 : s1 - pl, u1 = u0 + pl;
          const q = [[u0, v0], [u1, v0], [u1, v1], [u0, v1]].map(([u, v]) => ({ x: a.x + u * t.x + v * nn.x, y: a.y + u * t.y + v * nn.y }));
          let okP = true;
          for (let k = 0; k < N && okP; k++) if (pip(at(k), q) && g[k] !== 1) okP = false;
          if (okP) {
            for (let k = 0; k < N; k++) if (pip(at(k), q)) { g[k] = 2; reserve[k] = 1; noSwale[k] = 1; }
            /* Jury A (22:40, lang-quer): mindestens halb so hoch wie die Häuser an der Öffnung, sonst maßstäblich schwach */
            const near = houses.filter((h) => h.bars.some((bq) => bq.some((v) => q.some((w) => Math.hypot(v.x - w.x, v.y - w.y) < 25))));
            let pf = Math.max(2, Math.ceil(0.5 * Math.max(0, ...near.map((h) => h.floors))));
            /* Jury B (22:55): das Haus wirft Schatten (Sonne neu rechnen); kostet es die Mitte mehr als 8 Punkte Sonne ≥ 2 h, nur 2 G */
            const pc = { x: (q[0].x + q[2].x) / 2, y: (q[0].y + q[2].y) / 2 };
            const sunWith = (H: number) => {
              const o2 = [...obst, { q, H }];
              const out = new Map<number, number>();
              for (let k = 0; k < N; k++) {
                if (g[k] !== 1 || pip(at(k), q) || Math.hypot(at(k).x - pc.x, at(k).y - pc.y) > 60) continue;
                const p0 = at(k);
                let n0 = 0;
                for (const sn of suns) { let lit = true; for (const o of o2) { const t0 = rayIn(p0, sn.d, o.q); if (t0 < Infinity && o.H > t0 * sn.tan) { lit = false; break; } } if (lit) n0++; }
                out.set(k, n0 * 0.5);
              }
              return out;
            };
            const mKey = mitteId !== undefined ? `r${mitteId}` : '';
            const mCells: number[] = []; for (let k = 0; k < N; k++) if (keyOf(k) === mKey) mCells.push(k);
            const lossOf = (sh: Map<number, number>) => mCells.length ? mCells.filter((k) => sunH[k] >= 2 && (sh.get(k) ?? sunH[k]) < 2).length / mCells.length : 0;
            let sh = sunWith(fh.first + (pf - 1) * fh.floor);
            /* Jury A (23:10): zusätzlich muss die Mitte danach mindestens 60 % Sonne ≥ 2 h behalten */
            const litOf = (sh0: Map<number, number>) => mCells.length ? mCells.filter((k) => (sh0.get(k) ?? sunH[k]) >= 2).length / mCells.length : 1;
            if (pf > 2 && (lossOf(sh) > 0.08 || litOf(sh) < 0.6)) { pf = 2; sh = sunWith(fh.first + (pf - 1) * fh.floor); }
            const sun0 = new Map<number, number>(); for (const k of sh.keys()) sun0.set(k, sunH[k]);
            const apply = (sh0: Map<number, number>) => {
              for (const [k, v] of sh0) sunH[k] = Math.min(sun0.get(k) ?? v, v);
              /* Kennwerte der Räume mit dem Schatten des Hauses */
              for (const sp of spaces) { const key = spaceKey.get(sp); let n0 = 0, s0 = 0; for (let k = 0; k < N; k++) if (keyOf(k) === key && !pip(at(k), q)) { n0++; if (sunH[k] >= 2) s0++; } if (n0) sp.sun2h = s0 / n0; }
            };
            apply(sh);
            const ow = openW;
            pavilion = { q, l: pl, f: pf, text: extras.length, set: (f: number) => {
              /* niedriger: Sonne aus dem Stand ohne Haus neu (sun0) */
              for (const [k, v] of sun0) sunH[k] = v;
              apply(sunWith(fh.first + (f - 1) * fh.floor));
              pavilion!.f = f;
              const ti = ideaText.findIndex((t) => t.startsWith(`Die ${fmt0(ow)} m breite Öffnung zur Straße fasst ein Gemeinschaftshaus`));
              if (ti >= 0) ideaText[ti] = `Die ${fmt0(ow)} m breite Öffnung zur Straße fasst ein Gemeinschaftshaus (${f} G, ${fmt0(pl)} m: Waschcafé, Werkstatt, Gästewohnung) in der Flucht der Häuser – es bleibt ein Tor von ${fmt0(ow - pl)} m in den Hof.`;
            } };
            extras.push(`Die ${fmt0(openW)} m breite Öffnung zur Straße fasst ein Gemeinschaftshaus (${pf} G, ${fmt0(pl)} m: Waschcafé, Werkstatt, Gästewohnung) in der Flucht der Häuser – es bleibt ein Tor von ${fmt0(openW - pl)} m in den Hof.`);
          }
        }
      }
    }
  }
  /* Gelenkplatz (Jury B R16, l-foermig/z-form): an einer einspringenden Ecke des Grundstücks, die in der Mitte liegt, ein kleiner
     gepflasterter Platz, der die beiden Arme der Mitte bindet – Bank, zwei Bäume, die Wege kreuzen dort */
  let gelenk: P | null = null;
  /* nicht beim Quartiersweg (hat seinen Platz an der Kreuzung) und nicht beim Rundweg */
  if (mitteId !== undefined && ideaKind !== 'rund' && ideaKind !== 'weg' && !ideaLabels.some((l) => l.t === 'Quartiersplatz')) {
    const sA = zone.reduce((t, p, i) => t + p.x * zone[(i + 1) % zone.length].y - zone[(i + 1) % zone.length].x * p.y, 0);
    for (let i = 0; i < zone.length; i++) {
      const a = zone[(i - 1 + zone.length) % zone.length], b = zone[i], c = zone[(i + 1) % zone.length];
      const cr = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
      if (cr * sA >= 0) continue; /* nur einspringende Ecken */
      const u1 = { x: a.x - b.x, y: a.y - b.y }, u2 = { x: c.x - b.x, y: c.y - b.y };
      const l1 = Math.hypot(u1.x, u1.y) || 1, l2 = Math.hypot(u2.x, u2.y) || 1;
      const ang = Math.acos(Math.max(-1, Math.min(1, (u1.x * u2.x + u1.y * u2.y) / (l1 * l2)))) * 180 / Math.PI;
      if (ang > 135 || Math.min(l1, l2) < 15) continue;
      /* Winkelhalbierende zeigt ins Innere (bei einspringender Ecke weg von beiden Kanten) */
      let bis = { x: -(u1.x / l1 + u2.x / l2), y: -(u1.y / l1 + u2.y / l2) };
      const bl = Math.hypot(bis.x, bis.y) || 1; bis = { x: bis.x / bl, y: bis.y / bl };
      const pc = { x: b.x + 11 * bis.x, y: b.y + 11 * bis.y };
      const kc = cellOf(pc);
      if (kc < 0 || label[kc] !== mitteId) continue;
      let n = 0;
      for (let k = 0; k < N; k++) if (g[k] === 1 && Math.hypot(at(k).x - pc.x, at(k).y - pc.y) < 6) { paved[k] = 1; noSwale[k] = 1; n++; }
      if (n * cell * cell < 60) continue;
      for (const sg of [-1, 1]) { const q = { x: pc.x + 7.5 * sg * bis.y, y: pc.y - 7.5 * sg * bis.x }; const k = cellOf(q); if (k >= 0 && g[k] === 1) ideaTrees.push(q); }
      for (let j = ideaTrees.length - 3; j >= 0; j--) if (Math.hypot(ideaTrees[j].x - pc.x, ideaTrees[j].y - pc.y) < 6.5) ideaTrees.splice(j, 1);
      ideaLabels.push({ p: { x: pc.x, y: pc.y + 1 }, t: 'Gelenkplatz' });
      gelenk = pc;
      extras.push(`Wo die Mitte um die Ecke geht, bindet ein kleiner Platz (${fmt0(n * cell * cell)} m²) mit Bank und Baumpaar beide Arme – die Wege kreuzen dort.`);
      break;
    }
  }
  if (extras.length) ideaText.push(...extras);
  if (commGarden) ideaText.push(`Der sonnige Randraum (${fmt0(commGarden.area)} m²) wird Gemeinschaftsgarten: ${commGarden.n} Hochbeete und ein Tisch – Nutzung statt Abstandsgrün.`);
  // Adressplatz (Jury B, Runde 3: „Quartiersbezug an den Rändern“): am Zugang der längsten erreichten Straße ein kleiner
  // gepflasterter Vorplatz mit zwei Bäumen und Bank – die Adresse des Ensembles; daneben Vorgärten vor den Straßenfassaden
  let address: P | null = null;
  if (streetPts.length) {
    let bi = 0;
    streetOf.forEach((st, i) => { if (Math.hypot(st.b.x - st.a.x, st.b.y - st.a.y) > Math.hypot(streetOf[bi].b.x - streetOf[bi].a.x, streetOf[bi].b.y - streetOf[bi].a.y)) bi = i; });
    let sp = streetPts[bi];
    /* Fahnengrundstück (Städtebaujury A, fahne): ist die Straße kurz (< 15 m) und führt ein schmaler Stiel nach innen, rückt der
       Adressplatz an das innere Ende des Stiels vor die Öffnung; an der Straße bleibt ein Torzeichen (Baumpaar) */
    let stem = 0;
    {
      const st0 = streetOf[bi], L0 = Math.hypot(st0.b.x - st0.a.x, st0.b.y - st0.a.y) || 1;
      if (L0 < 15) {
        const t0 = { x: (st0.b.x - st0.a.x) / L0, y: (st0.b.y - st0.a.y) / L0 };
        let n0 = { x: -t0.y, y: t0.x };
        const probeIn = (d: number) => cellOf({ x: sp.x + d * n0.x, y: sp.y + d * n0.y });
        if (probeIn(5) < 0 || g[probeIn(5)] === 0) n0 = { x: -n0.x, y: -n0.y };
        const widthAt = (d: number) => { const c = { x: sp.x + d * n0.x, y: sp.y + d * n0.y }; let w = 0; for (const sg of [-1, 1]) { let u = 0; while (u < 40) { const k = cellOf({ x: c.x + sg * (u + 0.5) * t0.x, y: c.y + sg * (u + 0.5) * t0.y }); if (k < 0 || g[k] !== 1) break; u += 0.5; } w += u; } return w; };
        let d = 4;
        while (d < 120 && widthAt(d) < 2 * L0 + 6) d += 1;
        if (d >= 20 && d < 120) {
          for (const sg of [-1, 1]) { const q = { x: sp.x + 3 * n0.x + sg * 3.5 * t0.x, y: sp.y + 3 * n0.y + sg * 3.5 * t0.y }; const k = cellOf(q); if (k >= 0 && g[k] === 1) ideaTrees.push(q); }
          /* Gasse statt Rasenstreifen (Jury B R16): eine Baumreihe längs des Wohnwegs, auf der breiteren Seite */
          for (let dd = 9; dd <= d - 8; dd += 8) for (const sg of [1, -1]) { const q = { x: sp.x + dd * n0.x + sg * (L0 / 2 - 2.5) * t0.x, y: sp.y + dd * n0.y + sg * (L0 / 2 - 2.5) * t0.y }; const k = cellOf(q); if (k >= 0 && g[k] === 1 && dB[k] >= 2) { ideaTrees.push(q); break; } }
          sp = { x: sp.x + (d - 4) * n0.x, y: sp.y + (d - 4) * n0.y };
          stem = d;
        }
      }
    }
    let n = 0;
    for (let k = 0; k < N; k++) if (g[k] === 1 && !reserve[k] && Math.hypot(at(k).x - sp.x, at(k).y - sp.y) < 7 && dB[k] >= 0.8) { paved[k] = 1; n++; }
    if (stem && n * cell * cell >= 20) ideaText.push(`Der ${fmt0(stem)} m lange Stiel ist der Wohnweg; eine Baumreihe macht ihn zur Gasse, der Adressplatz liegt an seinem inneren Ende vor der Öffnung, an der Straße markiert ein Baumpaar das Tor.`);
    if (n * cell * cell >= 20) {
      address = sp;
      for (let k = 0; k < N; k++) if (Math.hypot(at(k).x - sp.x, at(k).y - sp.y) < 10) noSwale[k] = 1;
      const st = streetOf[bi], L = Math.hypot(st.b.x - st.a.x, st.b.y - st.a.y) || 1, t = { x: (st.b.x - st.a.x) / L, y: (st.b.y - st.a.y) / L };
      for (const sg of [-1, 1]) { const q = { x: sp.x + sg * 4.5 * t.x, y: sp.y + sg * 4.5 * t.y }; const k = cellOf(q); if (k >= 0 && g[k] === 1 && dB[k] >= 2.5) ideaTrees.push(q); }
    }
  }
  // Blockrand an der Linie (Jury B, Runde 6, gross: „Straßenbezug fehlt“): ohne Vorplatz an der Straße liegt die Adresse auf der
  // Hofseite des Durchgangs, der der längsten Straße am nächsten ist – Ankunft, Bank, zwei Bäume
  if (!address && gates.length && streetOf.length) {
    let bi = 0;
    streetOf.forEach((st, i) => { if (Math.hypot(st.b.x - st.a.x, st.b.y - st.a.y) > Math.hypot(streetOf[bi].b.x - streetOf[bi].a.x, streetOf[bi].b.y - streetOf[bi].a.y)) bi = i; });
    const st = streetOf[bi];
    const dS = (p: P) => { const L2 = (st.b.x - st.a.x) ** 2 + (st.b.y - st.a.y) ** 2 || 1; const t = Math.max(0, Math.min(1, ((p.x - st.a.x) * (st.b.x - st.a.x) + (p.y - st.a.y) * (st.b.y - st.a.y)) / L2)); return Math.hypot(p.x - st.a.x - t * (st.b.x - st.a.x), p.y - st.a.y - t * (st.b.y - st.a.y)); };
    const ga = gates.reduce((b, x) => (Math.min(dS(x[0]), dS(x[x.length - 1])) < Math.min(dS(b[0]), dS(b[b.length - 1])) ? x : b));
    const inner = dS(ga[0]) > dS(ga[ga.length - 1]) ? ga[0] : ga[ga.length - 1];
    const outer = inner === ga[0] ? ga[ga.length - 1] : ga[0];
    const dl = Math.hypot(inner.x - outer.x, inner.y - outer.y) || 1, v = { x: (inner.x - outer.x) / dl, y: (inner.y - outer.y) / dl };
    const c = { x: inner.x + 4 * v.x, y: inner.y + 4 * v.y };
    let n = 0;
    const cellsA: number[] = [];
    for (let k = 0; k < N; k++) if (g[k] === 1 && !reserve[k] && Math.hypot(at(k).x - c.x, at(k).y - c.y) < 6 && dB[k] >= 0.5) cellsA.push(k);
    if (cellsA.length * cell * cell >= 20) {
      for (const k of cellsA) { paved[k] = 1; n++; }
      address = c;
      for (let k = 0; k < N; k++) if (Math.hypot(at(k).x - c.x, at(k).y - c.y) < 10) noSwale[k] = 1;
      const t = { x: -v.y, y: v.x };
      for (const sg of [-1, 1]) { const q = { x: c.x + sg * 4.5 * t.x, y: c.y + sg * 4.5 * t.y }; const k = cellOf(q); if (k >= 0 && g[k] === 1 && dB[k] >= 2.5) ideaTrees.push(q); }
    }
  }
  // Angerplatz (Jury B, Typregel Anger): Spiel und Gemeinschaft am Hofzugang, die Wiese bleibt zusammenhängend frei
  if (ideaKind === 'anger' && address && !playHint) playHint = address;
  // Fugenplatz (Jury B, Nachprüfung gross: „die Fuge ist kein Ort“): liegt die Adresse in einer Öffnung zwischen zwei Häusern
  // (10–30 m breit), wird die Fuge in voller Breite bis 20 m hinter die Bauflucht gepflastert; dahinter bleibt eine Blickachse
  // zur Mitte frei von Mulden, Rinnen und Bäumen, die freie Wiese reicht bis an den Platz
  const axis = new Uint8Array(N);
  const axisCore = new Uint8Array(N); // Mittelstreifen der Achse: hier keine Bäume (die Fugenkanten tragen die Baumgruppe)
  let fuge: { w: number; d: number } | null = null;
  const kitaCell = new Uint8Array(N);
  const heads: { c: P; t: P; n: P; d: number; name: string }[] = [];
  let kitaG: { q: P[]; m2: number } | null = null; // Außenspielfläche der Kita (Städtebaujury A: eingezäunt, hinter dem Kopf, nicht auf Platz und Achse) // Fugenköpfe mit öffentlichem EG (Städtebaujury A)
  /* auch bei offeneren Figuren (Winkel, Vielecke), wenn der Hof groß genug ist (Städtebaujury A, Schluss: Adressplatz mit Köpfen übertragen) */
  if (address && streetOf.length && mSp && (mSp.framed >= 0.6 || (mSp.framed >= 0.4 && mSp.dia >= 36))) {
    let bi = 0;
    streetOf.forEach((st, i) => { if (Math.hypot(st.b.x - st.a.x, st.b.y - st.a.y) > Math.hypot(streetOf[bi].b.x - streetOf[bi].a.x, streetOf[bi].b.y - streetOf[bi].a.y)) bi = i; });
    const st = streetOf[bi], Ls = Math.hypot(st.b.x - st.a.x, st.b.y - st.a.y) || 1;
    const t = { x: (st.b.x - st.a.x) / Ls, y: (st.b.y - st.a.y) / Ls };
    let nn = { x: -t.y, y: t.x };
    const s0 = (address.x - st.a.x) * t.x + (address.y - st.a.y) * t.y;
    const base0 = { x: st.a.x + s0 * t.x, y: st.a.y + s0 * t.y };
    if ((mSp.centre.x - base0.x) * nn.x + (mSp.centre.y - base0.y) * nn.y < 0) nn = { x: -nn.x, y: -nn.y };
    const free = (p: P) => { const k = cellOf(p); return k >= 0 && g[k] === 1; };
    const built = (p: P) => { const k = cellOf(p); return k >= 0 && g[k] === 2; };
    const probe = { x: base0.x + 6 * nn.x, y: base0.y + 6 * nn.y };
    let lft = 0, rgt = 0;
    while (lft < 40 && free({ x: probe.x - lft * t.x, y: probe.y - lft * t.y })) lft += 0.5;
    while (rgt < 40 && free({ x: probe.x + rgt * t.x, y: probe.y + rgt * t.y })) rgt += 0.5;
    const wF = lft + rgt;
    if (lft < 40 && rgt < 40 && wF >= 10 && wF <= 30 && built({ x: probe.x - (lft + 1) * t.x, y: probe.y - (lft + 1) * t.y }) && built({ x: probe.x + (rgt + 1) * t.x, y: probe.y + (rgt + 1) * t.y })) {
      const base = { x: base0.x + ((rgt - lft) / 2) * t.x, y: base0.y + ((rgt - lft) / 2) * t.y };
      // Tiefe der Häuser neben der Fuge
      let dd = 6;
      while (dd < 40 && (built({ x: base.x + dd * nn.x - (wF / 2 + 1) * t.x, y: base.y + dd * nn.y - (wF / 2 + 1) * t.y }) || built({ x: base.x + dd * nn.x + (wF / 2 + 1) * t.x, y: base.y + dd * nn.y + (wF / 2 + 1) * t.y }))) dd += 0.5;
      /* die Köpfe müssen ganz im Haus liegen (schräge Fuge bei stumpf-eck: der Kopf ragte hinaus) */
      const headIn = [-1, 1].every((sg) => [0.15, 0.5, 0.85].every((fa) => [-3, 0, 3].every((dt) => built({ x: base.x + fa * dd * nn.x + (sg * (wF / 2 + 4) + dt) * t.x, y: base.y + fa * dd * nn.y + (sg * (wF / 2 + 4) + dt) * t.y }))));
      const fugeOk = mSp.framed >= 0.6 || headIn;
      // Platztiefe hinter der Flucht höchstens ein Drittel des Hofdurchmessers (Jury: 33 m teilten den 43-m-Hof)
      const D = dd + Math.max(8, Math.min(20, mSp.dia / 3));
      let n = 0;
      for (let k = 0; k < N && fugeOk; k++) {
        if (g[k] !== 1) continue;
        const p = at(k), a = (p.x - base.x) * nn.x + (p.y - base.y) * nn.y, b = (p.x - base.x) * t.x + (p.y - base.y) * t.y;
        if (a < 0) continue;
        if (a <= D && Math.abs(b) <= wF / 2 && !reserve[k]) { paved[k] = 1; n++; }
        if (a <= 90 && Math.abs(b) <= wF / 2 + 2) { axis[k] = 1; noSwale[k] = 1; }
        if (a <= 90 && Math.abs(b) <= Math.max(4, wF / 2 - 4)) axisCore[k] = 1;
      }
      if (n * cell * cell >= 100 && fugeOk) {
        fuge = { w: wF, d: D };
        // Köpfe an der Fuge: öffentliches EG auf ganzer Haustiefe zum Platz (Städtebaujury A: „Kopfbau mit Café, Kita, Gemeinschaftsraum fasst den Adressplatz“)
        (['Café', 'Kita'] as const).forEach((name, i) => { const sg = i ? 1 : -1; heads.push({ c: { x: base.x + (dd / 2) * nn.x + sg * (wF / 2 + 4) * t.x, y: base.y + (dd / 2) * nn.y + sg * (wF / 2 + 4) * t.y }, t, n: nn, d: dd, name }); });
        /* Kita-Garten hinter dem Kita-Kopf; steht dort ein Flügel, auf der anderen Seite der Fuge (Café und Kita tauschen) */
        for (const sg of [1, -1]) {
          if (kitaG) break;
          const ts = { x: sg * t.x, y: sg * t.y };
          const u0 = wF / 2 + 3, v0 = dd + 1;
          let u1 = wF / 2 + 21, v1 = dd + 23;
          /* der Garten endet vor den Häusern (u-foermig: das Rechteck lag halb im Nachbarflügel) */
          const hitB = (uA: number, uB: number, vA: number, vB: number) => { for (let uu = uA; uu <= uB; uu += 0.5) for (let vv = vA; vv <= vB; vv += 0.5) if (built({ x: base.x + vv * nn.x + uu * ts.x, y: base.y + vv * nn.y + uu * ts.y })) return true; return false; };
          while (u1 - u0 > 12 && hitB(u0, u1 + 1, v0, v1)) u1 -= 1;
          while (v1 - v0 > 12 && hitB(u0, u1 + 1, v0, v1 + 1)) v1 -= 1;
          let m2 = 0;
          const inR = (p: P) => { const a = (p.x - base.x) * nn.x + (p.y - base.y) * nn.y, b = (p.x - base.x) * ts.x + (p.y - base.y) * ts.y; return a >= v0 - 3 && a <= v1 + 3 && b >= u0 - 3 && b <= u1 + 3; };
          const pathHit = ideaPaths.some((pa) => pa.pts.some(inR)) || paths.some((pa) => pa.some(inR));
          for (let k = 0; k < N && !pathHit; k++) {
            if (g[k] !== 1) continue;
            const p = at(k), a = (p.x - base.x) * nn.x + (p.y - base.y) * nn.y, b = (p.x - base.x) * ts.x + (p.y - base.y) * ts.y;
            if (a >= v0 && a <= v1 && b >= u0 && b <= u1 && !axis[k] && !reserve[k]) { reserve[k] = 1; noSwale[k] = 1; kitaCell[k] = 1; m2 += cell * cell; }
          }
          if (m2 >= 200) {
            kitaG = { q: [[u0, v0], [u1, v0], [u1, v1], [u0, v1]].map(([u, v]) => ({ x: base.x + v * nn.x + u * ts.x, y: base.y + v * nn.y + u * ts.y })), m2 };
            for (const arr of [ideaTrees, obstTrees]) for (let i = arr.length - 1; i >= 0; i--) { const k = cellOf(arr[i]); if (k >= 0 && kitaCell[k]) arr.splice(i, 1); }
            if (sg < 0) heads.forEach((hd) => { if (hd.name === 'Café' || hd.name === 'Kita') hd.name = hd.name === 'Café' ? 'Kita' : 'Café'; });
          } else kitaCell.fill(0);
        }
        address = { x: base.x + (D / 2) * nn.x, y: base.y + (D / 2) * nn.y };
        for (const arr of [ideaTrees, obstTrees]) for (let i = arr.length - 1; i >= 0; i--) { const k = cellOf(arr[i]); if (k >= 0 && axisCore[k]) arr.splice(i, 1); }
        // Baumgruppe an beiden Fugenkanten des Platzes (Jury: „leeres Pflasterrechteck“), Achse bleibt frei
        for (const sg of [-1, 1]) for (let a = dd + 2; a <= D - 2; a += 6) { const q = { x: base.x + a * nn.x + sg * (wF / 2 - 2) * t.x, y: base.y + a * nn.y + sg * (wF / 2 - 2) * t.y }; const k = cellOf(q); if (k >= 0 && g[k] === 1 && !axisCore[k]) ideaTrees.push(q); }
        // zwei Bäume an den hinteren Ecken des Platzes, außerhalb der Achse
        for (const sg of [-1, 1]) { const q = { x: base.x + (D - 3) * nn.x + sg * (wF / 2 + 3) * t.x, y: base.y + (D - 3) * nn.y + sg * (wF / 2 + 3) * t.y }; const k = cellOf(q); if (k >= 0 && g[k] === 1 && !axis[k]) ideaTrees.push(q); }
      }
    }
  }
  if (!ideaTitle) { ideaTitle = 'Gemeinschaftsgarten'; ideaText.push('Kleiner Hof: ein gemeinsamer Garten mit Spiel und Sitzplatz.'); }

  // Nutzungen (Jury 15.12.2026: „Freiraumkonzept“): Mietergärten vor den EG-Fassaden an der Mitte/Randräumen (bis 4 m, besonnt),
  // Spielplatz an der sonnigsten Stelle der Mitte (≥ 8 m vor Fassaden), Bäume: Straßenreihe in der Vorzone, Haine im Schatten
  const onPath = new Uint8Array(N);
  for (const pa of paths) for (const p of pa) { const i = Math.floor((p.x - x0) / cell), j = Math.floor((p.y - y0) / cell); for (let dj = -2; dj <= 2; dj++) for (let di = -2; di <= 2; di++) { const m = (j + dj) * nx + i + di; if (m >= 0 && m < N) onPath[m] = 1; } }
  const kindAt = (k: number) => (g[k] !== 1 ? null : nearStreet[k] ? 'vorzone' : label[k] >= 0 ? kindOf.get(label[k]) : 'rest');
  const garden = new Uint8Array(N);
  let gardens = 0;
  // Hofzugänge (Jury: Gartenring ohne Lücken): alle ~24 m entlang jeder Fassade eine 3-m-Lücke vom Haus in den Hof
  const doorCell = (p: P) => parts.some((o) => o.q.some((a, i) => { const b = o.q[(i + 1) % o.q.length]; const L = Math.hypot(b.x - a.x, b.y - a.y); if (L < 12) return false; const t = ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / L; if (t < 0 || t > L) return false; const off = Math.abs(((p.x - a.x) * (b.y - a.y) - (p.y - a.y) * (b.x - a.x)) / L); if (off > 5) return false; const n = Math.max(1, Math.round(L / 24)); for (let j = 0; j < n; j++) if (Math.abs(t - ((j + 0.5) * L) / n) < 1.5) return true; return false; }));
  for (let k = 0; k < N; k++) { const kd = kindAt(k); if ((kd === 'mitte' || kd === 'rand') && dB[k] <= 4 && sunH[k] >= 2 && !onPath[k] && !paved[k] && !doorCell(at(k))) { garden[k] = 1; gardens += cell * cell; } }
  let play: { c: P; r: number } | null = null;
  if (mitteId !== undefined) {
    const mArea = [...label].filter((l) => l === mitteId).length * cell * cell;
    const r = Math.sqrt(Math.min(400, Math.max(80, 0.06 * mArea)) / Math.PI);
    let best = -1, bs = -Infinity;
    let mx = 0, my = 0, mn = 0;
    for (let k = 0; k < N; k++) if (label[k] === mitteId) { const pk = at(k); mx += pk.x; my += pk.y; mn++; }
    const mc = { x: mx / Math.max(1, mn), y: my / Math.max(1, mn) };
    const ref = playHint ?? mc;
    let relax = false;
    // Fassadenpunkte > 50 m von der Straße brauchen eine FW-Aufstellfläche davor: dort kein Spielplatz (raute: Spielplatz verstellte die Zufahrt)
    const farPts: P[] = streets.length ? houses.flatMap((h) => h.bars.flatMap((q) => q.filter((p) => Math.min(...streets.map((st) => segD(p, st.a, st.b))) > 50))) : [];
    const okPlay = (k: number) => { if (relax) return true; const p = at(k); if (streetOpen && Math.hypot(p.x - streetOpen.c.x, p.y - streetOpen.c.y) < streetOpen.r + r + 4) return false; if (gelenk && Math.hypot(p.x - gelenk.x, p.y - gelenk.y) < r + 8) return false; if (farPts.some((f) => Math.hypot(f.x - p.x, f.y - p.y) < 16 + r)) return false; /* nicht im Durchgang (u-foermig, Jury B R12) */ if (gates.some((ga) => ga.some((q) => Math.hypot(q.x - p.x, q.y - p.y) < r + 10))) return false; for (const [dx, dy] of [[r + 1.5, 0], [-r - 1.5, 0], [0, r + 1.5], [0, -r - 1.5], [0, 0], [0.7 * r, 0.7 * r], [-0.7 * r, 0.7 * r], [0.7 * r, -0.7 * r], [-0.7 * r, -0.7 * r]]) { const m = cellOf({ x: p.x + dx, y: p.y + dy }); if (m >= 0 && (reserve[m] || (fuge && axis[m]))) return false; } return true; };
    for (let k = 0; k < N; k++) if (label[k] === mitteId && dB[k] >= (ideaKind === 'obst' ? 5 : 8) + r && dE[k] >= r + 6 && !onPath[k] && !paved[k] && okPlay(k)) { /* Obstwiese: Spiel an den Rand der Wiese, nicht in die Mitte (siebeneck, Jury B R12) */ const pk = at(k); if (ideaKind === 'obst' && address && Math.hypot(pk.x - address.x, pk.y - address.y) < 24 + r) continue; const sc = (ideaKind === 'obst' ? -0.08 * dB[k] + (address ? 0.02 * Math.hypot(pk.x - address.x, pk.y - address.y) : 0) : 0.02 * Math.min(dB[k], 20)) + sunH[k] - (ideaKind === 'obst' ? 0 : 0.04) * Math.hypot(pk.x - ref.x, pk.y - ref.y) * (sunTerrace ? 8 : playHint ? 3 : 1); if (sc > bs) { bs = sc; best = k; } }
    if (best < 0) for (let k = 0; k < N; k++) if (label[k] === mitteId && dB[k] >= 4 + r && dE[k] >= r + 3 && !paved[k] && okPlay(k)) { const sc = sunH[k] + 0.02 * dB[k] - ((ideaKind === 'anger' || sunTerrace) && playHint ? 0.12 * Math.hypot(at(k).x - playHint.x, at(k).y - playHint.y) : 0); if (sc > bs) { bs = sc; best = k; } }
    // Rundhof: außen am Ring, abseits von Öffnung und Adresse – nie auf der Rundwiese (Ring mit einer Fuge, Jury B R10)
    if (best < 0 && ringAt) { const ra = ringAt; for (let k = 0; k < N; k++) { if (label[k] !== mitteId || dB[k] < 3 + r || dE[k] < r + 3 || paved[k] || onPath[k]) continue; const pk = at(k); if (Math.hypot(pk.x - ra.c.x, pk.y - ra.c.y) < ra.R + 3 + r) continue; const offAxis = address ? segD(pk, address, ra.c) : 99; if (offAxis < r + 2) continue; /* Fugenplatz frei (Jury B R11): nicht in der Öffnung */ if (southOpen && Math.hypot(pk.x - southOpen.c.x, pk.y - southOpen.c.y) < southOpen.r + r + 4) continue; if (address && Math.hypot(pk.x - address.x, pk.y - address.y) < 25 + r) continue; /* Sichtachse Adresse → Rundwiese frei (Jury A) */ const sc = sunH[k] + 0.02 * dB[k] - (address ? 0.02 * Math.max(0, 20 - Math.hypot(pk.x - address.x, pk.y - address.y)) : 0); if (sc > bs) { bs = sc; best = k; } } }
    // sonst im Ring (Jury B R11): am Rand der Rundwiese, gegenüber der Öffnung – die Wiese bleibt in der Mitte frei
    if (best < 0 && ringAt) { const ra = ringAt; for (let k = 0; k < N; k++) { if (label[k] !== mitteId || paved[k] || onPath[k]) continue; const pk = at(k), rc = Math.hypot(pk.x - ra.c.x, pk.y - ra.c.y); if (rc > ra.R - 4 - r || rc < ra.R - 8 - r) continue; const sc = sunH[k] + (address ? 0.05 * Math.hypot(pk.x - address.x, pk.y - address.y) : 0); if (sc > bs) { bs = sc; best = k; } } }
    // kleine Mitte: Kleinkinderspiel ≥ 1 m von der Grenze
    if (best < 0) for (let k = 0; k < N; k++) if (label[k] === mitteId && dB[k] >= 3 + r && dE[k] >= r + 1 && okPlay(k)) { const sc = sunH[k] + 0.02 * dB[k]; if (sc > bs) { bs = sc; best = k; } }
    // Idee lässt keinen Platz: am Rand der freigehaltenen Fläche, so nah am Rand wie möglich
    if (best < 0 && !(ideaKind === 'obst' || ideaKind === 'rund')) { relax = true; for (let k = 0; k < N; k++) if (label[k] === mitteId && dB[k] >= 4 + r && dE[k] >= r + 3 && !paved[k]) { const sc = sunH[k] - 0.05 * dB[k] - ((ideaKind === 'anger' || sunTerrace) && playHint ? 0.12 * Math.hypot(at(k).x - playHint.x, at(k).y - playHint.y) : 0); if (sc > bs) { bs = sc; best = k; } } }
    if (best >= 0) play = { c: at(best), r };
    /* Jury B (23:15, streifen): der Spielplatz liegt nicht im Mittagsschatten des Lückenbaus (Abstand ≥ 1,25 × Höhe), sonst nur 2 G */
    if (play && pavilion && pavilion.f > 2) {
      const pq = pavilion.q, Hp = fh.first + (pavilion.f - 1) * fh.floor, pc0 = play.c;
      const dp = Math.min(...pq.map((a, i) => segD(pc0, a, pq[(i + 1) % pq.length])));
      if (dp < play.r + 1.25 * Hp) pavilion.set(2);
    }
    if (play && ideaKind === 'anger' && playHint && Math.hypot(play.c.x - playHint.x, play.c.y - playHint.y) < 40) { ideaLabels.push({ p: { x: play.c.x, y: play.c.y - play.r - 3 }, t: 'Angerplatz' }); ideaText.push('Spiel und Gemeinschaft bilden am Hofzugang den Angerplatz – wer ankommt, ist gleich mittendrin; die Wiese dahinter bleibt ganz frei.'); }
    // ohne Platz in der Mitte: Kleinkinderspiel (r 4 m) im besten besonnten Freiraum außerhalb der Vorzone
    if (best < 0) {
      const r2 = 4;
      for (let k = 0; k < N; k++) { const kd = kindAt(k); if ((kd === 'mitte' || kd === 'rand' || kd === 'rest') && dB[k] >= 2 + r2 && dE[k] >= r2 + 1 && !paved[k] && !onPath[k] && !reserve[k]) { const sc = sunH[k] + 0.02 * dB[k]; if (sc > bs) { bs = sc; best = k; } } }
      if (best >= 0) play = { c: at(best), r: r2 };
    }
  }
  const trees: P[] = [];
  // Baumgruppen statt Raster (Jury): Felder von 16 m, jedes dritte bleibt Lichtung
  const clump = (p: P) => (Math.floor((p.x - x0) / 16) + 2 * Math.floor((p.y - y0) / 16)) % 3 !== 2;
  const spaced = (p: P, d: number) => trees.every((t) => Math.hypot(t.x - p.x, t.y - p.y) >= d) && (!play || Math.hypot(play.c.x - p.x, play.c.y - p.y) >= play.r + 4);
  for (let k = 0; k < N; k++) if (kindAt(k) === 'vorzone' && dB[k] >= 4 && !onPath[k] && !paved[k]) { const p = at(k), ds = Math.min(...streets.map((st) => segD(p, st.a, st.b)), Infinity); if (ds >= 1.5 && ds <= 3 && spaced(p, 10)) trees.push(p); }
  for (const t of ideaTrees) if (!play || Math.hypot(play.c.x - t.x, play.c.y - t.y) >= play.r + 3) trees.push(t);
  if (ideaKind !== 'hain') for (let k = 0; k < N; k++) { const kd = kindAt(k); if ((kd === 'mitte' || kd === 'rand' || kd === 'rest') && sunH[k] < 2 && dB[k] >= 7 && dE[k] >= 4 && !onPath[k] && !reserve[k] && clump(at(k)) && spaced(at(k), 9)) trees.push(at(k)); }
  // Infrastruktur (Jury: Müll, Fahrrad, Feuerwehr, Regenwasser)
  // je Haus: Wohnungen ≈ BGF·0,8/75 m²; Müllplatz 1 m² je WE (≥ 6 m²) und Fahrrad 1,5 m² je Platz, 2 Plätze je WE,
  // auf der freien Fläche am nächsten zur Straße beim Haus; Feuerwehr: Fassade > 50 m von der Straße braucht Zufahrt (3,5 m)
  const svc: { c: P; w: number; h: number; kind: 'muell' | 'rad' }[] = [];
  const fire: P[][] = [];
  const fireArea: P[] = [];
  const fireAng: number[] = []; // Drehung der Aufstellfläche (0 = 12 m waagrecht)
  const inFW = (q: P, ax: number, ay: number) => fireArea.some((f, i) => { const c = Math.cos(fireAng[i] || 0), sn = Math.sin(fireAng[i] || 0), dx = q.x - f.x, dy = q.y - f.y; return Math.abs(dx * c + dy * sn) < ax && Math.abs(-dx * sn + dy * c) < ay; });
  const indoorBins: P[] = [];
  let bikesIn = 0;
  const fireNo: P[] = [];
  let fireHof = 0;
  let reachCache: Uint8Array | null = null;
  const fireParent = new Int32Array(N).fill(-2);
  const fireRoutes: P[][] = [];
  const rectFree = (k: number, w: number, h: number) => { const i0 = k % nx, j0 = (k / nx) | 0, rw = Math.ceil(w / 2 / cell), rh = Math.ceil(h / 2 / cell); for (let dj = -rh; dj <= rh; dj++) for (let di = -rw; di <= rw; di++) { const i = i0 + di, j = j0 + dj; if (i < 0 || j < 0 || i >= nx || j >= ny) return false; const m = j * nx + i; if (g[m] !== 1 || garden[m] || paved[m]) return false; if (play && Math.hypot(at(m).x - play.c.x, at(m).y - play.c.y) < play.r + 1.5) return false; } return true; };
  // Aufstellfläche gedreht (nach der Fassade): Rechteck w × h um c, Winkel ang – alle Zellen frei wie rectFree
  const rotFree = (c: P, w: number, h: number, ang: number) => { const ux = Math.cos(ang), uy = Math.sin(ang); for (let a = -w / 2; a <= w / 2 + 1e-6; a += cell) for (let b = -h / 2; b <= h / 2 + 1e-6; b += cell) { const p = { x: c.x + a * ux - b * uy, y: c.y + a * uy + b * ux }, m = cellOf(p); if (m < 0 || g[m] !== 1 || garden[m] || paved[m]) return false; if (play && Math.hypot(p.x - play.c.x, p.y - play.c.y) < play.r + 1.5) return false; } return true; };
  // befahrbar: freie Zellen ≥ 1,75 m von Haus und Grenze (3,5 m Breite) und Durchgangszellen; Start an der Straße
  const fireReach = () => {
    if (reachCache) return reachCache;
    const r = new Uint8Array(N);
    const gateCell = new Uint8Array(N);
    for (const ga of gates) for (const p of ga) { const i = Math.floor((p.x - x0) / cell), j = Math.floor((p.y - y0) / cell); for (let dj = -2; dj <= 2; dj++) for (let di = -2; di <= 2; di++) { const m = (j + dj) * nx + i + di; if (m >= 0 && m < N) gateCell[m] = 1; } }
    // nicht durch Mietergärten (Jury)
    // nie über den Spielplatz (eck-schief: Rasengitter quer durch den Spielring)
    const onPlay = (k: number) => !!play && Math.hypot(at(k).x - play.c.x, at(k).y - play.c.y) < play.r + 0.5;
    const ok = (k: number) => ((g[k] === 1 && !garden[k] && dB[k] >= 1.75 && dE[k] >= 1.75) || (gateCell[k] && g[k] !== 0)) && !onPlay(k);
    const q: number[] = [];
    for (let k = 0; k < N; k++) if (ok(k) && streets.some((st) => segD(at(k), st.a, st.b) <= 4)) { r[k] = 1; fireParent[k] = -1; q.push(k); }
    // freie Wiese der Idee (Anger, Rundwiese, Festwiese) erst zuletzt queren (Jury: Zufahrt zerschnitt die Festwiese)
    const lawn = (k: number) => !!reserve[k] && (ideaKind === 'anger' || ideaKind === 'rund' || ideaKind === 'obst') && !paved[k];
    let later: number[] = [];
    for (;;) {
      for (let h = 0; h < q.length; h++) { const k = q[h], i = k % nx; for (const m of [i > 0 ? k - 1 : -1, i < nx - 1 ? k + 1 : -1, k - nx, k + nx]) if (m >= 0 && m < N && !r[m] && ok(m)) { if (lawn(m)) { if (fireParent[m] === -2) { fireParent[m] = k; later.push(m); } continue; } r[m] = 1; fireParent[m] = k; q.push(m); } }
      const nxt = later.filter((m) => !r[m]);
      later = [];
      if (!nxt.length) break;
      q.length = 0;
      for (const m of nxt) { r[m] = 1; q.push(m); }
    }
    return (reachCache = r);
  };
  let units = 0;
  const occ = new Uint8Array(N);
  for (let k = 0; k < N; k++) if (paved[k] || reserve[k] || (address && Math.hypot(at(k).x - address.x, at(k).y - address.y) < 14)) occ[k] = 1;
  const fits = (k: number, w: number, h: number) => { const i0 = k % nx, j0 = (k / nx) | 0, rw = Math.ceil(w / 2 / cell), rh = Math.ceil(h / 2 / cell); for (let dj = -rh; dj <= rh; dj++) for (let di = -rw; di <= rw; di++) { const i = i0 + di, j = j0 + dj; if (i < 0 || j < 0 || i >= nx || j >= ny) return false; const m = j * nx + i; if (g[m] !== 1 || occ[m] || garden[m] || dB[m] < 0.5) return false; } return true; };
  let soPad = 1;
  let maxDs = 15;
  const near = (hq: P[][], need: (k: number) => boolean, w = 0, h = 0) => {
    let best = -1, bd = Infinity;
    for (let k = 0; k < N; k++) {
      if (!need(k) || occ[k] || onPath[k] || garden[k] || !fits(k, w, h)) continue;
      const p = at(k);
      if (address && Math.hypot(p.x - address.x, p.y - address.y) < 12) continue; /* nicht an die Adresse (Städtebaujury A: Müll und Rad belasten den Zugang) */
      if (spitzC && Math.hypot(p.x - spitzC.x, p.y - spitzC.y) < 16) continue; if (streetOpen && Math.hypot(p.x - streetOpen.c.x, p.y - streetOpen.c.y) < soPad * (streetOpen.r + 4) && Math.min(...streets.map((st) => segD(p, st.a, st.b)), 1e6) > 10) continue; /* Öffnung zur Straße frei, an der Straßenkante (Vorzone) bleibt Platz (lang-quer, Jury B R15) */ // Müll/Rad nicht in den Spitzgarten (raute, Jury B R13)
      const dh = Math.min(...hq.flatMap((q) => q.map((a, i) => segD(p, a, q[(i + 1) % q.length]))));
      if (dh > 30 || dh < 1.5) continue;
      const ds = Math.min(...streets.map((st) => segD(p, st.a, st.b)), 1e6);
      // Müllabfuhr: höchstens 15 m Weg ab der Straße (Jury)
      if (streets.length && ds > maxDs) continue;
      if (ds > 15) { /* weiter als 15 m nur mit freiem Blick zur Straße (kein Haus dazwischen) */ const st = streets.reduce((m, e) => (segD(p, e.a, e.b) < segD(p, m.a, m.b) ? e : m)); const L2 = (st.b.x - st.a.x) ** 2 + (st.b.y - st.a.y) ** 2 || 1; const t = Math.max(0, Math.min(1, ((p.x - st.a.x) * (st.b.x - st.a.x) + (p.y - st.a.y) * (st.b.y - st.a.y)) / L2)); const ft = { x: st.a.x + t * (st.b.x - st.a.x), y: st.a.y + t * (st.b.y - st.a.y) }; let hit = false; for (let u = 0.1; u <= 1 && !hit; u += 0.1) { const q = { x: p.x + u * (ft.x - p.x), y: p.y + u * (ft.y - p.y) }; if (houses.some((hh) => hh.bars.some((b) => pip(q, b)))) hit = true; } if (hit) continue; }
      const d = ds + 0.3 * dh;
      if (d < bd) { bd = d; best = k; }
    }
    return best;
  };
  const block = (c: P, w: number) => { const i0 = Math.floor((c.x - x0) / cell), j0 = Math.floor((c.y - y0) / cell); const R = Math.ceil(w / cell); for (let dj = -R; dj <= R; dj++) for (let di = -R; di <= R; di++) { const m = (j0 + dj) * nx + i0 + di; if (m >= 0 && m < N) occ[m] = 1; } };
  for (const h of houses) {
    const area = h.bars.reduce((t, q) => t + Math.abs(q.reduce((a, p, i) => a + p.x * q[(i + 1) % q.length].y - q[(i + 1) % q.length].x * p.y, 0) / 2), 0);
    const we = Math.max(1, Math.round((area * h.floors * 0.8) / 75));
    units += we;
    /* kleines Grundstück (< 1.500 m²): Müll und Rad ins EG, die Vorzone bleibt Adresse (Städtebaujury A, klein) */
    const free1 = (k: number) => zoneArea >= 1500 && g[k] === 1 && dE[k] >= 1 && !wegEingang.some((e) => Math.hypot(at(k).x - e.x, at(k).y - e.y) < 12);
    { const a = Math.max(6, Math.min(30, we)); const w = Math.sqrt(a * 1.5), hh = a / w; /* Müll nicht an den Spielplatz (Jury B, knick-streifen), sonst ins EG */ const freeM = (k: number) => free1(k) && (!play || Math.hypot(at(k).x - play.c.x, at(k).y - play.c.y) > play.r + 10); const km = near(h.bars, freeM, w, hh); if (km >= 0) { svc.push({ c: at(km), w, h: hh, kind: 'muell' }); block(at(km), Math.max(w, hh) / 2 + 1.5); }
      else if (streets.length) {
        // Blockrand an der Straße: Müllraum im EG, an der straßennächsten Fassadenstelle
        let bp: P | null = null, bd = Infinity;
        for (const q of h.bars) q.forEach((a, i) => { const b = q[(i + 1) % q.length]; const m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }; const d = Math.min(...streets.map((st) => segD(m, st.a, st.b))); if (d < bd) { bd = d; bp = m; } });
        if (bp && bd <= 15) indoorBins.push(bp);
      } }
    // Besucher-Radplätze außen (≤ 40 m²), die übrigen im Haus/UG
    { const a = Math.min(40, 1.5 * 2 * we); const w = Math.max(4, Math.min(12, a / 2.5)), hh = a / w; let kr = near(h.bars, free1, w, hh); if (kr < 0 && streetOpen) { maxDs = 25; kr = near(h.bars, (k) => free1(k) && label[k] !== mitteId, w, hh); maxDs = 15; } /* Rad darf weiter von der Straße weg als Müll (keine Abfuhr), nur mit Blick zur Straße */ if (kr < 0) bikesIn++; /* sonst Besucher-Rad im EG (Städtebaujury A: nicht an die Adresse, nicht in die Mitte) */ if (kr >= 0) { svc.push({ c: at(kr), w, h: hh, kind: 'rad' }); block(at(kr), Math.max(w, hh) / 2 + 1.5); } }
    // Feuerwehr: Fassadenpunkte weiter als 50 m von jeder Straße
    if (streets.length) {
      let far: P | null = null, fd = 50;
      for (const q of h.bars) for (const p of q) { const ds = Math.min(...streets.map((st) => segD(p, st.a, st.b))); if (ds > fd) { fd = ds; far = p; } }
      if (far) {
        // kürzeste Wegzelle zur Fassade: Zelle mit kleinstem Abstand zum fernen Punkt auf einem Weg, sonst Luftlinie zur nächsten Straße
        fire.push([far]);
        // Aufstellfläche 7 × 12 m vor der fernen Fassade (Bewegungsfläche), auf freier Fläche
        // nur Flächen, die über eine befahrbare Fläche (≥ 3,5 m breit, im Grundstück) oder einen Durchgang von der Straße erreichbar sind
        { const reach = fireReach(); let best = -1, bd = Infinity; for (let k = 0; k < N; k++) { if (!reach[k] || dB[k] < 3.5 || dB[k] > 9 || dE[k] < 6.5 || !rectFree(k, 12, 7)) continue; const d = Math.hypot(at(k).x - far.x, at(k).y - far.y); if (d < bd) { bd = d; best = k; } } let bAng = 0;
          /* sonst gedreht, längs der nächsten Fassade (schräge Häuser, Gärten davor): Freiraumjury B R11 – baulicher Rettungsweg nur, wo wirklich kein Platz ist */
          if (best < 0 || bd >= 25) for (let k = 0; k < N; k++) { if (!reach[k] || dB[k] < 3.5 || dB[k] > 9 || dE[k] < 6.5) continue; const pk = at(k), d = Math.hypot(pk.x - far.x, pk.y - far.y); if (d >= 25 || d >= bd) continue; let fa = 0, fdist = Infinity; for (const q of h.bars) q.forEach((a, i) => { const b = q[(i + 1) % q.length], dd = segD(pk, a, b); if (dd < fdist) { fdist = dd; fa = Math.atan2(b.y - a.y, b.x - a.x); } }); for (const ang of [fa, fa + Math.PI / 12, fa - Math.PI / 12]) if (rotFree(pk, 12, 7, ang)) { bd = d; best = k; bAng = ang; break; } }
          /* sonst von der Hofseite (durchgesteckte Wohnungen, Haustiefe ≤ 14 m): Aufstellfläche vor derselben Hauswand, ≤ 25 m + Haustiefe vom fernen Eck */
          let viaHof = false;
          /* nur an einem Hausende (Stirn): dort ist die Eckwohnung durchgesteckt; an Winkel- und Gehrungsecken nicht (Jury B R14) */ const endCorner = h.bars.filter((q) => q.some((v) => Math.hypot(v.x - far.x, v.y - far.y) < 0.5)).length === 1 && !h.bars.some((q) => q.some((v) => Math.hypot(v.x - far.x, v.y - far.y) >= 0.5 && Math.hypot(v.x - far.x, v.y - far.y) < 3));
          if ((best < 0 || bd >= 25) && endCorner && (h.widths ?? []).every((w) => w <= 14)) { const hd = Math.max(...(h.widths ?? [12])); for (let k = 0; k < N; k++) { if (!reach[k] || dB[k] < 3.5 || dB[k] > 9 || dE[k] < 6.5) continue; const pk = at(k), d = Math.hypot(pk.x - far.x, pk.y - far.y); if (d >= 25 + hd || d >= (viaHof ? bd : Infinity)) continue; let fa = 0, fdist = Infinity; for (const q of h.bars) q.forEach((a, i) => { const b = q[(i + 1) % q.length], dd = segD(pk, a, b); if (dd < fdist) { fdist = dd; fa = Math.atan2(b.y - a.y, b.x - a.x); } }); if (fdist > 9.5) continue; for (const ang of [fa, fa + Math.PI / 12, fa - Math.PI / 12]) if (rotFree(pk, 12, 7, ang)) { bd = d; best = k; bAng = ang; viaHof = true; break; } } if (viaHof) { fireHof++; bd = 0; } }
          if (best >= 0 && bd < 25) { fireArea.push(at(best)); fireAng.push(bAng); const route: P[] = []; for (let k = best; k >= 0; k = fireParent[k]) route.push(at(k)); if (route.length > 1) fireRoutes.push(route); } else { fireNo.push(far); } }
      }
    }
  }
  // Regenwasser: Mulde ≈ 10 % der Dachfläche (30 cm tief), in der Mitte abseits des Spielplatzes, gern im Schatten
  const roof = parts.reduce((t, o) => t + Math.abs(o.q.reduce((a, p, i) => a + p.x * o.q[(i + 1) % o.q.length].y - o.q[(i + 1) % o.q.length].x * p.y, 0) / 2), 0);
  // mehrere Mulden bis 120 m² (Mulden-Rigolen), bis 10 % der Dachfläche erreicht sind
  const swales: { c: P; rx: number; ry: number; flat?: boolean }[] = [];
  {
    let left = 0.1 * roof;
    let cap = 120;
    for (let n = 0; n < 12 && left > 15; n++) {
      const A = Math.min(cap, left), rx = Math.sqrt(A / Math.PI) * 1.25, ry = A / (Math.PI * rx);
      let best = -1, bs = -Infinity;
      for (const strict of [true, false]) {
        if (best >= 0) break;
        for (let k = 0; k < N; k++) {
          const kd = kindAt(k);
          if (!(kd === 'mitte' || kd === 'rand' || kd === 'rest') || dB[k] < rx + 6 || (strict && (dB[k] > rx + 12 || sunH[k] >= 2)) || dE[k] < rx + 2) continue;
          const p = at(k);
          if (play && Math.hypot(play.c.x - p.x, play.c.y - p.y) < play.r + rx + 6) continue;
          if (swales.some((w) => Math.hypot(w.c.x - p.x, w.c.y - p.y) < w.rx + rx + 3)) continue;
          { let hit = false; for (const [dx, dy] of [[0, 0], [rx, 0], [-rx, 0], [0, ry], [0, -ry]]) { const m = cellOf({ x: p.x + dx, y: p.y + dy }); if (m >= 0 && paved[m]) hit = true; } if (hit) continue; }
          if ((ideaKind === 'anger' || ideaKind === 'gartenhof' || ideaKind === 'rund' || ideaKind === 'obst') && reserve[k]) continue;
          if (svc.some((v) => Math.abs(v.c.x - p.x) < v.w / 2 + rx + 1 && Math.abs(v.c.y - p.y) < v.h / 2 + ry + 1)) continue;
          if (address && Math.hypot(address.x - p.x, address.y - p.y) < 10 + rx) continue;
          if ([[rx, 0], [-rx, 0], [0, ry], [0, -ry]].some(([dx, dy]) => { const m = cellOf({ x: p.x + dx, y: p.y + dy }); return m >= 0 && (!!noSwale[m] || (!!fuge && !!axis[m])); })) continue; // ganzer Umriss frei von Sperrzonen (Jury R7, raute: Mulde in der Südöffnung) // ganze Mulde vom Adressplatz weg, nicht nur ihre Mitte
          if (noSwale[k] || (ideaKind === 'anger' && label[k] === mitteId && (sunH[k] >= 2 || dB[k] > rx + 8))) continue;
          if (ideaPaths.some((ip) => ip.pts.some((q) => Math.hypot(q.x - p.x, q.y - p.y) < rx + 3))) continue;
          if (fireArea.some((a) => Math.hypot(a.x - p.x, a.y - p.y) < rx + 8) || fireRoutes.some((r) => r.some((q) => Math.hypot(q.x - p.x, q.y - p.y) < rx + 2.5))) continue;
          // Abstand zu Wegen und Durchgängen (Jury: Mulde sperrte den Hauptweg)
          let clash = false;
          for (const pa of paths) { for (const q of pa) if (Math.hypot(q.x - p.x, q.y - p.y) < rx + (strict ? 4 : 1.5)) { clash = true; break; } if (clash) break; }
          if (clash || gates.some((ga) => ga.some((q) => Math.hypot(q.x - p.x, q.y - p.y) < rx + (strict ? 8 : 3)))) continue;
          // an der Fassade (Fallrohre), bevorzugt im Schatten
          const sc = (sunH[k] < 2 ? 1 : 0) - 0.05 * (dB[k] - rx - 6) + (kd === 'mitte' ? 0 : 0.3);
          if (sc > bs) { bs = sc; best = k; }
        }
      }
      if (best < 0) { if (cap > 15) { cap /= 2; continue; } break; }
      swales.push({ c: at(best), rx, ry });
      left -= A;
    }
  }
  // Flutwiese (Jury B, R9: Rigole höchstens 50 %): wo die freie Wiese die Mulden sperrt (Anger, Rundhof, Obstwiese),
  // nimmt eine flache Rasenmulde (≈ 20 cm) in der Wiese den Rest bis zur Hälfte des Bedarfs auf – sie bleibt bespielbar
  {
    const need = 0.1 * roof, have = swales.reduce((t, w) => t + Math.PI * w.rx * w.ry, 0);
    if ((ideaKind === 'anger' || ideaKind === 'rund' || ideaKind === 'obst') && have < 0.55 * need) {
      let resA = 0; for (let k = 0; k < N; k++) if (reserve[k] && !paved[k] && g[k] === 1) resA += cell * cell;
      let A = Math.min(0.57 * need - have, 0.35 * resA);
      const ok = (p: P, rx: number, ry: number) => { for (let t = 0; t < 12; t++) { const w = (t / 12) * 2 * Math.PI; const m = cellOf({ x: p.x + Math.cos(w) * rx, y: p.y + Math.sin(w) * ry }); if (m < 0 || !reserve[m] || paved[m] || g[m] !== 1 || label[m] !== mitteId) return false; } return !inFW(p, 7 + rx, 4.5 + ry) && !(play && Math.hypot(play.c.x - p.x, play.c.y - p.y) < play.r + Math.max(rx, ry) + 3) && !swales.some((w) => Math.hypot(w.c.x - p.x, w.c.y - p.y) < w.rx + rx + 2); };
      while (A >= 40) {
        const rx = Math.sqrt(A / Math.PI) * 1.3, ry = A / (Math.PI * rx);
        let best = -1, bs = -Infinity;
        for (let k = 0; k < N; k++) { if (!reserve[k] || paved[k] || g[k] !== 1) continue; const p = at(k); if (!ok(p, rx, ry)) continue; const sc = -sunH[k] + 0.02 * dB[k]; if (sc > bs) { bs = sc; best = k; } }
        if (best >= 0) { swales.push({ c: at(best), rx, ry, flat: true }); break; }
        A *= 0.75;
      }
    }
  }
  for (const sw of swales) for (let i = trees.length - 1; i >= 0; i--) if (Math.hypot(trees[i].x - sw.c.x, trees[i].y - sw.c.y) < sw.rx + 1) trees.splice(i, 1);
  // Regenwasserzug (Jury B, Runde 3: „Wasser als Raum, nicht als Ovale“): offene Rinnen führen das Dachwasser von den
  // Fallrohren in die nächste Mulde, die Mulden sind untereinander zu einem Zug verbunden und enden in der größten (Senke)
  const rills: P[][] = [];
  let spouts = 0;
  if (swales.length) {
    const okR = (k: number) => g[k] === 1 && !garden[k] && (!play || Math.hypot(at(k).x - play.c.x, at(k).y - play.c.y) > play.r + 0.5);
    const inSw = (w: { c: P; rx: number; ry: number }) => (k: number) => { const p = at(k); return ((p.x - w.c.x) / w.rx) ** 2 + ((p.y - w.c.y) / w.ry) ** 2 <= 1; };
    // Zug: Prim-Baum über die Mulden, Wurzel = größte
    const root = swales.reduce((b, w, i) => (w.rx * w.ry > swales[b].rx * swales[b].ry ? i : b), 0);
    const inTree = new Set([root]);
    while (inTree.size < swales.length) {
      let bi = -1, bj = -1, bd = Infinity;
      for (const i of inTree) for (let j = 0; j < swales.length; j++) if (!inTree.has(j)) { const d = Math.hypot(swales[i].c.x - swales[j].c.x, swales[i].c.y - swales[j].c.y); if (d < bd) { bd = d; bi = i; bj = j; } }
      inTree.add(bj);
      if (bd > 70) continue; // zu weit: eigene Senke
      const r = bfsPath([cellOf(swales[bj].c)], inSw(swales[bi]), okR);
      if (r && r.length > 1 && r.length * cell <= 1.6 * bd) rills.push(smooth(r, 2));
    }
    // Fallrohre: an jeder Mulde die nächste Fassade (Abstand ≤ 1,5 m vom Haus), Rinne dorthin
    for (const w of swales) {
      const r = bfsPath([cellOf(w.c)], (k) => g[k] === 1 && dB[k] <= 1.2, (k) => okR(k) || dB[k] <= 1.2);
      if (r && r.length > 1 && r.length * cell < 25) { rills.push(smooth(r, 1)); spouts++; }
    }
  }
  if (fuge) for (let i = rills.length - 1; i >= 0; i--) if (rills[i].some((p) => { const k = cellOf(p); return k >= 0 && !!axis[k]; })) rills.splice(i, 1);
  // Hofwege (Jury: Durchgänge enden im Rasen): vom Spielplatz bzw. der Mitte zu jedem Zugang und zu jedem Hofzugang an den
  // Fassaden (= Hauseingang hofseitig); kürzeste Wege über freie Flächen, nicht durch Gärten, Mulden, Spielplatz
  const hofWege: P[][] = [];
  let terrace: { c: P; w: number; h: number } | null = null;
  if (mitteId !== undefined) {
    const blocked = (k: number) => g[k] !== 1 || garden[k] || swales.some((w) => Math.hypot(at(k).x - w.c.x, at(k).y - w.c.y) < w.rx + 0.5);
    const hub = play ? play.c : (() => { let b = -1; for (let k = 0; k < N; k++) if (label[k] === mitteId && (b < 0 || dB[k] > dB[b])) b = k; return at(b); })();
    // Gemeinschaftsfläche 10 × 6 m an der sonnigsten Seite des Spielplatzes
    if (sunTerrace) terrace = { c: sunTerrace, w: 10, h: 6 };
    else if (play) for (const [dx, dy] of (ringAt && Math.hypot(play.c.x - ringAt.c.x, play.c.y - ringAt.c.y) < ringAt.R ? (() => { const ra = ringAt!, u = { x: play.c.x - ra.c.x, y: play.c.y - ra.c.y }; /* im Ring: Gemeinschaft neben dem Spiel, nicht zur Wiesenmitte */ return [[0, -1], [1, 0], [-1, 0], [0, 1]].sort((a, b) => Math.abs(b[0] * u.y - b[1] * u.x) - Math.abs(a[0] * u.y - a[1] * u.x) || (b[0] * u.x + b[1] * u.y) - (a[0] * u.x + a[1] * u.y)); })() : [[0, -1], [1, 0], [-1, 0], [0, 1]])) { const c = { x: play.c.x + dx * (play.r + 7), y: play.c.y + dy * (play.r + 5) }; const i = Math.floor((c.x - x0) / cell), j = Math.floor((c.y - y0) / cell); if (i < 0 || j < 0 || i >= nx || j >= ny) continue; const k = j * nx + i; const inside = [[-5, -3], [5, -3], [-5, 3], [5, 3]].every(([ex, ey]) => { const m = cellOf({ x: c.x + ex, y: c.y + ey }); return m >= 0 && g[m] === 1 && !paved[m]; }); if (inside && g[k] === 1 && dB[k] >= 6 && dE[k] >= 4 && sunH[k] >= 2) { terrace = { c, w: 10, h: 6 }; break; } }
    // Netz als Baum (Jury: kein Stich je Tür, Weg tangential am Spielplatz): Start ist der Ring um den Spielplatz bzw. die
    // Mitte; jedes Ziel (nach Entfernung) wird mit dem kürzesten Weg an das bestehende Netz angehängt
    const net = new Uint8Array(N);
    const nb = (k: number) => { const i = k % nx; return [i > 0 ? k - 1 : -1, i < nx - 1 ? k + 1 : -1, k - nx, k + nx]; };
    const inPlay = (k: number) => !!play && Math.hypot(at(k).x - play.c.x, at(k).y - play.c.y) < play.r + 1.5;
    for (let k = 0; k < N; k++) { if (blocked(k) || inPlay(k)) continue; const d = play ? Math.hypot(at(k).x - play.c.x, at(k).y - play.c.y) - play.r : Math.hypot(at(k).x - hub.x, at(k).y - hub.y); if (play ? d >= 1.5 && d < 2.5 : d < 1) net[k] = 1; }
    for (const ip of ideaPaths) for (const p of ip.pts) { const k = cellOf(p); if (k >= 0) net[k] = 1; }
    for (let k = 0; k < N; k++) if (paved[k]) net[k] = 1;
    if (play) { const ring: P[] = []; for (let t = 0; t <= 64; t++) { const w = (t / 64) * 2 * Math.PI; ring.push({ x: play.c.x + Math.cos(w) * (play.r + 2), y: play.c.y + Math.sin(w) * (play.r + 2) }); } // Ring nie über die Grundstücksgrenze (klein, baulücke)
      const inside = (p: P) => { const m = cellOf(p); return m >= 0 && g[m] === 1 && dE[m] >= 1.2; };
      if (ring.every(inside)) hofWege.push(ring); else { let seg: P[] = []; const start = ring.findIndex((p) => !inside(p)); for (let i = 1; i <= ring.length; i++) { const p = ring[(start + i) % ring.length]; if (inside(p)) seg.push(p); else { if (seg.length >= 4) hofWege.push(seg); seg = []; } } if (seg.length >= 4) hofWege.push(seg); } }
    const targets: number[] = [];
    for (const pa of paths) { const e = pa[pa.length - 1]; const i = Math.floor((e.x - x0) / cell), j = Math.floor((e.y - y0) / cell); targets.push(j * nx + i); }
    const doorTargets: number[] = [];
    const doors: P[] = [];
    for (let k = 0; k < N; k++) if (g[k] === 1 && !garden[k] && dB[k] >= 1 && dB[k] <= 3 && (kindAt(k) === 'mitte' || kindAt(k) === 'rand') && doorCell(at(k))) { const p = at(k); if (doors.every((d) => Math.hypot(d.x - p.x, d.y - p.y) > 8)) { doors.push(p); doorTargets.push(k); } }
    const dist = (k: number) => Math.hypot(at(k).x - hub.x, at(k).y - hub.y);
    const order = [...targets.sort((u, v) => dist(u) - dist(v)), ...doorTargets.sort((u, v) => dist(u) - dist(v))];
    for (const t of order) {
      if (t < 0 || t >= N || blocked(t) || inPlay(t)) continue;
      // nahe am Netz: kurzer Anschluss reicht, kein eigener Weg
      const par3 = new Int32Array(N).fill(-2);
      par3[t] = -1;
      const q = [t];
      let hit = -1;
      for (let h = 0; h < q.length && hit < 0; h++) { const k = q[h]; if (net[k]) { hit = k; break; } for (const m of nb(k)) if (m >= 0 && m < N && par3[m] === -2 && !blocked(m) && !inPlay(m)) { par3[m] = k; q.push(m); } }
      if (hit < 0) continue;
      const pa: P[] = [];
      for (let k = hit; k >= 0; k = par3[k]) { pa.push(at(k)); for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) { const m = k + dj * nx + di; if (m >= 0 && m < N) net[m] = 1; } }
      if (pa.length > 2) hofWege.push(pa);
    }
  }
  // Feuerwehr geht vor: Beete auf Aufstellflächen entfallen; bleiben im Gemeinschaftsgarten unter 4, entfällt er
  for (let i = beds.length - 1; i >= 0; i--) if (inFW(beds[i], 8, 5.5)) beds.splice(i, 1);
  if (commGarden) {
    const cg = commGarden as { c: P; n: number; area: number };
    let left = beds.filter((b) => Math.hypot(b.x - cg.c.x, b.y - cg.c.y) < 16).length;
    const ti = ideaText.findIndex((t) => t.includes('wird Gemeinschaftsgarten'));
    let fwIn = fireArea.some((a) => Math.hypot(a.x - cg.c.x, a.y - cg.c.y) < 12); // Jury B R9: Aufstellfläche nie im Garten
    if (fwIn) {
      // Garten im selben Randraum von der Aufstellfläche wegrücken (Jury B, R10), statt ihn aufzugeben
      const rid = label[cellOf(cg.c)];
      const free = (p: P) => fireArea.every((a) => Math.hypot(a.x - p.x, a.y - p.y) >= 12) && fireRoutes.every((r) => r.every((q) => Math.hypot(q.x - p.x, q.y - p.y) >= 3)) && !(play && Math.hypot(play.c.x - p.x, play.c.y - p.y) < play.r + 3);
      const cand: number[] = [];
      for (let k = 0; k < N; k++) if (label[k] === rid && sunH[k] >= 2 && dB[k] >= 4 && dE[k] >= 2 && !onPath[k] && !paved[k] && !garden[k] && free(at(k))) cand.push(k);
      if (cand.length * cell * cell >= 80) {
        for (let i = beds.length - 1; i >= 0; i--) if (Math.hypot(beds[i].x - cg.c.x, beds[i].y - cg.c.y) < 16) beds.splice(i, 1);
        const mc = cand.reduce((t, k) => ({ x: t.x + at(k).x / cand.length, y: t.y + at(k).y / cand.length }), { x: 0, y: 0 });
        const seed = at(cand.reduce((b, k) => (Math.hypot(at(k).x - mc.x, at(k).y - mc.y) < Math.hypot(at(b).x - mc.x, at(b).y - mc.y) ? k : b)));
        cand.sort((a, b) => Math.hypot(at(a).x - seed.x, at(a).y - seed.y) - Math.hypot(at(b).x - seed.x, at(b).y - seed.y));
        let n2 = 0; const placed: P[] = [];
        for (const k of cand) { if (n2 >= cg.n) break; const p = at(k); if (Math.hypot(p.x - seed.x, p.y - seed.y) > 14) break; if ([...beds, ...placed].every((b) => Math.hypot(b.x - p.x, b.y - p.y) >= 3.5)) { placed.push(p); n2++; } }
        if (n2 >= 4) {
          beds.push(...placed);
          const c2 = placed.reduce((t, p) => ({ x: t.x + p.x / n2, y: t.y + p.y / n2 }), { x: 0, y: 0 });
          const li = ideaLabels.findIndex((l) => l.t === 'Gemeinschaftsgarten'); if (li >= 0) ideaLabels[li].p = { x: c2.x, y: c2.y + 5 };
          cg.c = c2; left = n2; fwIn = false;
        }
      }
    }
    if (left < 4 || fwIn) { for (let i = beds.length - 1; i >= 0; i--) if (Math.hypot(beds[i].x - cg.c.x, beds[i].y - cg.c.y) < 16) beds.splice(i, 1); if (ti >= 0) ideaText.splice(ti, 1); const li = ideaLabels.findIndex((l) => l.t === 'Gemeinschaftsgarten'); if (li >= 0) ideaLabels.splice(li, 1); }
    else if (ti >= 0) ideaText[ti] = ideaText[ti].replace(`${cg.n} Hochbeete`, `${left} Hochbeete`);
  }
  // Bäume nicht auf Wegen, Zufahrten, Aufstellflächen, Gemeinschaftsfläche
  const treeClash = (t: P) => {
    const near = (pts: P[], d: number) => pts.some((q) => Math.hypot(q.x - t.x, q.y - t.y) < d);
    const k = cellOf(t);
    return k < 0 || g[k] !== 1 || !!axisCore[k] || hofWege.some((pa) => near(pa, 2.5)) || fireRoutes.some((r) => near(r, 3)) || inFW(t, 7.5, 5) || (terrace !== null && Math.abs(terrace.c.x - t.x) < 6.5 && Math.abs(terrace.c.y - t.y) < 4.5) || ideaPaths.some((ip) => near(ip.pts, ip.w / 2 + 1.5));
  };
  for (let i = trees.length - 1; i >= 0; i--) {
    const t = trees[i];
    if (!treeClash(t)) continue;
    // Bäume der Idee (Ring, Allee, Raster) nicht streichen, sondern bis 3 m verrücken (Jury B, R9: Ring schloss nur ~45 %)
    let moved: P | null = null;
    if (ideaTrees.includes(t)) for (const d of [1.5, 2.5, 3]) { for (let a = 0; a < 8 && !moved; a++) { const q = { x: t.x + d * Math.cos((a * Math.PI) / 4), y: t.y + d * Math.sin((a * Math.PI) / 4) }; const kq = cellOf(q); if (kq < 0 || dB[kq] < 3 || paved[kq] || treeClash(q) || (play && Math.hypot(play.c.x - q.x, play.c.y - q.y) < play.r + 3) || swales.some((w) => Math.hypot(w.c.x - q.x, w.c.y - q.y) < w.rx + 1) || trees.some((o, j) => j !== i && Math.hypot(o.x - q.x, o.y - q.y) < 4.5)) continue; moved = q; } if (moved) break; }
    if (moved) { t.x = moved.x; t.y = moved.y; } else trees.splice(i, 1);
  }
  // Rinnen queren keine Wege, Plätze und Durchgänge (Jury B, Runde 4): eine Rinne, die das täte, entfällt
  {
    const lines: P[][] = [...hofWege, ...paths, ...ideaPaths.map((x) => x.pts), ...gates];
    const crosses = (p: P) => lines.some((l) => l.some((a, i) => i > 0 && segD(p, l[i - 1], a) < 1.5));
    for (let i = rills.length - 1; i >= 0; i--) {
      const r = rills[i];
      const hit = r.some((p, j) => { if (j < 2 || j > r.length - 3) return false; const k = cellOf(p); return (k >= 0 && (paved[k] || garden[k] || onPath[k])) || crosses(p); });
      if (hit) rills.splice(i, 1);
    }
  }
  // Sickerstreifen (Jury B, R10: Rigole höchstens 50 % auch bei Hofweg, Quartiersweg, Gartenhof): ein flacher,
  // bepflanzter Streifen 2,5–4,5 m neben den Hofwegen nimmt Dachwasser auf, bis Mulden + Streifen die Hälfte decken
  const strip: number[] = [];
  {
    const need = 0.1 * roof, have = swales.reduce((t, w) => t + Math.PI * w.rx * w.ry, 0);
    if (have < 0.55 * need) {
      const wp: P[] = [...hofWege.flat(), ...ideaPaths.flatMap((ip) => ip.pts)];
      const cand: { k: number; d: number }[] = [];
      /* zweiter, weiterer Durchgang für kleine Höfe (Jury B R16, baulücke: Mulden unter 18 %): näher an Haus und Weg */
      for (const loose of [false, true]) {
      if (loose && cand.length * cell * cell >= 40) break;
      for (let k = 0; k < N; k++) {
        const kd = kindAt(k);
        if (g[k] !== 1 || !(kd === 'mitte' || kd === 'rand' || kd === 'rest') || onPath[k] || paved[k] || garden[k] || reserve[k] || noSwale[k] || dB[k] < (loose ? 1.5 : 2.5) || dE[k] < (loose ? 1 : 1.5)) continue;
        if (loose && cand.some((c) => c.k === k)) continue;
        const p = at(k);
        let d = Infinity; for (const q of wp) { const e = Math.hypot(q.x - p.x, q.y - p.y); if (e < d) d = e; }
        if (d < (loose ? 1.5 : 2) || d > (loose ? 9 : 6)) continue;
        if (play && Math.hypot(play.c.x - p.x, play.c.y - p.y) < play.r + 2) continue;
        if (swales.some((w) => ((p.x - w.c.x) / (w.rx + 1)) ** 2 + ((p.y - w.c.y) / (w.ry + 1)) ** 2 <= 1)) continue;
        if (beds.some((b) => Math.hypot(b.x - p.x, b.y - p.y) < 2.5) || trees.some((t) => Math.hypot(t.x - p.x, t.y - p.y) < 2) || inFW(p, 7.5, 5)) continue;
        if (address && Math.hypot(address.x - p.x, address.y - p.y) < 8) continue;
        if (terrace && Math.abs(terrace.c.x - p.x) < terrace.w / 2 + 1.5 && Math.abs(terrace.c.y - p.y) < terrace.h / 2 + 1.5) continue;
        cand.push({ k, d: sunH[k] });
      }
      }
      cand.sort((a, b) => a.d - b.d); // zuerst im Schatten – dort wächst ohnehin kein Rasen
      // als zusammenhängendes Band wachsen lassen (nicht verstreute Zellen)
      const inC = new Set(cand.map((c) => c.k)), taken = new Set<number>();
      let a = have;
      const done = () => a >= 0.55 * need && strip.length * cell * cell >= 20;
      for (const seed of cand) {
        if (done()) break;
        if (taken.has(seed.k)) continue;
        const q = [seed.k]; taken.add(seed.k);
        for (let h = 0; h < q.length && !done(); h++) {
          const k = q[h]; strip.push(k); a += cell * cell;
          const i = k % nx, j = (k / nx) | 0;
          for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]]) { const m = (j + dj) * nx + i + di; if (i + di >= 0 && i + di < nx && inC.has(m) && !taken.has(m)) { taken.add(m); q.push(m); } }
        }
      }
      if (strip.length * cell * cell < 20) strip.length = 0;
      else ideaText.push(`Ein bepflanzter Sickerstreifen (${fmt0(strip.length * cell * cell)} m²) neben den Hofwegen nimmt weiteres Dachwasser auf – Mulden und Streifen tragen zusammen mindestens die Hälfte, die Rigole den Rest.`);
    }
  }
  const uses = { gardens, play: play ? Math.PI * play.r * play.r : 0, trees: trees.length, units, bins: svc.filter((x) => x.kind === 'muell').length, binsIn: indoorBins.length, bikes: 2 * units, fire: fire.length, fireOk: fireArea.length, hofWege: hofWege.length, terrace: terrace ? 60 : 0, swale: swales.reduce((t, w) => t + Math.PI * w.rx * w.ry, 0) + strip.length * cell * cell, swaleNeed: 0.1 * roof };

  // Zeichnung
  const keptIdea = ideaTrees.filter((t) => trees.includes(t)).length;
  // Mindestausstattung (Jury B, Runde 2): die Idee heißt nur so, wenn ihre Elemente gesetzt sind
  if (ideaKind === 'hain' && keptIdea < 8) { // Hain mit ~80 m² je Baum (Jury B): ab 8 Bäumen
    ideaTitle = ideaTitle.replace('Hain mit Lichtung', 'Schattenhof');
    ideaText.splice(0, 2, `Die Mitte liegt überwiegend im Schatten der Häuser und ist zu schmal für einen Hain. Statt Rasen ein Schattengarten`, 'aus Farnen und Waldstauden mit Bänken; Spiel liegt auf der besonnten Stelle. Der kühle Hof ist im Sommer eine Qualität.');
  }
  if (ideaKind === 'allee') {
    const L = ideaPaths[0] ? ideaPaths[0].pts.reduce((t, p, i, a) => (i ? t + Math.hypot(p.x - a[i - 1].x, p.y - a[i - 1].y) : 0), 0) : 0;
    if (keptIdea < 0.7 * 2 * Math.floor(L / 10)) {
      ideaTitle = ideaTitle.replace('Hofallee', 'Hofweg');
      for (const l of ideaLabels) if (l.t === 'Hofallee') l.t = 'Hofweg';
      ideaText.splice(0, 2, `Ein Hofweg von ${fmt0(L)} m folgt der Richtung der Bebauung durch die Mitte; ${keptIdea} Bäume begleiten ihn, Wiese zu beiden Seiten.`, 'Spiel und Gemeinschaft liegen als Inseln am Weg.');
    }
    if (terraceText) { const ri = ideaText.findIndex((t) => t.startsWith('Die Richtung der Bebauung')); if (ri >= 0) ideaText.splice(ri, 1); const si = ideaText.findIndex((t) => t === 'Spiel und Gemeinschaft liegen als Inseln am Weg.'); if (si >= 0) ideaText.splice(si, 1); ideaText.splice(1, 0, terraceText); }
  }
  // kleine Mitte: kein Raster, sondern ein Obsthain (ehrlich zählen, Jury: Text darf nicht mehr versprechen als der Plan)
  const keptObst = obstTrees.filter((t) => trees.includes(t)).length;
  let festA = 0; if (ideaKind === 'obst') for (let k = 0; k < N; k++) if (reserve[k] && label[k] === mitteId) festA += cell * cell;
  if (ideaKind === 'obst' && festA < 400) for (let i = 0; i < ideaText.length; i++) ideaText[i] = ideaText[i].replace(' rings um eine freie Festwiese', ' auf der Wiese').replace(', die Festwiese bleibt frei', '').replace(' am Rand einer freien Festwiese', '');
  if (ideaKind === 'obst' && keptObst < 8 && mSp) {
    ideaTitle = ideaTitle.replace('Obstwiese', 'Sonnenwiese');
    ideaText.splice(0, 2, `Die Mitte ist zu ${Math.round(mSp.sun2h * 100)} % besonnt und zu knapp für ein Baumraster: sie bleibt eine offene Sonnenwiese für Liegen, Spiel und Feste,`, `${keptObst ? `${keptObst} Obstbäume am Rand spenden Schatten` : 'Schatten spenden die Bäume am Rand'}.`);
  }
  // unter 16 Bäumen ist es kein Obstwiesen-Raster, sondern ein Obsthain (Jury B, Typregel Obstwiese)
  if (ideaKind === 'obst' && ideaTitle === 'Obstwiese' && keptObst >= 8 && keptObst < 16) {
    ideaTitle = 'Obsthain';
    for (let i = 0; i < ideaText.length; i++) ideaText[i] = ideaText[i].replace(/genug für eine Obstwiese: (\d+|\{BAEUME\}) Obstbäume im \d+-m-Raster/, `genug für einen Obsthain: ${keptObst} Obstbäume in lockerem Verband`);
  }
  // Spielplatz mitten auf der Obstwiese (siebeneck: Rand kollidiert mit der Feuerwehr) – ehrlich benennen (Jury B nach R7)
  if (ideaKind === 'obst' && ideaTitle === 'Obstwiese' && play && mSp && Math.hypot(play.c.x - mSp.centre.x, play.c.y - mSp.centre.y) < 0.25 * mSp.dia) {
    ideaTitle = 'Spielwiese im Obsthain';
    for (let i = 0; i < ideaText.length; i++) ideaText[i] = ideaText[i].replace(' rings um eine freie Festwiese', ' rings um den Spielring in der Mitte').replace('; die Wiese bleibt begehbar, Spiel und Tisch stehen unter den Bäumen, die Festwiese bleibt frei', '; Kinder spielen in der Mitte, die Erwachsenen sitzen unter den Bäumen').replace(', die Festwiese bleibt frei', '');
  }
  for (let i = 0; i < ideaText.length; i++) ideaText[i] = keptObst >= 10 ? ideaText[i].replace('{BAEUME}', String(ideaKind === 'obst' ? keptObst : keptIdea)) : ideaText[i].replace(/\{BAEUME\} Obstbäume im 12-m-Raster( rings um eine freie Festwiese| auf der Wiese)?/, `ein Obsthain aus ${keptObst} Bäumen`).replace('{BAEUME}', String(keptIdea));
  if (fuge) ideaText.push(`Zur Straße öffnet sich der Hof in einer ${fmt0(fuge.w)} m breiten Fuge: ein Platz von ${fmt0(fuge.d)} m Tiefe ist die Adresse, die Achse dahinter bleibt frei und führt den Blick bis auf die Wiese.`);
  // Ringenden als Köpfe (Städtebaujury A, Ring mit einer Fuge): an beiden Enden der Öffnung ein öffentliches EG
  let ringGap = 0;
  if (ringAt && !heads.length) {
    const ra = ringAt;
    const builtAt = (rr: number, th: number) => { const k = cellOf({ x: ra.c.x + rr * Math.cos(th), y: ra.c.y + rr * Math.sin(th) }); return k >= 0 && g[k] === 2; };
    let rb = 0, bf = 0;
    for (let rr = ra.R + 4; rr <= ra.R + 30; rr += 1) { let n = 0; for (let i = 0; i < 360; i++) if (builtAt(rr, (i * Math.PI) / 180)) n++; if (n > bf) { bf = n; rb = rr; } }
    if (bf >= 200 && bf < 355) {
      // größter freier Bogen = Öffnung; ihre Enden tragen die Köpfe
      const fr = Array.from({ length: 360 }, (_, i) => !builtAt(rb, (i * Math.PI) / 180));
      let bs0 = -1, bl = 0;
      for (let i = 0; i < 360; i++) { if (!fr[i] || fr[(i + 359) % 360]) continue; let l = 0; while (l < 360 && fr[(i + l) % 360]) l++; if (l > bl) { bl = l; bs0 = i; } }
      if (bs0 >= 0) {
        const d0 = 12;
        /* lichte Weite: kleinster Abstand zwischen erstem und letztem Körper des Ringhauses */ { const rh = houses.reduce((a, h) => (h.bars.length > a.bars.length ? h : a), houses[0]); if (rh && rh.bars.length >= 4) { const A = rh.bars[0], B = rh.bars[rh.bars.length - 1]; let md = Infinity; for (const p of A) for (let i = 0; i < B.length; i++) md = Math.min(md, segD(p, B[i], B[(i + 1) % B.length])); for (const p of B) for (let i = 0; i < A.length; i++) md = Math.min(md, segD(p, A[i], A[(i + 1) % A.length])); if (md > 5 && md < 200) ringGap = md; } }
        for (const [name, deg, sg] of [['Café', bs0 - 1, -1], ['Kita', bs0 + bl, 1]] as const) {
          const th = ((deg + sg * (4 / rb) * (180 / Math.PI)) * Math.PI) / 180;
          const c0 = { x: ra.c.x + rb * Math.cos(th), y: ra.c.y + rb * Math.sin(th) };
          // nach dem Haus ausrichten: Hauszellen um den Punkt, Hauptachse = Längsrichtung des Ringarms
          let sx = 0, sy = 0, sn = 0; const pts: P[] = [];
          for (let k = 0; k < N; k++) if (g[k] === 2) { const p = at(k); if (Math.hypot(p.x - c0.x, p.y - c0.y) < 9) { pts.push(p); sx += p.x; sy += p.y; sn++; } }
          if (sn < 20) continue;
          const cc = { x: sx / sn, y: sy / sn };
          let xx = 0, yy = 0, xy = 0; for (const p of pts) { xx += (p.x - cc.x) ** 2; yy += (p.y - cc.y) ** 2; xy += (p.x - cc.x) * (p.y - cc.y); }
          const ang = 0.5 * Math.atan2(2 * xy, xx - yy);
          const t = { x: Math.cos(ang), y: Math.sin(ang) }, n = { x: -t.y, y: t.x };
          heads.push({ c: cc, t, n, d: d0, name });
        }
      }
    }
  }
  if (heads.length) ideaText.push('Die beiden Köpfe an der Fuge haben ein öffentliches Erdgeschoss – Café und Kita öffnen sich auf den Platz und machen ihn zum Treffpunkt des Viertels; die Wohnungen beginnen erst darüber.');
  if (kitaG) ideaText.push(`Die Kita hat ihren eingezäunten Garten (${fmt0(kitaG.m2)} m²) im Hof gleich hinter dem Kopf – neben der Achse, nicht auf dem Platz.`);
  if (swales.length > 1 && rills.length) ideaText.push(`Regenwasser als Zug: ${rills.length} offene ${rills.length === 1 ? 'Rinne führt' : 'Rinnen führen'} das Dachwasser von den Fassaden durch ${swales.length - 1} ${swales.length === 2 ? 'Mulde' : 'Mulden'} in eine Senke, ohne Wege zu queren.`);
  // Rigole statt Streugut (Jury B, Runde 8): was keine Mulde findet, nimmt eine Rigole unter dem Hauptweg auf – offen benannt
  if (swales.some((w) => w.flat)) { const ri = ideaText.findIndex((t) => t.startsWith('Regenwasser als Zug')); if (ri >= 0) ideaText[ri] = ideaText[ri].replace('in eine Senke', 'in die Flutwiese – eine 20 cm flache Rasenmulde, die nach Starkregen kurz Wasser hält und sonst Wiese ist'); }
  if (uses.swaleNeed > 0 && uses.swale < 0.9 * uses.swaleNeed) ideaText.push(`Was nicht in Mulden passt (${fmt0(uses.swaleNeed - uses.swale)} m² Muldenfläche), nimmt eine Rigole unter dem Hauptweg auf – unsichtbar, ohne Freifläche zu kosten.`);
  // Gartenhof (Jury B, Typregel Gartenhof): ein Baum je ~150 m² Mitte, mindestens drei – Schatten über Tisch und Beeten
  // alle anderen Typen (Jury B, R9: eckgrundstueck 5 Bäume auf 2.400 m²): ein Baum je ~180 m² Mitte (R12: 250 reichte nicht), an den Wegen, nie auf der freien Wiese
  if (mSp && mitteId !== undefined) {
    const gh = ideaKind === 'gartenhof';
    const want = gh ? Math.max(3, Math.round(mSp.area / 150)) : Math.round(mSp.area / 180);
    const inMitte = trees.filter((t) => { const m = cellOf(t); return m >= 0 && label[m] === mitteId; }).length;
    const cand: number[] = [];
    for (let k = 0; k < N; k++) if (label[k] === mitteId && dB[k] >= 4 && dE[k] >= 2.5 && !onPath[k] && !paved[k] && !garden[k] && (gh || !reserve[k])) cand.push(k);
    if (gh) cand.sort((a, b) => dB[b] - dB[a]);
    else {
      // an Wegen: 3–5 m neben einem Hofweg oder dem Weg der Idee
      const wp: P[] = [...hofWege.flat(), ...ideaPaths.flatMap((ip) => ip.pts)].filter((_, i) => i % 2 === 0);
      const dw = new Map<number, number>();
      for (const k of cand) { const p = at(k); let d = Infinity; for (const q of wp) { const e = Math.hypot(q.x - p.x, q.y - p.y); if (e < d) d = e; } dw.set(k, Math.abs(d - 4)); }
      cand.sort((a, b) => dw.get(a)! - dw.get(b)! || dB[b] - dB[a]);
    }
    let n = inMitte, added = 0;
    for (const k of cand) {
      if (n >= want) break;
      const p = at(k);
      if (play && Math.hypot(p.x - play.c.x, p.y - play.c.y) < play.r + 3.5) continue;
      if (swales.some((w) => ((p.x - w.c.x) / (w.rx + 1.5)) ** 2 + ((p.y - w.c.y) / (w.ry + 1.5)) ** 2 <= 1)) continue;
      if (beds.some((b) => Math.hypot(b.x - p.x, b.y - p.y) < 2.5) || inFW(p, 8.5, 6)) continue;
      if (!trees.every((t) => Math.hypot(t.x - p.x, t.y - p.y) >= 7)) continue;
      if (southOpen && Math.hypot(p.x - southOpen.c.x, p.y - southOpen.c.y) < southOpen.r + 3) continue;
      trees.push(p); n++; added++;
    }
    if (added && gh) ideaText.push(`${n} Hausbäume (einer je ${fmt0(mSp.area / n)} m²) geben Tisch und Beeten Halbschatten.`);
    else if (added >= 3) ideaText.push(`${added} Wegbäume begleiten die Hofwege – Schatten auf dem Weg, die Wiesen bleiben frei.`);
  }
  // Schattenhof in Kammern (Jury B, Typregel Schattenhof): eine lange Mitte gliedern Baumgruppen quer alle 25–30 m
  if (ideaTitle.startsWith('Schattenhof') && mSp && mitteId !== undefined) {
    for (const l of ideaLabels) if (l.t.startsWith('Lichtung')) l.t = l.t.replace('Lichtung', 'Sonnenplatz');
    const geo = (src: number) => { const d = new Float32Array(N).fill(Infinity); const q = [src]; d[src] = 0; for (let h = 0; h < q.length; h++) { const k = q[h], i = k % nx, j = (k / nx) | 0; for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const ii = i + di, jj = j + dj; if (ii < 0 || jj < 0 || ii >= nx || jj >= ny) continue; const m = jj * nx + ii; if (label[m] === mitteId && d[m] === Infinity) { d[m] = d[k] + cell; q.push(m); } } } return d; };
    let k0 = -1; for (let k = 0; k < N; k++) if (label[k] === mitteId) { k0 = k; break; }
    if (k0 >= 0) {
      const d0 = geo(k0); let a = k0; for (let k = 0; k < N; k++) if (d0[k] !== Infinity && d0[k] > d0[a]) a = k;
      const t = geo(a); let L = 0; for (let k = 0; k < N; k++) if (t[k] !== Infinity) L = Math.max(L, t[k]);
      const nCh = Math.round(L / 27);
      if (nCh >= 2) {
        const free = (p: P) => !swales.some((w) => ((p.x - w.c.x) / (w.rx + 2)) ** 2 + ((p.y - w.c.y) / (w.ry + 2)) ** 2 <= 1) && !(play && Math.hypot(p.x - play.c.x, p.y - play.c.y) < play.r + 3) && !inFW(p, 8.5, 6) && !beds.some((b) => Math.hypot(b.x - p.x, b.y - p.y) < 3.5) && !(terrace && Math.abs(terrace.c.x - p.x) < terrace.w / 2 + 2.5 && Math.abs(terrace.c.y - p.y) < terrace.h / 2 + 2.5);
        let groups = 0, added = 0;
        for (let c = 1; c < nCh; c++) {
          const cut = (c * L) / nCh; let got = 0;
          for (let k = 0; k < N; k++) { if (t[k] === Infinity || Math.abs(t[k] - cut) >= 1 || dB[k] < 3 || onPath[k] || paved[k] || garden[k]) continue; const p = at(k); if (!free(p) || !trees.every((q) => Math.hypot(q.x - p.x, q.y - p.y) >= 5.5)) continue; trees.push(p); got++; added++; }
          if (got >= 2) groups++;
        }
        if (groups >= 1) ideaText.push(`Die ${fmt0(L)} m lange Mitte gliedern ${groups === 1 ? 'eine Baumgruppe' : `${groups} Baumgruppen`} quer in ${groups + 1} Kammern (${added} Bäume) – jede mit einem Zweck: Spiel in der sonnigsten, Gemeinschaft, Regenwasser, Ruhe.`);
      }
    }
  }
  // Grüne Fassung (Jury B, Typregel Sonnenwiese): wo die Mitte keine Hauswand hat, fasst sie eine Hecke 3 m innen
  // mit einer Baumreihe alle 8 m; Wege, Plätze, Mulden, Spiel und Feuerwehr bleiben frei. Zählt zur Fassung.
  const hedge: P[] = [];
  let greenFramed = mSp ? mSp.framed : 0;
  if (mSp && mitteId !== undefined && mSp.framed < 0.6) {
    const inSouth = (p: P, pad: number) => southOpen !== null && Math.hypot(p.x - southOpen.c.x, p.y - southOpen.c.y) < southOpen.r + pad;
    let openN = 0;
    // ganze offene Kante der Mitte (wie mSp.framed: Nachbar weder Mitte noch Haus), nicht nur die Grundstücksgrenze –
    // sonst zählt eine Lücke zum Randraum als gefasst (stumpf-eck: 100 %)
    for (let k = 0; k < N; k++) {
      if (label[k] !== mitteId) continue;
      const i = k % nx, j = (k / nx) | 0;
      for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const ii = i + di, jj = j + dj; const m = ii < 0 || jj < 0 || ii >= nx || jj >= ny ? -1 : jj * nx + ii; if (m < 0 || (label[m] !== mitteId && g[m] !== 2)) { openN++; break; } }
    }
    const blocked = (p: P, pad: number) => swales.some((w) => ((p.x - w.c.x) / (w.rx + pad)) ** 2 + ((p.y - w.c.y) / (w.ry + pad)) ** 2 <= 1) || (play !== null && Math.hypot(p.x - play.c.x, p.y - play.c.y) < play.r + pad + 1) || inFW(p, 7 + pad, 4.5 + pad) || beds.some((b) => Math.hypot(b.x - p.x, b.y - p.y) < 2.5 + pad) || (terrace !== null && Math.abs(terrace.c.x - p.x) < terrace.w / 2 + pad && Math.abs(terrace.c.y - p.y) < terrace.h / 2 + pad);
    let covered = 0;
    for (let k = 0; k < N; k++) if (label[k] === mitteId && dE[k] >= 3 && dE[k] < 4 && dB[k] >= 4 && !onPath[k] && !paved[k] && !garden[k] && !inSouth(at(k), 2) && !blocked(at(k), 1)) { hedge.push(at(k)); covered++; }
    const ring: number[] = []; for (let k = 0; k < N; k++) if (label[k] === mitteId && dE[k] >= 5 && dE[k] < 6 && dB[k] >= 5 && !onPath[k] && !paved[k] && !garden[k] && !inSouth(at(k), 4)) ring.push(k);
    let added = 0;
    for (const k of ring) { const p = at(k); if (blocked(p, 2.5)) continue; if (trees.every((t) => Math.hypot(t.x - p.x, t.y - p.y) >= 8)) { trees.push(p); added++; } }
    // Baumkante innen (Jury B R12): wo die Mitte an einen Randraum oder Restfreiraum grenzt, eine Baumreihe 1–2 m innerhalb der Kante (alle 8 m)
    const intEdge: number[] = [];
    for (let k = 0; k < N; k++) { if (label[k] !== mitteId) continue; const i = k % nx, j = (k / nx) | 0; for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const ii = i + di, jj = j + dj; if (ii < 0 || jj < 0 || ii >= nx || jj >= ny) continue; const m = jj * nx + ii; if (g[m] === 1 && label[m] !== mitteId && dE[m] >= 3) { intEdge.push(k); break; } } }
    let intTrees = 0;
    if (intEdge.length * cell >= 24) {
      const near2 = (k: number) => intEdge.some((e) => { const a = at(e), b = at(k); const d = Math.hypot(a.x - b.x, a.y - b.y); return d >= 1 && d <= 2.2; });
      const cand: number[] = []; for (let k = 0; k < N; k++) if (label[k] === mitteId && dB[k] >= 4 && dE[k] >= 3 && !onPath[k] && !paved[k] && !garden[k] && !inSouth(at(k), 3) && near2(k)) cand.push(k);
      for (const k of cand) { const p = at(k); if (blocked(p, 2.5)) continue; if (trees.every((t) => Math.hypot(t.x - p.x, t.y - p.y) >= 8)) { trees.push(p); added++; intTrees++; } }
      // gedeckt: Kantenzellen mit einem Baum der Reihe in ≤ 5 m
      const rowT = trees.slice(trees.length - intTrees);
      for (const e of intEdge) { const a = at(e); if (rowT.some((t) => Math.hypot(t.x - a.x, t.y - a.y) <= 5)) covered++; }
    }
    const share = openN ? Math.min(1, covered / openN) : 0;
    // Zählregel Jury B (R9): grüne Kante zählt nur mit Bäumen (1 je 8 m Kante), dann halb, höchstens +25 Punkte;
    // ausgewiesen wird die Hausfassung, die grüne Kante nur als Zusatz
    const treeRate = covered ? Math.min(1, (added * 8) / covered) : 0;
    const credit = Math.min(0.25, 0.5 * (1 - mSp.framed) * share * treeRate);
    if (share >= 0.35 && added >= 3) {
      greenFramed = mSp.framed + credit;
      ideaText.push(intTrees >= added - 2 ? `Wo keine Hauswand die Mitte fasst, bildet eine Baumreihe (${added} Bäume) die Kante zu den Randräumen – der Raum bleibt durchlässig, aber lesbar.` : `Wo keine Hauswand die Mitte fasst, säumt sie eine Hecke mit ${added} Bäumen in Reihe – eine grüne Kante, die den Blick nicht verstellt.`);
    } else { for (let i = 0; i < added; i++) trees.pop(); hedge.length = 0; }
  }
  // Anleiterbereich frei (Jury B R14): zwischen Aufstellfläche und Fassade keine Bäume – Streifen 14 m breit bis zur Wand
  let ladderCut = 0;
  fireArea.forEach((f) => {
    let wp: P | null = null, wd = Infinity;
    for (const o of parts) o.q.forEach((a, i) => { const b = o.q[(i + 1) % o.q.length]; const L2 = (b.x - a.x) ** 2 + (b.y - a.y) ** 2 || 1; const t = Math.max(0, Math.min(1, ((f.x - a.x) * (b.x - a.x) + (f.y - a.y) * (b.y - a.y)) / L2)); const q = { x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y) }; const d = Math.hypot(q.x - f.x, q.y - f.y); if (d < wd) { wd = d; wp = q; } });
    if (!wp) return;
    const w0 = wp as P, ux = (w0.x - f.x) / (wd || 1), uy = (w0.y - f.y) / (wd || 1);
    for (let i = trees.length - 1; i >= 0; i--) { const dx = trees[i].x - f.x, dy = trees[i].y - f.y, a = dx * ux + dy * uy, b = -dx * uy + dy * ux; if (a > -4 && a < wd + 1 && Math.abs(b) < 7 + 2.5) { trees.splice(i, 1); ladderCut++; } }
  });
  if (pavilion) { const pq = pavilion.q; for (let i = trees.length - 1; i >= 0; i--) { const tp = trees[i]; const c = { x: (pq[0].x + pq[2].x) / 2, y: (pq[0].y + pq[2].y) / 2 }; if (pip(tp, pq) || Math.hypot(tp.x - c.x, tp.y - c.y) < pavilion.l / 2 + 2) trees.splice(i, 1); } }
  uses.trees = trees.length;
  // Leittext auf Planbreite umbrechen
  const pad = 14, W = nx * cell + 2 * pad, fsH = Math.min(3, W / 70), maxC = Math.max(30, Math.floor((W - 2 * pad) / (fsH * 0.95 * 0.47)));
  const headLines: string[] = [];
  // Halbsätze aus mehreren Einträgen zu Absätzen fügen (Satzende = neuer Absatz)
  const paras: string[] = [];
  if (ringGap > 0) { const w = ringGap; ideaText.forEach((t, i) => { ideaText[i] = t.replace(/Die Mitte öffnet sich auf \d+ m nach Süden/, `Die Mitte öffnet sich zwischen den Ringenden auf ${fmt0(w)} m nach Süden`); }); }
  if (fireHof) ideaText.push(`${fireHof === 1 ? 'Eine Aufstellfläche' : `${fireHof} Aufstellflächen`} im Hof: die Wohnungen am fernen Hauseck sind durchgesteckt und werden von der Hofseite angeleitert – kein Sicherheitstreppenhaus nötig, vorbehaltlich Abstimmung mit der Brandschutzdienststelle.`);
  if (fireArea.length) ideaText.push(`Feuerwehrzufahrt und Aufstellfläche${fireArea.length > 1 ? 'n' : ''} als Schotterrasen, befahrbar für 16 t (3,5 m breit); der Anleiterbereich vor den Fenstern bleibt baumfrei${ladderCut ? ` (${ladderCut} Bäume entfallen)` : ''}.`);
  if (play && ringAt) { const ra = ringAt, pl = play; if (Math.hypot(pl.c.x - ra.c.x, pl.c.y - ra.c.y) < ra.R) ideaText.forEach((t, i) => { ideaText[i] = t.replace('Spiel, Gemeinschaft und Gärten liegen außen am Ring', 'Der Spielplatz liegt am sonnigen Rand der Wiese gegenüber der Öffnung, Gemeinschaft und Gärten außen am Ring'); }); }
  for (const t of ideaText) { if (paras.length && !/[.!?]$/.test(paras[paras.length - 1])) paras[paras.length - 1] += ' ' + t; else paras.push(t); }
  for (const t of paras) { let line = ''; for (const w of t.split(' ')) { if (line && (line + ' ' + w).length > maxC) { headLines.push(line); line = w; } else line = line ? line + ' ' + w : w; } if (line) headLines.push(line); }
  const head = Math.max(18, fsH * 1.6 + headLines.length * fsH * 1.3 + 2), Hh = ny * cell + 2 * pad + 40 + head;
  const X = (x: number) => (x - x0 + pad).toFixed(1), Y = (y: number) => (ny * cell - (y - y0) + pad + head).toFixed(1);
  const pts = (q: P[]) => q.map((p) => `${X(p.x)},${Y(p.y)}`).join(' ');
  const FILL: Record<string, string> = { mitte: '#6fa86a', rand: '#a9cf8f', vorzone: '#d9d2c1', rest: '#e9efe2' };
  const out: string[] = [];
  for (const c of context) out.push(`<polygon points="${pts(c.polygon)}" fill="#ddd" stroke="#aaa" stroke-width="0.3"/>`);
  for (let k = 0; k < N; k++) {
    const key = keyOf(k);
    if (!key) continue;
    const kind = key === 'vorzone' ? 'vorzone' : key === 'rest' ? 'rest' : kindOf.get(label[k])!;
    const p = at(k);
    const shade = sunH[k] < 2 ? ' fill-opacity="0.55"' : '';
    out.push(`<rect x="${X(p.x - cell / 2)}" y="${Y(p.y + cell / 2)}" width="${cell}" height="${cell}" fill="${FILL[kind]}"${shade}/>`);
  }
  // Schatten unter 2 h: Schraffur
  for (let k = 0; k < N; k++) {
    if (g[k] !== 1 || sunH[k] >= 2) continue;
    const p = at(k);
    out.push(`<line x1="${X(p.x - cell / 2)}" y1="${Y(p.y - cell / 2)}" x2="${X(p.x + cell / 2)}" y2="${Y(p.y + cell / 2)}" stroke="#556" stroke-width="0.12"/>`);
  }
  for (let k = 0; k < N; k++) if (garden[k]) { const p = at(k); out.push(`<rect x="${X(p.x - cell / 2)}" y="${Y(p.y + cell / 2)}" width="${cell}" height="${cell}" fill="#c9b87a" fill-opacity="0.55"/>`); }
  for (let k = 0; k < N; k++) if (paved[k]) { const p = at(k); out.push(`<rect x="${X(p.x - cell / 2)}" y="${Y(p.y + cell / 2)}" width="${cell}" height="${cell}" fill="#e3dccb"/>`); }
  if (ideaKind === 'anger' || ideaKind === 'rund' || ideaKind === 'obst') for (let k = 0; k < N; k++) if (reserve[k] && !paved[k]) { const p = at(k); out.push(`<rect x="${X(p.x - cell / 2)}" y="${Y(p.y + cell / 2)}" width="${cell}" height="${cell}" fill="#8cc47c"/>`); }
  if (ideaKind === 'hain') for (let k = 0; k < N; k++) if (reserve[k]) { const p = at(k); out.push(`<rect x="${X(p.x - cell / 2)}" y="${Y(p.y + cell / 2)}" width="${cell}" height="${cell}" fill="#5d8a55" fill-opacity="0.45"/>`); }
  // Vorgärten: Vorzone bis 3 m vor der Fassade, außer Wegen und Plätzen
  for (let k = 0; k < N; k++) if (kindAt(k) === 'vorzone' && dB[k] <= 3 && dB[k] > 0.3 && !onPath[k] && !paved[k]) { const p = at(k); out.push(`<rect x="${X(p.x - cell / 2)}" y="${Y(p.y + cell / 2)}" width="${cell}" height="${cell}" fill="#b5cf95"/>`); }
  for (const ip of ideaPaths) out.push(`<polyline points="${ip.pts.filter((_, i) => i % 2 === 0 || i === ip.pts.length - 1).map((p) => `${X(p.x)},${Y(p.y)}`).join(' ')}" fill="none" stroke="${ip.main ? '#c4ae84' : '#d9cfb6'}" stroke-width="${ip.w}" stroke-linejoin="round" stroke-linecap="round"/>`);
  for (const b of beds) out.push(`<rect x="${X(b.x - 1.5)}" y="${Y(b.y + 0.75)}" width="3" height="1.5" fill="#9b7b4e" stroke="#6d5533" stroke-width="0.15"/>`);
  if (play) out.push(`<circle cx="${X(play.c.x)}" cy="${Y(play.c.y)}" r="${play.r.toFixed(1)}" fill="#f2d98a" stroke="#a88a2a" stroke-width="0.3"/><text x="${X(play.c.x)}" y="${Y(play.c.y - play.r - 2)}" font-size="2.2" text-anchor="middle" font-family="sans-serif" fill="#123" stroke="#fff" stroke-width="0.4" paint-order="stroke">Spielplatz</text>`);
  for (const pa of hofWege) out.push(`<polyline points="${pa.filter((_, i) => i % 2 === 0 || i === pa.length - 1).map((p) => `${X(p.x)},${Y(p.y)}`).join(' ')}" fill="none" stroke="#e8e2d2" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`);
  for (const ip of ideaPaths.filter((x) => x.main)) out.push(`<polyline points="${ip.pts.filter((_, i) => i % 2 === 0 || i === ip.pts.length - 1).map((p) => `${X(p.x)},${Y(p.y)}`).join(' ')}" fill="none" stroke="#c4ae84" stroke-width="${ip.w}" stroke-linejoin="round" stroke-linecap="round"/>`);
  for (let k = 0; k < N; k++) if (paved[k]) { const p = at(k); out.push(`<rect x="${X(p.x - cell / 2)}" y="${Y(p.y + cell / 2)}" width="${cell}" height="${cell}" fill="#e3dccb"/>`); }
  if (pavilion) { const pq = pavilion.q, pc = { x: (pq[0].x + pq[2].x) / 2, y: (pq[0].y + pq[2].y) / 2 }; out.push(`<polygon points="${pq.map((p) => `${X(p.x)},${Y(p.y)}`).join(' ')}" fill="#6d6a66" stroke="#fff" stroke-width="0.4"/><text x="${X(pc.x)}" y="${Y(pc.y) + 1}" font-size="3" fill="#fff" text-anchor="middle" font-family="Helvetica">Gemeinschaftshaus ${pavilion.f} G</text>`); }
  if (terrace) out.push(`<rect x="${X(terrace.c.x - terrace.w / 2)}" y="${Y(terrace.c.y + terrace.h / 2)}" width="${terrace.w}" height="${terrace.h}" fill="#e8e2d2" stroke="#b9ae92" stroke-width="0.3"/><text x="${X(terrace.c.x)}" y="${Y(terrace.c.y)}" font-size="1.8" text-anchor="middle" dominant-baseline="middle" font-family="sans-serif" fill="#123">Gemeinschaft</text>`);
  for (const r of rills) out.push(`<polyline points="${r.map((p) => `${X(p.x)},${Y(p.y)}`).join(' ')}" fill="none" stroke="#4a8aa3" stroke-width="0.7" stroke-dasharray="1.6 0.6" stroke-linecap="round"/>`);
  for (const k of strip) { const p = at(k); out.push(`<rect x="${X(p.x - cell / 2)}" y="${Y(p.y + cell / 2)}" width="${cell}" height="${cell}" fill="#a8cfdc"/>`); }
  for (const swale of swales.filter((w) => w.flat)) out.push(`<ellipse cx="${X(swale.c.x)}" cy="${Y(swale.c.y)}" rx="${swale.rx.toFixed(1)}" ry="${swale.ry.toFixed(1)}" fill="#9cc7d8" fill-opacity="0.35" stroke="#4a8aa3" stroke-width="0.3" stroke-dasharray="1.2 0.8"/><text x="${X(swale.c.x)}" y="${Y(swale.c.y - swale.ry + 2)}" font-size="2" text-anchor="middle" font-family="sans-serif" fill="#123">Flutwiese (20 cm)</text>`);
  for (const swale of swales.filter((w) => !w.flat)) out.push(`<ellipse cx="${X(swale.c.x)}" cy="${Y(swale.c.y)}" rx="${swale.rx.toFixed(1)}" ry="${swale.ry.toFixed(1)}" fill="#9cc7d8" stroke="#4a8aa3" stroke-width="0.3"/><text x="${X(swale.c.x)}" y="${Y(swale.c.y)}" font-size="2" text-anchor="middle" dominant-baseline="middle" font-family="sans-serif" fill="#123">${swale === swales.reduce((b, w) => (w.rx * w.ry > b.rx * b.ry ? w : b), swales[0]) && swales.length > 1 ? 'Senke' : 'Mulde'}</text>`);
  for (const h of hedge) out.push(`<rect x="${X(h.x - 0.8 * cell)}" y="${Y(h.y + 0.8 * cell)}" width="${1.6 * cell}" height="${1.6 * cell}" fill="#2f5a2a"/>`);
  for (const t of trees) out.push(`<circle cx="${X(t.x)}" cy="${Y(t.y)}" r="2.6" fill="#3f7a3a" fill-opacity="0.8" stroke="#2c5a28" stroke-width="0.2"/>`);
  for (const b of indoorBins) out.push(`<rect x="${X(b.x - 2)}" y="${Y(b.y + 1.5)}" width="4" height="3" fill="#8d8d8d" stroke="#fff" stroke-width="0.3"/><text x="${X(b.x)}" y="${Y(b.y)}" font-size="1.8" text-anchor="middle" dominant-baseline="middle" font-family="sans-serif" fill="#fff">M</text>`);
  for (const v of svc) out.push(`<rect x="${X(v.c.x - v.w / 2)}" y="${Y(v.c.y + v.h / 2)}" width="${v.w.toFixed(1)}" height="${v.h.toFixed(1)}" fill="${v.kind === 'muell' ? '#8d8d8d' : '#5b7fa6'}" stroke="#333" stroke-width="0.2"/><text x="${X(v.c.x)}" y="${Y(v.c.y)}" font-size="1.8" text-anchor="middle" dominant-baseline="middle" font-family="sans-serif" fill="#fff">${v.kind === 'muell' ? 'M' : 'R'}</text>`);
  for (const r of fireRoutes) out.push(`<polyline points="${r.filter((_, i) => i % 2 === 0 || i === r.length - 1).map((p) => `${X(p.x)},${Y(p.y)}`).join(' ')}" fill="none" stroke="#a9c48f" stroke-width="3.5" stroke-opacity="0.9" stroke-linejoin="round"/><polyline points="${r.filter((_, i) => i % 2 === 0 || i === r.length - 1).map((p) => `${X(p.x)},${Y(p.y)}`).join(' ')}" fill="none" stroke="#d6d0ba" stroke-width="3.3" stroke-dasharray="0.45 0.75" stroke-linejoin="round"/>`);
  for (const [fi, a] of fireArea.entries()) out.push(`<rect transform="rotate(${(-(fireAng[fi] || 0) * 180 / Math.PI).toFixed(1)} ${X(a.x)} ${Y(a.y)})" x="${X(a.x - 6)}" y="${Y(a.y + 3.5)}" width="12" height="7" fill="none" stroke="#d0302a" stroke-width="0.4" stroke-dasharray="1 0.6"/><text x="${X(a.x)}" y="${Y(a.y)}" font-size="1.8" text-anchor="middle" dominant-baseline="middle" font-family="sans-serif" fill="#a01010">FW-Aufstellfläche</text>`);
  for (const ga of gates.filter((ga) => fireRoutes.some((r) => r.some((q) => ga.some((g0) => Math.hypot(g0.x - q.x, g0.y - q.y) < 2))))) { const c = ga[(ga.length / 2) | 0]; out.push(`<text x="${X(c.x)}" y="${Y(c.y - 3)}" font-size="1.8" text-anchor="middle" font-family="sans-serif" fill="#a01010" stroke="#fff" stroke-width="0.4" paint-order="stroke">FW-Durchfahrt 3,5 × 3,5</text>`); }
  for (const f of fireNo) out.push(`<text x="${X(f.x)}" y="${Y(f.y + 3)}" font-size="1.8" text-anchor="middle" font-family="sans-serif" fill="#a01010" stroke="#fff" stroke-width="0.4" paint-order="stroke">2. Rettungsweg baulich</text>`);
  for (const f of fire) out.push(`<circle cx="${X(f[0].x)}" cy="${Y(f[0].y)}" r="1.5" fill="none" stroke="#d0302a" stroke-width="0.5"/>`);
  out.push(`<polygon points="${pts(zone)}" fill="none" stroke="#666" stroke-width="0.4" stroke-dasharray="2 1"/>`);
  for (const s of streets) out.push(`<line x1="${X(s.a.x)}" y1="${Y(s.a.y)}" x2="${X(s.b.x)}" y2="${Y(s.b.y)}" stroke="#c00" stroke-width="1"/>`);
  for (const h of houses) for (const q of h.bars) out.push(`<polygon points="${pts(q)}" fill="#3b3b3b" stroke="#3b3b3b" stroke-width="0.2"/>`);
  // Wege (gestrichelt): je Straße der kürzeste öffentliche Weg in die Mitte, ausgedünnt
  for (const pa of paths) out.push(`<polyline points="${pa.filter((_, i) => i % 3 === 0 || i === pa.length - 1).map((p) => `${X(p.x)},${Y(p.y)}`).join(' ')}" fill="none" stroke="#8a5a2b" stroke-width="0.7" stroke-dasharray="1.5 1"/>`);
  if (kitaG) out.push(`<polygon points="${kitaG.q.map((p) => `${X(p.x)},${Y(p.y)}`).join(' ')}" fill="#e9dfb0" fill-opacity="0.9" stroke="#8a6d1d" stroke-width="0.5" stroke-dasharray="1.5 1"/><text x="${X(kitaG.q.reduce((t, p) => t + p.x, 0) / 4)}" y="${Y(kitaG.q.reduce((t, p) => t + p.y, 0) / 4)}" font-size="2.6" text-anchor="middle" dominant-baseline="middle" fill="#3a2f12">Kita-Garten ${Math.round(kitaG.m2)} m²</text>`);
  for (const h of heads) {
    const q = [[-4, -h.d / 2], [4, -h.d / 2], [4, h.d / 2], [-4, h.d / 2]].map(([u, v]) => ({ x: h.c.x + u * h.t.x + v * h.n.x, y: h.c.y + u * h.t.y + v * h.n.y }));
    out.push(`<polygon points="${q.map((p) => `${X(p.x)},${Y(p.y)}`).join(' ')}" fill="#f2c14e" fill-opacity="0.85" stroke="#b08a2a" stroke-width="0.4"/><text x="${X(h.c.x + (h.d / 2 - 2) * h.n.x)}" y="${Y(h.c.y + (h.d / 2 - 2) * h.n.y)}" font-size="2.4" text-anchor="middle" dominant-baseline="middle" fill="#3a2f12">${h.name}</text>`);
  }
  for (const ga of gates) { const a = ga[0], b = ga[ga.length - 1]; out.push(`<line x1="${X(a.x)}" y1="${Y(a.y)}" x2="${X(b.x)}" y2="${Y(b.y)}" stroke="#f2c14e" stroke-width="2.2"/>`); const c = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }; out.push(`<text x="${X(c.x)}" y="${Y(c.y)}" font-size="2.2" text-anchor="middle" font-family="sans-serif" fill="#123" stroke="#fff" stroke-width="0.4" paint-order="stroke">Durchgang EG</text>`); }
  for (const h of houses) {
    const q = h.bars[0];
    const c = q.reduce((s, p) => ({ x: s.x + p.x / q.length, y: s.y + p.y / q.length }), { x: 0, y: 0 });
    out.push(`<text x="${X(c.x)}" y="${Y(c.y)}" font-size="3" fill="#fff" text-anchor="middle" dominant-baseline="middle" font-family="sans-serif">${h.floors} G</text>`);
  }
  if (address) ideaLabels.push({ p: { x: address.x, y: address.y + 2 }, t: 'Adressplatz' });
  if (play && ringAt) { const ra = ringAt, pl = play; for (const l of ideaLabels) if (l.t === 'Rundwiese' && Math.hypot(l.p.x - pl.c.x, l.p.y - pl.c.y) < pl.r + 8) l.p = { x: 2 * ra.c.x - l.p.x, y: 2 * ra.c.y - l.p.y }; }
  for (const l of ideaLabels) out.push(`<text x="${X(l.p.x)}" y="${Y(l.p.y)}" font-size="2.6" font-style="italic" text-anchor="middle" font-family="serif" fill="#3a2a10" stroke="#fff" stroke-width="0.5" paint-order="stroke">${l.t}</text>`);
  const fmt = (x: number) => Math.round(x).toLocaleString('de-DE');
  const NAME: Record<string, string> = { mitte: 'Mitte', rand: 'Randraum', vorzone: 'Vorzone', rest: 'Abstandsgrün/Wege' };
  for (const s of spaces) {
    if (s.kind === 'rest' || s.area < 60) continue;
    if (play && Math.hypot(play.c.x - s.centre.x, play.c.y - s.centre.y) < play.r + 3) s.centre = { x: s.centre.x, y: play.c.y + play.r + 4 };
    // ringförmige Vorzone: Schwerpunkt liegt im Hof – Etikett dort weglassen
    if (s.kind === 'vorzone') { const ci = Math.floor((s.centre.x - x0) / cell), cj = Math.floor((s.centre.y - y0) / cell); if (ci < 0 || cj < 0 || ci >= nx || cj >= ny || keyOf(cj * nx + ci) !== 'vorzone') continue; }
    /* schmaler langer Randraum (Fahnenstiel): ist der Wohnweg zur Straße, kein Aufenthaltsraum */
    const lane = s.kind === 'rand' && s.dia <= 10 && s.area / (s.dia * s.dia) >= 3;
    const t = lane ? `Wohnweg ${fmt(s.area)} m²` : s.kind === 'vorzone' ? `${NAME[s.kind]} ${fmt(s.area)} m²` : `${NAME[s.kind]} ${fmt(s.area)} m² · Ø ${fmt(s.dia)} m · ${Math.round(s.sun2h * 100)} % ≥ 2 h`;
    out.push(`<text x="${X(s.centre.x)}" y="${Y(s.centre.y)}" font-size="2.6" text-anchor="middle" font-family="sans-serif" fill="#123" stroke="#fff" stroke-width="0.5" paint-order="stroke">${t}</text>`);
  }
  const m = spaces.find((s) => s.kind === 'mitte');
  const sunAll = spaces.filter((s) => s.kind !== 'vorzone').reduce((t, s) => t + s.sun2h * s.area, 0) / Math.max(1, spaces.filter((s) => s.kind !== 'vorzone').reduce((t, s) => t + s.area, 0));
  const foot1 = `${opts.title ?? ''} · Freifläche ${fmt(free)} m² (${Math.round((free / zoneArea) * 100)} %)`;
  const foot2 = `Mitte ${m ? `${fmt(m.area)} m², Ø ${fmt(m.dia)} m, Fassung ${Math.round(m.framed * 100)} %${greenFramed > m.framed + 0.01 ? ` + grüne Kante ${Math.round((greenFramed - m.framed) * 100)} Pkt.` : ''}` : '–'} · Sonne ≥ 2 h am 21.3.: ${Math.round(sunAll * 100)} % der Gartenflächen (BRE ≥ 50 %)`;
  const foot3 = `Mietergärten ${fmt(uses.gardens)} m², Spielplatz ${fmt(uses.play)} m², ${uses.trees} Bäume · Mitte von ${access.reached}/${access.streets} Straßen erreichbar (Wege ≥ 5 m${access.gates ? `, ${access.gates} Durchgang EG` : ''})`;
  const fs = Math.min(3, W / 70);
  out.push(`<text x="${pad}" y="${(ny * cell + 2 * pad + head + 6).toFixed(1)}" font-size="${fs.toFixed(2)}" font-family="sans-serif">${foot1}</text>`);
  out.push(`<text x="${pad}" y="${(ny * cell + 2 * pad + head + 6 + fs * 1.4).toFixed(1)}" font-size="${fs.toFixed(2)}" font-family="sans-serif">${foot2}</text>`);
  out.push(`<text x="${pad}" y="${(ny * cell + 2 * pad + head + 6 + fs * 2.8).toFixed(1)}" font-size="${fs.toFixed(2)}" font-family="sans-serif">${foot3}</text>`);
  const foot4 = `≈ ${uses.units} WE · Müll ${uses.bins}× außen${uses.binsIn ? ` + ${uses.binsIn}× Müllraum EG` : ''} (M) · ${uses.bikes} Rad, Besucher außen (R)${bikesIn ? ` + ${bikesIn}× im EG` : ''} · Mulden ${fmt(uses.swale)}/${fmt(uses.swaleNeed)} m²${uses.swaleNeed > 0 && uses.swale < 0.9 * uses.swaleNeed ? ' + Rigole' : ''}${uses.fire ? ` · FW: ${uses.fire}× > 50 m, ${uses.fireOk} Aufstellfl. mit Zufahrt 3,5 m${fireHof ? ` (${fireHof} von der Hofseite)` : ''}, ${uses.fire - uses.fireOk} baulich${uses.fire > uses.fireOk ? ' (Sicherheitstreppenhaus – Mehrkosten)' : ''}` : ' · FW ≤ 50 m'} · ${uses.hofWege} Hofwege${uses.terrace ? ', Gemeinschaftsfläche' : ''}`;
  out.push(`<text x="${pad}" y="${(ny * cell + 2 * pad + head + 6 + fs * 4.2).toFixed(1)}" font-size="${fs.toFixed(2)}" font-family="sans-serif">${foot4}</text>`);
  out.push(
    `<g font-size="${(fs * 0.85).toFixed(2)}" font-family="sans-serif" transform="translate(${pad},${(ny * cell + 2 * pad + head + 8 + fs * 5.2).toFixed(1)}) scale(${(fs / 3).toFixed(3)})">` +
      Object.entries(FILL).map(([k, c], i) => `<rect x="${i * 34}" y="0" width="4" height="3" fill="${c}"/><text x="${i * 34 + 5}" y="2.6" font-size="2.6">${NAME[k]}</text>`).join('') +
      `<line x1="${4 * 34 + 8}" y1="3" x2="${4 * 34 + 12}" y2="0" stroke="#556" stroke-width="0.3"/><text x="${4 * 34 + 13}" y="2.6" font-size="2.6">unter 2 h Sonne (21.3.)</text><rect x="${5 * 34 + 8}" y="0" width="4" height="3" fill="#c9b87a"/><text x="${5 * 34 + 13}" y="2.6" font-size="2.6">Mietergarten</text><circle cx="${6 * 34 + 10}" cy="1.5" r="1.5" fill="#3f7a3a"/><text x="${6 * 34 + 13}" y="2.6" font-size="2.6">Baum</text></g>`,
  );
  out.push(`<rect x="0" y="0" width="${W.toFixed(1)}" height="${(pad - 2 + fs * 1.6 + headLines.length * fs * 1.3).toFixed(1)}" fill="#fff" fill-opacity="0.92"/>`);
  out.push(`<text x="${pad}" y="${(pad - 2).toFixed(1)}" font-size="${(fs * 1.5).toFixed(2)}" font-family="serif" font-weight="bold" fill="#3a2a10">Leitidee: ${ideaTitle}</text>`);
  headLines.forEach((t, i) => out.push(`<text x="${pad}" y="${(pad - 2 + fs * 1.6 + i * fs * 1.3).toFixed(1)}" font-size="${(fs * 0.95).toFixed(2)}" font-family="serif" font-style="italic" fill="#3a2a10">${t}</text>`));
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${(W * 5).toFixed(0)}" height="${(Hh * 5).toFixed(0)}" viewBox="0 0 ${W.toFixed(1)} ${Hh.toFixed(1)}"><rect width="100%" height="100%" fill="#fff"/>${out.join('')}</svg>`;
  return { spaces, svg, free, zoneArea, access, uses, idea: { kind: ideaKind, title: ideaTitle, text: ideaText } };
}

// Freiraumnote 0–100 (Dok. 121 §12.26): Prüfgröße für die Nachwahl unter den besten Ensembles – Sonne und Größe der Mitte je
// Wohnung, Gärten, Spiel, Bäume, Regenwasser, Feuerwehr und ob die Leitidee mit ihren Elementen steht
export function freiraumNote(pl: Plan): number {
  const m = pl.spaces.find((x) => x.kind === 'mitte');
  const u = pl.uses, we = Math.max(1, u.units);
  const weak = /Hofweg|Schattenhof|^Anger/.test(pl.idea.title);
  return Math.round(
    25 * (m ? m.sun2h : 0) +
      15 * Math.min(1, (m ? m.area : 0) / (we * 12)) +
      10 * Math.min(1, u.gardens / (we * 3)) +
      10 * (u.play > 0 ? 1 : 0) +
      10 * Math.min(1, u.trees / (we / 5)) +
      10 * (u.swaleNeed > 0 ? Math.min(1, u.swale / u.swaleNeed) : 1) +
      10 * (u.fire ? u.fireOk / u.fire : 1) +
      10 * (weak ? 0.4 : 1),
  );
}
