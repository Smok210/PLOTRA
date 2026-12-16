/**
 * Trapez-Bürohaus (Nutzer 16.12.2026: „trapezförmige Anpassungen für Bürogebäude“, Referenz: Großraum mit schräger Längsfassade):
 * ein Viereck mit rechtwinkliger Grundseite und schräger Gegenseite wird als Rechteck über der Grundseite mit der kleineren Tiefe
 * geplant – mittlere Tiefe, damit eine Mittelzone mit Kern entsteht (Zonenplan mit Kern in der Mitte). Danach rückt alles ab der Oberkante der Mittelzone (Kern, Flur, obere Arbeitszone, Fassade)
 * um die Mehrtiefe an seiner Stelle nach außen: die obere Zone behält ihre Tiefe und folgt der Schräge, die Mittelzone wird zum Keil,
 * der Kern bekommt eine schräge Oberkante. Untere Zone und Kernräume bleiben rechtwinklig.
 */
type V = { x: number; y: number };

export interface TrapezFrame {
  /** Grundseite von a nach b (Ecken des Umrisses), n zeigt ins Haus */
  a: V; ex: V; n: V; L: number;
  /** Tiefe an a bzw. b (senkrecht zur Grundseite) */
  h0: number; h1: number;
  /** Ersatzrechteck (Grundseite × mittlere Tiefe), gegen den Uhrzeigersinn */
  rect: V[];
}

const sub = (a: V, b: V): V => ({ x: a.x - b.x, y: a.y - b.y });
const dot = (a: V, b: V) => a.x * b.x + a.y * b.y;
const len = (a: V) => Math.hypot(a.x, a.y);

/** Viereck mit Grundseite, an deren Enden die Seiten rechtwinklig stehen (± 2°), Gegenseite 2–25° schräg; sonst null */
export function trapezFrame(polyIn: readonly V[]): TrapezFrame | null {
  let q = polyIn.slice();
  if (q.length === 5 && len(sub(q[0]!, q[4]!)) < 1e-3) q = q.slice(0, 4);
  if (q.length !== 4) return null;
  const sa = q.reduce((t, p, i) => t + p.x * q[(i + 1) % 4]!.y - q[(i + 1) % 4]!.x * p.y, 0);
  if (sa < 0) q = q.reverse();
  const cos2 = Math.sin((2 * Math.PI) / 180);
  let best: TrapezFrame | null = null;
  for (let i = 0; i < 4; i++) {
    const a = q[i]!, b = q[(i + 1) % 4]!, c = q[(i + 2) % 4]!, d = q[(i + 3) % 4]!;
    const L = len(sub(b, a));
    if (L < 15) continue;
    const ex = { x: (b.x - a.x) / L, y: (b.y - a.y) / L }, n = { x: -ex.y, y: ex.x };
    const sb = sub(c, b), sd = sub(d, a);
    if (Math.abs(dot(sb, ex)) > cos2 * len(sb) || Math.abs(dot(sd, ex)) > cos2 * len(sd)) continue;
    const h1 = dot(sb, n), h0 = dot(sd, n);
    if (h0 <= 0 || h1 <= 0) continue;
    const slope = Math.atan(Math.abs(h1 - h0) / L) * (180 / Math.PI);
    if (slope < 2 || slope > 25) continue;
    const hm = (h0 + h1) / 2;
    if (Math.min(h0, h1) < 12) continue;
    const rect = [a, b, { x: b.x + n.x * hm, y: b.y + n.y * hm }, { x: a.x + n.x * hm, y: a.y + n.y * hm }];
    if (!best || L > best.L) best = { a, ex, n, L, h0, h1, rect };
  }
  return best;
}

/** Verschiebung der Punkte ab Abstand yW von der Grundseite um die Mehrtiefe an ihrer Stelle (senkrecht zur Grundseite) */
export function trapezWarp(t: TrapezFrame, yW: number): (p: V) => V {
  const hm = (t.h0 + t.h1) / 2;
  return (p) => {
    const r = sub(p, t.a);
    const x = dot(r, t.ex), y = dot(r, t.n);
    if (y < yW - 0.02) return p;
    const s = Math.max(0, Math.min(1, x / t.L));
    const dlt = t.h0 + (t.h1 - t.h0) * s - hm;
    return { x: p.x + t.n.x * dlt, y: p.y + t.n.y * dlt };
  };
}

/** Abstand der Oberkante der Mittelzone (bzw. der Unterkante der oberen Arbeitszone) von der Grundseite; null ohne Zonenplan */
export function trapezSplit(t: TrapezFrame, meshDatas: readonly { properties: Record<string, unknown>; mesh: { positions: number[] } }[]): number | null {
  const hm = (t.h0 + t.h1) / 2;
  const ys = (m: { mesh: { positions: number[] } }) => { const p = m.mesh.positions, o: number[] = []; for (let i = 0; i < p.length; i += 3) o.push(dot(sub({ x: p[i]!, y: p[i + 1]! }, t.a), t.n)); return o; };
  const fl = meshDatas.filter((m) => m.properties.type === 'room' && m.properties.officeForm && m.properties.floorIndex === 1);
  if (!fl.length) return null;
  const mids = fl.filter((m) => m.properties.unitTypeName === 'Middle').map((m) => Math.max(...ys(m)));
  if (mids.length) return Math.max(...mids);
  // ohne Mittelzone: Unterkante der oberen Arbeitszone (der Flur davor wird zum Keil)
  const top = fl.filter((m) => m.properties.unitTypeName === 'Work').map(ys).filter((y) => Math.max(...y) >= hm - 0.6);
  return top.length ? Math.min(...top.map((y) => Math.min(...y))) : null;
}

/** Meshes und Linien eines Gebäudes verziehen; Flächenangaben nach Verhältnis Trapez / Rechteck */
export function warpDetailing<T extends { meshDatas?: { properties: Record<string, unknown>; mesh: { positions: number[] } }[]; lineDatas?: { polylines: number[][] }[] }>(d: T, f: (p: V) => V, ratio: number): T {
  const wp = (arr: number[]) => { const o = arr.slice(); for (let i = 0; i + 1 < o.length; i += 3) { const p = f({ x: o[i]!, y: o[i + 1]! }); o[i] = p.x; o[i + 1] = p.y; } return o; };
  const AREA = ['grossFloorArea', 'grossInternalArea', 'netInternalArea', 'footprintArea', 'facadeArea', 'area'];
  return {
    ...d,
    ...(d.meshDatas ? { meshDatas: d.meshDatas.map((m) => ({ ...m, mesh: { ...m.mesh, positions: wp(m.mesh.positions) }, properties: Object.fromEntries(Object.entries(m.properties).map(([k, v]) => [k, AREA.includes(k) && typeof v === 'number' && (m.properties.type === 'block-volume' || m.properties.type === 'GFA' || m.properties.type === 'GIA' || m.properties.type === 'NIA') ? Math.round(v * ratio * 10) / 10 : v])) })) } : {}),
    ...(d.lineDatas ? { lineDatas: d.lineDatas.map((l) => ({ ...l, polylines: l.polylines.map(wp) })) } : {}),
  };
}
