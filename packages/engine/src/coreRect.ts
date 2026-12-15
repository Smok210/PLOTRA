import { dist, ensureCCW, norm, sub, type V } from './geometry.js';

/** größtes Rechteck (an der längsten Kante ausgerichtet, mittig) im konvexen Vieleck mit beiden Seiten ≥ min; null, wenn keins passt */
export function innerCoreRect(poly: V[], min: number): V[] | null {
  const P = ensureCCW(poly);
  let k = 0;
  for (let i = 0; i < P.length; i++) if (dist(P[i]!, P[(i + 1) % P.length]!) > dist(P[k]!, P[(k + 1) % P.length]!)) k = i;
  const u = norm(sub(P[(k + 1) % P.length]!, P[k]!)), n = { x: -u.y, y: u.x };
  const c = P.reduce((t, p) => ({ x: t.x + p.x / P.length, y: t.y + p.y / P.length }), { x: 0, y: 0 });
  const inside = (r: V[]) => r.every((p) => P.every((a, i) => { const b = P[(i + 1) % P.length]!; return (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x) >= -1e-6; }));
  let best: V[] | null = null, bestA = 0;
  for (let hw = min / 2; hw <= 20; hw += 0.25)
    for (let hh = min / 2; hh <= 20; hh += 0.25) {
      if (4 * hw * hh <= bestA) continue;
      const r = [[-hw, -hh], [hw, -hh], [hw, hh], [-hw, hh]].map(([x, y]) => ({ x: c.x + u.x * x! + n.x * y!, y: c.y + u.y * x! + n.y * y! }));
      if (!inside(r)) { if (hh === min / 2) hw = 99; break; }
      best = r; bestA = 4 * hw * hh;
    }
  return best;
}
