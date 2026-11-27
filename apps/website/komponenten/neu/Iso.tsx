/** True isometric massing in plan metres (x = east, y = south, z = up). */
export type Box = { x1: number; y1: number; x2: number; y2: number; fl: number; h?: number; foot?: [number, number][] };
type Pt = [number, number];
const rectFoot = (b: Box): Pt[] => [[b.x1, b.y1], [b.x2, b.y1], [b.x2, b.y2], [b.x1, b.y2]];
/** Grundrisse je Haus (Polygon im Uhrzeigersinn, y nach Süden). */
export function houses(blocks: Box[]) {
  const out: { foot: Pt[]; fl: number }[] = []; const seen = new Set<number>();
  blocks.forEach((b, i) => { const id = b.h ?? 100 + i; if (seen.has(id)) return; seen.add(id); out.push({ foot: b.foot ?? rectFoot(b), fl: b.fl }); });
  return out;
}
/** Abstandsflächen als Streifen vor jeder Außenwand, Tiefe d. */
export function wallStrips(foot: Pt[], d: number): Pt[][] {
  return foot.map((p, i) => { const q = foot[(i + 1) % foot.length]!; const dx = q[0] - p[0], dy = q[1] - p[1]; const l = Math.hypot(dx, dy) || 1; const nx = dy / l * d, ny = -dx / l * d;
    return [p, q, [q[0] + nx, q[1] + ny], [p[0] + nx, p[1] + ny]]; });
}

const C = Math.cos(Math.PI / 6);
const FH = 3.1;
const P = (x: number, y: number, z = 0) => `${((x - y) * C).toFixed(2)},${((x + y) * 0.5 - z).toFixed(2)}`;
const poly = (...p: string[]) => p.join(" ");

/** Blockrand-Variante: Haus 1 als L (Nordriegel + Ostflügel), Haus 2 als Zeile im Süden. */
export const COURT: Box[] = [
  { x1: 0, y1: 0, x2: 64, y2: 12, fl: 5, h: 1, foot: [[0, 0], [64, 0], [64, 34], [52, 34], [52, 12], [0, 12]] },
  { x1: 52, y1: 12, x2: 64, y2: 34, fl: 5, h: 1 },
  { x1: 0, y1: 44, x2: 44, y2: 56, fl: 5, h: 2 },
];
export const ROWS: Box[] = [
  { x1: 2, y1: 0, x2: 62, y2: 11, fl: 6 },
  { x1: 2, y1: 22, x2: 62, y2: 33, fl: 6 },
  { x1: 2, y1: 44, x2: 62, y2: 55, fl: 6 },
];
const CONTEXT: Box[] = [
  { x1: -34, y1: -44, x2: 20, y2: -30, fl: 5 }, { x1: 26, y1: -44, x2: 96, y2: -30, fl: 6 },
  { x1: 80, y1: -18, x2: 96, y2: 30, fl: 4 }, { x1: 80, y1: 36, x2: 96, y2: 60, fl: 5 },
  { x1: -34, y1: -18, x2: -18, y2: 22, fl: 5 }, { x1: -34, y1: 28, x2: -18, y2: 60, fl: 4 },
  { x1: -34, y1: 82, x2: 30, y2: 96, fl: 5 }, { x1: 36, y1: 82, x2: 96, y2: 96, fl: 6 },
];
const PLOT = [[-3, -3], [67, -4], [68, 59], [-4, 60]] as const;

function Mass({ b, rise, ctx, selected = false }: { b: Box; rise: number; ctx?: boolean; selected?: boolean }) {
  if (!ctx && rise < 0.01) return null;
  const h = b.fl * FH * rise;
  const { x1, y1, x2, y2 } = b;
  const sw = selected ? 2 : ctx ? 0.6 : 1;
  const stroke = selected ? "var(--accent-strong)" : ctx ? "var(--fog)" : "var(--ink)";
  const floors = [];
  if (!ctx) for (let f = 1; f < b.fl; f++) {
    const z = f * FH * rise;
    floors.push(<polyline key={f} points={poly(P(x1, y2, z), P(x2, y2, z), P(x2, y1, z))} fill="none" stroke="var(--ink)" strokeOpacity={0.35} strokeWidth={0.5} vectorEffect="non-scaling-stroke" />);
  }
  const bays = [];
  if (!ctx && rise > 0.05) for (let x = x1 + 3; x < x2 - 1; x += 3.6) {
    bays.push(<line key={`s${x}`} x1={(x - y2) * C} y1={(x + y2) * 0.5 - 0.6} x2={(x - y2) * C} y2={(x + y2) * 0.5 - h + 0.6} stroke="var(--ink)" strokeOpacity={0.12} strokeWidth={0.5} vectorEffect="non-scaling-stroke" />);
  }
  const d = h * 0.55;
  return (
    <g strokeLinejoin="round">
      {!ctx && rise > 0.01 && <polygon points={poly(P(x1, y1), P(x1 + d, y1 - d), P(x2 + d, y1 - d), P(x2 + d, y2 - d), P(x2, y2), P(x1, y2))} fill="var(--ink)" fillOpacity={0.14} />}
      <polygon points={poly(P(x1, y2), P(x2, y2), P(x2, y2, h), P(x1, y2, h))} fill={ctx ? "var(--frost)" : selected ? "var(--clay)" : "var(--white)"} stroke={stroke} strokeWidth={sw} vectorEffect="non-scaling-stroke" />
      <polygon points={poly(P(x2, y1), P(x2, y2), P(x2, y2, h), P(x2, y1, h))} fill={ctx ? "var(--fog)" : selected ? "var(--clay)" : "var(--white)"} stroke={stroke} strokeWidth={sw} vectorEffect="non-scaling-stroke" />
      {bays}{floors}
      <polygon points={poly(P(x1, y1, h), P(x2, y1, h), P(x2, y2, h), P(x1, y2, h))} fill={selected ? "var(--terracotta)" : "var(--white)"} stroke={stroke} strokeWidth={sw} vectorEffect="non-scaling-stroke" />
    </g>
  );
}

/** Terrakotta-Kontur rundum: Grundfläche (sichtbare Kanten), alle sichtbaren Senkrechten, Dachrand. */
function SelectionOutline({ foot, h }: { foot: Pt[]; h: number }) {
  const back = foot.reduce((m, p, i) => (p[0] + p[1] < foot[m]![0] + foot[m]![1] ? i : m), 0);
  const st = { fill: "none", stroke: "var(--accent-strong)", strokeWidth: 2, vectorEffect: "non-scaling-stroke" as const, strokeLinejoin: "round" as const };
  return <g pointerEvents="none">
    {foot.map((p, i) => { const q = foot[(i + 1) % foot.length]!; const nx = q[1] - p[1], ny = p[0] - q[0]; return nx > 0 || ny > 0 ? <line key={`b${i}`} x1={(p[0] - p[1]) * C} y1={(p[0] + p[1]) * 0.5} x2={(q[0] - q[1]) * C} y2={(q[0] + q[1]) * 0.5} {...st} /> : null; })}
    {foot.map((p, i) => i === back ? null : <line key={`v${i}`} x1={(p[0] - p[1]) * C} y1={(p[0] + p[1]) * 0.5} x2={(p[0] - p[1]) * C} y2={(p[0] + p[1]) * 0.5 - h} {...st} />)}
    <polygon points={foot.map(([x, y]) => P(x, y, h)).join(" ")} {...st} />
  </g>;
}

export function Massing({ blocks = COURT, rise = 1, draw = 1, noise = 0, wind = 0, setbacks = 0, selected = false, className = "" }: {
  blocks?: Box[]; rise?: number; draw?: number; noise?: number; wind?: number; setbacks?: number; selected?: boolean; className?: string;
}) {
  const sortedCtx = [...CONTEXT].sort((a, b) => a.x2 + a.y2 - (b.x2 + b.y2));
  const sorted = [...blocks].sort((a, b) => a.x2 + a.y2 - (b.x2 + b.y2));
  const plotPts = PLOT.map(([x, y]) => P(x, y)).join(" ");
  const len = 4 * 2 * 70 * 0.95;
  return (
    <svg viewBox="-92 -30 180 118" className={className} role="img" aria-label="Isometrische Ansicht der Baukörper auf dem Grundstück">
      {/* street */}
      <polygon points={poly(P(-40, 64), P(104, 64), P(104, 76), P(-40, 76))} fill="var(--fog)" fillOpacity={0.35} />
      <polygon points={poly(P(70, -50), P(78, -50), P(78, 104), P(70, 104))} fill="var(--fog)" fillOpacity={0.25} />
      {/* noise bands */}
      {[0, 1, 2, 3].map((i) => (
        <polygon key={i} points={poly(P(-40, 62 - i * 9), P(104, 62 - i * 9), P(104, 62 - (i + 1) * 9), P(-40, 62 - (i + 1) * 9))}
          fill="var(--slate)" fillOpacity={noise * (0.42 - i * 0.1)} />
      ))}
      {sortedCtx.filter((b) => b.x2 + b.y2 < 40).map((b, i) => <Mass key={`c${i}`} b={b} rise={1} ctx />)}
      <polygon points={plotPts} fill="none" stroke="var(--accent-strong)" strokeWidth={1} vectorEffect="non-scaling-stroke"
        strokeDasharray={len} strokeDashoffset={len * (1 - draw)} pathLength={len} strokeLinejoin="round" />
      {PLOT.map(([x, y], i) => draw >= (i + 0.5) / 4 && (
        <circle key={i} cx={(x - y) * C} cy={(x + y) * 0.5} r={1.6} fill="var(--white)" stroke="var(--accent-strong)" strokeWidth={1.5} vectorEffect="non-scaling-stroke" />
      ))}
      {setbacks > 0 && houses(blocks).flatMap((hs, i) => wallStrips(hs.foot, Math.max(3, 0.4 * hs.fl * FH) * setbacks).map((st, k) =>
        <polygon key={`s${i}-${k}`} points={st.map(([x, y]) => P(x, y)).join(" ")} fill="var(--frost)" fillOpacity={0.1} stroke="var(--slate)" strokeWidth={1} strokeDasharray="3 2" vectorEffect="non-scaling-stroke" />))}
      {sorted.map((b, i) => <Mass key={i} b={b} rise={Math.min(1, Math.max(0, rise * 1.5 - i * 0.15))} />)}
      {selected && blocks[0] && <SelectionOutline foot={houses(blocks)[0]!.foot} h={blocks[0].fl * FH * Math.min(1, rise)} />}
      {sortedCtx.filter((b) => b.x2 + b.y2 >= 40).map((b, i) => <Mass key={`d${i}`} b={b} rise={1} ctx />)}
      {wind > 0 && (
        <g transform="translate(88 -26)" opacity={wind} fill="none" stroke="var(--ink)" strokeWidth={0.6}>
          <circle r={9} strokeOpacity={0.3} vectorEffect="non-scaling-stroke" /><circle r={4.5} strokeOpacity={0.3} vectorEffect="non-scaling-stroke" />
          <path d="M-9 3 L0 -1.2 L9 -3 L0 1.2Z" fill="var(--slate)" vectorEffect="non-scaling-stroke" />
          <text y={15} textAnchor="middle" fontSize={4} fill="var(--ink)" stroke="none" fontFamily="var(--font-mono)">WIND · WSW</text>
        </g>
      )}
    </svg>
  );
}
