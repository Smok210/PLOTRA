// Freiraumplan eines Ensembles (Dok. 121 §12.25, Jury 15.12.2026): Freiräume unabhängig von der Bewertung gemessen und gezeichnet.
//   Mitte (größter Raum ≥ 6 m von Häusern, 3 m vom Rand, um 6 m zurückgewachsen), Randräume (weitere Räume ≥ 150 m²),
//   Vorzone (Streifen ≤ 10 m an der Straße), Abstandsgrün/Wege (Rest).
// Je Raum: Fläche, größter Kreis (Ø), Fassung (Anteil des Raumrands an Hauswänden), Besonnung am 21. März (50° N, 8–16 Uhr,
// halbstündlich): Anteil der Fläche mit mindestens 2 Stunden Sonne – das Kriterium der BRE-Richtlinie für Freiflächen (≥ 50 %).
type P = { x: number; y: number };
export type PlanHouse = { bars: P[][]; floors: number };
export type PlanSpace = { kind: 'mitte' | 'rand' | 'vorzone' | 'rest'; area: number; dia: number; sun2h: number; framed: number; centre: P };
export type Plan = { spaces: PlanSpace[]; svg: string; free: number; zoneArea: number; access: { streets: number; reached: number; gates: number }; uses: { gardens: number; play: number; trees: number; units: number; bins: number; binsIn: number; bikes: number; fire: number; fireOk: number; hofWege: number; terrace: number; swale: number; swaleNeed: number } };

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
  const spaces: PlanSpace[] = [...acc.values()].map((a) => ({
    kind: a.kind,
    area: a.n * cell * cell,
    dia: 2 * a.peak,
    sun2h: a.n ? a.sun / a.n : 0,
    framed: a.edge ? a.framedEdge / a.edge : 0,
    centre: { x: a.sx / a.n, y: a.sy / a.n },
  }));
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

  // Nutzungen (Jury 15.12.2026: „Freiraumkonzept“): Mietergärten vor den EG-Fassaden an der Mitte/Randräumen (bis 4 m, besonnt),
  // Spielplatz an der sonnigsten Stelle der Mitte (≥ 8 m vor Fassaden), Bäume: Straßenreihe in der Vorzone, Haine im Schatten
  const onPath = new Uint8Array(N);
  for (const pa of paths) for (const p of pa) { const i = Math.floor((p.x - x0) / cell), j = Math.floor((p.y - y0) / cell); for (let dj = -2; dj <= 2; dj++) for (let di = -2; di <= 2; di++) { const m = (j + dj) * nx + i + di; if (m >= 0 && m < N) onPath[m] = 1; } }
  const kindAt = (k: number) => (g[k] !== 1 ? null : nearStreet[k] ? 'vorzone' : label[k] >= 0 ? kindOf.get(label[k]) : 'rest');
  const garden = new Uint8Array(N);
  let gardens = 0;
  // Hofzugänge (Jury: Gartenring ohne Lücken): alle ~24 m entlang jeder Fassade eine 3-m-Lücke vom Haus in den Hof
  const doorCell = (p: P) => parts.some((o) => o.q.some((a, i) => { const b = o.q[(i + 1) % o.q.length]; const L = Math.hypot(b.x - a.x, b.y - a.y); if (L < 12) return false; const t = ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / L; if (t < 0 || t > L) return false; const off = Math.abs(((p.x - a.x) * (b.y - a.y) - (p.y - a.y) * (b.x - a.x)) / L); if (off > 5) return false; const n = Math.max(1, Math.round(L / 24)); for (let j = 0; j < n; j++) if (Math.abs(t - ((j + 0.5) * L) / n) < 1.5) return true; return false; }));
  for (let k = 0; k < N; k++) { const kd = kindAt(k); if ((kd === 'mitte' || kd === 'rand') && dB[k] <= 4 && sunH[k] >= 2 && !onPath[k] && !doorCell(at(k))) { garden[k] = 1; gardens += cell * cell; } }
  let play: { c: P; r: number } | null = null;
  if (mitteId !== undefined) {
    const mArea = [...label].filter((l) => l === mitteId).length * cell * cell;
    const r = Math.sqrt(Math.min(400, Math.max(80, 0.06 * mArea)) / Math.PI);
    let best = -1, bs = -Infinity;
    let mx = 0, my = 0, mn = 0;
    for (let k = 0; k < N; k++) if (label[k] === mitteId) { const pk = at(k); mx += pk.x; my += pk.y; mn++; }
    const mc = { x: mx / Math.max(1, mn), y: my / Math.max(1, mn) };
    for (let k = 0; k < N; k++) if (label[k] === mitteId && dB[k] >= 8 + r && dE[k] >= r + 6 && !onPath[k]) { const pk = at(k); const sc = sunH[k] + 0.02 * Math.min(dB[k], 20) - 0.04 * Math.hypot(pk.x - mc.x, pk.y - mc.y); if (sc > bs) { bs = sc; best = k; } }
    if (best < 0) for (let k = 0; k < N; k++) if (label[k] === mitteId && dB[k] >= 4 + r && dE[k] >= r + 3) { const sc = sunH[k] + 0.02 * dB[k]; if (sc > bs) { bs = sc; best = k; } }
    // kleine Mitte: Kleinkinderspiel ≥ 1 m von der Grenze
    if (best < 0) for (let k = 0; k < N; k++) if (label[k] === mitteId && dB[k] >= 3 + r && dE[k] >= r + 1) { const sc = sunH[k] + 0.02 * dB[k]; if (sc > bs) { bs = sc; best = k; } }
    if (best >= 0) play = { c: at(best), r };
  }
  const trees: P[] = [];
  // Baumgruppen statt Raster (Jury): Felder von 16 m, jedes dritte bleibt Lichtung
  const clump = (p: P) => (Math.floor((p.x - x0) / 16) + 2 * Math.floor((p.y - y0) / 16)) % 3 !== 2;
  const spaced = (p: P, d: number) => trees.every((t) => Math.hypot(t.x - p.x, t.y - p.y) >= d) && (!play || Math.hypot(play.c.x - p.x, play.c.y - p.y) >= play.r + 4);
  for (let k = 0; k < N; k++) if (kindAt(k) === 'vorzone' && dB[k] >= 4 && !onPath[k]) { const p = at(k), ds = Math.min(...streets.map((st) => segD(p, st.a, st.b)), Infinity); if (ds >= 1.5 && ds <= 3 && spaced(p, 10)) trees.push(p); }
  for (let k = 0; k < N; k++) { const kd = kindAt(k); if ((kd === 'mitte' || kd === 'rand' || kd === 'rest') && sunH[k] < 2 && dB[k] >= 7 && dE[k] >= 4 && !onPath[k] && clump(at(k)) && spaced(at(k), 9)) trees.push(at(k)); }
  // Infrastruktur (Jury: Müll, Fahrrad, Feuerwehr, Regenwasser)
  // je Haus: Wohnungen ≈ BGF·0,8/75 m²; Müllplatz 1 m² je WE (≥ 6 m²) und Fahrrad 1,5 m² je Platz, 2 Plätze je WE,
  // auf der freien Fläche am nächsten zur Straße beim Haus; Feuerwehr: Fassade > 50 m von der Straße braucht Zufahrt (3,5 m)
  const svc: { c: P; w: number; h: number; kind: 'muell' | 'rad' }[] = [];
  const fire: P[][] = [];
  const fireArea: P[] = [];
  const indoorBins: P[] = [];
  const fireNo: P[] = [];
  let reachCache: Uint8Array | null = null;
  const fireParent = new Int32Array(N).fill(-2);
  const fireRoutes: P[][] = [];
  const rectFree = (k: number, w: number, h: number) => { const i0 = k % nx, j0 = (k / nx) | 0, rw = Math.ceil(w / 2 / cell), rh = Math.ceil(h / 2 / cell); for (let dj = -rh; dj <= rh; dj++) for (let di = -rw; di <= rw; di++) { const i = i0 + di, j = j0 + dj; if (i < 0 || j < 0 || i >= nx || j >= ny) return false; const m = j * nx + i; if (g[m] !== 1 || garden[m]) return false; } return true; };
  // befahrbar: freie Zellen ≥ 1,75 m von Haus und Grenze (3,5 m Breite) und Durchgangszellen; Start an der Straße
  const fireReach = () => {
    if (reachCache) return reachCache;
    const r = new Uint8Array(N);
    const gateCell = new Uint8Array(N);
    for (const ga of gates) for (const p of ga) { const i = Math.floor((p.x - x0) / cell), j = Math.floor((p.y - y0) / cell); for (let dj = -2; dj <= 2; dj++) for (let di = -2; di <= 2; di++) { const m = (j + dj) * nx + i + di; if (m >= 0 && m < N) gateCell[m] = 1; } }
    // nicht durch Mietergärten (Jury)
    const ok = (k: number) => (g[k] === 1 && !garden[k] && dB[k] >= 1.75 && dE[k] >= 1.75) || (gateCell[k] && g[k] !== 0);
    const q: number[] = [];
    for (let k = 0; k < N; k++) if (ok(k) && streets.some((st) => segD(at(k), st.a, st.b) <= 4)) { r[k] = 1; fireParent[k] = -1; q.push(k); }
    for (let h = 0; h < q.length; h++) { const k = q[h], i = k % nx; for (const m of [i > 0 ? k - 1 : -1, i < nx - 1 ? k + 1 : -1, k - nx, k + nx]) if (m >= 0 && m < N && !r[m] && ok(m)) { r[m] = 1; fireParent[m] = k; q.push(m); } }
    return (reachCache = r);
  };
  let units = 0;
  const occ = new Uint8Array(N);
  const fits = (k: number, w: number, h: number) => { const i0 = k % nx, j0 = (k / nx) | 0, rw = Math.ceil(w / 2 / cell), rh = Math.ceil(h / 2 / cell); for (let dj = -rh; dj <= rh; dj++) for (let di = -rw; di <= rw; di++) { const i = i0 + di, j = j0 + dj; if (i < 0 || j < 0 || i >= nx || j >= ny) return false; const m = j * nx + i; if (g[m] !== 1 || occ[m] || garden[m] || dB[m] < 0.5) return false; } return true; };
  const near = (hq: P[][], need: (k: number) => boolean, w = 0, h = 0) => {
    let best = -1, bd = Infinity;
    for (let k = 0; k < N; k++) {
      if (!need(k) || occ[k] || onPath[k] || garden[k] || !fits(k, w, h)) continue;
      const p = at(k);
      const dh = Math.min(...hq.flatMap((q) => q.map((a, i) => segD(p, a, q[(i + 1) % q.length]))));
      if (dh > 30 || dh < 1.5) continue;
      const ds = Math.min(...streets.map((st) => segD(p, st.a, st.b)), 1e6);
      // Müllabfuhr: höchstens 15 m Weg ab der Straße (Jury)
      if (streets.length && ds > 15) continue;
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
    const free1 = (k: number) => g[k] === 1 && dE[k] >= 1;
    { const a = Math.max(6, Math.min(30, we)); const w = Math.sqrt(a * 1.5), hh = a / w; const km = near(h.bars, free1, w, hh); if (km >= 0) { svc.push({ c: at(km), w, h: hh, kind: 'muell' }); block(at(km), Math.max(w, hh) / 2 + 1.5); }
      else if (streets.length) {
        // Blockrand an der Straße: Müllraum im EG, an der straßennächsten Fassadenstelle
        let bp: P | null = null, bd = Infinity;
        for (const q of h.bars) q.forEach((a, i) => { const b = q[(i + 1) % q.length]; const m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }; const d = Math.min(...streets.map((st) => segD(m, st.a, st.b))); if (d < bd) { bd = d; bp = m; } });
        if (bp && bd <= 15) indoorBins.push(bp);
      } }
    // Besucher-Radplätze außen (≤ 40 m²), die übrigen im Haus/UG
    { const a = Math.min(40, 1.5 * 2 * we); const w = Math.max(4, Math.min(12, a / 2.5)), hh = a / w; const kr = near(h.bars, free1, w, hh); if (kr >= 0) { svc.push({ c: at(kr), w, h: hh, kind: 'rad' }); block(at(kr), Math.max(w, hh) / 2 + 1.5); } }
    // Feuerwehr: Fassadenpunkte weiter als 50 m von jeder Straße
    if (streets.length) {
      let far: P | null = null, fd = 50;
      for (const q of h.bars) for (const p of q) { const ds = Math.min(...streets.map((st) => segD(p, st.a, st.b))); if (ds > fd) { fd = ds; far = p; } }
      if (far) {
        // kürzeste Wegzelle zur Fassade: Zelle mit kleinstem Abstand zum fernen Punkt auf einem Weg, sonst Luftlinie zur nächsten Straße
        fire.push([far]);
        // Aufstellfläche 7 × 12 m vor der fernen Fassade (Bewegungsfläche), auf freier Fläche
        // nur Flächen, die über eine befahrbare Fläche (≥ 3,5 m breit, im Grundstück) oder einen Durchgang von der Straße erreichbar sind
        { const reach = fireReach(); let best = -1, bd = Infinity; for (let k = 0; k < N; k++) { if (!reach[k] || dB[k] < 3.5 || dB[k] > 9 || dE[k] < 6.5 || !rectFree(k, 12, 7)) continue; const d = Math.hypot(at(k).x - far.x, at(k).y - far.y); if (d < bd) { bd = d; best = k; } } if (best >= 0 && bd < 25) { fireArea.push(at(best)); const route: P[] = []; for (let k = best; k >= 0; k = fireParent[k]) route.push(at(k)); if (route.length > 1) fireRoutes.push(route); } else fireNo.push(far); }
      }
    }
  }
  // Regenwasser: Mulde ≈ 10 % der Dachfläche (30 cm tief), in der Mitte abseits des Spielplatzes, gern im Schatten
  const roof = parts.reduce((t, o) => t + Math.abs(o.q.reduce((a, p, i) => a + p.x * o.q[(i + 1) % o.q.length].y - o.q[(i + 1) % o.q.length].x * p.y, 0) / 2), 0);
  // mehrere Mulden bis 120 m² (Mulden-Rigolen), bis 10 % der Dachfläche erreicht sind
  const swales: { c: P; rx: number; ry: number }[] = [];
  {
    let left = 0.1 * roof;
    for (let n = 0; n < 8 && left > 15; n++) {
      const A = Math.min(120, left), rx = Math.sqrt(A / Math.PI) * 1.25, ry = A / (Math.PI * rx);
      let best = -1, bs = -Infinity;
      for (const strict of [true, false]) {
        if (best >= 0) break;
        for (let k = 0; k < N; k++) {
          const kd = kindAt(k);
          if (!(kd === 'mitte' || kd === 'rand' || kd === 'rest') || dB[k] < rx + 6 || (strict && (dB[k] > rx + 12 || sunH[k] >= 2)) || dE[k] < rx + 2) continue;
          const p = at(k);
          if (play && Math.hypot(play.c.x - p.x, play.c.y - p.y) < play.r + rx + 6) continue;
          if (swales.some((w) => Math.hypot(w.c.x - p.x, w.c.y - p.y) < w.rx + rx + 3)) continue;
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
      if (best < 0) break;
      swales.push({ c: at(best), rx, ry });
      left -= A;
    }
  }
  for (const sw of swales) for (let i = trees.length - 1; i >= 0; i--) if (Math.hypot(trees[i].x - sw.c.x, trees[i].y - sw.c.y) < sw.rx + 1) trees.splice(i, 1);
  // Hofwege (Jury: Durchgänge enden im Rasen): vom Spielplatz bzw. der Mitte zu jedem Zugang und zu jedem Hofzugang an den
  // Fassaden (= Hauseingang hofseitig); kürzeste Wege über freie Flächen, nicht durch Gärten, Mulden, Spielplatz
  const hofWege: P[][] = [];
  let terrace: { c: P; w: number; h: number } | null = null;
  if (mitteId !== undefined) {
    const blocked = (k: number) => g[k] !== 1 || garden[k] || swales.some((w) => Math.hypot(at(k).x - w.c.x, at(k).y - w.c.y) < w.rx + 0.5);
    const hub = play ? play.c : (() => { let b = -1; for (let k = 0; k < N; k++) if (label[k] === mitteId && (b < 0 || dB[k] > dB[b])) b = k; return at(b); })();
    // Gemeinschaftsfläche 10 × 6 m an der sonnigsten Seite des Spielplatzes
    if (play) for (const [dx, dy] of [[0, -1], [1, 0], [-1, 0], [0, 1]]) { const c = { x: play.c.x + dx * (play.r + 7), y: play.c.y + dy * (play.r + 5) }; const i = Math.floor((c.x - x0) / cell), j = Math.floor((c.y - y0) / cell); const k = j * nx + i; if (k >= 0 && k < N && g[k] === 1 && dB[k] >= 6 && dE[k] >= 4 && sunH[k] >= 2) { terrace = { c, w: 10, h: 6 }; break; } }
    // Netz als Baum (Jury: kein Stich je Tür, Weg tangential am Spielplatz): Start ist der Ring um den Spielplatz bzw. die
    // Mitte; jedes Ziel (nach Entfernung) wird mit dem kürzesten Weg an das bestehende Netz angehängt
    const net = new Uint8Array(N);
    const nb = (k: number) => { const i = k % nx; return [i > 0 ? k - 1 : -1, i < nx - 1 ? k + 1 : -1, k - nx, k + nx]; };
    const inPlay = (k: number) => !!play && Math.hypot(at(k).x - play.c.x, at(k).y - play.c.y) < play.r + 1.5;
    for (let k = 0; k < N; k++) { if (blocked(k) || inPlay(k)) continue; const d = play ? Math.hypot(at(k).x - play.c.x, at(k).y - play.c.y) - play.r : Math.hypot(at(k).x - hub.x, at(k).y - hub.y); if (play ? d >= 1.5 && d < 2.5 : d < 1) net[k] = 1; }
    if (play) { const ring: P[] = []; for (let t = 0; t <= 64; t++) { const w = (t / 64) * 2 * Math.PI; ring.push({ x: play.c.x + Math.cos(w) * (play.r + 2), y: play.c.y + Math.sin(w) * (play.r + 2) }); } hofWege.push(ring); }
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
  const uses = { gardens, play: play ? Math.PI * play.r * play.r : 0, trees: trees.length, units, bins: svc.filter((x) => x.kind === 'muell').length, binsIn: indoorBins.length, bikes: 2 * units, fire: fire.length, fireOk: fireArea.length, hofWege: hofWege.length, terrace: terrace ? 60 : 0, swale: swales.reduce((t, w) => t + Math.PI * w.rx * w.ry, 0), swaleNeed: 0.1 * roof };

  // Zeichnung
  const pad = 14, W = nx * cell + 2 * pad, Hh = ny * cell + 2 * pad + 40;
  const X = (x: number) => (x - x0 + pad).toFixed(1), Y = (y: number) => (ny * cell - (y - y0) + pad).toFixed(1);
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
  if (play) out.push(`<circle cx="${X(play.c.x)}" cy="${Y(play.c.y)}" r="${play.r.toFixed(1)}" fill="#f2d98a" stroke="#a88a2a" stroke-width="0.3"/><text x="${X(play.c.x)}" y="${Y(play.c.y - play.r - 2)}" font-size="2.2" text-anchor="middle" font-family="sans-serif" fill="#123" stroke="#fff" stroke-width="0.4" paint-order="stroke">Spielplatz</text>`);
  for (const pa of hofWege) out.push(`<polyline points="${pa.filter((_, i) => i % 2 === 0 || i === pa.length - 1).map((p) => `${X(p.x)},${Y(p.y)}`).join(' ')}" fill="none" stroke="#e8e2d2" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`);
  if (terrace) out.push(`<rect x="${X(terrace.c.x - terrace.w / 2)}" y="${Y(terrace.c.y + terrace.h / 2)}" width="${terrace.w}" height="${terrace.h}" fill="#e8e2d2" stroke="#b9ae92" stroke-width="0.3"/><text x="${X(terrace.c.x)}" y="${Y(terrace.c.y)}" font-size="1.8" text-anchor="middle" dominant-baseline="middle" font-family="sans-serif" fill="#123">Gemeinschaft</text>`);
  for (const swale of swales) out.push(`<ellipse cx="${X(swale.c.x)}" cy="${Y(swale.c.y)}" rx="${swale.rx.toFixed(1)}" ry="${swale.ry.toFixed(1)}" fill="#9cc7d8" stroke="#4a8aa3" stroke-width="0.3"/><text x="${X(swale.c.x)}" y="${Y(swale.c.y)}" font-size="2" text-anchor="middle" dominant-baseline="middle" font-family="sans-serif" fill="#123">Mulde</text>`);
  for (const t of trees) out.push(`<circle cx="${X(t.x)}" cy="${Y(t.y)}" r="2.6" fill="#3f7a3a" fill-opacity="0.8" stroke="#2c5a28" stroke-width="0.2"/>`);
  for (const b of indoorBins) out.push(`<rect x="${X(b.x - 2)}" y="${Y(b.y + 1.5)}" width="4" height="3" fill="#8d8d8d" stroke="#fff" stroke-width="0.3"/><text x="${X(b.x)}" y="${Y(b.y)}" font-size="1.8" text-anchor="middle" dominant-baseline="middle" font-family="sans-serif" fill="#fff">M</text>`);
  for (const v of svc) out.push(`<rect x="${X(v.c.x - v.w / 2)}" y="${Y(v.c.y + v.h / 2)}" width="${v.w.toFixed(1)}" height="${v.h.toFixed(1)}" fill="${v.kind === 'muell' ? '#8d8d8d' : '#5b7fa6'}" stroke="#333" stroke-width="0.2"/><text x="${X(v.c.x)}" y="${Y(v.c.y)}" font-size="1.8" text-anchor="middle" dominant-baseline="middle" font-family="sans-serif" fill="#fff">${v.kind === 'muell' ? 'M' : 'R'}</text>`);
  for (const r of fireRoutes) out.push(`<polyline points="${r.filter((_, i) => i % 2 === 0 || i === r.length - 1).map((p) => `${X(p.x)},${Y(p.y)}`).join(' ')}" fill="none" stroke="#c9c2a8" stroke-width="3.5" stroke-opacity="0.85" stroke-linejoin="round"/>`);
  for (const a of fireArea) out.push(`<rect x="${X(a.x - 6)}" y="${Y(a.y + 3.5)}" width="12" height="7" fill="none" stroke="#d0302a" stroke-width="0.4" stroke-dasharray="1 0.6"/><text x="${X(a.x)}" y="${Y(a.y)}" font-size="1.8" text-anchor="middle" dominant-baseline="middle" font-family="sans-serif" fill="#a01010">FW-Aufstellfläche</text>`);
  for (const ga of gates.filter((ga) => fireRoutes.some((r) => r.some((q) => ga.some((g0) => Math.hypot(g0.x - q.x, g0.y - q.y) < 2))))) { const c = ga[(ga.length / 2) | 0]; out.push(`<text x="${X(c.x)}" y="${Y(c.y - 3)}" font-size="1.8" text-anchor="middle" font-family="sans-serif" fill="#a01010" stroke="#fff" stroke-width="0.4" paint-order="stroke">FW-Durchfahrt 3,5 × 3,5</text>`); }
  for (const f of fireNo) out.push(`<text x="${X(f.x)}" y="${Y(f.y + 3)}" font-size="1.8" text-anchor="middle" font-family="sans-serif" fill="#a01010" stroke="#fff" stroke-width="0.4" paint-order="stroke">2. Rettungsweg baulich</text>`);
  for (const f of fire) out.push(`<circle cx="${X(f[0].x)}" cy="${Y(f[0].y)}" r="1.5" fill="none" stroke="#d0302a" stroke-width="0.5"/>`);
  out.push(`<polygon points="${pts(zone)}" fill="none" stroke="#666" stroke-width="0.4" stroke-dasharray="2 1"/>`);
  for (const s of streets) out.push(`<line x1="${X(s.a.x)}" y1="${Y(s.a.y)}" x2="${X(s.b.x)}" y2="${Y(s.b.y)}" stroke="#c00" stroke-width="1"/>`);
  for (const h of houses) for (const q of h.bars) out.push(`<polygon points="${pts(q)}" fill="#3b3b3b" stroke="#3b3b3b" stroke-width="0.2"/>`);
  // Wege (gestrichelt): je Straße der kürzeste öffentliche Weg in die Mitte, ausgedünnt
  for (const pa of paths) out.push(`<polyline points="${pa.filter((_, i) => i % 3 === 0 || i === pa.length - 1).map((p) => `${X(p.x)},${Y(p.y)}`).join(' ')}" fill="none" stroke="#8a5a2b" stroke-width="0.7" stroke-dasharray="1.5 1"/>`);
  for (const ga of gates) { const a = ga[0], b = ga[ga.length - 1]; out.push(`<line x1="${X(a.x)}" y1="${Y(a.y)}" x2="${X(b.x)}" y2="${Y(b.y)}" stroke="#f2c14e" stroke-width="2.2"/>`); const c = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }; out.push(`<text x="${X(c.x)}" y="${Y(c.y)}" font-size="2.2" text-anchor="middle" font-family="sans-serif" fill="#123" stroke="#fff" stroke-width="0.4" paint-order="stroke">Durchgang EG</text>`); }
  for (const h of houses) {
    const q = h.bars[0];
    const c = q.reduce((s, p) => ({ x: s.x + p.x / q.length, y: s.y + p.y / q.length }), { x: 0, y: 0 });
    out.push(`<text x="${X(c.x)}" y="${Y(c.y)}" font-size="3" fill="#fff" text-anchor="middle" dominant-baseline="middle" font-family="sans-serif">${h.floors} G</text>`);
  }
  const fmt = (x: number) => Math.round(x).toLocaleString('de-DE');
  const NAME: Record<string, string> = { mitte: 'Mitte', rand: 'Randraum', vorzone: 'Vorzone', rest: 'Abstandsgrün/Wege' };
  for (const s of spaces) {
    if (s.kind === 'rest' || s.area < 60) continue;
    if (play && Math.hypot(play.c.x - s.centre.x, play.c.y - s.centre.y) < play.r + 3) s.centre = { x: s.centre.x, y: play.c.y + play.r + 4 };
    // ringförmige Vorzone: Schwerpunkt liegt im Hof – Etikett dort weglassen
    if (s.kind === 'vorzone') { const ci = Math.floor((s.centre.x - x0) / cell), cj = Math.floor((s.centre.y - y0) / cell); if (ci < 0 || cj < 0 || ci >= nx || cj >= ny || keyOf(cj * nx + ci) !== 'vorzone') continue; }
    const t = s.kind === 'vorzone' ? `${NAME[s.kind]} ${fmt(s.area)} m²` : `${NAME[s.kind]} ${fmt(s.area)} m² · Ø ${fmt(s.dia)} m · ${Math.round(s.sun2h * 100)} % ≥ 2 h`;
    out.push(`<text x="${X(s.centre.x)}" y="${Y(s.centre.y)}" font-size="2.6" text-anchor="middle" font-family="sans-serif" fill="#123" stroke="#fff" stroke-width="0.5" paint-order="stroke">${t}</text>`);
  }
  const m = spaces.find((s) => s.kind === 'mitte');
  const sunAll = spaces.filter((s) => s.kind !== 'vorzone').reduce((t, s) => t + s.sun2h * s.area, 0) / Math.max(1, spaces.filter((s) => s.kind !== 'vorzone').reduce((t, s) => t + s.area, 0));
  const foot1 = `${opts.title ?? ''} · Freifläche ${fmt(free)} m² (${Math.round((free / zoneArea) * 100)} %)`;
  const foot2 = `Mitte ${m ? `${fmt(m.area)} m², Ø ${fmt(m.dia)} m, Fassung ${Math.round(m.framed * 100)} %` : '–'} · Sonne ≥ 2 h am 21.3.: ${Math.round(sunAll * 100)} % der Gartenflächen (BRE ≥ 50 %)`;
  const foot3 = `Mietergärten ${fmt(uses.gardens)} m², Spielplatz ${fmt(uses.play)} m², ${uses.trees} Bäume · Mitte von ${access.reached}/${access.streets} Straßen erreichbar (Wege ≥ 5 m${access.gates ? `, ${access.gates} Durchgang EG` : ''})`;
  const fs = Math.min(3, W / 70);
  out.push(`<text x="${pad}" y="${(ny * cell + 2 * pad + 6).toFixed(1)}" font-size="${fs.toFixed(2)}" font-family="sans-serif">${foot1}</text>`);
  out.push(`<text x="${pad}" y="${(ny * cell + 2 * pad + 6 + fs * 1.4).toFixed(1)}" font-size="${fs.toFixed(2)}" font-family="sans-serif">${foot2}</text>`);
  out.push(`<text x="${pad}" y="${(ny * cell + 2 * pad + 6 + fs * 2.8).toFixed(1)}" font-size="${fs.toFixed(2)}" font-family="sans-serif">${foot3}</text>`);
  const foot4 = `≈ ${uses.units} WE · Müll ${uses.bins}× außen${uses.binsIn ? ` + ${uses.binsIn}× Müllraum EG` : ''} (M) · ${uses.bikes} Rad, Besucher außen (R) · Mulden ${fmt(uses.swale)}/${fmt(uses.swaleNeed)} m²${uses.fire ? ` · FW: ${uses.fire}× > 50 m, ${uses.fireOk} Aufstellfl. mit Zufahrt 3,5 m, ${uses.fire - uses.fireOk} baulich` : ' · FW ≤ 50 m'} · ${uses.hofWege} Hofwege${uses.terrace ? ', Gemeinschaftsfläche' : ''}`;
  out.push(`<text x="${pad}" y="${(ny * cell + 2 * pad + 6 + fs * 4.2).toFixed(1)}" font-size="${fs.toFixed(2)}" font-family="sans-serif">${foot4}</text>`);
  out.push(
    `<g font-size="${(fs * 0.85).toFixed(2)}" font-family="sans-serif" transform="translate(${pad},${(ny * cell + 2 * pad + 8 + fs * 5.2).toFixed(1)}) scale(${(fs / 3).toFixed(3)})">` +
      Object.entries(FILL).map(([k, c], i) => `<rect x="${i * 34}" y="0" width="4" height="3" fill="${c}"/><text x="${i * 34 + 5}" y="2.6" font-size="2.6">${NAME[k]}</text>`).join('') +
      `<line x1="${4 * 34 + 8}" y1="3" x2="${4 * 34 + 12}" y2="0" stroke="#556" stroke-width="0.3"/><text x="${4 * 34 + 13}" y="2.6" font-size="2.6">unter 2 h Sonne (21.3.)</text><rect x="${5 * 34 + 8}" y="0" width="4" height="3" fill="#c9b87a"/><text x="${5 * 34 + 13}" y="2.6" font-size="2.6">Mietergarten</text><circle cx="${6 * 34 + 10}" cy="1.5" r="1.5" fill="#3f7a3a"/><text x="${6 * 34 + 13}" y="2.6" font-size="2.6">Baum</text></g>`,
  );
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${(W * 5).toFixed(0)}" height="${(Hh * 5).toFixed(0)}" viewBox="0 0 ${W.toFixed(1)} ${Hh.toFixed(1)}"><rect width="100%" height="100%" fill="#fff"/>${out.join('')}</svg>`;
  return { spaces, svg, free, zoneArea, access, uses };
}
