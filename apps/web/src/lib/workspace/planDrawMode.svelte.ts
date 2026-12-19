// Zeichenwerkzeuge im Plan-Blatt (Dok. 57 E3): verbindet die Zustandsmaschine (planDraw.ts) mit Fang, Prüfung und Wänden
// (planDrawBind.ts). PlanSheet.svelte reicht Zeigerlagen (Modellrahmen des Teilstücks), Tasten, Fang-Einstellungen und die Umgebung
// des Abschnitts durch und übernimmt die gelieferten Operationen als einen Rückgängig-Schritt (planEditor.pushGroup).
//
// Ein Zug wird erst am Ende übernommen: bis dahin zeigt die Vorschau die Abschnitte als Wandbänder – grün, wenn sie greifen, rot mit
// Grund, wenn nicht (Kreuzung einer festen Wand, Anschluss unter 15°, Raum verschwindet …). Abgelehnte Abschnitte lassen sich nicht
// setzen. Hilfslinien und Messungen sind reine Konstruktion: sie gelten bis zum Ende des Bearbeitens, gespeichert wird nichts.

import { fpModelToBuilding, type FpModel, type FpVariant, type PtM } from './floorPlanDto';
import type { PlanOp } from './planEditTypes';
import type { GroupKind } from './planEditor.svelte';
import { applyPlanOps, toModel } from './planEdit';
import { roundDeg, type SnapResult, type SnapSegment } from './planSnap';
import { viewDeg, modelDirOf, type DimField, type SnapGeom, type SnapOpts, type ViewMap } from './planSnapBind';
import { drawBack, drawClick, drawEnter, drawMove, drawPreview, drawSegments, drawStart, rectCorners, rectDepth, segLen, type DPt, type DrawState, type DrawTool, type Seg } from './planDraw';
import { checkOps, DEFAULT_DRAW_THICKNESS, drawOps, snapDrawPoint, type DrawReason } from './planDrawBind';

/** Umgebung eines Abschnitts beim Zeichnen (vom Plan-Blatt) */
export interface DrawEnv {
  blockIndex: number;
  part: FpModel;
  /** Ausgangsfassung (eingefroren bzw. berechnet) und bisherige Operationen: Grundlage der Prüfung */
  base: FpVariant;
  ops: readonly PlanOp[];
  geom: SnapGeom;
  view: ViewMap;
  /** neue Kennung je Wand des Zugs */
  idOf: (k: number) => string;
}
/** Abschnitt der Vorschau (gebäudelokal): Wandband mit Stärke, gültig oder mit Grund abgelehnt */
export interface DrawPiece { a: PtM; b: PtM; thickness: number; reason: DrawReason | null; placed: boolean }
/** Ergebnis eines fertigen Zugs: zu übernehmende Operationen (ein Schritt) */
/** fertiger Zug; `kind`: Werkzeug für die Änderungsliste (offenes Polygon zählt als Wandzug) */
export interface DrawCommit { blockIndex: number; ops: PlanOp[]; kind: GroupKind }

const GUIDE_HALF_M = 60;
/** Punkt liegt auf einer vorhandenen Wand des Teilstücks (im Wandband, 2 cm Spiel) */
function onWall(part: FpModel, p: DPt): boolean {
  return part.walls.some((w) => {
    if (!(w.thickness > 0)) return false;
    const ex = w.b[0] - w.a[0], ey = w.b[1] - w.a[1], L = Math.hypot(ex, ey);
    if (!(L > 1e-6)) return false;
    const t = ((p[0] - w.a[0]) * ex + (p[1] - w.a[1]) * ey) / L;
    const off = Math.abs((-(p[0] - w.a[0]) * ey + (p[1] - w.a[1]) * ex) / L);
    return t >= -w.thickness / 2 - 0.02 && t <= L + w.thickness / 2 + 0.02 && off <= w.thickness / 2 + 0.02;
  });
}
const r3 = (n: number): number => Math.round(n * 1000) / 1000;
const norm360 = (d: number): number => { const r = roundDeg(((d % 360) + 360) % 360); return r >= 360 ? 0 : r; };

export class DrawMode {
  /** aktives Werkzeug; null = Auswahl */
  tool = $state<DrawTool | null>(null);
  state = $state<DrawState | null>(null);
  /** Wandstärke neuer Wände (m) */
  thickness = $state(DEFAULT_DRAW_THICKNESS);
  /** mit Tür (in das längste Stück eines Zugs) */
  door = $state(true);
  /** Hilfslinien (gebäudelokal, je Abschnitt), nur für diese Sitzung */
  guides = $state<{ blockIndex: number; a: PtM; b: PtM }[]>([]);
  /** letzte Messung (gebäudelokal) */
  measure = $state<{ a: PtM; b: PtM; length: number } | null>(null);
  /** Vorschau der Wände (gesetzte und zum Zeiger) */
  pieces = $state<DrawPiece[]>([]);
  /** Grund, warum der Abschnitt zum Zeiger nicht geht (für die Hinweiszeile) */
  reason = $state<DrawReason | null>(null);
  /** letzter Fang (für Symbol und Hilfslinien) */
  snap = $state<SnapResult | null>(null);
  /** Abschnitt, auf dem gerade gezeichnet wird (nach dem ersten Punkt fest) */
  env: DrawEnv | null = null;
  /** übernommene Operationen des laufenden Zugs (Polylinie, Polygon) */
  #ops: PlanOp[] = [];
  #placed: DrawPiece[] = [];
  #rubber: PlanOp[] = [];
  #seq = 0;
  /** Zahl der Wände je gesetztem Abschnitt (Rücktaste) */
  #placedCount: number[] = [];
  #skip0: { ops: readonly PlanOp[]; base: FpVariant; n: number } | null = null;
  #memo = '';

  get active(): boolean { return this.tool !== null; }
  /** ein Zug läuft (mindestens ein Punkt gesetzt) */
  get busy(): boolean { return !!this.state?.pts.length; }
  get wallTool(): boolean { return this.tool === 'wall' || this.tool === 'rect' || this.tool === 'polygon'; }

  setTool(t: DrawTool | null): void {
    this.cancel();
    this.tool = t;
    this.state = t ? drawStart(t) : null;
    if (t !== 'measure') this.measure = null;
  }
  /**
   * Zug beenden wie in CAD (Esc, Werkzeugwechsel, Fertig): gesetzte Abschnitte einer Polylinie bleiben, nur der Abschnitt zum Zeiger
   * entfällt (Nutzer 18.12.2026: „neue Wände lassen sich nicht zuverlässig zeichnen“ – Esc verwarf bisher die ganze gezeichnete Wand)
   */
  keep(): DrawCommit | null {
    if (this.tool === 'wall' && this.#ops.length) return this.#finish('open');
    this.cancel();
    return null;
  }
  /** laufenden Zug verwerfen (Werkzeug bleibt) */
  cancel(): void {
    this.state = this.tool ? drawStart(this.tool) : null;
    this.env = null;
    this.#ops = [];
    this.#placed = [];
    this.#placedCount = [];
    this.#rubber = [];
    this.pieces = [];
    this.reason = null;
    this.snap = null;
    this.#memo = '';
  }
  clearGuides(): void { this.guides = []; }

  /** Hilfslinien eines Abschnitts als Fangstrecken im Modellrahmen eines Teilstücks */
  guideSegments(blockIndex: number, part: FpModel): SnapSegment[] {
    return this.guides.filter((g) => g.blockIndex === blockIndex).map((g) => ({ a: toModel(part.frame, g.a), b: toModel(part.frame, g.b), role: 'edge' as const }));
  }

  #snapAt(env: DrawEnv, q: DPt, o: SnapOpts): SnapResult {
    const s = this.state!;
    const pts = s.pts;
    const rectEdge = s.tool === 'rect' && pts.length >= 2 ? ([pts[0]!, pts[1]!] as const) : null;
    const ctx = { geom: env.geom, guides: this.guideSegments(env.blockIndex, env.part), pts, base: pts[pts.length - 1] ?? null, rectEdge };
    const r = snapDrawPoint(ctx, q, o);
    // Fang ergäbe eine Wand, die nicht geht (z. B. zur Ecke einer Nachbarwand, schräg): rechtwinklig einrasten, wenn das geht
    // (Nutzer 18.12.2026: „neue Wände … rasten nicht immer ein“)
    if ((s.tool === 'wall' || s.tool === 'polygon') && ctx.base && r.kind && r.kind !== 'grid' && !o.free && !o.objectOff && this.#reasonAt(env, r.point)) {
      const alt = snapDrawPoint(ctx, q, { ...o, objectOff: true });
      if (!this.#reasonAt(env, alt.point)) return alt;
    }
    return r;
  }
  /** Grund, warum der Abschnitt vom letzten Punkt zu `p` nicht geht (null: geht) – ohne den Zustand zu ändern */
  #reasonAt(env: DrawEnv, p: DPt): DrawReason | null {
    const segs = drawPreview(drawMove(this.state!, p)).rubber;
    const rubber = this.#opsFor(env, segs, false);
    if (!rubber.length) return null;
    return checkOps(env.base, [...env.ops, ...this.#ops], rubber, env.part, this.#skipped0(env)).find((x) => x !== null) ?? null;
  }

  #skipped0(env: DrawEnv): number {
    const c = this.#skip0;
    if (c && c.ops === env.ops && c.base === env.base) return c.n;
    const n = applyPlanOps(env.base, env.ops).skipped;
    this.#skip0 = { ops: env.ops, base: env.base, n };
    return n;
  }

  /** Wände zu Abschnitten (Kennungen fortlaufend) */
  #opsFor(env: DrawEnv, segs: readonly Seg[], door: boolean): PlanOp[] {
    const start = this.#seq;
    const ops = drawOps(env.part, segs, this.thickness, (i) => env.idOf(start + i), door);
    return ops;
  }

  #B(env: DrawEnv, p: DPt): PtM { return fpModelToBuilding(env.part.frame, [p[0], p[1]]); }
  #piece(env: DrawEnv, op: PlanOp, reason: DrawReason | null, placed: boolean): DrawPiece | null {
    if (op.op !== 'wall.draw') return null;
    return { a: this.#B(env, op.a), b: this.#B(env, op.b), thickness: op.thickness ?? DEFAULT_DRAW_THICKNESS, reason, placed };
  }

  /** Abschnitte zum Zeiger prüfen (Wände des Zugs + Abschnitt zum Zeiger bzw. Rechteck) */
  #validate(env: DrawEnv): void {
    const s = this.state!;
    const pv = drawPreview(s);
    let segs: Seg[] = [];
    if (s.tool === 'rect') segs = pv.rubber;
    else if (s.tool === 'wall' || s.tool === 'polygon') segs = pv.rubber;
    const key = `${this.thickness}|${segs.map((x) => x.flat().map((v) => v.toFixed(3)).join(',')).join(';')}|${this.#ops.length}`;
    if (key === this.#memo) return;
    this.#memo = key;
    const rubber = s.tool === 'rect' && segs.length < 4 ? [] : this.#opsFor(env, segs, false);
    const reasons = rubber.length ? checkOps(env.base, [...env.ops, ...this.#ops], rubber, env.part, this.#skipped0(env)) : [];
    this.#rubber = rubber;
    const pieces = rubber.map((op, i) => this.#piece(env, op, reasons[i] ?? null, false)).filter((x): x is DrawPiece => !!x);
    // Abschnitt ganz auf einer bestehenden Wand: ergibt keine Wand, der Punkt lässt sich trotzdem setzen (Polygon an Bestandswänden)
    this.reason = reasons.find((r) => r !== null) ?? null;
    this.pieces = [...this.#placed, ...pieces];
  }

  /** Zeiger bewegt: Fang, Vorschau, Prüfung. `env` gilt nur, solange noch kein Punkt gesetzt ist */
  pointer(env: DrawEnv, q: DPt, o: SnapOpts): void {
    if (!this.state) return;
    if (!this.busy) this.env = env;
    const e = this.env ?? env;
    const r = this.#snapAt(e, q, o);
    this.snap = r;
    this.state = drawMove(this.state, r.point);
    if (this.wallTool) this.#validate(e);
    else this.pieces = [];
  }

  /** Klick: Punkt setzen; fertiger Zug → zu übernehmende Operationen */
  click(env: DrawEnv, q: DPt, o: SnapOpts): DrawCommit | null {
    if (!this.state) return null;
    if (!this.busy) this.env = env;
    const e = this.env ?? env;
    const r = this.#snapAt(e, q, o);
    this.snap = r;
    return this.place(r.point);
  }

  /** Punkt setzen (Klick bzw. Maßeingabe) */
  place(p: DPt): DrawCommit | null {
    const e = this.env;
    const s0 = this.state;
    if (!e || !s0) return null;
    this.state = drawMove(s0, p);
    if (this.wallTool && s0.pts.length) {
      this.#memo = '';
      this.#validate(e);
      // abgelehnter Abschnitt: nicht setzen (die Vorschau zeigt den Grund)
      if (this.reason && (s0.tool !== 'rect' || s0.pts.length >= 2)) return null;
    }
    const step = drawClick(this.state, p);
    this.state = step.state;
    if (step.finish) return this.#finish(step.finish);
    // Polylinie/Polygon: der Abschnitt bis hierher gilt
    if ((s0.tool === 'wall' || s0.tool === 'polygon') && s0.pts.length) {
      this.#ops.push(...this.#rubber);
      this.#placedCount.push(this.#rubber.length);
      this.#seq += this.#rubber.length;
      this.#placed.push(...this.#rubber.map((op) => this.#piece(e, op, null, true)).filter((x): x is DrawPiece => !!x));
      this.#rubber = [];
      this.pieces = [...this.#placed];
      // Wand endet auf einer vorhandenen Wand: fertig, der Raum ist geteilt (sonst lief die Polylinie weiter, bis Enter/Doppelklick)
      if (s0.tool === 'wall' && this.#ops.length && onWall(e.part, p)) return this.#finish('open');
    }
    return null;
  }

  /** Enter bzw. Doppelklick */
  enter(): DrawCommit | null {
    if (!this.state) return null;
    const f = drawEnter(this.state);
    return f ? this.#finish(f) : null;
  }
  /** Rücktaste: letzten Punkt (und seinen Abschnitt) zurücknehmen */
  back(): void {
    const s = this.state;
    if (!s || !s.pts.length) return;
    this.state = drawBack(s);
    if ((s.tool === 'wall' || s.tool === 'polygon') && s.pts.length >= 2) {
      // Abschnitt(e) des letzten Punkts: so viele Wände, wie dieser Abschnitt ergab
      const n = this.#placedCount.pop() ?? 0;
      this.#ops.splice(this.#ops.length - n, n);
      this.#placed.splice(this.#placed.length - n, n);
    }
    if (!this.state.pts.length) this.env = null;
    this.#memo = '';
    this.pieces = [...this.#placed];
    this.reason = null;
  }

  #finish(kind: 'open' | 'closed'): DrawCommit | null {
    const e = this.env, s = this.state;
    if (!e || !s) return null;
    if (s.tool === 'guide') {
      const [a, b] = s.pts;
      if (a && b && segLen([a, b]) > 1e-3) {
        const L = segLen([a, b]), u: [number, number] = [(b[0] - a[0]) / L, (b[1] - a[1]) / L];
        this.guides = [...this.guides, { blockIndex: e.blockIndex, a: this.#B(e, [a[0] - u[0] * GUIDE_HALF_M, a[1] - u[1] * GUIDE_HALF_M]), b: this.#B(e, [a[0] + u[0] * GUIDE_HALF_M, a[1] + u[1] * GUIDE_HALF_M]) }];
      }
      this.cancel();
      return null;
    }
    if (s.tool === 'measure') {
      const [a, b] = s.pts;
      if (a && b) this.measure = { a: this.#B(e, a), b: this.#B(e, b), length: r3(segLen([a, b])) };
      this.cancel();
      return null;
    }
    let ops: PlanOp[];
    if (s.tool === 'rect') {
      ops = this.#opsFor(e, drawSegments(s, 'closed'), this.door);
    } else {
      ops = [...this.#ops];
      if (s.tool === 'polygon' && kind === 'closed' && s.pts.length >= 3) {
        const close = this.#opsFor(e, [[s.pts[s.pts.length - 1]!, s.pts[0]!]], false);
        const reasons = checkOps(e.base, [...e.ops, ...ops], close, e.part, this.#skipped0(e));
        if (reasons.some((x) => x !== null)) {
          this.reason = reasons.find((x) => x !== null)!;
          this.pieces = [...this.#placed, ...close.map((op, i) => this.#piece(e, op, reasons[i] ?? null, false)).filter((x): x is DrawPiece => !!x)];
          return null;
        }
        ops.push(...close);
      }
      // Tür: in das längste Stück (ab 1,4 m), wenn gewünscht
      if (this.door) {
        let best = -1, bl = 1.4;
        ops.forEach((op, i) => { if (op.op === 'wall.draw') { const l = segLen([op.a, op.b]); if (l >= bl) { bl = l; best = i; } } });
        if (best >= 0) ops = ops.map((op, i) => (i === best && op.op === 'wall.draw' ? { ...op, door: true } : op));
      }
    }
    const groupKind: GroupKind = s.tool === 'rect' ? 'rect' : s.tool === 'polygon' && kind === 'closed' ? 'polygon' : 'wall';
    const commit = ops.length ? { blockIndex: e.blockIndex, ops, kind: groupKind } : null;
    this.#seq += ops.length + 1;
    this.cancel();
    return commit;
  }

  /** Felder der Maßeingabe: Länge und Winkel des Abschnitts zum Zeiger, beim Rechteck nach der Kante die Tiefe */
  fields(): DimField[] {
    const s = this.state, e = this.env;
    if (!s || !e || !s.pts.length || !s.cursor) return [];
    const last = s.pts[s.pts.length - 1]!;
    if (s.tool === 'rect' && s.pts.length >= 2) return [{ key: 'distance', unit: 'm', value: r3(Math.abs(rectDepth(s.pts[0]!, s.pts[1]!, s.cursor))) }];
    const v: [number, number] = [s.cursor[0] - last[0], s.cursor[1] - last[1]];
    return [{ key: 'length', unit: 'm', value: r3(Math.hypot(v[0], v[1])) }, { key: 'angle', unit: '°', value: norm360(viewDeg(e.view, v)) }];
  }
  /** Punkt aus der Maßeingabe (Werte in der Reihenfolge von fields) */
  pointFromDims(vals: readonly number[]): DPt | null {
    const s = this.state, e = this.env;
    if (!s || !e || !s.pts.length) return null;
    const last = s.pts[s.pts.length - 1]!;
    if (s.tool === 'rect' && s.pts.length >= 2) {
      const a = s.pts[0]!, b = s.pts[1]!;
      const sign = s.cursor ? Math.sign(rectDepth(a, b, s.cursor)) || 1 : 1;
      const L = segLen([a, b]) || 1;
      const n: [number, number] = [-(b[1] - a[1]) / L, (b[0] - a[0]) / L];
      const t = sign * Math.abs(vals[0] ?? 0);
      return rectCorners(a, b, [b[0] + n[0] * t, b[1] + n[1] * t]) ? [b[0] + n[0] * t, b[1] + n[1] * t] : null;
    }
    const L = vals[0] ?? 0, d = modelDirOf(e.view, roundDeg(vals[1] ?? 0));
    return L > 0 ? [last[0] + d[0] * L, last[1] + d[1] * L] : null;
  }
  /** Maßeingabe: Vorschau an den eingegebenen Werten */
  typedPreview(vals: readonly number[]): void {
    const p = this.pointFromDims(vals);
    if (!p || !this.state || !this.env) return;
    this.state = drawMove(this.state, p);
    this.snap = null;
    if (this.wallTool) this.#validate(this.env);
  }
}
