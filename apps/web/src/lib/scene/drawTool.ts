// Zeichenwerkzeuge (Gebäude Linie/Polygon, Zonen) mit Live-HUD und Tastatursteuerung.
import type { Alignment, Point2 } from '../types';
import type { SceneView } from './SceneView';
import { polygonArea, polylineToPolygon } from '../util/geo';

export const FIRST_FLOOR_HEIGHT = 4.5;
export const FLOOR_HEIGHT = 2.7;
export const DEFAULT_WIDTH = 12;

/** 'point': ein Klick setzt ein Objekt (Einzelbaum), das Werkzeug bleibt aktiv */
export type DrawKind = 'building' | 'zone' | 'road' | 'point';
export interface DrawHud {
  x: number;
  y: number;
  floors: number;
  width: number;
  height: number;
  area: number;
  /** zone/polygon readout: angle at the last vertex and length of the current segment */
  angle?: number | null;
  length?: number | null;
}

/** Snap radius in screen pixels. */
export const SNAP_PX = 10;

/** Snap geometry of existing objects in local metres (points and segments). */
export interface SnapGeometry {
  points: Point2[];
  segments: [Point2, Point2][];
  /** facades of the surrounding buildings – their extensions are building lines (Fluchten) to snap to */
  alignLines?: [Point2, Point2][];
}

/** how far beyond a facade its building line is offered (m) */
const ALIGN_REACH = 80;
/** Minimum vertices of a closed polygon. */
export const MIN_POLYGON_POINTS = 3;
export interface DrawSnapshot {
  phase: 'points' | 'height';
  pointCount: number;
  mode: 'polyline' | 'polygon';
  hud: DrawHud | null;
  typed: string;
}
export type DrawResult =
  | { kind: 'building'; mode: 'polyline'; points: Point2[]; width: number; alignment: Alignment; floors: number }
  | { kind: 'building'; mode: 'polygon'; polygon: Point2[]; floors: number }
  | { kind: 'zone'; polygon: Point2[] }
  | { kind: 'road'; points: Point2[]; width: number }
  | { kind: 'point'; point: Point2 };

export function heightForFloors(n: number) {
  return n <= 0 ? 0 : FIRST_FLOOR_HEIGHT + (n - 1) * FLOOR_HEIGHT;
}

export class DrawTool {
  points: Point2[] = [];
  cursor: Point2 | null = null;
  phase: 'points' | 'height' = 'points';
  width = DEFAULT_WIDTH;
  alignment: Alignment = 'center';
  floors = 4;
  typed = '';
  private heightStartY = 0;
  private startFloors = 4;
  private lastScreen = { x: 0, y: 0 };
  private typedTimer: ReturnType<typeof setTimeout> | undefined;
  /** cursor snapped onto the first vertex → a click closes the polygon (`hoverClosing`) */
  hoverClosing = false;
  /** a line building whose last click was on its own first vertex → closed ring (O) */
  ringClosed = false;
  /** cursor snapped onto the last vertex → a click finishes (`hoverFinishing`) */
  hoverFinishing = false;
  /** cursor snapped to a guide (extension / right angle of the last segment) */
  snapGuide: { from: Point2; to: Point2 } | null = null;
  /** cursor snapped onto a corner / edge of an existing object */
  snapKind: 'point' | 'line' | null = null;
  /** exact 90° at the last vertex → right-angle marker (tolerance 0.001°) */
  rightAngle = false;
  /** optional provider of object corners/edges to snap to */
  /** `near`: Zeigerposition im Gelände – Quellen mit sehr vielen Punkten (importierte Pläne) liefern nur die Umgebung */
  getSnapGeometry?: (near?: Point2) => SnapGeometry;
  /** Vorschau der gezeichneten Punkte samt Zeiger (Vegetation: Bäume erscheinen schon beim Zeichnen); [] = keine */
  onPreview?: (pts: Point2[]) => void;
  /** Zone wird ein Parkplatz: Vorschau mit Stellplätzen statt leerer Fläche */
  parking = false;
  /** Zone wird eine Geländemodellierung: Vorschau im Blau der fertigen Fläche */
  terrain = false;
  /** called when ←/↑/→ change the alignment, so the choice outside the tool follows */
  onAlignmentChange?: (a: Alignment) => void;
  /** called when a typed number changes the depth, so the choice outside the tool follows */
  onWidthChange?: (w: number) => void;

  constructor(
    private view: SceneView,
    public kind: DrawKind,
    public mode: 'polyline' | 'polygon',
    private onChange: (s: DrawSnapshot) => void,
    private onComplete: (r: DrawResult) => void,
    private onModeChange?: (m: 'polyline' | 'polygon') => void
  ) {
    this.emit();
  }

  private get closedShape() {
    return this.kind === 'zone' || (this.kind === 'building' && this.mode === 'polygon');
  }

  private footprint(): Point2[] | null {
    if (this.kind !== 'building') {
      // hovering the closing/finishing vertex previews the polygon without an extra point
      const extra = this.cursor && this.phase === 'points' && !this.hoverClosing && !this.hoverFinishing ? [this.cursor] : [];
      const pts = [...this.points, ...extra];
      return pts.length >= MIN_POLYGON_POINTS ? pts : null;
    }
    if (this.mode === 'polygon') {
      const pts = this.phase === 'points' && this.cursor ? [...this.points, this.cursor] : this.points;
      return pts.length >= 3 ? pts : null;
    }
    const pts =
      this.ringClosed || (this.phase === 'points' && this.hoverClosing)
        ? [...this.points, this.points[0]]
        : this.phase === 'points' && this.cursor
          ? [...this.points, this.cursor]
          : this.points;
    return pts.length >= 2 ? polylineToPolygon(pts, this.width, this.alignment) : null;
  }

  private redraw() {
    this.onPreview?.(this.phase === 'points' && this.cursor && !this.hoverClosing && !this.hoverFinishing ? [...this.points, this.cursor] : [...this.points]);
    const fp = this.footprint();
    const h = this.phase === 'height' ? heightForFloors(this.floors) : 0;
    const closed = this.kind === 'zone' || (this.kind === 'building' && this.mode === 'polygon');
    this.emit(); // computes the readout (angle → right-angle marker) before drawing
    this.view.drawPreview(this.points, this.phase === 'points' ? this.cursor : null, this.kind === 'road' ? null : fp, h, closed && this.phase === 'height', {
      zone: this.kind === 'zone',
      parking: this.kind === 'zone' && this.parking,
      terrain: this.kind === 'zone' && this.terrain,
      closing: this.hoverClosing,
      finishing: this.hoverFinishing,
      snapped: !!this.snapGuide || !!this.snapKind,
      guide: this.snapGuide,
      rightAngle:
        this.rightAngle && !this.hoverFinishing && this.cursor
          ? { prev: this.points[this.points.length - 2], corner: this.points[this.points.length - 1], next: this.hoverClosing ? this.points[0] : this.cursor }
          : null
    });
  }

  private emit() {
    const fp = this.footprint();
    const area = fp ? polygonArea(fp) : 0;
    const showHud = (this.kind === 'building' || this.kind === 'zone') && (this.phase === 'height' || (this.points.length > 0 && !!this.cursor));
    const last = this.points[this.points.length - 1];
    const prev = this.points[this.points.length - 2];
    const target = this.hoverClosing ? this.points[0] : this.cursor;
    const length = last && target ? Math.hypot(target.x - last.x, target.y - last.y) : null;
    let angle: number | null = null;
    if (prev && last && target && length) {
      // signed change of direction between the previous segment and the new one
      const a0 = Math.atan2(last.y - prev.y, last.x - prev.x);
      const a1 = Math.atan2(target.y - last.y, target.x - last.x);
      angle = ((((a1 - a0 + Math.PI * 3) % (Math.PI * 2)) - Math.PI) * 180) / Math.PI;
    }
    this.rightAngle = angle !== null && Math.abs(Math.abs(angle) - 90) <= 0.001;
    this.onChange({
      phase: this.phase,
      pointCount: this.points.length,
      mode: this.mode,
      typed: this.typed,
      hud: showHud
        ? { x: this.lastScreen.x, y: this.lastScreen.y, floors: this.floors, width: this.mode === 'polyline' ? this.width : 0, height: heightForFloors(this.floors), area, angle, length }
        : null
    });
  }

  pointerMove(e: PointerEvent) {
    this.lastScreen = { x: e.clientX, y: e.clientY };
    if (this.phase === 'height') {
      if (!this.typed) {
        const df = Math.round((this.heightStartY - e.clientY) / 18);
        this.floors = Math.max(1, Math.min(40, this.startFloors + df));
      }
      this.redraw();
      return;
    }
    this.cursor = this.snap(e.clientX, e.clientY);
    this.redraw();
  }

  /**
   * Snapping of the draw tools: targets within SNAP_PX screen pixels –
   * 1. first vertex (closing, from 3 vertices on), 2. last vertex (finishing), 3. guides through the last vertex
   * along the last segment and perpendicular to it (angles 0° / 90°). Typed length fixes the distance.
   */
  private snap(cx: number, cy: number): Point2 | null {
    this.hoverClosing = false;
    this.hoverFinishing = false;
    this.snapGuide = null;
    this.snapKind = null;
    const raw = this.view.groundPoint(cx, cy);
    if (!raw) return null;
    const px = (p: Point2) => {
      const s2 = this.view.toScreen(p);
      return Math.hypot(s2.x - cx, s2.y - cy);
    };
    // candidates like the snapping service: rank (2 tool points > 1 object corners > 0 lines), then distance
    type Cand = { p: Point2; d: number; rank: number; id: 'closing' | 'finishing' | 'point' | 'line' | 'guide'; guide?: { from: Point2; to: Point2 } };
    let best: Cand | null = null;
    const offer = (c: Cand) => {
      if (c.d >= SNAP_PX) return;
      if (!best || c.rank > best.rank || (c.rank === best.rank && c.d < best.d)) best = c;
    };
    const n = this.points.length;
    const first = this.points[0];
    const last = this.points[n - 1];
    // line buildings may close on their first vertex too (ring / O-shape), from 3 vertices on
    const lineRing = this.kind === 'building' && this.mode === 'polyline' && this.phase === 'points';
    if ((this.closedShape || lineRing) && first && n >= MIN_POLYGON_POINTS) offer({ p: { ...first }, d: px(first), rank: 2, id: 'closing' });
    const minPts = this.closedShape ? MIN_POLYGON_POINTS : 2;
    if (last && n >= minPts) offer({ p: { ...last }, d: px(last), rank: 2, id: 'finishing' });
    const geo = this.getSnapGeometry?.(raw);
    if (geo) {
      // Vorfilter in Metern (importierte Pläne bringen zehntausende Punkte): nur Kandidaten in der Nähe auf den Bildschirm rechnen
      const r0 = this.view.toScreen(raw);
      const pxPerM = Math.min(Math.hypot(this.view.toScreen({ x: raw.x + 1, y: raw.y }).x - r0.x, this.view.toScreen({ x: raw.x + 1, y: raw.y }).y - r0.y), Math.hypot(this.view.toScreen({ x: raw.x, y: raw.y + 1 }).x - r0.x, this.view.toScreen({ x: raw.x, y: raw.y + 1 }).y - r0.y));
      const reach = pxPerM > 1e-6 ? (SNAP_PX * 4) / pxPerM : Infinity;
      const far = (q: Point2) => Math.abs(q.x - raw.x) > reach || Math.abs(q.y - raw.y) > reach;
      for (const q of geo.points) if (!far(q)) offer({ p: q, d: px(q), rank: 1, id: 'point' });
      for (const [a2, b2] of geo.segments) {
        if ((a2.x < raw.x - reach && b2.x < raw.x - reach) || (a2.x > raw.x + reach && b2.x > raw.x + reach) || (a2.y < raw.y - reach && b2.y < raw.y - reach) || (a2.y > raw.y + reach && b2.y > raw.y + reach)) continue;
        const dx = b2.x - a2.x;
        const dy = b2.y - a2.y;
        const l2 = dx * dx + dy * dy;
        if (l2 < 1e-9) continue;
        const t = Math.max(0, Math.min(1, ((raw.x - a2.x) * dx + (raw.y - a2.y) * dy) / l2));
        const q = { x: a2.x + dx * t, y: a2.y + dy * t };
        offer({ p: q, d: px(q), rank: 0, id: 'line' });
      }
    }
    // building lines of the surroundings: the extension of a facade; the crossing of two lines ranks higher
    if (geo?.alignLines?.length) {
      const near: { a: Point2; d: Point2; q: Point2; from: Point2 }[] = [];
      for (const [a2, b2] of geo.alignLines) {
        const L = Math.hypot(b2.x - a2.x, b2.y - a2.y);
        if (L < 1e-6) continue;
        const d = { x: (b2.x - a2.x) / L, y: (b2.y - a2.y) / L };
        const t = (raw.x - a2.x) * d.x + (raw.y - a2.y) * d.y;
        if (t > -ALIGN_REACH && t < 0) {
          const q = { x: a2.x + d.x * t, y: a2.y + d.y * t };
          const dd = px(q);
          if (dd < SNAP_PX * 2) near.push({ a: a2, d, q, from: a2 });
          offer({ p: q, d: dd, rank: 0, id: 'guide', guide: { from: a2, to: q } });
        } else if (t > L && t < L + ALIGN_REACH) {
          const q = { x: a2.x + d.x * t, y: a2.y + d.y * t };
          const dd = px(q);
          if (dd < SNAP_PX * 2) near.push({ a: a2, d, q, from: b2 });
          offer({ p: q, d: dd, rank: 0, id: 'guide', guide: { from: b2, to: q } });
        }
      }
      // crossings of two building lines near the cursor (e.g. the corner of two street fronts)
      for (let i = 0; i < near.length; i++)
        for (let j = i + 1; j < near.length; j++) {
          const A = near[i];
          const B = near[j];
          const den = A.d.x * B.d.y - A.d.y * B.d.x;
          if (Math.abs(den) < 0.2) continue; // nearly parallel
          const wx = B.a.x - A.a.x;
          const wy = B.a.y - A.a.y;
          const t = (wx * B.d.y - wy * B.d.x) / den;
          const q = { x: A.a.x + A.d.x * t, y: A.a.y + A.d.y * t };
          offer({ p: q, d: px(q), rank: 1, id: 'guide', guide: { from: A.from, to: q } });
        }
    }
    // angle guides through the last vertex: along the last segment and perpendicular (rank 0)
    const prev = this.points[n - 2];
    if (last && prev) {
      const d = { x: last.x - prev.x, y: last.y - prev.y };
      const len = Math.hypot(d.x, d.y);
      if (len > 1e-6) {
        for (const dir of [
          { x: d.x / len, y: d.y / len },
          { x: -d.y / len, y: d.x / len }
        ]) {
          const t = (raw.x - last.x) * dir.x + (raw.y - last.y) * dir.y;
          const q = { x: last.x + dir.x * t, y: last.y + dir.y * t };
          offer({ p: q, d: px(q), rank: 0, id: 'guide', guide: { from: last, to: q } });
        }
      }
    }
    let p = raw;
    const b = best as Cand | null;
    if (b) {
      p = b.p;
      if (b.id === 'closing') this.hoverClosing = true;
      else if (b.id === 'finishing') this.hoverFinishing = true;
      else if (b.id === 'guide') this.snapGuide = b.guide ?? null;
      else this.snapKind = b.id;
      if (b.id === 'closing' || b.id === 'finishing') return p;
    }
    // typed length (the length readout is editable) → fixed distance along the cursor direction
    const typedLen = this.kind === 'zone' ? parseFloat(this.typed) : NaN;
    if (last && Number.isFinite(typedLen) && typedLen > 0) {
      const v = { x: p.x - last.x, y: p.y - last.y };
      const l = Math.hypot(v.x, v.y) || 1;
      p = { x: last.x + (v.x / l) * typedLen, y: last.y + (v.y / l) * typedLen };
    }
    return p;
  }

  click(e: MouseEvent) {
    this.lastScreen = { x: e.clientX, y: e.clientY };
    if (this.phase === 'height') {
      this.finishHeight();
      return;
    }
    const p = this.snap(e.clientX, e.clientY);
    if (!p) return;
    if (this.kind === 'point') {
      this.onComplete({ kind: 'point', point: p });
      return;
    }
    // click on the (snapped) first vertex closes, click on the last vertex finishes
    if (this.hoverClosing || this.hoverFinishing) {
      this.finishPoints();
      return;
    }
    const last = this.points[this.points.length - 1];
    if (last && Math.hypot(last.x - p.x, last.y - p.y) < 0.01) return; // 1 cm
    this.points.push(p);
    if (this.kind === 'zone') this.typed = '';
    this.cursor = p;
    this.redraw();
  }

  dblclick() {
    // Doppelklick fügt per click zwei identische Punkte hinzu – Duplikat wurde bereits verworfen
    if (this.phase === 'points') this.finishPoints();
  }

  /** set the depth (line mode) from outside – depth choice before / while drawing */
  setWidth(w: number) {
    const v = Math.max(3, Math.min(60, w));
    if (Math.abs(this.width - v) < 1e-9) return;
    this.width = v;
    this.redraw();
  }

  /** set the alignment from outside (alignment choice before / while drawing) */
  setAlignment(a: Alignment) {
    if (this.alignment === a) return;
    this.alignment = a;
    this.redraw();
  }

  /** true wenn behandelt. */
  keydown(e: KeyboardEvent): boolean {
    if (e.ctrlKey || e.metaKey || e.altKey) {
      if ((e.key === 'z' || e.key === 'Z') && !e.shiftKey && this.phase === 'points' && this.points.length) {
        this.points.pop();
        this.redraw();
        return true;
      }
      return false;
    }
    const k = e.key;
    if (k === 'Enter') {
      if (this.kind === 'zone' && this.typed && this.cursor) {
        this.points.push(this.cursor);
        this.typed = '';
        this.redraw();
        return true;
      }
      if (this.phase === 'points') this.finishPoints();
      else this.finishHeight();
      return true;
    }
    if (k === 'Backspace') {
      if (this.typed) {
        this.typed = this.typed.slice(0, -1);
        this.applyTyped();
      } else if (this.phase === 'points') this.points.pop();
      this.redraw();
      return true;
    }
    if (this.kind === 'building' && this.phase === 'points' && this.mode === 'polyline') {
      if (k === 'ArrowLeft' || k === 'ArrowUp' || k === 'ArrowRight') {
        this.alignment = k === 'ArrowLeft' ? 'left' : k === 'ArrowRight' ? 'right' : 'center';
        this.onAlignmentChange?.(this.alignment);
        this.redraw();
        return true;
      }
    }
    if (this.kind === 'building' && this.phase === 'points' && (k === 'p' || k === 'P' || k === 'l' || k === 'L')) {
      this.mode = k === 'p' || k === 'P' ? 'polygon' : 'polyline';
      this.onModeChange?.(this.mode);
      this.redraw();
      return true;
    }
    if (this.kind === 'zone' && this.phase === 'points' && this.points.length > 0 && /^[0-9.,]$/.test(k)) {
      this.typed += k === ',' ? '.' : k;
      this.redraw();
      return true;
    }
    if (this.kind === 'building' && /^[0-9.,]$/.test(k)) {
      this.typed += k === ',' ? '.' : k;
      this.applyTyped();
      clearTimeout(this.typedTimer);
      this.typedTimer = setTimeout(() => {
        this.typed = '';
        this.emit();
      }, 2500);
      this.redraw();
      return true;
    }
    if (this.phase === 'height' && (k === 'ArrowUp' || k === 'ArrowDown')) {
      this.floors = Math.max(1, Math.min(40, this.floors + (k === 'ArrowUp' ? 1 : -1)));
      this.startFloors = this.floors;
      this.heightStartY = this.lastScreen.y;
      this.redraw();
      return true;
    }
    return false;
  }

  private applyTyped() {
    const v = parseFloat(this.typed);
    if (!Number.isFinite(v) || v <= 0) return;
    if (this.phase === 'points') {
      this.width = Math.max(3, Math.min(60, v));
      this.onWidthChange?.(this.width);
    }
    else this.floors = Math.max(1, Math.min(40, Math.round((v - FIRST_FLOOR_HEIGHT) / FLOOR_HEIGHT) + 1));
  }

  private finishPoints() {
    const minPts = this.kind === 'zone' || (this.kind === 'building' && this.mode === 'polygon') ? 3 : 2;
    if (this.points.length < minPts) return;
    this.ringClosed = this.kind === 'building' && this.mode === 'polyline' && this.hoverClosing && this.points.length >= MIN_POLYGON_POINTS;
    this.cursor = null;
    this.typed = '';
    if (this.kind === 'building') {
      this.phase = 'height';
      this.heightStartY = this.lastScreen.y;
      this.startFloors = this.floors;
      this.redraw();
      return;
    }
    if (this.kind === 'road') this.onComplete({ kind: 'road', points: [...this.points], width: 10 });
    else this.onComplete({ kind: 'zone', polygon: [...this.points] });
    this.reset();
  }

  private finishHeight() {
    if (this.mode === 'polygon') this.onComplete({ kind: 'building', mode: 'polygon', polygon: [...this.points], floors: this.floors });
    else
      this.onComplete({
        kind: 'building',
        mode: 'polyline',
        points: this.ringClosed ? [...this.points, { ...this.points[0] }] : [...this.points],
        width: this.width,
        alignment: this.alignment,
        floors: this.floors
      });
    this.reset();
  }

  reset() {
    this.points = [];
    this.cursor = null;
    this.hoverClosing = false;
    this.hoverFinishing = false;
    this.snapGuide = null;
    this.snapKind = null;
    this.rightAngle = false;
    this.ringClosed = false;
    this.phase = 'points';
    this.typed = '';
    this.view.clearOverlay();
    this.onPreview?.([]);
    this.emit();
  }

  dispose() {
    clearTimeout(this.typedTimer);
    this.view.clearOverlay();
    this.onPreview?.([]);
  }
}
