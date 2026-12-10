/**
 * Planbild für den Assistenten (Dok. 113, K4): Grundriss eines Abschnitts genordet mit den Kurznamen (r5, w28, d3, f1, W2), wie sie die
 * Planbeschreibung nennt – das Modell erkennt räumliche Lage aus dem Bild verlässlicher als aus Zahlen. Optional Vorher/Nachher
 * nebeneinander (Freigabekarte, Selbstkontrolle) mit hervorgehobenen geänderten Räumen.
 *
 * Gezeichnet mit @napi-rs/canvas; Schrift Liberation Sans aus pdfjs-dist (auf dem Server gibt es sonst keine verlässliche Schrift).
 */
import { createRequire } from 'node:module';
import path from 'node:path';
import { createCanvas, GlobalFonts, type SKRSContext2D } from '@napi-rs/canvas';
import { fpModelToBuilding, type FpModel, type FpUnit } from '@plotra/planedit';

type P = { x: number; y: number };
export interface PlanImageInput {
  parts: FpModel[];
  units: FpUnit[];
  /** Drehung des Gebäudes (Grad): Bild genordet */
  rotationDeg: number;
  /** geänderte Räume (Modellkennungen), hervorgehoben */
  highlight?: string[];
  title?: string;
}

const FONT = 'PlotraPlan';
let fontOk: boolean | null = null;
function font(): string {
  if (fontOk === null) {
    try {
      const dir = path.join(path.dirname(createRequire(import.meta.url).resolve('pdfjs-dist/package.json')), 'standard_fonts');
      fontOk = GlobalFonts.registerFromPath(path.join(dir, 'LiberationSans-Regular.ttf'), FONT) && GlobalFonts.registerFromPath(path.join(dir, 'LiberationSans-Bold.ttf'), `${FONT}Bold`);
    } catch {
      fontOk = false;
    }
  }
  return fontOk ? FONT : 'sans-serif';
}

/** Füllung je Raumart (Modellbau-Pastell wie die Datenfarben der App) */
const FILL: Record<string, string> = {
  BAD: '#d6e6f0', WC: '#d6e6f0', KUECHE: '#f3e7cf', WOHNKUECHE: '#f3e7cf', ESSEN: '#f3e7cf', WOHNEN: '#efe3d3', SCHLAFEN: '#e3ead9', ZIMMER: '#e3ead9',
  DIELE: '#ecebe6', FLUR: '#ecebe6', ABSTELL: '#e6e2ea', HWR: '#e6e2ea', LANDING: '#dcdcdc', GALLERY: '#e4e4e4',
};

function bounds(parts: readonly FpModel[], rot: number): { min: P; max: P } {
  const min = { x: Infinity, y: Infinity }, max = { x: -Infinity, y: -Infinity };
  for (const part of parts) for (const w of part.walls) for (const q of [w.a, w.b]) {
    const p = world(fpModelToBuilding(part.frame, q), rot);
    min.x = Math.min(min.x, p.x); min.y = Math.min(min.y, p.y); max.x = Math.max(max.x, p.x); max.y = Math.max(max.y, p.y);
  }
  return { min, max };
}
function world(p: P, rot: number): P {
  const r = (rot * Math.PI) / 180, c = Math.cos(r), s = Math.sin(r);
  return { x: p.x * c - p.y * s, y: p.x * s + p.y * c };
}

/** ein Plan in das Rechteck (x0, y0, w, h) */
function drawPlan(g: SKRSContext2D, inp: PlanImageInput, box: { x: number; y: number; w: number; h: number }, b: { min: P; max: P }) {
  const F = font();
  const pad = 24;
  const sc = Math.min((box.w - 2 * pad) / Math.max(1, b.max.x - b.min.x), (box.h - 2 * pad - 18) / Math.max(1, b.max.y - b.min.y));
  const ox = box.x + (box.w - (b.max.x - b.min.x) * sc) / 2, oy = box.y + 18 + (box.h - 18 - (b.max.y - b.min.y) * sc) / 2;
  const toPx = (bp: P): [number, number] => { const p = world(bp, inp.rotationDeg); return [ox + (p.x - b.min.x) * sc, oy + (b.max.y - p.y) * sc]; };
  const mp = (part: FpModel, q: [number, number]) => toPx(fpModelToBuilding(part.frame, q));
  const hi = new Set(inp.highlight ?? []);
  /** Strecke einer Öffnung (Mitte t, Breite) auf ihrer Wand, in Pixeln */
  const wallSpan = (part: FpModel, wallId: string, t: number, width: number): [[number, number], [number, number]] | null => {
    const w = part.walls.find((x) => x.id === wallId);
    if (!w) return null;
    const dx = w.b[0] - w.a[0], dy = w.b[1] - w.a[1], l = Math.hypot(dx, dy) || 1;
    const at = (s: number): [number, number] => [w.a[0] + (dx / l) * s, w.a[1] + (dy / l) * s];
    return [mp(part, at(t - width / 2)), mp(part, at(t + width / 2))];
  };
  if (inp.title) { g.fillStyle = '#1d2a2e'; g.font = `bold 14px ${F}Bold, ${F}`; g.fillText(inp.title, box.x + pad, box.y + 16); }
  // Räume: Füllung aus den Wohnungspolygonen
  for (const u of inp.units) for (const r of u.rooms) {
    if (r.polygon.length < 3) continue;
    g.beginPath();
    r.polygon.forEach((q, i) => { const [x, y] = toPx(q); if (i) g.lineTo(x, y); else g.moveTo(x, y); });
    g.closePath();
    g.fillStyle = FILL[r.type] ?? '#eeeeee';
    g.fill();
  }
  for (const part of inp.parts) {
    // geänderte Räume
    for (const r of part.rooms) {
      if (!hi.has(r.id)) continue;
      const [x, y] = mp(part, r.at);
      g.fillStyle = 'rgba(232, 160, 40, 0.28)';
      g.beginPath(); g.arc(x, y, Math.max(10, sc * 0.9), 0, Math.PI * 2); g.fill();
    }
    // Wände
    for (const w of part.walls) {
      const [ax, ay] = mp(part, w.a), [bx, by] = mp(part, w.b);
      g.beginPath(); g.moveTo(ax, ay); g.lineTo(bx, by);
      if (w.kind === 'virtuell' || !(w.thickness > 0)) { g.setLineDash([4, 4]); g.strokeStyle = '#8a8a8a'; g.lineWidth = 1; }
      else { g.setLineDash([]); g.strokeStyle = w.kind === 'innen' ? '#3b4448' : '#1d2a2e'; g.lineWidth = Math.max(1.5, w.thickness * sc); }
      g.stroke();
    }
    g.setLineDash([]);
    const onWall = (wallId: string, t: number, width: number) => wallSpan(part, wallId, t, width);
    // Fenster und Türen
    for (const f of part.windows) {
      const s = onWall(f.wallId, f.t, f.width);
      if (!s) continue;
      g.strokeStyle = '#5aa2c8'; g.lineWidth = Math.max(3, 0.12 * sc);
      g.beginPath(); g.moveTo(...s[0]); g.lineTo(...s[1]); g.stroke();
    }
    for (const d of part.doors) {
      const s = onWall(d.wallId, d.t, d.width);
      if (!s) continue;
      g.strokeStyle = '#ffffff'; g.lineWidth = Math.max(3, 0.2 * sc);
      g.beginPath(); g.moveTo(...s[0]); g.lineTo(...s[1]); g.stroke();
      g.strokeStyle = '#b06a1e'; g.lineWidth = 1;
      g.beginPath(); g.moveTo(...s[0]); g.lineTo(...s[1]); g.stroke();
    }
  }
  // Beschriftung: Räume (Kennung, Name, Fläche), Wohnungen, Wände, Türen, Fenster
  const label = (txt: string, x: number, y: number, size: number, color: string, bold = false) => {
    g.font = `${bold ? 'bold ' : ''}${size}px ${bold ? `${F}Bold, ` : ''}${F}`;
    const w = g.measureText(txt).width;
    g.fillStyle = 'rgba(255,255,255,0.78)';
    g.fillRect(x - w / 2 - 2, y - size + 1, w + 4, size + 3);
    g.fillStyle = color;
    g.fillText(txt, x - w / 2, y);
  };
  const unitsDone = new Set<string>();
  for (const part of inp.parts) {
    for (const w of part.walls) {
      if (!(w.kind === 'innen' || w.kind === 'trenn' || w.kind === 'kern') || !(w.thickness > 0)) continue;
      const [x, y] = mp(part, [(w.a[0] + w.b[0]) / 2, (w.a[1] + w.b[1]) / 2]);
      label(w.id, x, y + 3, 9, '#6b4a8a');
    }
    const onWall = (wallId: string, t: number, width: number) => wallSpan(part, wallId, t, width);
    for (const d of part.doors) { const s = onWall(d.wallId, d.t, 0); if (s) label(d.id, s[0][0], s[0][1] - 4, 8, '#b06a1e'); }
    for (const f of part.windows) { const s = onWall(f.wallId, f.t, 0); if (s) label(f.id, s[0][0], s[0][1] + 11, 8, '#2f7aa0'); }
    for (const r of part.rooms) {
      const [x, y] = mp(part, r.at);
      const dto = findDto(inp.units, part, r.id);
      label(r.id, x, y - 2, 11, hi.has(r.id) ? '#b25d00' : '#1d2a2e', true);
      if (dto) label(`${dto.label} ${dto.areaM2.toFixed(1)} m²`, x, y + 11, 9, '#3b4448');
    }
    for (const r of [...part.rooms].sort((a, c) => c.areaM2 - a.areaM2)) {
      if (!r.unitId || unitsDone.has(r.unitId)) continue;
      unitsDone.add(r.unitId);
      const [x, y] = mp(part, r.at);
      label(`W${r.unitId.replace(/^u/i, '')}`, x, y - 18, 13, '#0f5c5c', true);
    }
  }
}

/** Raum der Wohnung am Schildpunkt eines Modellraums */
function findDto(units: readonly FpUnit[], part: FpModel, roomId: string): { label: string; areaM2: number } | null {
  const r = part.rooms.find((x) => x.id === roomId);
  if (!r) return null;
  const p = fpModelToBuilding(part.frame, r.at);
  for (const u of units) for (const q of u.rooms) if (q.polygon.length >= 3 && inside(p, q.polygon)) return { label: q.label, areaM2: q.areaM2 };
  return null;
}
function inside(p: P, ring: readonly P[]): boolean {
  let c = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i]!, b = ring[j]!;
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) c = !c;
  }
  return c;
}

/** Nordpfeil und Maßstab */
function decorate(g: SKRSContext2D, W: number, H: number, sc: number) {
  const F = font();
  g.fillStyle = '#1d2a2e';
  g.beginPath(); g.moveTo(W - 22, 12); g.lineTo(W - 28, 30); g.lineTo(W - 16, 30); g.closePath(); g.fill();
  g.font = `bold 11px ${F}Bold, ${F}`; g.fillText('N', W - 26, 43);
  const m = sc * 5;
  g.fillRect(12, H - 14, m, 3);
  g.font = `10px ${F}`; g.fillText('5 m', 12 + m + 4, H - 10);
}

/**
 * PNG (base64) eines Plans bzw. Vorher/Nachher. Breite höchstens 1100 px (≈ 1 000 Bild-Token je Bild).
 */
export function renderPlanPng(after: PlanImageInput, before?: PlanImageInput, format: 'png' | 'webp' = 'png'): string {
  const b = bounds(before ? [...before.parts, ...after.parts] : after.parts, after.rotationDeg);
  const aspect = Math.max(0.15, (b.max.y - b.min.y) / Math.max(1, b.max.x - b.min.x));
  // Vorher/Nachher: flache Pläne untereinander, hohe nebeneinander
  const stacked = !!before && aspect < 0.75;
  const cols = before && !stacked ? 2 : 1, rows = stacked ? 2 : 1;
  const W = 1100;
  const pw = W / cols;
  const ph = Math.round(Math.min(stacked ? 520 : 1100, Math.max(240, pw * aspect + 70)));
  const H = ph * rows + 20;
  const cv = createCanvas(W, H);
  const g = cv.getContext('2d');
  g.fillStyle = '#ffffff';
  g.fillRect(0, 0, W, H);
  const box = (k: number) => (stacked ? { x: 0, y: k * ph, w: W, h: ph } : { x: k * pw, y: 0, w: pw, h: ph });
  if (before) drawPlan(g, { ...before, title: before.title ?? 'Vorher' }, box(0), b);
  drawPlan(g, { ...after, title: after.title ?? (before ? 'Nachher' : undefined) }, box(before ? 1 : 0), b);
  if (before) {
    g.strokeStyle = '#d0d0d0';
    g.beginPath();
    if (stacked) { g.moveTo(8, ph); g.lineTo(W - 8, ph); } else { g.moveTo(pw, 8); g.lineTo(pw, H - 8); }
    g.stroke();
  }
  const sc = Math.min((pw - 48) / Math.max(1, b.max.x - b.min.x), (ph - 66) / Math.max(1, b.max.y - b.min.y));
  decorate(g, W, H, sc);
  return (format === 'webp' ? cv.toBuffer('image/webp', 82) : cv.toBuffer('image/png')).toString('base64');
}
