// Kanten importierter 3D-Modelle ohne Dreiecksdiagonalen (Nutzer 03.12.2026: „die importierten OBJ-Modelle sollen nicht
// trianguliert werden“). three.js zerlegt jede Fläche in Dreiecke; EdgesGeometry blendet nur Kanten aus, die genau zwei Dreiecke
// mit kleinem Knick teilen. Exporte aus CAD-Programmen haben aber oft Fächer und T-Stöße (eine lange Kante grenzt an mehrere
// kurze): dann zählt jede kurze Kante als Rand und die Diagonalen der Dach- und Wandflächen erscheinen.
//
// Hier gilt eine Kante als sichtbar, wenn sie
//  - zwei Dreiecke mit einem Knick über `creaseDeg` trennt, oder
//  - ein Rand ist (nur ein Dreieck) und auf ihrer Außenseite KEINE Fläche derselben Ebene anschließt (echter Rand einer Fläche).
// Ränder, an die in derselben Ebene weitere Dreiecke anschließen (T-Stoß, Fächer), entfallen.
type V3 = [number, number, number];

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = (a: V3) => Math.hypot(a[0], a[1], a[2]);

interface Tri {
  p: [V3, V3, V3];
  n: V3;
  d: number;
}

/**
 * Sichtbare Kanten eines Dreiecksnetzes (Weltkoordinaten, je Dreieck 9 Zahlen). `tol` = Lagetoleranz in Modelleinheiten
 * (Punkte verschweißen, Ebenenabstand). Ergebnis: Segmentpaare (je 6 Zahlen).
 */
export function featureEdges(tris: ArrayLike<number>, opts: { creaseDeg?: number; tol?: number } = {}): Float32Array {
  const tol = opts.tol ?? 0.002;
  const cosCrease = Math.cos(((opts.creaseDeg ?? 20) * Math.PI) / 180);
  const cosPlane = Math.cos((2 * Math.PI) / 180);
  const q = (v: number) => Math.round(v / tol);
  const keyOf = (p: V3) => `${q(p[0])},${q(p[1])},${q(p[2])}`;

  const list: Tri[] = [];
  for (let i = 0; i + 8 < tris.length; i += 9) {
    const p: [V3, V3, V3] = [
      [tris[i]!, tris[i + 1]!, tris[i + 2]!],
      [tris[i + 3]!, tris[i + 4]!, tris[i + 5]!],
      [tris[i + 6]!, tris[i + 7]!, tris[i + 8]!]
    ];
    const c = cross(sub(p[1], p[0]), sub(p[2], p[0]));
    const l = len(c);
    if (l < tol * tol) continue; // entartet
    const n: V3 = [c[0] / l, c[1] / l, c[2] / l];
    list.push({ p, n, d: dot(n, p[0]) });
  }

  // Kanten über verschweißte Punkte → angrenzende Dreiecke
  const edges = new Map<string, { a: V3; b: V3; tris: number[] }>();
  list.forEach((t, ti) => {
    for (let k = 0; k < 3; k++) {
      const a = t.p[k]!, b = t.p[(k + 1) % 3]!;
      const ka = keyOf(a), kb = keyOf(b);
      if (ka === kb) continue;
      const key = ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
      const e = edges.get(key);
      if (e) e.tris.push(ti);
      else edges.set(key, { a, b, tris: [ti] });
    }
  });

  // Ebenen-Eimer für die Prüfung „schließt in derselben Ebene eine Fläche an?“ (Normale ohne Vorzeichen, Abstand gerundet)
  const planeKey = (n: V3, d: number) => {
    const s = n[0] < -1e-9 || (Math.abs(n[0]) <= 1e-9 && (n[1] < -1e-9 || (Math.abs(n[1]) <= 1e-9 && n[2] < 0))) ? -1 : 1;
    return `${Math.round(n[0] * s * 50)},${Math.round(n[1] * s * 50)},${Math.round(n[2] * s * 50)}|${Math.round((d * s) / (tol * 20))}`;
  };
  const buckets = new Map<string, number[]>();
  list.forEach((t, ti) => {
    const k = planeKey(t.n, t.d);
    const arr = buckets.get(k);
    if (arr) arr.push(ti);
    else buckets.set(k, [ti]);
  });
  const neighbours = (t: Tri): number[] => {
    // Nachbarschlüssel (Rundungsgrenzen): Normale ±1, Abstand ±1
    const s = t.n[0] < -1e-9 || (Math.abs(t.n[0]) <= 1e-9 && (t.n[1] < -1e-9 || (Math.abs(t.n[1]) <= 1e-9 && t.n[2] < 0))) ? -1 : 1;
    const nk = [Math.round(t.n[0] * s * 50), Math.round(t.n[1] * s * 50), Math.round(t.n[2] * s * 50)];
    const dk = Math.round((t.d * s) / (tol * 20));
    const out: number[] = [];
    for (let a = -1; a <= 1; a++)
      for (let b = -1; b <= 1; b++)
        for (let c = -1; c <= 1; c++)
          for (let e = -1; e <= 1; e++) out.push(...(buckets.get(`${nk[0]! + a},${nk[1]! + b},${nk[2]! + c}|${dk + e}`) ?? []));
    return out;
  };
  const inside = (t: Tri, p: V3): boolean => {
    if (Math.abs(dot(t.n, p) - t.d) > tol * 5) return false;
    const [a, b, c] = t.p;
    const v0 = sub(c, a), v1 = sub(b, a), v2 = sub(p, a);
    const d00 = dot(v0, v0), d01 = dot(v0, v1), d02 = dot(v0, v2), d11 = dot(v1, v1), d12 = dot(v1, v2);
    const den = d00 * d11 - d01 * d01;
    if (Math.abs(den) < 1e-18) return false;
    const u = (d11 * d02 - d01 * d12) / den;
    const v = (d00 * d12 - d01 * d02) / den;
    const e = 1e-6;
    return u >= -e && v >= -e && u + v <= 1 + e;
  };

  const out: number[] = [];
  for (const e of edges.values()) {
    if (e.tris.length === 2) {
      const n0 = list[e.tris[0]!]!.n, n1 = list[e.tris[1]!]!.n;
      if (Math.abs(dot(n0, n1)) >= cosCrease) continue; // flacher Übergang (wie EdgesGeometry)
    } else if (e.tris.length === 1) {
      // Rand: schließt auf der Außenseite eine Fläche derselben Ebene an? Dann ist es ein T-Stoß bzw. Fächer → weglassen
      const t = list[e.tris[0]!]!;
      const dir = sub(e.b, e.a);
      const l = len(dir);
      const third = t.p.find((x) => keyOf(x) !== keyOf(e.a) && keyOf(x) !== keyOf(e.b)) ?? t.p[0];
      let out3 = cross(t.n, dir);
      const ol = len(out3) || 1;
      out3 = [out3[0] / ol, out3[1] / ol, out3[2] / ol];
      // nach außen: weg vom dritten Punkt des Dreiecks
      if (dot(out3, sub(third, e.a)) > 0) out3 = [-out3[0], -out3[1], -out3[2]];
      const eps = Math.max(tol * 4, l * 0.01);
      const cand = neighbours(t).filter((j) => j !== e.tris[0] && Math.abs(dot(list[j]!.n, t.n)) >= cosPlane);
      const covered = [0.2, 0.5, 0.8].every((f) => {
        const m: V3 = [e.a[0] + dir[0] * f + out3[0] * eps, e.a[1] + dir[1] * f + out3[1] * eps, e.a[2] + dir[2] * f + out3[2] * eps];
        return cand.some((j) => inside(list[j]!, m));
      });
      if (covered) continue;
    }
    out.push(e.a[0], e.a[1], e.a[2], e.b[0], e.b[1], e.b[2]);
  }
  return new Float32Array(out);
}
