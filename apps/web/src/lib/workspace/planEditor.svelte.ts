// Zustand des Grundriss-Editors (Dok. 52 E0/E1): je Abschnitt eines Gebäudes die eingefrorene Ausgangsfassung und die Liste der
// Bearbeitungen, mit Rückgängig/Wiederholen, Vorschau beim Ziehen und Speichern am Projekt (Server: plan-edits).
//
// Grundsatz: Angezeigt wird immer Ausgangsfassung + Operationen. Gibt es für einen Abschnitt eine Bearbeitung, gilt ihre
// eingefrorene Ausgangsfassung – auch wenn der Grundrissdienst inzwischen einen anderen Plan liefert (Nutzerentscheid 16.11.2026:
// bearbeitete Pläne bei neuem Generatorstand einfrieren). „Zurücksetzen“ löscht die Bearbeitung, dann gilt wieder der berechnete Plan.

import { applyPlanOps, checkPlanEdit, compactOps, dtoRoomOf, partOfRoom, type PlanAdjustment, type PlanEditResult, type PlanIssue, type PlanOp } from './planEdit';
import { parseFpModel, type FpVariant } from './floorPlanDto';
import { withEditedMetrics } from './planMetrics';
import { isBasementBlock, isGroundBlock } from './groundBlock';
import { isEditFinding, opsSignature, type PlanCheckResult, type PlanCheckState, type PlanFinding } from './planCheck';
import type { ClearanceMode } from '@plotra/engine/clearances';

/** gespeicherte Bearbeitung, wie der Server sie führt (ohne Ausgangsfassung) */
export interface StoredPlanEdit {
  buildingId: string;
  blockIndex: number;
  variantKey: string;
  generatorVersion: string | null;
  ops: PlanOp[];
  revision: number;
  updatedAt?: string;
}
/** Zugriff auf den Server; in Tests ersetzbar */
export interface PlanEditApi {
  list(projectId: string, scenarioId: string): Promise<StoredPlanEdit[]>;
  get(projectId: string, scenarioId: string, buildingId: string, blockIndex: number): Promise<{ edit: StoredPlanEdit; base: FpVariant } | null>;
  save(projectId: string, scenarioId: string, buildingId: string, blockIndex: number, body: { variantKey: string; generatorVersion: string | null; base?: FpVariant; ops: PlanOp[]; ifRevision?: number }): Promise<StoredPlanEdit>;
  remove(projectId: string, scenarioId: string, buildingId: string, blockIndex: number): Promise<void>;
  /** Server-Prüfung der bearbeiteten Variante (Dok. 52 E3); fehlt = keine Prüfung */
  check?(projectId: string, scenarioId: string, buildingId: string, blockIndex: number, variant: Pick<FpVariant, 'units' | 'model'>, opts?: { clearanceMode?: ClearanceMode; ops?: PlanOp[] }): Promise<PlanCheckResult>;
}

export type SaveState = 'idle' | 'dirty' | 'saving' | 'saved' | 'error';
interface Entry {
  buildingId: string;
  blockIndex: number;
  variantKey: string;
  generatorVersion: string | null;
  /** eingefrorene Ausgangsfassung; null solange sie für eine gespeicherte Bearbeitung noch geladen wird */
  base: FpVariant | null;
  ops: PlanOp[];
  redo: PlanOp[];
  /** Fassung auf dem Server; 0 = noch nie gespeichert */
  revision: number;
  save: SaveState;
  error: string | null;
}

const keyOf = (buildingId: string, blockIndex: number): string => `${buildingId}:${blockIndex}`;

/** Schlüssel eines Server-Befunds zum Abhaken: Code, Hauptbauteil, Hindernis */
export const findingKey = (f: Pick<PlanFinding, 'code' | 'ids'>): string => `${f.code}|${f.ids[0] ?? ''}|${f.ids[1] ?? ''}`;
/** Schlüssel eines Live-Befunds (gleich gebildet wie findingKey, damit Abhaken in der Liste auch die Hinweiszeile leert) */
export const issueKey = (i: Pick<PlanIssue, 'code' | 'id' | 'other'>): string => `${i.code}|${i.id}|${i.other ?? ''}`;
const DISMISS_PREFIX = 'plotra.befunde.abgehakt.';
function loadDismissed(projectId: string, scenarioId: string): Record<string, true> {
  try {
    const raw = globalThis.localStorage?.getItem(`${DISMISS_PREFIX}${projectId}.${scenarioId}`);
    const list = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(list) ? Object.fromEntries(list.filter((k): k is string => typeof k === 'string').map((k) => [k, true as const])) : {};
  } catch {
    return {};
  }
}
function saveDismissed(projectId: string, scenarioId: string, d: Record<string, true>): void {
  if (!projectId) return;
  try {
    const keys = Object.keys(d);
    const k = `${DISMISS_PREFIX}${projectId}.${scenarioId}`;
    if (keys.length) globalThis.localStorage?.setItem(k, JSON.stringify(keys));
    else globalThis.localStorage?.removeItem(k);
  } catch {
    // ohne Speicher gilt das Abhaken nur bis zum Neuladen
  }
}
const SAVE_DELAY_MS = 700;
/** Prüfung beim Ziehen höchstens so oft (ms) */
const PREVIEW_CHECK_MS = 150;
/** Prüfung nach dem Speichern: entprellt, damit schnelle Folgen von Schritten nur einmal geprüft werden */
const CHECK_DELAY_MS = 400;
/** Hinweis auf neu berechnete Fläche (Basisabweichung) erst ab dieser Differenz (m²) */
const BASE_NOTE_M2 = 0.01;

/** Ausgangsfassung + Operationen, mit neu berechneten Kennzahlen (Wohnfläche je Wohnung und gesamt) */
const applyEdits = (base: FpVariant, ops: readonly PlanOp[]): PlanEditResult => {
  const res = applyPlanOps(base, ops);
  return res.parts ? { ...res, variant: withEditedMetrics(res.variant, base) } : res;
};

/**
 * Abschnitt mit Bauteilmodell im rechtwinkligen Rahmen einer schiefen Ecke (Stufe 3 bis DTO 56): die Zeichnung ist zurückgedreht, das
 * Modell nicht – jede Operation träfe die rechtwinklige Struktur hinter der Zeichnung (Nutzer 29.11.2026). Nicht bearbeitbar; neu
 * berechnete Pläne liegen auch in Stufe 3 im Gebäuderahmen.
 */
export function rectifiedBase(v: Pick<FpVariant, 'model'>): boolean {
  return !!parseFpModel(v)?.some((p) => p.skew?.rectified);
}

class PlanEditor {
  entries = $state<Record<string, Entry>>({});
  /** Operation, die gerade gezogen wird (noch nicht in der Liste) */
  /** Vorschau beim Ziehen: die gezogene Operation `op`, davor ggf. mitgeschobene Wände (`pre`, Raum bearbeiten) */
  preview = $state<{ key: string; op: PlanOp; pre?: PlanOp[] } | null>(null);
  /** ausgewähltes Bauteil im Bearbeitungsmodus */
  selection = $state<{ key: string; kind: 'furniture' | 'door' | 'room' | 'wall' | 'window' | 'balcony'; id: string } | null>(null);
  readOnly = $state(false);
  /**
   * Rampe der Tiefgarage verschoben (Nutzer 13.12.2026: „Beim Verschieben der Rampe im UG sollten automatisch die Stellplätze neu
   * geordnet werden“): je Gebäude die abgeleiteten Abschnitte (UG, EG), die schon auf die neue Lage übertragen sind
   */
  rampMoves = $state<Record<string, { done: number[] }>>({});
  /** nach dem Verschieben der Rampe: abgeleitete Abschnitte des Gebäudes beim nächsten neuen Stand ohne Rückfrage neu anwenden */
  rampMoved(buildingId: string): void {
    this.rampMoves = { ...this.rampMoves, [buildingId]: { done: [] } };
  }
  /** gespeicherte Bearbeitungen und ihre Ausgangsfassungen werden geladen (Kennzahlen erst danach ablegen) */
  loading = $state(false);
  /** Server-Prüfung je Abschnitt (Schlüssel wie entries) */
  checks = $state<Record<string, PlanCheckState>>({});
  /**
   * Abgehakte Befunde (Nutzer 13.12.2026: Befunde lassen sich abhaken und verschwinden dann), je Projekt und Variante im Browser
   * gespeichert. Schlüssel: Abschnitt, Code, Hauptbauteil und Hindernis – ein neuer Befund am selben Bauteil (anderes Hindernis) erscheint wieder.
   */
  dismissed = $state<Record<string, true>>({});
  /**
   * Prüfmodus der Bewegungsflächen (Dok. 58): Standard oder barrierefrei nach DIN 18040-2 ('BF'). Projekte und Wohnungen kennen keine
   * Markierung „barrierefrei“, deshalb ein Schalter in der Editor-Leiste; Vorgabe aus.
   */
  clearanceMode = $state<ClearanceMode>('standard');

  /** Generatorstand, mit dem ein Gebäude gerade berechnet ist (gesetzt von effectivePlans); null = unbekannt */
  versionOf: (buildingId: string) => string | null = () => null;
  /** Landesrecht, mit dem ein Gebäude berechnet ist (Rettungsfenster der Live-Prüfung; gesetzt von effectivePlans); null = MBO */
  stateOf: (buildingId: string) => string | null = () => null;

  #projectId = '';
  #scenarioId = '';
  #api: PlanEditApi | null = null;
  #timers = new Map<string, ReturnType<typeof setTimeout>>();
  #results = new Map<string, { base: FpVariant; ops: PlanOp[]; preview: object | null; res: PlanEditResult }>();
  #committed = new Map<string, { base: FpVariant; ops: PlanOp[]; res: PlanEditResult }>();
  #checkTimers = new Map<string, ReturnType<typeof setTimeout>>();
  /** Abschnitte mit laufendem Speichern bzw. Löschen auf dem Server: kein zweiter Aufruf parallel (Review 18.11.: ein Wiederholen während
   * des Löschens setzte `save` auf 'dirty', ein zweites Speichern lief los, und das spätere Löschen konnte den neuen Stand entfernen) */
  #inflight = new Set<string>();

  /** Projekt und Variante wechseln: gespeicherte Bearbeitungen laden (ohne Ausgangsfassungen; die kommen beim Anzeigen) */
  async connect(projectId: string, scenarioId: string, api: PlanEditApi | null, readOnly = false): Promise<void> {
    // derselbe Stand (Plan-Blatt erneut geöffnet): nichts neu laden, ungespeicherte Schritte bleiben
    if (this.#api === api && api && this.#projectId === projectId && this.#scenarioId === scenarioId && this.readOnly === readOnly) return;
    // ungespeicherte Schritte der bisherigen Variante mit deren Kennungen speichern, unabhängig vom neuen Zustand (Review 17.11.:
    // flush() lief gegen die schon geleerten Einträge weiter, Schritte gingen verloren)
    const before = { api: this.#api, projectId: this.#projectId, scenarioId: this.#scenarioId, entries: Object.values(this.entries), readOnly: this.readOnly };
    if (before.api && !before.readOnly) void saveDetached(before.api, before.projectId, before.scenarioId, before.entries);
    for (const t of this.#timers.values()) clearTimeout(t);
    this.#timers.clear();
    for (const t of this.#checkTimers.values()) clearTimeout(t);
    this.#checkTimers.clear();
    this.#results.clear();
    this.#committed.clear();
    this.#lastIssues.clear();
    this.#inflight.clear();
    this.checks = {};
    this.#projectId = projectId;
    this.#scenarioId = scenarioId;
    this.dismissed = loadDismissed(projectId, scenarioId);
    this.#api = api;
    this.readOnly = readOnly;
    this.entries = {};
    this.preview = null;
    this.selection = null;
    if (!api) return;
    this.loading = true;
    try {
      let list = await api.list(projectId, scenarioId);
      if (this.#projectId !== projectId || this.#scenarioId !== scenarioId) return;
      const next: Record<string, Entry> = {};
      // leere Bearbeitungen (alles zurückgenommen, vor dem 18.11. so gespeichert) frieren nichts ein: nicht laden, auf dem Server löschen
      const empty = list.filter((e) => !e.ops.length);
      if (!readOnly) for (const e of empty) void api.remove(projectId, scenarioId, e.buildingId, e.blockIndex).catch(() => undefined);
      list = list.filter((e) => e.ops.length > 0);
      for (const e of list) next[keyOf(e.buildingId, e.blockIndex)] = { buildingId: e.buildingId, blockIndex: e.blockIndex, variantKey: e.variantKey, generatorVersion: e.generatorVersion, base: null, ops: e.ops, redo: [], revision: e.revision, save: 'saved', error: null };
      this.entries = { ...next, ...this.entries };
      // Ausgangsfassungen gleich nachladen: bearbeitete Abschnitte gelten auch ohne berechneten Plan (effectivePlans)
      await Promise.allSettled(list.map((e) => this.ensureBase(e.buildingId, e.blockIndex)));
    } catch {
      // ohne Liste: es gelten die berechneten Pläne; ein späteres Speichern meldet den Fehler
    } finally {
      if (this.#projectId === projectId && this.#scenarioId === scenarioId) this.loading = false;
    }
  }

  entry(buildingId: string, blockIndex: number): Entry | undefined {
    return this.entries[keyOf(buildingId, blockIndex)];
  }
  /** Abschnitt hat gespeicherte oder laufende Bearbeitungen */
  edited(buildingId: string, blockIndex: number): boolean {
    // „bearbeitet“ nur mit wirksamen Änderungen – nach vollständigem Rückgängig bleibt die Ausgangsfassung eingefroren, das Kennzeichen nicht
    const e = this.entry(buildingId, blockIndex);
    return !!e && e.ops.length > 0;
  }

  /**
   * Bearbeitete Abschnitte eines Gebäudes mit geladener Ausgangsfassung – sie gelten auch ohne berechneten Plan (eingefroren,
   * Nutzerentscheid 16.11.2026). Abschnitte, deren Ausgangsfassung noch fehlt, stehen in `missing` (→ ensureBase).
   */
  frozen(buildingId: string): { blocks: { blockIndex: number; base: FpVariant }[]; missing: number[] } {
    const blocks: { blockIndex: number; base: FpVariant }[] = [];
    const missing: number[] = [];
    for (const e of Object.values(this.entries)) {
      // (EG-Bearbeitungen, Abschnitt ab EG_BLOCK, gehören nicht zu den Plänen des Regelgeschosses)
      if (e.buildingId !== buildingId || isGroundBlock(e.blockIndex) || (!e.ops.length && e.revision === 0)) continue;
      if (e.base) blocks.push({ blockIndex: e.blockIndex, base: e.base });
      else missing.push(e.blockIndex);
    }
    blocks.sort((a, b) => a.blockIndex - b.blockIndex);
    return { blocks, missing };
  }

  /**
   * Abschnitte, deren Bearbeitung vollständig zurückgenommen ist (keine Operationen, nicht mehr gespeichert), deren Ausgangsfassung aber
   * lokal vorliegt. Sie zeigen die Ausgangsfassung, solange kein berechneter Plan geladen ist (Browsertest 19.11.: sonst fiel die Ansicht
   * nach „alles rückgängig“ bis „Grundrisse berechnen“ auf die Vorschau zurück).
   */
  emptyBases(buildingId: string): { blockIndex: number; base: FpVariant }[] {
    const out: { blockIndex: number; base: FpVariant }[] = [];
    for (const e of Object.values(this.entries)) {
      if (e.buildingId === buildingId && !isGroundBlock(e.blockIndex) && e.base && !e.ops.length && e.revision === 0) out.push({ blockIndex: e.blockIndex, base: e.base });
    }
    return out.sort((a, b) => a.blockIndex - b.blockIndex);
  }

  /** Ausgangsfassung einer gespeicherten Bearbeitung nachladen (einmal je Abschnitt) */
  async ensureBase(buildingId: string, blockIndex: number): Promise<void> {
    const key = keyOf(buildingId, blockIndex);
    const e = this.entries[key];
    if (!e || e.base || !this.#api) return;
    try {
      const got = await this.#api.get(this.#projectId, this.#scenarioId, buildingId, blockIndex);
      const cur = this.entries[key];
      if (!cur || cur.base) return;
      if (!got) { const { [key]: _gone, ...rest } = this.entries; this.entries = rest; return; }
      this.entries[key] = { ...cur, base: got.base, revision: got.edit.revision, ops: cur.save === 'saved' ? got.edit.ops : cur.ops };
      // gespeicherte Bearbeitung nach dem Laden einmal prüfen (Befunde auch ohne neuen Schritt)
      this.#scheduleCheck(key);
    } catch {
      const cur = this.entries[key];
      if (cur) this.entries[key] = { ...cur, save: 'error', error: 'load' };
    }
  }

  /**
   * Was für einen Abschnitt zu zeigen ist: ohne Bearbeitung null (der berechnete Plan gilt), sonst Ausgangsfassung + Operationen.
   * `pending` heißt: es gibt eine gespeicherte Bearbeitung, ihre Ausgangsfassung ist noch nicht da.
   */
  shown(buildingId: string, blockIndex: number): { base: FpVariant; res: PlanEditResult; issues: PlanIssue[] } | { pending: true } | null {
    const key = keyOf(buildingId, blockIndex);
    const e = this.entries[key];
    if (!e) return null;
    if (!e.base) return e.ops.length || e.revision > 0 ? { pending: true } : null;
    const pv = this.preview?.key === key ? this.preview : null;
    if (!e.ops.length && !pv) return null;
    const pvOps = pv ? [...(pv.pre ?? []), pv.op] : [];
    const hit = this.#results.get(key);
    let res: PlanEditResult;
    if (hit && hit.base === e.base && hit.ops === e.ops && hit.preview === pv) res = hit.res;
    else {
      res = applyEdits(e.base, [...e.ops, ...pvOps]);
      this.#results.set(key, { base: e.base, ops: e.ops, preview: pv, res });
    }
    return { base: e.base, res, issues: this.#issuesOf(key, res, [...e.ops, ...pvOps], buildingId, !!pv) };
  }

  /** Prüfergebnisse je Stand (Ergebnis von applyPlanOps) und Prüfvorgabe */
  #issueMemo = new WeakMap<PlanEditResult, Map<string, PlanIssue[]>>();
  /** zuletzt gezeigte Befunde je Abschnitt (beim Ziehen, solange die nächste Prüfung gedrosselt ist) */
  #lastIssues = new Map<string, PlanIssue[]>();
  #previewCheckAt = 0;
  #previewCheckTimer: ReturnType<typeof setTimeout> | null = null;
  /** zählt hoch, wenn eine gedrosselte Prüfung fällig ist (shown() liest ihn: die Ansicht rechnet dann nach) */
  checkTick = $state(0);
  /**
   * Befunde der schnellen Prüfung (checkPlanEdit). Gemerkt je Stand; beim Ziehen (Vorschau) höchstens alle PREVIEW_CHECK_MS neu
   * (Messung 14.12.2026: die Prüfung der Bewegungsflächen kostete je Zugschritt ~4 ms, bei großen Abschnitten deutlich mehr) – dazwischen
   * gelten die Befunde des letzten geprüften Bilds, die fällige Prüfung folgt per Zeitgeber. Ohne Vorschau wird immer sofort geprüft.
   */
  #issuesOf(key: string, res: PlanEditResult, ops: readonly PlanOp[], buildingId: string, preview: boolean): PlanIssue[] {
    void this.checkTick;
    const opts = { clearanceMode: this.clearanceMode, state: this.stateOf(buildingId) };
    const mk = `${opts.clearanceMode}|${opts.state ?? ''}`;
    let per = this.#issueMemo.get(res);
    let out = per?.get(mk);
    if (!out) {
      const last = this.#lastIssues.get(key);
      const now = globalThis.performance?.now() ?? Date.now();
      if (preview && last && now - this.#previewCheckAt < PREVIEW_CHECK_MS) {
        if (!this.#previewCheckTimer) this.#previewCheckTimer = setTimeout(() => { this.#previewCheckTimer = null; this.checkTick++; }, PREVIEW_CHECK_MS);
        return last;
      }
      out = checkPlanEdit(res, ops, opts);
      if (!per) this.#issueMemo.set(res, (per = new Map()));
      per.set(mk, out);
      if (preview) this.#previewCheckAt = now;
    }
    this.#lastIssues.set(key, out);
    return out;
  }

  /**
   * Gespeicherter bzw. übernommener Stand ohne laufende Vorschau (3D, Kennzahlen, Export): Ausgangsfassung + Operationen mit neu
   * berechneten Kennzahlen und einer Signatur des Bearbeitungsstands. null ohne Bearbeitung oder solange die Ausgangsfassung fehlt.
   */
  committed(buildingId: string, blockIndex: number): { base: FpVariant; res: PlanEditResult; sig: string } | null {
    const key = keyOf(buildingId, blockIndex);
    const e = this.entries[key];
    if (!e?.base || !e.ops.length) return null;
    const hit = this.#committed.get(key);
    let res: PlanEditResult;
    if (hit && hit.base === e.base && hit.ops === e.ops) res = hit.res;
    else {
      res = applyEdits(e.base, e.ops);
      this.#committed.set(key, { base: e.base, ops: e.ops, res });
    }
    return { base: e.base, res, sig: this.signature(buildingId, blockIndex) };
  }

  /**
   * Stellplätze, die im Grundrissblatt im UG eines Hauses hinzugekommen (+) bzw. weggefallen (−) sind (Bauteile STELLPLATZ,
   * basementModel.ts): je bearbeiteter UG-Ebene bearbeitetes Modell minus Ausgangsfassung. Für die Stellplatzbilanz der Statistik.
   */
  spotDelta(buildingId: string): number {
    let d = 0;
    for (const e of Object.values(this.entries)) {
      if (e.buildingId !== buildingId || !isBasementBlock(e.blockIndex)) continue;
      const c = this.committed(buildingId, e.blockIndex);
      if (!c?.res.parts) continue;
      const n = (parts: readonly { furniture: readonly { type: string }[] }[]) => parts.reduce((s, p) => s + p.furniture.filter((f) => f.type === 'STELLPLATZ').length, 0);
      d += n(c.res.parts) - n(parseFpModel(c.base) ?? []);
    }
    return d;
  }

  /**
   * Räume eines Altplans, die der letzte Schritt aus den Wänden neu berechnet hat (Basisabweichung, planGraph/sync.ts `based`): ihre
   * Fläche springt dabei um die Abweichung der Generatorfläche. Nur der letzte Rückgängig-Schritt und nur ab 1 dm² – danach passt die
   * Fläche zu den Wänden, ein weiterer Eingriff meldet den Raum nicht mehr (je Raum einmal). Raumname aus der Variante (null ohne).
   */
  baseNotes(buildingId: string, blockIndex: number): { roomId: string; label: string | null; delta: number }[] {
    const e = this.entry(buildingId, blockIndex);
    const c = e ? this.committed(buildingId, blockIndex) : null;
    if (!e || !c?.res.based || !c.res.parts) return [];
    const from = e.ops.length - groupTail(e.ops);
    const parts = c.res.parts;
    return c.res.based
      .filter((b) => b.op >= from && Math.abs(b.base) >= BASE_NOTE_M2)
      .flatMap((b) => {
        // im Schritt aufgegangene Räume (Wand gelöscht) zeigen keine Fläche mehr
        const part = partOfRoom(parts, b.roomId);
        return part ? [{ roomId: b.roomId, label: dtoRoomOf(c.res.variant, part, b.roomId)?.room.label || null, delta: b.base }] : [];
      });
  }

  /**
   * Türen und Fenster, die der letzte Schritt (Rückgängig-Schritt) automatisch nachgeführt hat (@plotra/planedit planAdjust.ts): Tür
   * verschoben bzw. schmaler, Fenster verschoben, verkleinert, ergänzt oder entfallen. `newRoom`: ergänztes Fenster in einem Raum, den
   * die Bearbeitung neu angelegt hat.
   */
  adjustNotes(buildingId: string, blockIndex: number): (PlanAdjustment & { newRoom: boolean })[] {
    const e = this.entry(buildingId, blockIndex);
    const c = e ? this.committed(buildingId, blockIndex) : null;
    if (!e || !c?.res.adjusted) return [];
    const from = e.ops.length - groupTail(e.ops);
    return c.res.adjusted.filter((a) => a.op >= from).map((a) => ({ ...a, newRoom: !!a.roomId && c.res.newRooms.has(a.roomId) }));
  }

  /** Bearbeitungsstand eines Abschnitts als kurze Zeichenkette (Operationen; leer ohne Bearbeitung) */
  signature(buildingId: string, blockIndex: number): string {
    const e = this.entry(buildingId, blockIndex);
    return e && e.ops.length ? `e${opsSignature(e.ops)}` : '';
  }

  /** Ergebnis der Server-Prüfung eines Abschnitts (null: noch nicht geprüft oder ohne Bearbeitung) */
  checkOf(buildingId: string, blockIndex: number): PlanCheckState | null {
    return this.checks[keyOf(buildingId, blockIndex)] ?? null;
  }

  /** Ids der Bauteile mit Befunden aus der Bearbeitung (Server), für die Hervorhebung im Plan; abgehakte zählen nicht */
  checkIds(buildingId: string): string[] {
    const out: string[] = [];
    for (const [k, c] of Object.entries(this.checks)) {
      if (!k.startsWith(`${buildingId}:`) || !c.result) continue;
      const blockIndex = Number(k.slice(buildingId.length + 1));
      for (const f of c.result.findings) if (isEditFinding(f) && f.ids[0] && !this.isDismissed(buildingId, blockIndex, findingKey(f))) out.push(f.ids[0]);
    }
    return out;
  }

  /** Befund abgehakt? `key` aus findingKey bzw. issueKey */
  isDismissed(buildingId: string, blockIndex: number, key: string): boolean {
    return !!this.dismissed[`${keyOf(buildingId, blockIndex)}|${key}`];
  }
  /** Befund abhaken (verschwindet aus Liste, Hinweiszeile und Hervorhebung) */
  dismiss(buildingId: string, blockIndex: number, key: string): void {
    this.dismissed = { ...this.dismissed, [`${keyOf(buildingId, blockIndex)}|${key}`]: true };
    saveDismissed(this.#projectId, this.#scenarioId, this.dismissed);
  }
  /** Zahl der abgehakten Befunde in den Abschnitten */
  dismissedCount(buildingId: string, blocks: readonly number[]): number {
    const pre = blocks.map((b) => `${keyOf(buildingId, b)}|`);
    return Object.keys(this.dismissed).filter((k) => pre.some((p) => k.startsWith(p))).length;
  }
  /** abgehakte Befunde der Abschnitte wieder zeigen */
  restoreDismissed(buildingId: string, blocks: readonly number[]): void {
    const pre = blocks.map((b) => `${keyOf(buildingId, b)}|`);
    this.dismissed = Object.fromEntries(Object.entries(this.dismissed).filter(([k]) => !pre.some((p) => k.startsWith(p))));
    saveDismissed(this.#projectId, this.#scenarioId, this.dismissed);
  }

  /** Bearbeitung eines Abschnitts beginnen: friert die gezeigte Variante als Ausgangsfassung ein (falls noch keine besteht) */
  begin(buildingId: string, blockIndex: number, variant: FpVariant, generatorVersion: string | null = null): void {
    const key = keyOf(buildingId, blockIndex);
    const cur = this.entries[key];
    // leere Bearbeitung eines abgeleiteten Plans (EG/UG), dessen Grundlage sich geändert hat (Kern im Regelgeschoss verschoben,
    // Nutzer 13.12.2026): neue Ausgangsfassung, sonst rechnete die nächste Operation auf dem alten Stand
    const stale = !!cur && !cur.ops.length && !cur.redo.length && cur.revision === 0 && cur.save === 'idle' && cur.variantKey !== variant.key;
    if ((cur && !stale) || this.readOnly) return;
    // tiefe Kopie: die Ausgangsfassung darf sich mit dem Ergebnis des Grundrissdienstes nicht mehr ändern
    const base = JSON.parse(JSON.stringify(variant)) as FpVariant;
    this.entries[key] = { buildingId, blockIndex, variantKey: variant.key, generatorVersion: generatorVersion ?? this.versionOf(buildingId), base, ops: [], redo: [], revision: 0, save: 'idle', error: null };
  }

  /**
   * Dok. 52 E4 – neuer Generatorstand: Die Bearbeitung bleibt auf ihrer eingefrorenen Ausgangsfassung. `outdated` sagt, ob der
   * Dienst inzwischen mit einem anderen Stand rechnet oder für den Abschnitt einen anderen Plan liefert (dann bietet die App
   * „Neu anwenden“ an).
   */
  outdated(buildingId: string, blockIndex: number, current: FpVariant | null): { generator: boolean; plan: boolean } | null {
    const e = this.entry(buildingId, blockIndex);
    if (!e || (!e.ops.length && e.revision === 0)) return null;
    const v = this.versionOf(buildingId);
    const generator = !!v && !!e.generatorVersion && v !== e.generatorVersion;
    const plan = !!current && current.key !== e.variantKey;
    return generator || plan ? { generator, plan } : null;
  }

  /** Vorschau „Neu anwenden“: welche Operationen auf der neuen Fassung greifen und welche ins Leere laufen */
  rebasePreview(buildingId: string, blockIndex: number, next: FpVariant, absorbed?: (op: PlanOp) => boolean): { total: number; applied: number; conflicts: PlanOp[]; absorbed: number } | null {
    const e = this.entry(buildingId, blockIndex);
    if (!e) return null;
    const all = compactOps(e.ops);
    // Dok. 52 E5: in der Teilung aufgegangene Trennwand-Verschiebungen (planDivision.ts) trägt der neue Plan schon
    const ops = absorbed ? all.filter((op) => !absorbed(op)) : all;
    const { kept, dropped } = transferOps(next, ops);
    return { total: all.length, applied: kept.length, conflicts: dropped, absorbed: all.length - ops.length };
  }

  /**
   * „Neu anwenden“: neue Ausgangsfassung, Operationen ohne Ziel entfallen. Am Server wird die alte Bearbeitung gelöscht und mit der
   * neuen Fassung neu angelegt (sonst Konflikt 409 wegen anderer Ausgangsfassung).
   */
  async rebase(buildingId: string, blockIndex: number, next: FpVariant, absorbed?: (op: PlanOp) => boolean): Promise<void> {
    const key = keyOf(buildingId, blockIndex);
    const e = this.entries[key];
    if (!e || this.readOnly) return;
    const ops = transferOps(next, compactOps(e.ops).filter((op) => !absorbed?.(op))).kept;
    const t = this.#timers.get(key);
    if (t) clearTimeout(t);
    this.#timers.delete(key);
    if (e.revision > 0 && this.#api) {
      try { await this.#api.remove(this.#projectId, this.#scenarioId, buildingId, blockIndex); } catch { /* das Speichern meldet den Fehler */ }
    }
    const base = JSON.parse(JSON.stringify(next)) as FpVariant;
    this.#results.delete(key);
    this.entries[key] = { buildingId, blockIndex, variantKey: next.key, generatorVersion: this.versionOf(buildingId), base, ops, redo: [], revision: 0, save: 'dirty', error: null };
    this.#schedule(key);
  }

  /** Vorschau beim Ziehen setzen oder löschen */
  setPreview(buildingId: string, blockIndex: number, op: PlanOp | null, pre?: readonly PlanOp[]): void {
    this.preview = op ? { key: keyOf(buildingId, blockIndex), op, ...(pre?.length ? { pre: [...pre] } : {}) } : null;
  }

  /** Operation übernehmen (Ende eines Ziehens, Klick auf eine Aktion) */
  /** zuletzt abgelehnte Operation (greift auf dieser Fassung nicht); die Leiste zeigt einen Hinweis */
  rejected = $state<{ key: string; op: PlanOp['op']; at: number } | null>(null);

  /**
   * Operation übernehmen (Ende eines Ziehens, Klick auf eine Aktion). Greift sie auf dem aktuellen Stand nicht (z. B. Wand lässt sich
   * nicht löschen), wird sie nicht gespeichert: false, und `rejected` ist gesetzt (Browsertest 18.11.: sonst lag eine wirkungslose
   * Operation in der Bearbeitung, ohne Rückmeldung).
   */
  push(buildingId: string, blockIndex: number, op: PlanOp): boolean {
    const key = keyOf(buildingId, blockIndex);
    const e = this.entries[key];
    if (!e || this.readOnly) return false;
    this.preview = null;
    if (e.base && rectifiedBase(e.base)) {
      this.rejected = { key, op: op.op, at: Date.now() };
      return false;
    }
    if (e.base) {
      const before = applyPlanOps(e.base, e.ops).skipped;
      if (applyPlanOps(e.base, [...e.ops, op]).skipped > before) {
        this.rejected = { key, op: op.op, at: Date.now() };
        return false;
      }
    }
    this.rejected = null;
    this.entries[key] = { ...e, ops: [...e.ops, op], redo: [], save: 'dirty', error: null };
    this.#schedule(key);
    return true;
  }
  /**
   * Mehrere Operationen als ein Rückgängig-Schritt übernehmen (gezeichneter Wandzug, Rechteck, Polygon). Greift eine davon nicht, wird
   * nichts übernommen (false, `rejected` gesetzt).
   */
  pushGroup(buildingId: string, blockIndex: number, ops: readonly PlanOp[], kind?: GroupKind): boolean {
    // eine einzelne Wand bleibt ohne Gruppe – außer aus Rechteck bzw. Polygon (drei Seiten lagen auf bestehenden Wänden): sie trägt
    // die Werkzeug-Kennung, damit die Änderungsliste sie als Rechteck bzw. Umriss nennt
    if (ops.length === 1 && (!kind || kind === 'wall')) return this.push(buildingId, blockIndex, ops[0]!);
    const key = keyOf(buildingId, blockIndex);
    const e = this.entries[key];
    if (!e || this.readOnly || !ops.length) return false;
    this.preview = null;
    if (e.base && rectifiedBase(e.base)) {
      this.rejected = { key, op: ops[0]!.op, at: Date.now() };
      return false;
    }
    // Gruppe an den Operationen selbst (Feld `group`): bleibt beim Speichern erhalten, nach dem Neuladen ist der Wandzug weiter ein
    // Schritt. Kennung g<n>, eindeutig in dieser Bearbeitung, mit Werkzeug (g<n>:rect) für die Änderungsliste
    const n = 1 + Math.max(0, ...[...e.ops, ...e.redo].map((o) => Number(GROUP_RE.exec(o.group ?? '')?.[1] ?? 0)));
    const group = kind ? `g${n}:${kind}` : `g${n}`;
    // mit der Gruppe prüfen: Türen und Fenster werden für sie erst nach ihrer letzten Operation nachgeführt (applyPlanOps)
    const grouped = ops.map((o) => ({ ...o, group }));
    if (e.base) {
      const before = applyPlanOps(e.base, e.ops).skipped;
      if (applyPlanOps(e.base, [...e.ops, ...grouped]).skipped > before) {
        this.rejected = { key, op: ops[0]!.op, at: Date.now() };
        return false;
      }
    }
    this.rejected = null;
    this.entries[key] = { ...e, ops: [...e.ops, ...grouped], redo: [], save: 'dirty', error: null };
    this.#schedule(key);
    return true;
  }
  canUndo(buildingId: string, blockIndex: number): boolean { return (this.entry(buildingId, blockIndex)?.ops.length ?? 0) > 0 && !this.readOnly; }
  canRedo(buildingId: string, blockIndex: number): boolean { return (this.entry(buildingId, blockIndex)?.redo.length ?? 0) > 0 && !this.readOnly; }
  undo(buildingId: string, blockIndex: number): void {
    const key = keyOf(buildingId, blockIndex);
    const e = this.entries[key];
    if (!e || !e.ops.length || this.readOnly) return;
    const size = groupTail(e.ops);
    const back = e.ops.slice(e.ops.length - size).reverse();
    this.entries[key] = { ...e, ops: e.ops.slice(0, e.ops.length - size), redo: [...e.redo, ...back], save: 'dirty', error: null };
    this.#schedule(key);
  }
  redo(buildingId: string, blockIndex: number): void {
    const key = keyOf(buildingId, blockIndex);
    const e = this.entries[key];
    if (!e || !e.redo.length || this.readOnly) return;
    const size = groupTail(e.redo);
    const again = e.redo.slice(e.redo.length - size).reverse();
    this.entries[key] = { ...e, ops: [...e.ops, ...again], redo: e.redo.slice(0, e.redo.length - size), save: 'dirty', error: null };
    this.#schedule(key);
  }

  /**
   * Eine Änderung aus der Mitte zurücknehmen (Änderungsliste): Grundlage ist die zusammengefasste Liste (wie gespeichert); gehört die
   * Operation zu einer Gruppe (Wandzug, Rechteck), entfällt die ganze Gruppe. Änderungen, die ohne sie nicht mehr greifen (z. B. Tür
   * in einer eingefügten Wand), entfallen mit. Ergebnis: Zahl der mit entfallenen.
   * Der Wiederholen-Stapel wird geleert; die Oberfläche fragt deshalb vorher nach.
   */
  removeOp(buildingId: string, blockIndex: number, index: number): number {
    const key = keyOf(buildingId, blockIndex);
    const e = this.entries[key];
    if (!e || !e.base || this.readOnly) return 0;
    const ops = compactOps(e.ops);
    if (index < 0 || index >= ops.length) return 0;
    const { kept, dropped } = transferOps(e.base, withoutChange(ops, index));
    this.preview = null;
    this.selection = null;
    this.entries[key] = { ...e, ops: kept, redo: [], save: 'dirty', error: null };
    this.#schedule(key);
    return dropped.length;
  }

  /** Bearbeitung verwerfen: der berechnete Plan gilt wieder */
  /**
   * Stand eines Abschnitts neu vom Server holen, nachdem der Assistent ihn gespeichert hat (Ereignis „planEdit“, Dok. 113). Eigene
   * ungespeicherte Schritte werden vorher gespeichert; trifft das auf den neuen Stand des Assistenten (409), gilt der Server-Stand.
   * `revision` 0 = Bearbeitung verworfen.
   */
  async reload(buildingId: string, blockIndex: number, revision: number): Promise<void> {
    const key = keyOf(buildingId, blockIndex);
    if (!this.#api) return;
    const project = this.#projectId, scenario = this.#scenarioId;
    // laufendes Speichern abwarten (höchstens 10 s), danach eigene offene Schritte speichern
    for (let k = 0; k < 100 && this.#inflight.has(key); k++) await new Promise((r) => setTimeout(r, 100));
    const e0 = this.entries[key];
    if (e0 && revision > 0 && e0.revision >= revision && e0.save === 'saved') return;
    if (e0?.save === 'dirty') await this.flush(key);
    if (project !== this.#projectId || scenario !== this.#scenarioId) return;
    const drop = () => {
      const { [key]: _gone, ...rest } = this.entries;
      this.entries = rest;
      this.#results.delete(key);
      this.#committed.delete(key);
      this.#clearCheck(key);
      if (this.selection?.key === key) this.selection = null;
      if (this.preview?.key === key) this.preview = null;
    };
    try {
      const got = revision === 0 ? null : await this.#api.get(project, scenario, buildingId, blockIndex);
      if (project !== this.#projectId || scenario !== this.#scenarioId) return;
      if (!got) return drop();
      const cur = this.entries[key];
      this.entries[key] = { buildingId, blockIndex, variantKey: got.edit.variantKey ?? cur?.variantKey ?? '', generatorVersion: got.edit.generatorVersion ?? cur?.generatorVersion ?? null, base: got.base, ops: got.edit.ops, redo: [], revision: got.edit.revision, save: 'saved', error: null };
      this.#results.delete(key);
      this.#committed.delete(key);
      // Auswahl auf ein Bauteil, das es nicht mehr gibt, bleibt sonst stehen – die Ansicht prüft sie ohnehin gegen das Modell
      this.#scheduleCheck(key);
    } catch {
      const cur = this.entries[key];
      if (cur) this.entries[key] = { ...cur, save: 'error', error: 'load' };
    }
  }

  async reset(buildingId: string, blockIndex: number): Promise<void> {
    const key = keyOf(buildingId, blockIndex);
    const e = this.entries[key];
    if (!e || this.readOnly) return;
    const t = this.#timers.get(key);
    if (t) clearTimeout(t);
    this.#timers.delete(key);
    const { [key]: _gone, ...rest } = this.entries;
    this.entries = rest;
    this.#results.delete(key);
    this.#committed.delete(key);
    this.#clearCheck(key);
    if (this.selection?.key === key) this.selection = null;
    if (this.preview?.key === key) this.preview = null;
    if (e.revision > 0 && this.#api) {
      try { await this.#api.remove(this.#projectId, this.#scenarioId, buildingId, blockIndex); } catch { /* beim nächsten Laden wieder da; die Oberfläche zeigt es dann */ }
    }
  }

  #schedule(key: string, delayMs = SAVE_DELAY_MS): void {
    const old = this.#timers.get(key);
    if (old) clearTimeout(old);
    if (!this.#api) return;
    this.#timers.set(key, setTimeout(() => void this.flush(key), delayMs));
  }

  #clearCheck(key: string): void {
    const t = this.#checkTimers.get(key);
    if (t) clearTimeout(t);
    this.#checkTimers.delete(key);
    if (this.checks[key]) { const { [key]: _gone, ...rest } = this.checks; this.checks = rest; }
  }

  /** Prüfmodus der Bewegungsflächen umschalten; die Server-Prüfung läuft neu */
  setClearanceMode(mode: ClearanceMode): void {
    if (this.clearanceMode === mode) return;
    this.clearanceMode = mode;
    this.#results.clear();
    this.recheckAll();
  }

  /** alle bearbeiteten Abschnitte neu prüfen (z. B. wenn das Landesrecht des Standorts feststeht oder sich ändert) */
  recheckAll(): void {
    for (const [k, e] of Object.entries(this.entries)) if (e.base && (e.ops.length || e.revision > 0)) this.#scheduleCheck(k);
  }

  #scheduleCheck(key: string): void {
    const old = this.#checkTimers.get(key);
    if (old) clearTimeout(old);
    if (!this.#api?.check) return;
    this.#checkTimers.set(key, setTimeout(() => void this.runCheck(key), CHECK_DELAY_MS));
  }

  /** Server-Prüfung des gespeicherten Stands eines Abschnitts (sofort; sonst entprellt nach dem Speichern) */
  async runCheck(key: string): Promise<void> {
    const t = this.#checkTimers.get(key);
    if (t) clearTimeout(t);
    this.#checkTimers.delete(key);
    const e = this.entries[key];
    const api = this.#api;
    if (!e || !api?.check) return;
    // ohne Operationen gilt die Ausgangsfassung: nichts aus der Bearbeitung zu prüfen
    // EG und UG (groundFloorModel.ts, basementModel.ts): die Prüfung des Grundrissgenerators kennt nur Wohnungsregeln – Gewerbe,
    // Tiefgarage und Nebenräume prüft sie nicht sinnvoll; dort gelten die Prüfungen des Editors
    if (isGroundBlock(e.blockIndex)) return this.#clearCheck(key);
    const c = this.committed(e.buildingId, e.blockIndex);
    if (!c || !c.res.parts) return this.#clearCheck(key);
    // Prüfmodus gehört zum geprüften Stand (Umschalten verwirft ein laufendes Ergebnis)
    const sig = `${c.sig}:${this.clearanceMode}`;
    const project = this.#projectId, scenario = this.#scenarioId;
    const prev = this.checks[key];
    this.checks[key] = { status: 'pending', sig, result: prev?.result ?? null };
    try {
      // der Server rechnet den Stand aus Ausgangsfassung + Operationen selbst nach (Dok. 57 E4); die Variante dient dort dem Vergleich
      const result = await api.check(project, scenario, e.buildingId, e.blockIndex, { units: c.res.variant.units, model: c.res.variant.model }, { clearanceMode: this.clearanceMode, ops: compactOps(e.ops) });
      // inzwischen anderer Stand, anderes Projekt oder verworfen: Ergebnis verwerfen
      if (project !== this.#projectId || scenario !== this.#scenarioId || this.checks[key]?.sig !== sig) return;
      this.checks[key] = { status: 'done', sig, result };
    } catch {
      if (this.checks[key]?.sig === sig) this.checks[key] = { status: 'error', sig, result: null };
    }
  }

  /** sofort speichern (Tests, Verlassen des Bearbeitungsmodus) */
  async flush(key?: string): Promise<void> {
    const keys = key ? [key] : Object.keys(this.entries).filter((k) => this.entries[k]!.save === 'dirty');
    for (const k of keys) {
      const t = this.#timers.get(k);
      if (t) clearTimeout(t);
      this.#timers.delete(k);
      const e = this.entries[k];
      if (!e || !this.#api || !e.base || e.save === 'saving' || this.#inflight.has(k)) continue;
      // nichts mehr zu speichern und nie gespeichert: der Eintrag bleibt lokal (leere Bearbeitung)
      if (!e.ops.length && e.revision === 0) { this.entries[k] = { ...e, save: 'idle' }; continue; }
      // alles zurückgenommen, aber schon gespeichert: die Bearbeitung auf dem Server löschen (Browsertest 18.11.: sonst fror die leere
      // Bearbeitung den Plan dauerhaft ein und verdeckte spätere Neuberechnungen, ohne Kennzeichen „bearbeitet“). Lokal bleibt der
      // Eintrag mit Ausgangsfassung und Wiederholen-Stapel; ein Wiederholen speichert wieder mit Ausgangsfassung (revision 0).
      if (!e.ops.length) {
        this.entries[k] = { ...e, save: 'saving' };
        this.#inflight.add(k);
        try {
          await this.#api.remove(this.#projectId, this.#scenarioId, e.buildingId, e.blockIndex);
          const cur = this.entries[k];
          if (!cur) continue;
          const again = cur.ops.length > 0;
          this.entries[k] = { ...cur, revision: 0, save: again ? 'dirty' : 'saved', error: null };
          this.#clearCheck(k);
          if (again) this.#schedule(k);
        } catch (err) {
          const cur = this.entries[k];
          if (cur) this.entries[k] = { ...cur, save: 'error', error: err instanceof Error ? err.message : 'save' };
        } finally {
          this.#inflight.delete(k);
        }
        continue;
      }
      const ops = compactOps(e.ops);
      const sent = e.ops;
      this.entries[k] = { ...e, save: 'saving' };
      this.#inflight.add(k);
      try {
        const saved = await this.#api.save(this.#projectId, this.#scenarioId, e.buildingId, e.blockIndex, {
          variantKey: e.variantKey, generatorVersion: e.generatorVersion, ops, ...(e.revision === 0 ? { base: e.base } : { ifRevision: e.revision })
        });
        const cur = this.entries[k];
        if (!cur) continue;
        // inzwischen weiter bearbeitet: Fassung merken, erneut speichern
        const again = cur.ops !== sent;
        this.entries[k] = { ...cur, revision: saved.revision, save: again ? 'dirty' : 'saved', error: null };
        if (again) this.#schedule(k);
        else this.#scheduleCheck(k);
      } catch (err) {
        const cur = this.entries[k];
        const conflict = !!err && typeof err === 'object' && (err as { status?: number }).status === 409;
        // E4: der Server rechnet nach und lehnt ab, wenn ein Schritt bei ihm nicht greift oder die Nachrechnung zu groß wird
        const reason = !!err && typeof err === 'object' ? (err as { body?: { reason?: unknown } }).body?.reason : undefined;
        // Server ausgelastet (Warteschlange der Nachrechnung voll): kein Fehler, nach der genannten Pause erneut speichern
        if (reason === 'REPLAY_BUSY' && cur) {
          const sec = Number((err as { body?: { retryAfterSec?: unknown } }).body?.retryAfterSec) || 5;
          this.entries[k] = { ...cur, save: 'dirty', error: null };
          this.#schedule(k, sec * 1000);
          continue;
        }
        const replay = reason === 'SKIPPED' ? 'skipped' : reason === 'REPLAY_TIME' ? 'replay-time' : reason === 'REPLAY_OPS' ? 'replay-ops' : null;
        if (cur) this.entries[k] = { ...cur, save: 'error', error: conflict ? 'conflict' : replay ?? (err instanceof Error ? err.message : 'save') };
      } finally {
        this.#inflight.delete(k);
      }
    }
  }
}

/** Werkzeug eines gezeichneten Zugs bzw. „Raum löschen“ (room), „Raum versetzen“ (roommove), „Räume tauschen“ (roomswap), „Flurstreifen aufnehmen“ (absorb), „Räume zusammenlegen“ (merge), „Raumart mit Standardeinrichtung“ bzw. „Raum neu einrichten“ (furnish), „Möbel ordnen“ (tidy), „Plan vervollständigen“ (complete), an der Gruppenkennung vermerkt (g3:rect) */
export type GroupKind = 'wall' | 'rect' | 'polygon' | 'room' | 'roommove' | 'roomswap' | 'absorb' | 'merge' | 'furnish' | 'tidy' | 'complete';
// g<n>[:ai][:kind] – „ai“: Schritt des Assistenten (Dok. 113), in der Änderungsliste so gekennzeichnet
const GROUP_RE = /^g(\d+)(?::ai)?(?::([a-z]+))?$/;
const GROUP_KINDS = new Set<string>(['wall', 'rect', 'polygon', 'room', 'roommove', 'roomswap', 'absorb', 'merge', 'furnish', 'tidy', 'complete']);
/** Schritt des Assistenten */
export function aiGroup(group: string | undefined): boolean {
  return /^g\d+:ai(?::|$)/.test(group ?? '');
}
/** Werkzeug einer Gruppe; null bei Kennungen ohne Vermerk (ältere Bearbeitungen) bzw. unbekanntem Vermerk */
export function groupKind(group: string | undefined): GroupKind | null {
  const k = GROUP_RE.exec(group ?? '')?.[2];
  return k && GROUP_KINDS.has(k) ? (k as GroupKind) : null;
}

/**
 * Bereich [von, bis) der Änderung an `index` in einer (zusammengefassten) Liste: die zusammenhängenden Operationen derselben Gruppe,
 * sonst die eine Operation. compactOps fasst über Gruppengrenzen nie zusammen, eine Gruppe bleibt also beieinander.
 */
export function changeRange(ops: readonly PlanOp[], index: number): [number, number] {
  const g = ops[index]?.group;
  if (!g) return [index, index + 1];
  let a = index, b = index + 1;
  while (a > 0 && ops[a - 1]!.group === g) a--;
  while (b < ops.length && ops[b]!.group === g) b++;
  return [a, b];
}

/** Zahl der Änderungen: eine Gruppe zählt einmal */
export function changeCount(ops: readonly PlanOp[]): number {
  return ops.reduce((n, o, i) => n + (o.group && ops[i - 1]?.group === o.group ? 0 : 1), 0);
}

/** Liste ohne die Änderung an `index` (ganze Gruppe) */
export function withoutChange(ops: readonly PlanOp[], index: number): PlanOp[] {
  const [a, b] = changeRange(ops, index);
  return [...ops.slice(0, a), ...ops.slice(b)];
}

/** Länge des letzten Rückgängig-Schritts am Ende der Liste: die zusammenhängenden Operationen derselben Gruppe, sonst eine */
export function groupTail(ops: readonly PlanOp[]): number {
  const g = ops[ops.length - 1]?.group;
  if (!g) return ops.length ? 1 : 0;
  let n = 0;
  while (n < ops.length && ops[ops.length - 1 - n]!.group === g) n++;
  return n;
}

/**
 * Operationen fortlaufend auf eine neue Fassung übertragen: eine Operation bleibt, wenn sie im Zusammenhang aller vorigen greift
 * (Review 17.11.: einzeln geprüft fielen z. B. das Umbenennen eines eingefügten Raums oder Möbel an einer eingefügten Wand weg).
 */
export function transferOps(next: FpVariant, ops: readonly PlanOp[]): { kept: PlanOp[]; dropped: PlanOp[] } {
  const kept: PlanOp[] = [];
  const dropped: PlanOp[] = [];
  for (const op of ops) {
    if (applyPlanOps(next, [...kept, op]).skipped === 0) kept.push(op);
    else dropped.push(op);
  }
  return { kept, dropped };
}

/** Bearbeitungen einer verlassenen Variante speichern (ohne Rückwirkung auf den aktuellen Zustand) */
async function saveDetached(api: PlanEditApi, projectId: string, scenarioId: string, entries: readonly Entry[]): Promise<void> {
  for (const e of entries) {
    if (e.save !== 'dirty' || !e.base || (!e.ops.length && e.revision === 0)) continue;
    if (!e.ops.length) {
      try { await api.remove(projectId, scenarioId, e.buildingId, e.blockIndex); } catch { /* bleibt eingefroren bis zum nächsten Öffnen */ }
      continue;
    }
    try {
      await api.save(projectId, scenarioId, e.buildingId, e.blockIndex, {
        variantKey: e.variantKey, generatorVersion: e.generatorVersion, ops: compactOps(e.ops), ...(e.revision === 0 ? { base: e.base } : { ifRevision: e.revision })
      });
    } catch { /* die Variante ist nicht mehr offen; beim nächsten Öffnen gilt der gespeicherte Stand */ }
  }
}

export const planEditor = new PlanEditor();
export { keyOf as planEditKey };
