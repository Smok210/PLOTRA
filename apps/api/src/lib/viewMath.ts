// Projektion der Aufnahme auf dem Server (Dok. 117 E5): dieselbe Rechnung wie treeArrange.ts im Web, ohne three.js.
// `vp` = Projektion × Ansicht als 16 Zahlen spaltenweise (THREE.Matrix4.toArray), Bildkoordinaten 0…1 (y nach unten).

export type Mat4 = readonly number[];
export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

/** Weltpunkt → Bildpunkt (0…1) und Tiefe; null hinter der Kamera */
export function project(vp: Mat4, p: Vec3): { x: number; y: number; w: number } | null {
  const cx = vp[0]! * p.x + vp[4]! * p.y + vp[8]! * p.z + vp[12]!;
  const cy = vp[1]! * p.x + vp[5]! * p.y + vp[9]! * p.z + vp[13]!;
  const cw = vp[3]! * p.x + vp[7]! * p.y + vp[11]! * p.z + vp[15]!;
  if (!(cw > 1e-6)) return null;
  return { x: (cx / cw + 1) / 2, y: (1 - cy / cw) / 2, w: cw };
}

/** 4×4-Inverse (spaltenweise) */
export function invert(m: Mat4): number[] | null {
  const [a00, a01, a02, a03, a10, a11, a12, a13, a20, a21, a22, a23, a30, a31, a32, a33] = m as number[];
  const b00 = a00! * a11! - a01! * a10!;
  const b01 = a00! * a12! - a02! * a10!;
  const b02 = a00! * a13! - a03! * a10!;
  const b03 = a01! * a12! - a02! * a11!;
  const b04 = a01! * a13! - a03! * a11!;
  const b05 = a02! * a13! - a03! * a12!;
  const b06 = a20! * a31! - a21! * a30!;
  const b07 = a20! * a32! - a22! * a30!;
  const b08 = a20! * a33! - a23! * a30!;
  const b09 = a21! * a32! - a22! * a31!;
  const b10 = a21! * a33! - a23! * a31!;
  const b11 = a22! * a33! - a23! * a32!;
  const det = b00 * b11 - b01 * b10 + b02 * b09 + b03 * b08 - b04 * b07 + b05 * b06;
  if (!det) return null;
  const d = 1 / det;
  return [
    (a11! * b11 - a12! * b10 + a13! * b09) * d,
    (a02! * b10 - a01! * b11 - a03! * b09) * d,
    (a31! * b05 - a32! * b04 + a33! * b03) * d,
    (a22! * b04 - a21! * b05 - a23! * b03) * d,
    (a12! * b08 - a10! * b11 - a13! * b07) * d,
    (a00! * b11 - a02! * b08 + a03! * b07) * d,
    (a32! * b02 - a30! * b05 - a33! * b01) * d,
    (a20! * b05 - a22! * b02 + a23! * b01) * d,
    (a10! * b10 - a11! * b08 + a13! * b06) * d,
    (a01! * b08 - a00! * b10 - a03! * b06) * d,
    (a30! * b04 - a31! * b02 + a33! * b00) * d,
    (a21! * b02 - a20! * b04 - a23! * b00) * d,
    (a11! * b07 - a10! * b09 - a12! * b06) * d,
    (a00! * b09 - a01! * b07 + a02! * b06) * d,
    (a31! * b01 - a30! * b03 - a32! * b00) * d,
    (a20! * b03 - a21! * b01 + a22! * b00) * d,
  ];
}

const apply = (m: number[], x: number, y: number, z: number): Vec3 => {
  const w = m[3]! * x + m[7]! * y + m[11]! * z + m[15]!;
  return { x: (m[0]! * x + m[4]! * y + m[8]! * z + m[12]!) / w, y: (m[1]! * x + m[5]! * y + m[9]! * z + m[13]!) / w, z: (m[2]! * x + m[6]! * y + m[10]! * z + m[14]!) / w };
};

/** Bildpunkt (0…1) → Weltpunkt auf der Ebene y = groundY; null über dem Horizont */
export function unproject(vp: Mat4, x: number, y: number, groundY: number): Vec3 | null {
  const inv = invert(vp);
  if (!inv) return null;
  const nx = x * 2 - 1;
  const ny = 1 - y * 2;
  const a = apply(inv, nx, ny, -1);
  const b = apply(inv, nx, ny, 1);
  const dy = b.y - a.y;
  if (Math.abs(dy) < 1e-9) return null;
  const t = (groundY - a.y) / dy;
  if (!(t > 0)) return null;
  return { x: a.x + (b.x - a.x) * t, y: groundY, z: a.z + (b.z - a.z) * t };
}

/** Bildhöhe (Anteil der Bildhöhe) eines senkrechten Objekts von `height` m am Weltfuß */
export function pixelHeight(vp: Mat4, foot: Vec3, height: number): number {
  const a = project(vp, foot);
  const b = project(vp, { x: foot.x, y: foot.y + height, z: foot.z });
  return a && b ? a.y - b.y : 0;
}
