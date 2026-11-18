// Drehmodus im Plan-Blatt (Dok. 57, Folgeauftrag „Drehen“): verbindet die bauteilunabhängige Zustandsmaschine (planRotate.ts)
// und den Winkelfang (planSnap.snapAngle) mit einem Möbel. PlanSheet.svelte reicht nur Zeigerlagen (Modellrahmen), Tasten und
// Fang-Einstellungen durch und übernimmt die gelieferte Operation; so bleibt die Anbindung dort klein.

import { fpModelToBuilding, type FpModel, type FpModelFurniture, type FpModelPt, type PtM } from './floorPlanDto';
import type { PlanOp } from './planEditTypes';
import { snapAngle, type SnapKind } from './planSnap';
import { rotateClick, rotatePickPivot, rotatePointer, rotateStart, rotateStep, rotateTyped, type AngleSnapper, type RotateState } from './planRotate';
import { angleGuides, deltaForAngle, furnitureAngleCandidates, furnitureCenter, furnitureRotateHandle, rotateFurnitureAbout } from './planRotateBind';
import { modelDirOf, viewDeg, viewSense, type DimField, type ViewMap } from './planSnapBind';
import { roundDeg } from './planSnap';

export interface RotateTarget { blockIndex: number; part: FpModel; f: FpModelFurniture; view: ViewMap }
/** Fang-Einstellungen eines Schritts: aktive Arten, Alt = frei, Shift = nur 15°-Schritte (falls aktiv) */
export interface RotateMods { kinds: ReadonlySet<SnapKind>; altKey: boolean; shiftKey: boolean }

const norm360 = (d: number): number => { const r = roundDeg(((d % 360) + 360) % 360); return r >= 360 ? 0 : r; };

export class RotateMode {
  state = $state<RotateState | null>(null);
  target = $state<RotateTarget | null>(null);
  /** Mindestabstand Zeiger–Drehpunkt (Modellmeter), unter dem der Winkel nicht folgt */
  minR = 0.05;

  get active(): boolean { return !!this.state; }

  /** Drehen beginnen; `start` = Zeigerlage beim Start (Griff) als Bezugsstrahl */
  start(t: RotateTarget, opts: { pickPivot?: boolean; start?: FpModelPt | null } = {}): boolean {
    const c = furnitureCenter(t.part, t.f);
    if (!c) return false;
    this.target = t;
    this.state = rotateStart(c, t.f.rotation, { pickPivot: opts.pickPivot, start: opts.start ?? null, minR: this.minR });
    return true;
  }
  cancel(): void { this.state = null; this.target = null; }

  #snapper(m: RotateMods): AngleSnapper {
    const t = this.target, s = this.state;
    if (!t || !s || m.altKey) return (d) => ({ deg: roundDeg(d), kind: null, cand: null });
    const kinds = m.shiftKey ? new Set([...m.kinds].filter((k) => k === 'step15')) : m.kinds;
    const cands = furnitureAngleCandidates(t.part, t.f, s.pivot);
    // Möbel: Kanten in beiden Richtungen – parallel oder rechtwinklig zum Bezug
    return (d) => snapAngle(d, cands, { kinds, period: 90 });
  }

  /** Operation zur aktuellen Drehung (null ohne Drehung oder ohne Lage) */
  op(delta = this.state?.delta ?? 0): PlanOp | null {
    const t = this.target, s = this.state;
    if (!t || !s || Math.abs(delta) < 1e-6) return null;
    const pl = rotateFurnitureAbout(t.part, t.f, s.pivot, delta);
    return pl ? { op: 'furniture.move', id: t.f.id, t: pl.t, offset: pl.offset, rotation: pl.rotation, refWallId: pl.refWallId } : null;
  }

  /** Zeiger bewegt → Vorschau-Operation */
  move(q: FpModelPt, m: RotateMods): PlanOp | null {
    if (!this.state) return null;
    this.state = rotatePointer(this.state, q, this.#snapper(m), this.minR);
    return this.op();
  }

  /** Klick: Drehpunkt setzen bzw. übernehmen; `commit` = zu speichernde Operation, `done` = Drehmodus beendet */
  click(q: FpModelPt, m: RotateMods): { commit: PlanOp | null; done: boolean } {
    const s = this.state;
    if (!s) return { commit: null, done: true };
    const r = rotateClick(s, q, this.#snapper(m), this.minR);
    if (r.state) { this.state = r.state; return { commit: null, done: false }; }
    const op = this.op(s.typed ? s.delta : (r.commit ?? 0));
    this.cancel();
    return { commit: op, done: true };
  }
  pickPivot(): void { if (this.state) this.state = rotatePickPivot(this.state); }
  step(deg: number): PlanOp | null { if (!this.state) return null; this.state = rotateStep(this.state, deg); return this.op(); }

  /** Felder der Maßeingabe: Winkel (Richtung der Möbellänge in der Ansicht) und Drehung (gegen den Uhrzeigersinn positiv) */
  fields(): DimField[] {
    const t = this.target, s = this.state;
    if (!t || !s) return [];
    const rot = ((t.f.rotation + s.delta) * Math.PI) / 180;
    return [
      { key: 'angle', unit: '°', value: norm360(viewDeg(t.view, [Math.cos(rot), Math.sin(rot)])) },
      { key: 'rotate', unit: '°', value: roundDeg(s.delta * viewSense(t.view)) }
    ];
  }
  /** Maßeingabe: Feld `key` mit Wert (Ansicht) → Drehung übernehmen in den Zustand, Operation zurück */
  typed(key: 'angle' | 'rotate', value: number): PlanOp | null {
    const t = this.target, s = this.state;
    if (!t || !s) return null;
    let delta: number;
    if (key === 'rotate') delta = value * viewSense(t.view);
    else { const d = modelDirOf(t.view, value); delta = deltaForAngle(t.f.rotation, (Math.atan2(d[1], d[0]) * 180) / Math.PI); }
    this.state = rotateTyped(s, delta);
    return this.op();
  }

  /** Darstellung (gebäudelokal): Drehpunkt, Bezugs- und Zeigerstrahl, Fangart, Hilfslinien */
  feedback(): { pivot: PtM; ref: PtM | null; pointer: PtM | null; phase: RotateState['phase']; kind: SnapKind | null; marker: PtM | null; guides: { a: PtM; b: PtM; kind: SnapKind }[] } | null {
    const t = this.target, s = this.state;
    if (!t || !s) return null;
    const B = (p: readonly number[]): PtM => fpModelToBuilding(t.part.frame, [p[0]!, p[1]!]);
    const g = s.snap?.cand ? angleGuides(t.part, s.pivot, s.snap.cand) : [];
    const kind = s.snap?.kind ?? null;
    return {
      pivot: B(s.pivot), ref: s.ref ? B(s.ref) : null, pointer: s.pointer ? B(s.pointer) : null, phase: s.phase, kind,
      marker: g[1] ? g[1].b : null,
      guides: kind ? g.map((x) => ({ ...x, kind })) : []
    };
  }
}

/** Drehgriff eines Möbels (gebäudelokal und Modellrahmen), `gap` in Modellmetern vor der Vorderkante */
export function rotateHandleOf(part: FpModel, f: FpModelFurniture, gap: number): { model: FpModelPt; at: PtM; center: PtM } | null {
  const h = furnitureRotateHandle(part, f, gap), c = furnitureCenter(part, f);
  return h && c ? { model: h, at: fpModelToBuilding(part.frame, h), center: fpModelToBuilding(part.frame, c) } : null;
}
