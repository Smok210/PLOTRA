// Zoomen und Verschieben eines Plan-Blatts (nur Ansicht; der Export nimmt immer das ganze Blatt). Gleiches Verhalten wie im
// Regelgeschoss (PlanSheet): Mausrad/Pinch um den Zeiger, Ziehen verschiebt, Doppelklick zoomt bzw. passt ein, Tasten + − 0 und
// Pfeile. Nutzer 04.12.2026: EG und UG sollen sich genauso zoomen lassen wie die anderen Geschosse.

export interface SheetBox { x: number; y: number; w: number; h: number }

export const MAX_ZOOM = 16;

/**
 * Gemeinsamer Ausschnitt aller Plan-Blätter (Regelgeschoss, EG, UG): sie haben dasselbe Blatt (sheetFrame), also bleiben Maßstab
 * und Lage beim Geschosswechsel erhalten (Nutzer 08.12.2026: „alle Grundrisse perfekt übereinander … keinen Maßstabssprung“).
 * Gilt nur für dasselbe Blatt (`base` als viewBox-Text); ein anderes Haus beginnt wieder mit dem ganzen Blatt.
 */
export const sheetView = $state<{ base: string; zoom: number; origin: { x: number; y: number } | null }>({ base: '', zoom: 1, origin: null });

export class PanZoom {
  zoom = $state(1);
  /** linke obere Ecke des sichtbaren Ausschnitts in Planeinheiten (null = ganzes Blatt) */
  origin = $state<{ x: number; y: number } | null>(null);
  canvasW = $state(0);
  canvasH = $state(0);
  dragging = $state(false);
  svg: SVGSVGElement | undefined = $state();
  private press: { x: number; y: number; ox: number; oy: number; id: number; moved: boolean } | null = null;

  constructor(private readonly base: () => SheetBox) {}

  get win(): SheetBox {
    const b = this.base();
    return { x: this.origin?.x ?? b.x, y: this.origin?.y ?? b.y, w: b.w / this.zoom, h: b.h / this.zoom };
  }
  get vb(): string {
    const w = this.win;
    return `${w.x} ${w.y} ${w.w} ${w.h}`;
  }
  /** Planeinheiten (m) je Bildschirmpixel */
  get px(): number {
    const w = this.win;
    return this.canvasW > 40 && this.canvasH > 40 ? 1 / Math.min((this.canvasW - 36) / w.w, (this.canvasH - 36) / w.h) : w.w / 800;
  }

  fit = () => {
    this.zoom = 1;
    this.origin = null;
  };

  /** Ausschnitt des Blatts `key` übernehmen (aus einem anderen Geschoss), sonst ganzes Blatt */
  restore = (key: string) => {
    if (sheetView.base === key) {
      this.zoom = sheetView.zoom;
      this.origin = sheetView.origin;
    } else this.fit();
  };
  /** eigenen Ausschnitt für die anderen Geschosse merken (in einem $effect: verfolgt Zoom und Lage) */
  save = (key: string) => {
    sheetView.base = key;
    sheetView.zoom = this.zoom;
    sheetView.origin = this.origin;
  };

  toPlan(clientX: number, clientY: number): { x: number; y: number } | null {
    const m = this.svg?.getScreenCTM();
    if (!m) return null;
    const p = new DOMPoint(clientX, clientY).matrixTransform(m.inverse());
    return { x: p.x, y: p.y };
  }

  private clamp(o: { x: number; y: number }, k: number) {
    const b = this.base();
    const w = b.w / k, h = b.h / k;
    return { x: Math.min(b.x + b.w - w / 3, Math.max(b.x - (2 * w) / 3, o.x)), y: Math.min(b.y + b.h - h / 3, Math.max(b.y - (2 * h) / 3, o.y)) };
  }

  zoomAt = (factor: number, clientX?: number, clientY?: number) => {
    const k = Math.min(MAX_ZOOM, Math.max(1, this.zoom * factor));
    if (k === this.zoom) return;
    if (k === 1) return this.fit();
    const win = this.win;
    const r = this.svg?.getBoundingClientRect();
    const p = this.toPlan(clientX ?? (r ? r.left + r.width / 2 : 0), clientY ?? (r ? r.top + r.height / 2 : 0)) ?? { x: win.x + win.w / 2, y: win.y + win.h / 2 };
    const f = k / this.zoom;
    this.origin = this.clamp({ x: p.x - (p.x - win.x) / f, y: p.y - (p.y - win.y) / f }, k);
    this.zoom = k;
  };

  /** Svelte-Action für die Zeichenfläche: Mausrad (nicht passiv, damit die Seite nicht scrollt) */
  wheel = (node: HTMLElement) => {
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const step = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
      this.zoomAt(Math.exp(-step * (e.ctrlKey ? 0.01 : 0.0018)), e.clientX, e.clientY);
    };
    node.addEventListener('wheel', onWheel, { passive: false });
    return { destroy: () => node.removeEventListener('wheel', onWheel) };
  };

  down = (e: PointerEvent) => {
    if (e.button !== 0 || this.zoom <= 1) return;
    const w = this.win;
    this.press = { x: e.clientX, y: e.clientY, ox: w.x, oy: w.y, id: e.pointerId, moved: false };
  };
  move = (e: PointerEvent) => {
    const p = this.press;
    if (!p || p.id !== e.pointerId) return;
    if (!p.moved && Math.hypot(e.clientX - p.x, e.clientY - p.y) < 3) return;
    if (!p.moved) {
      p.moved = true;
      this.dragging = true;
      (e.currentTarget as Element | null)?.setPointerCapture?.(e.pointerId);
    }
    const k = this.px;
    this.origin = this.clamp({ x: p.ox - (e.clientX - p.x) * k, y: p.oy - (e.clientY - p.y) * k }, this.zoom);
  };
  up = (e: PointerEvent) => {
    if (this.press?.id !== e.pointerId) return;
    this.press = null;
    this.dragging = false;
  };
  dbl = (e: MouseEvent) => (this.zoom > 1 ? this.fit() : this.zoomAt(2.5, e.clientX, e.clientY));
  key = (e: KeyboardEvent) => {
    if (e.key === '+' || e.key === '=') this.zoomAt(1.5);
    else if (e.key === '-') this.zoomAt(1 / 1.5);
    else if (e.key === '0') this.fit();
    else if (e.key.startsWith('Arrow') && this.zoom > 1) {
      const w = this.win;
      const dx = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0;
      const dy = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0;
      this.origin = this.clamp({ x: w.x + dx * w.w * 0.1, y: w.y + dy * w.h * 0.1 }, this.zoom);
    } else return;
    e.preventDefault();
  };
}

/** Länge der Maßstabsleiste am Blattrand: runder Wert, auf dem Bildschirm etwa 80–200 px lang */
export function scaleBarLength(px: number): number {
  // ab 1 cm: im CAD-Zoom des Grundriss-Editors (Bildbreite bis 0,5 m) bleibt die Leiste kurz
  for (const m of [0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50, 100, 200]) if (m / px >= 80) return m;
  return 500;
}
