'use client';
import { useId } from 'react';

/* Zeichnungen aus dem Lovable-Entwurf: Schichten am Grundstück und detaillierter Grundriss (Beispielstudie). */
const LAYERS = [['Planungsrecht', '§ 34 BauGB · kein Bebauungsplan erfasst'], ['Nutzungen', 'Wohnen und Mischnutzung im Umfeld'], ['Erschließung', 'Straßenbahn in 70 m'], ['Grün und Bäume', '23 % Grünanteil'], ['Gelände und Wasser', '20,2 m · Überschwemmungsgebiet']] as const;
/* ------------------------------------------------------------------ */
const ROADS = 'M0 60H200M0 140H200M50 0V200M150 0V200';
function blockBuildings() {
  const out: [number, number, number, number, number][] = []; const xs = [[0, 44], [56, 144], [156, 200]]; const ys = [[0, 54], [66, 134], [146, 200]];
  let n = 0;
  xs.forEach(([x0, x1]) => ys.forEach(([y0, y1]) => {
    for (let x = x0! + 2; x < x1! - 8; x += 16) { out.push([x, y0! + 2, Math.min(13, x1! - 2 - x), 9, n++ % 3]); out.push([x, y1! - 11, Math.min(13, x1! - 2 - x), 9, n++ % 3]); }
  }));
  return out.filter(([x, y]) => !(x > 80 && x < 120 && y > 80 && y < 120));
}
const BUILDINGS = blockBuildings();
const TREES = Array.from({ length: 34 }, (_, i) => [160 + (i * 37) % 38, 4 + (i * 23) % 46] as const).concat(Array.from({ length: 12 }, (_, i) => [8 + (i * 13) % 34, 150 + (i * 17) % 44] as const));
function LayerContent({ i, hatch }: { i: number; hatch: string }) {
  const parcel = <g><rect x="88" y="88" width="24" height="24" className="map-plot map-plot-strong" />{[[88,88],[112,88],[112,112],[88,112]].map(([x,y], k) => <circle key={k} cx={x} cy={y} r="1.5" className="map-parcel-point" />)}</g>;
  if (i === 0) return <><rect width="200" height="200" className="map-land" /><path d="M0 0H44V54H0Z M156 146H200V200H156Z" fill={`url(#${hatch})`} className="map-bplan" /><path d="M56 66H144V134H56Z" className="map-34" />{parcel}</>;
  if (i === 1) return <><rect width="200" height="200" className="map-land" />{BUILDINGS.map(([x, y, w, h, u], k) => <rect key={k} x={x} y={y} width={w} height={h} className={`map-use-${u}`} />)}{parcel}</>;
  if (i === 2) return <><rect width="200" height="200" className="map-land" /><path d={ROADS} className="map-road-case" /><path d={ROADS} className="map-road-fill" /><path d="M0 60H200" className="map-tram" /><path d="M0 60H200" className="map-tram-ticks" />{[30, 100, 170].map(x => <circle key={x} cx={x} cy="60" r="4" className="map-stop" />)}{parcel}</>;
  if (i === 3) return <><rect width="200" height="200" className="map-land" /><path d="M156 0H200V54H156Z" className="map-park" /><path d="M0 146H44V200H0Z" className="map-wood" />{TREES.map(([x, y], k) => <circle key={k} cx={x} cy={y} r="2.2" className="map-tree" />)}<circle cx="96" cy="70" r="2.2" className="map-tree" /><circle cx="104" cy="70" r="2.2" className="map-tree" />{parcel}</>;
  return <><rect width="200" height="200" className="map-land" />{[20, 50, 80, 110, 140, 170].map((o, k) => <path key={o} d={`M0 ${o}C50 ${o - 18} 120 ${o + 22} 200 ${o - 8}`} className={k % 2 ? 'map-contour' : 'map-contour map-contour-strong'} />)}<path d="M0 168C50 150 110 196 200 172V200H0Z" className="map-water" />{parcel}</>;
}
export function LayersIso({ animate = true }: { animate?: boolean }) {
  const id = useId().replace(/:/g, ''); const iso = (x: number, y: number, off: number) => [260 + 0.85 * (x - y), off + 0.36 * (x + y)] as const;
  const offs = LAYERS.map((_, i) => 14 + i * 112);
  const top = offs[0]!; const bottom = offs[offs.length - 1]!;
  const corners = [[88, 88], [88, 112], [112, 112], [112, 88]] as const;
  return <svg viewBox="60 0 700 610" role="img" aria-label="Fünf gestapelte Ebenen am Grundstück" className="layers-iso">
    <defs><clipPath id={`${id}c`}><rect width="200" height="200" /></clipPath><pattern id={`${id}h`} width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><path d="M0 0v5" className="map-hatch" /></pattern></defs>
    {[...LAYERS].map((l, i) => ({ l, i })).reverse().map(({ l, i }) => { const off = offs[i]!; const [lx, ly] = iso(200, 0, off);
      return <g key={l[0]} className={animate ? 'project-layer' : ''} style={{ animationDelay: `${(LAYERS.length - 1 - i) * 110}ms`, ['--from' as string]: `${(LAYERS.length - 1 - i) * 60}px` }}>
        <g transform={`matrix(.85 .36 -.85 .36 260 ${off})`}><g clipPath={`url(#${id}c)`}><LayerContent i={i} hatch={`${id}h`} /></g><rect width="200" height="200" className="map-frame" /></g>
        <line x1={lx + 4} y1={ly} x2={lx + 40} y2={ly} className="map-leader" /><circle cx={lx} cy={ly} r="2" className="map-leader-dot" /><text x={lx + 46} y={ly - 2} className="map-layer-title">{l[0]}</text><text x={lx + 46} y={ly + 12} className="map-sub">{l[1]}</text></g>; })}
    {corners.map(([x, y]) => { const [a, b] = iso(x, y, top); const [, c] = iso(x, y, bottom); return <line key={`${x}${y}`} x1={a} y1={b} x2={a} y2={c} className="map-column" />; })}
  </svg>;
}

/* ------------------------------------------------------------------ */
type Unit = { t: 1 | 2 | 3 | 4; W: number; m: [number, number, number, number, number, number]; door?: number; area: number };
const D = 80;
export const PLAN_UNITS: Unit[] = [
  { t: 4, W: 150, m: [1, 0, 0, 1, 0, 0], area: 91 }, { t: 2, W: 80, m: [1, 0, 0, 1, 150, 0], area: 60 }, { t: 3, W: 115, m: [1, 0, 0, 1, 230, 0], area: 76 }, { t: 1, W: 60, m: [1, 0, 0, 1, 345, 0], area: 43 },
  { t: 2, W: 110, m: [-1, 0, 0, -1, 110, 180], area: 60 }, { t: 2, W: 110, m: [-1, 0, 0, -1, 220, 180], area: 60 }, { t: 3, W: 185, m: [-1, 0, 0, -1, 405, 180], area: 76 },
  { t: 3, W: 120, m: [0, 1, -1, 0, 585, 180], area: 76 }, { t: 4, W: 180, m: [-1, 0, 0, -1, 585, 380], door: 82, area: 91 },
];
const apply = (m: Unit['m'], x: number, y: number) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]] as const;
type Gap = [number, number];
function H(y: number, x1: number, x2: number, gaps: Gap[] = []) { let d = ''; let s = x1; [...gaps].sort((a, b) => a[0] - b[0]).forEach(([a, b]) => { if (a > s) d += `M${s} ${y}H${a}`; s = b; }); if (x2 > s) d += `M${s} ${y}H${x2}`; return d; }
function V(x: number, y1: number, y2: number, gaps: Gap[] = []) { let d = ''; let s = y1; [...gaps].sort((a, b) => a[0] - b[0]).forEach(([a, b]) => { if (a > s) d += `M${x} ${s}V${a}`; s = b; }); if (y2 > s) d += `M${x} ${s}V${y2}`; return d; }
function Door({ h, c, o }: { h: [number, number]; c: [number, number]; o: [number, number] }) { return <path d={`M${h[0]} ${h[1]}L${o[0]} ${o[1]}Q${o[0] + c[0] - h[0]} ${o[1] + c[1] - h[1]} ${c[0]} ${c[1]}`} className="plan-door" />; }
function Window({ c, w }: { c: number; w: number }) { return <g><rect x={c - w / 2} y={-4} width={w} height={8} className="plan-window" /><path d={`M${c - w / 2} -1.5h${w}M${c - w / 2} 1.5h${w}`} className="plan-window-line" /></g>; }
export function unitRooms(u: Unit) {
  const B = D - 30; const bedEnd = 36 * (u.t - 1); const flurEnd = u.t > 1 ? bedEnd : 40;
  const rooms: { name: string; r: [number, number, number, number] }[] = [];
  for (let k = 0; k < u.t - 1; k++) rooms.push({ name: k === 0 ? 'Schlafen' : `Zimmer ${k}`, r: [36 * k, 0, 36, B] });
  rooms.push({ name: 'Bad', r: [0, B, 24, 30] }, { name: 'Flur', r: [24, B, flurEnd - 24, 30] }, { name: u.t > 1 ? 'Wohnen · Kochen' : 'Wohnen · Schlafen', r: u.t > 1 ? [bedEnd, 0, u.W - bedEnd, D] : [0, 0, u.W, B] });
  return rooms;
}
function UnitDetail({ u }: { u: Unit }) {
  const W = u.W; const B = D - 30; const bedEnd = 36 * (u.t - 1); const flurEnd = u.t > 1 ? bedEnd : 40; const door = u.door ?? 28;
  const bedGaps: Gap[] = Array.from({ length: u.t - 1 }, (_, k) => k === 0 ? [26, 35] : [36 * k + 4, 36 * k + 13]);
  const lx = u.t > 1 ? bedEnd : 0; const lw = W - lx; const tx = lx + lw * 0.45; const ty = u.t > 1 ? B - 4 : B - 14;
  return <g>
    <path d={V(0, 0, D) + V(W, 0, D) + H(D, 0, W, [[door, door + 9]])} className="plan-wall-party" /><path d={V(0, 0, D) + V(W, 0, D) + H(D, 0, W, [[door, door + 9]])} className="plan-wall-party-core" />
    <path d={H(B, 0, Math.max(24, bedEnd), bedGaps) + V(24, B, D, [[B + 4, B + 13]]) + Array.from({ length: u.t - 1 }, (_, k) => V(36 * (k + 1), 0, B)).join('')} className="plan-wall-in" /><path d={H(B, 0, Math.max(24, bedEnd), bedGaps) + V(24, B, D, [[B + 4, B + 13]]) + Array.from({ length: u.t - 1 }, (_, k) => V(36 * (k + 1), 0, B)).join('')} className="plan-wall-in-core" />
    <Door h={[door, D]} c={[door + 9, D]} o={[door, D - 9]} /><Door h={[24, B + 4]} c={[24, B + 13]} o={[33, B + 4]} />
    {bedGaps.map(([a, b]) => <Door key={a} h={[a, B]} c={[b, B]} o={[a, B - 9]} />)}
    {Array.from({ length: u.t - 1 }, (_, k) => <Window key={k} c={36 * k + 18} w={14} />)}<Window c={u.t > 1 ? lx + lw / 2 : W / 2} w={Math.min(24, (u.t > 1 ? lw : W) - 12)} />
    <g className="plan-furn">
      <rect x="2" y={B + 2} width="8" height="17" /><rect x="3.5" y={B + 3.5} width="5" height="14" rx="2" /><rect x="14" y={B + 2} width="7" height="3" /><ellipse cx="17.5" cy={B + 8.5} rx="3" ry="3.5" /><rect x="13" y={D - 8} width="8" height="5" /><circle cx="17" cy={D - 5.5} r="1.2" />
      {Array.from({ length: u.t - 1 }, (_, k) => k === 0 ? <g key={k}><rect x="9" y="2" width="18" height="21" /><path d="M9 7h18M18 2v5" /><rect x="2" y={B - 7} width="16" height="6" /></g> : <g key={k}><rect x={36 * k + 4} y="2" width="10" height="20" /><path d={`M${36 * k + 4} 6h10`} /><rect x={36 * k + 20} y={B - 7} width="14" height="6" /></g>)}
      {u.t === 1 && <g><rect x="3" y="3" width="16" height="20" /><path d="M3 7h16M11 3v4" /></g>}
      <rect x={flurEnd + 2} y={D - 7} width={Math.min(30, W - flurEnd - 4)} height="6" /><circle cx={flurEnd + 7} cy={D - 4} r="1.4" /><circle cx={flurEnd + 11} cy={D - 4} r="1.4" />
      <rect x={tx - 5} y={ty - 4} width="10" height="7" />{[[-4, -8], [2, -8], [-4, 4], [2, 4]].map(([dx, dy]) => <rect key={`${dx}${dy}`} x={tx + dx!} y={ty + dy!} width="3" height="3" />)}
      <rect x={W - 9} y="6" width="7" height="20" /><rect x={W - 19} y="11" width="6" height="10" />
    </g>
  </g>;
}
export function DetailedPlan({ house = 'Haus 1', editing = false, selected = '', onRoom }: { house?: string; editing?: boolean; selected?: string; onRoom?: (key: string, label: string) => void }) {
  const id = useId().replace(/:/g, '');
  const mirror = house === 'Haus 2';
  return <svg viewBox="-20 -20 625 420" className="project-plan-sheet plan-detailed" role="img" aria-label={`Grundriss ${house} · 1. OG · 9 Wohnungen`}>
    <defs><pattern id={`${id}h`} width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><path d="M0 0v5" className="map-hatch" /></pattern></defs>
    <g transform={mirror ? 'matrix(-1 0 0 1 585 0)' : undefined}>
      {PLAN_UNITS.map((u, i) => <rect key={i} width={u.W} height={D} transform={`matrix(${u.m.join(' ')})`} className={`plan-apt-fill plan-apt-${u.t}`} />)}
      <path d="M0 80H405V100H0Z M405 0H585V180H405Z M485 180H505V300H485Z" className="plan-common" /><rect x="405" y="180" width="80" height="120" fill={`url(#${id}h)`} className="plan-store" />
      <path d="M0 0H585V380H405V180H0Z" className="plan-wall-ext" /><path d="M0 0H585V380H405V180H0Z" className="plan-wall-ext-core" />
      <g className="plan-furn"><rect x="413" y="8" width="88" height="80" /><path d="M457 14V88" />{Array.from({ length: 12 }, (_, k) => <path key={k} d={`M413 ${20 + k * 6}H501`} />)}<path d="M435 80V24M479 24V80" /><path d="M518 6L579 62M579 6L518 62" /></g>
      <path d={V(512, 0, 66) + H(66, 512, 585, [[528, 558]]) + H(180, 405, 585, [[485, 505]]) + V(485, 180, 300, [[200, 209], [260, 269]]) + H(240, 405, 485)} className="plan-wall-party" /><path d={V(512, 0, 66) + H(66, 512, 585, [[528, 558]]) + H(180, 405, 585, [[485, 505]]) + V(485, 180, 300, [[200, 209], [260, 269]]) + H(240, 405, 485)} className="plan-wall-party-core" />
      {PLAN_UNITS.map((u, i) => <g key={i} transform={`matrix(${u.m.join(' ')})`}><UnitDetail u={u} /></g>)}
      {editing && PLAN_UNITS.map((u, i) => <g key={`o${i}`} transform={`matrix(${u.m.join(' ')})`}>{unitRooms(u).map(r => { const key = `${i}-${r.name}`; return <rect key={key} x={r.r[0]} y={r.r[1]} width={r.r[2]} height={r.r[3]} className={`plan-room-hit ${selected === key ? 'is-selected' : ''}`} onClick={e => { e.stopPropagation(); onRoom?.(key, `${u.t}-Zi. · ${r.name}`); }} />; })}</g>)}
    </g>
    {PLAN_UNITS.map((u, i) => { const big = unitRooms(u).at(-1)!.r; const [x0, y0] = apply(u.m, big[0] + big[2] / 2, big[1] + big[3] / 2); const x = mirror ? 585 - x0 : x0; const roomy = big[2] >= 56 && big[3] >= 40;
      return <g key={i} className="plan-tag" transform={`translate(${x} ${y0})`}><rect x={roomy ? -22 : -13} y={roomy ? -11 : -6} width={roomy ? 44 : 26} height={roomy ? 22 : 12} /><text y={roomy ? -2 : 3} textAnchor="middle" className="plan-label">{u.t}-Zi.</text>{roomy && <text y="8" textAnchor="middle" className="plan-label plan-label-muted">{u.area} m²</text>}</g>; })}
    <text x={mirror ? 90 : 495} y="140" textAnchor="middle" className="plan-label">TRH · Aufzug</text><text x={mirror ? 140 : 445} y="290" textAnchor="middle" className="plan-label plan-label-muted">Abstellräume</text>
  </svg>;
}
