/**
 * Lernen aus Korrekturen (Dok. 52 §3, Pakete L-a und L-b; Entscheidungen des Nutzers §4.4 Nr. 5 und 6).
 *
 * L-a Protokoll: Beim Speichern einer Bearbeitung (PUT …/plan-edits/…) werden die neuen bzw. geänderten Operationen gegenüber der
 * vorigen Fassung in semantische Signale übersetzt – die Bedeutung kommt aus der eingefrorenen Ausgangsfassung (Bauteilmodell:
 * Wände mit roomLeft/roomRight, Räume mit Typ und Fläche). Beispiel: „Wand zwischen BAD und WOHNEN: BAD +0,50 m tiefer“. Dazu
 * Kontextmerkmale ohne Ortsbezug (Wohnungstyp, Feldmaße, Gebäudetiefe, Erschließung …) und die Ebenen Büro bzw. global.
 *
 * Raumvergleich (Dok. 57 E4): Rechnet der Server die Bearbeitung nach (lib/planReplay.ts), kommen die Raum-Signale aus dem Vergleich
 * der Ergebnisse vorher/nachher statt aus der Deutung einzelner Operationen – Fläche (room.area aus der tatsächlichen Flächenänderung
 * jedes Raums, auch über Knoten und gezeichnete Wände), geteilt (room.split mit Flächenanteilen), verbunden (room.merge), Raumart
 * (room.retype), Wohnungstyp (unit.retype, nur Protokoll) und Möbel (nur Operationen mit tatsächlicher Wirkung, Raum aus dem
 * Ergebnis). Signalformat und Beiträge zu den Präferenzen bleiben gleich. Ohne Nachrechnung (Ausgangsfassung ohne Modell) wie bisher.
 *
 * L-b Präferenzen: Signale werden je Büro und global zu Faktoren verdichtet, die der Generator versteht (ProjectSettings.learned):
 *   - room:<TYP>      Faktor auf das Raumgrößen-Ziel des Raumtyps (Wände, die einen Raum wiederholt vergrößern bzw. verkleinern)
 *   - weight:s_circ   kompakte Erschließung (Diele/Flur wiederholt verkleinert ⇒ Gewicht höher, vergrößert ⇒ niedriger)
 *   - weight:s_storage Stauraum (Abstellraum wiederholt umgewidmet ⇒ Gewicht niedriger, Raum zum Abstellraum ⇒ höher)
 * Jedes Projekt zählt mit einer Stimme (Mittel seiner Signale). Eine Präferenz entsteht erst ab einer Mindestzahl an Projekten
 * (Büro) bzw. Büros und Projekten (global) und bei ≥ 75 % gleicher Richtung. Je Stufe höchstens ±10 % (und nie mehr als die
 * beobachtete mittlere Änderung), höchstens drei Stufen (±30 %), je neuer Version höchstens eine Stufe Bewegung. Gespeichert wird
 * versioniert (learned_preferences); eine Rücknahme legt eine neue Version mit den Werten einer früheren an und verwirft die
 * Belege bis dahin (neue Belege zählen ab der Rücknahme). Bearbeitete Pläne bleiben unberührt: Präferenzen wirken nur auf neue
 * Berechnungen.
 *
 * Stilles Nachjustieren: Ändert sich der globale Standard, entsteht eine neue globale Version, eine Meldung (learning_notices) und
 * eine interne Mail an ADMIN_EMAILS. Die Auswertung läuft entprellt nach protokollierten Signalen, nie im Anfragepfad.
 *
 * Einstellung je Nutzer (users.settings.learning): 'on' (Standard: Büro und global), 'office' (nur fürs eigene Büro), 'off' (weder
 * Protokoll noch gelernte Werte).
 */
import { isAdmin } from './admin.js';
import crypto from 'node:crypto';
import { z } from 'zod';
import { later, type Ctx } from '../context.js';
import { fromJson, toJson } from '../db.js';
import type { UserRow } from './auth.js';
import { nowIso } from './ids.js';
import { sendMail } from './mail.js';
import type { PlanOp } from './planEdits.js';
import { diffPlanRooms, type PlanRoomDiff, type PlanState, type RoomRef } from '@plotra/planedit';
import { patternSignals } from './patternLearning.js';

/** Stände für das Lernen aus Mustern: Ausgangsfassung, vorige (null beim ersten Speichern) und neue Fassung */
export interface PatternStates { base: PlanState; prev: PlanState | null; next: PlanState }

/* ---------------- Einstellungen, Büro ---------------- */

export const LEARNING_MODES = ['on', 'office', 'off'] as const;
export type LearningMode = (typeof LEARNING_MODES)[number];

export function learningModeOf(user: Pick<UserRow, 'settings'>): LearningMode {
  const s = fromJson<Record<string, unknown>>(user.settings, {});
  return (LEARNING_MODES as readonly string[]).includes(s.learning as string) ? (s.learning as LearningMode) : 'on';
}

/** Rechtsform-Zusätze, die beim Vergleich von Firmennamen nicht zählen */
const LEGAL_SUFFIXES = new Set(['gmbh', 'mbh', 'ag', 'ug', 'kg', 'gbr', 'ohg', 'partg', 'partgmbb', 'co', 'e', 'v', 'ev', 'se', 'haftungsbeschrankt', 'und', 'architekten', 'architekt', 'architektur', 'buro']);

/** Normalisierter Firmenname: Kleinbuchstaben, ohne Akzente/Satzzeichen und Rechtsform („Müller Architekten GmbH“ = „muller“). */
export function normalizeCompany(name: string): string {
  const words = name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/ß/g, 'ss')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean);
  const core = words.filter((w) => !LEGAL_SUFFIXES.has(w));
  return (core.length ? core : words).join(' ').slice(0, 80);
}

/** Freemail-Anbieter: deren Domain verbindet keine Kolleginnen und Kollegen */
const FREEMAIL = /^(gmail|googlemail|web|gmx|t-online|outlook|hotmail|live|msn|yahoo|ymail|icloud|me|mac|mail|posteo|aol|freenet|protonmail|proton|arcor|online|email|vodafone|kabelmail|mailbox|zoho|gmx-topmail)\./;

/**
 * Büro des Nutzers: normalisierter users.company.name **und** die (bestätigte) E-Mail-Domain; sonst bzw. bei Freemail-Adressen die
 * Nutzer-ID (eigenes Büro). Der Firmenname allein ist frei wählbar – er würde sonst fremde Büro-Präferenzen zugänglich machen
 * (Review 17.11.).
 */
export function officeOf(user: Pick<UserRow, 'id' | 'company'> & { email?: string | null }): { key: string; label: string | null } {
  const c = fromJson<{ name?: unknown } | null>(user.company, null);
  const name = c && typeof c.name === 'string' ? c.name.trim() : '';
  const norm = name ? normalizeCompany(name) : '';
  const domain = (user.email ?? '').toLowerCase().split('@')[1]?.trim() ?? '';
  const business = !!domain && !FREEMAIL.test(domain);
  return norm && business ? { key: `office:${norm}@${domain}`, label: name.slice(0, 120) } : { key: `user:${user.id}`, label: norm ? name.slice(0, 120) : null };
}

/** Hash für den globalen Datensatz (Büro, Projekt): ohne Rückschluss auf den Klartext, je Installation gesalzen */
function anon(ctx: Ctx, kind: string, v: string): string {
  return crypto.createHmac('sha256', `plotra-learning|${ctx.cfg.jwtSecret}`).update(`${kind}:${v}`).digest('hex').slice(0, 24);
}

/** Admin = Nutzer, dessen E-Mail in ADMIN_EMAILS steht */
/** Verwalter (ADMIN_EMAILS); dieselbe Regel wie die übrige Verwaltung (lib/admin.ts) */
export function isLearningAdmin(ctx: Ctx, user: Pick<UserRow, 'email'>): boolean {
  return isAdmin(ctx, user);
}

/* ---------------- Ausgangsfassung lesen ---------------- */

type Pt2 = [number, number] | { x: number; y: number };
interface MWall { id: string; a: Pt2; b: Pt2; kind?: string; roomLeft?: string | null; roomRight?: string | null; unitId?: string }
interface MRoom { id: string; type?: string; areaM2?: number; unitId?: string | null }
interface MDoor { id: string; kind?: string; wallId?: string; rooms?: string[]; hinge?: string; swingInto?: string | null }
interface MFurn { id: string; type?: string; roomId?: string; /** Hauptmöbel einer Gruppe (Stuhl am Tisch); fehlt = eigenständig */ group?: string }
interface MWin { id: string; wallId?: string; roomId?: string | null; width?: number; frenchDoor?: boolean }
interface BaseUnit { index?: number; unitType?: string; persons?: number; polygon?: { x: number; y: number }[] }

interface BaseIndex {
  walls: Map<string, MWall>;
  rooms: Map<string, MRoom>;
  doors: Map<string, MDoor>;
  furniture: Map<string, MFurn>;
  windows: Map<string, MWin>;
  units: Map<string, BaseUnit>;
  outline: { x: number; y: number }[];
  access: 'laubengang' | 'mittelgang' | 'spaenner' | null;
  unitCount: number;
  /** Modellraum an einem Punkt im Modellrahmen (Wandgraph-Operationen tragen Koordinaten statt Raumkennungen) */
  roomAt: (p: [number, number]) => MRoom | undefined;
  /** Räume, die eine Wand von a nach b (Modellrahmen) ganz durchquert, mit den Flächenanteilen beiderseits (Raumvergleich ohne Graph) */
  splitBy: (a: [number, number], b: [number, number]) => { room: MRoom; shares: [number, number] }[];
}

const xy = (p: Pt2): { x: number; y: number } => (Array.isArray(p) ? { x: p[0], y: p[1] } : p);
const arr = <T>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);

function indexBase(base: unknown): BaseIndex {
  const b = (base && typeof base === 'object' ? base : {}) as { model?: unknown; units?: unknown; outline?: unknown };
  const parts = arr<Record<string, unknown>>(b.model);
  const idx: BaseIndex = { walls: new Map(), rooms: new Map(), doors: new Map(), furniture: new Map(), windows: new Map(), units: new Map(), outline: arr(b.outline), access: null, unitCount: 0, roomAt: () => undefined, splitBy: () => [] };
  // Raum an einem Modellpunkt: Polygon der Variante (gebäudelokal) über den Rahmen des Teilstücks, Modellraum über seinen Schildpunkt
  const polys = arr<{ rooms?: { polygon?: { x: number; y: number }[] }[] }>(b.units).flatMap((u) => arr<{ polygon?: { x: number; y: number }[] }>(u.rooms).map((r) => arr<{ x: number; y: number }>(r.polygon)));
  const frames = parts.map((p) => p.frame as { o: { x: number; y: number }; ox: { x: number; y: number }; oy: { x: number; y: number } } | undefined);
  const toB = (f: NonNullable<(typeof frames)[number]>, q: [number, number]) => ({ x: f.o.x + ((f.ox.x - f.o.x) / 100) * q[0] + ((f.oy.x - f.o.x) / 100) * q[1], y: f.o.y + ((f.ox.y - f.o.y) / 100) * q[0] + ((f.oy.y - f.o.y) / 100) * q[1] });
  const inPoly = (q: { x: number; y: number }, r: { x: number; y: number }[]) => { let c = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) { const a = r[i]!, bb = r[j]!; if (a.y > q.y !== bb.y > q.y && q.x < ((bb.x - a.x) * (q.y - a.y)) / (bb.y - a.y) + a.x) c = !c; } return c; };
  idx.roomAt = (q) => {
    for (let k = 0; k < parts.length; k++) {
      const f = frames[k];
      if (!f?.o || !f.ox || !f.oy) continue;
      const poly = polys.find((r) => r.length >= 3 && inPoly(toB(f, q), r));
      if (!poly) continue;
      for (const r of arr<MRoom & { at?: [number, number] }>(parts[k]!.rooms)) if (Array.isArray(r.at) && inPoly(toB(f, r.at), poly)) return r;
    }
    return undefined;
  };
  idx.splitBy = (a, bq) => {
    const out: { room: MRoom; shares: [number, number] }[] = [];
    for (let k = 0; k < parts.length; k++) {
      const f = frames[k];
      if (!f?.o || !f.ox || !f.oy) continue;
      const A = toB(f, a), B = toB(f, bq);
      for (const poly of polys) {
        if (poly.length < 3) continue;
        const room = arr<MRoom & { at?: [number, number] }>(parts[k]!.rooms).find((r) => Array.isArray(r.at) && inPoly(toB(f, r.at), poly));
        if (!room) continue;
        const sp = splitShares(poly, A, B, inPoly);
        if (sp) out.push({ room, shares: sp });
      }
      if (out.length) break;
    }
    return out;
  };
  for (const p of parts) {
    for (const w of arr<MWall>(p.walls)) if (w && typeof w.id === 'string') idx.walls.set(w.id, w);
    for (const r of arr<MRoom>(p.rooms)) if (r && typeof r.id === 'string') idx.rooms.set(r.id, r);
    for (const d of arr<MDoor>(p.doors)) if (d && typeof d.id === 'string') idx.doors.set(d.id, d);
    for (const f of arr<MFurn>(p.furniture)) if (f && typeof f.id === 'string') idx.furniture.set(f.id, f);
    for (const f of arr<MWin>(p.windows)) if (f && typeof f.id === 'string') idx.windows.set(f.id, f);
  }
  const units = arr<BaseUnit>(b.units);
  idx.unitCount = units.length;
  for (const u of units) if (typeof u.index === 'number') idx.units.set(`u${u.index}`, u);
  const types = new Set([...idx.rooms.values()].map((r) => r.type));
  idx.access = types.has('GALLERY') ? 'laubengang' : types.has('CORRIDOR') ? 'mittelgang' : types.has('LANDING') ? 'spaenner' : null;
  return idx;
}

/** Wand ganz quer durch einen Raum: so nah (m) müssen ihre Enden am Raumpolygon liegen (halbe Wandstärken + Fang) */
const SPLIT_REACH_M = 0.25;
/** kürzeste Sehne, die als Teilung zählt */
const SPLIT_MIN_M = 0.3;

/**
 * Teilt die Strecke A–B (gebäudelokal) das Polygon? Längste Sehne der Strecke im Polygon, deren Enden am Rand liegen (Schnittpunkt
 * mit einer Kante bzw. Streckenende höchstens SPLIT_REACH_M vom Rand) – dann die Flächenanteile links und rechts der Geraden durch
 * die Sehne (Halbebenen-Schnitt; bei L-förmigen Räumen, deren anderer Schenkel die Gerade kreuzt, eine Näherung). Sonst null.
 */
export function splitShares(poly: { x: number; y: number }[], A: { x: number; y: number }, B: { x: number; y: number }, inside: (q: { x: number; y: number }, r: { x: number; y: number }[]) => boolean): [number, number] | null {
  const dx = B.x - A.x, dy = B.y - A.y, L = Math.hypot(dx, dy);
  if (!(L > SPLIT_MIN_M)) return null;
  const at = (s: number) => ({ x: A.x + dx * s, y: A.y + dy * s });
  const ss: number[] = [0, 1];
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i]!, q = poly[(i + 1) % poly.length]!;
    const ex = q.x - p.x, ey = q.y - p.y;
    const det = dx * ey - dy * ex;
    if (Math.abs(det) < 1e-12) continue;
    const s = ((p.x - A.x) * ey - (p.y - A.y) * ex) / det, t = ((p.x - A.x) * dy - (p.y - A.y) * dx) / det;
    if (s > 0 && s < 1 && t >= 0 && t <= 1) ss.push(s);
  }
  ss.sort((x, y) => x - y);
  const segDist = (q: { x: number; y: number }) => {
    let m = Infinity;
    for (let i = 0; i < poly.length; i++) {
      const p = poly[i]!, r = poly[(i + 1) % poly.length]!;
      const ex = r.x - p.x, ey = r.y - p.y, l2 = ex * ex + ey * ey;
      const t = l2 > 0 ? Math.max(0, Math.min(1, ((q.x - p.x) * ex + (q.y - p.y) * ey) / l2)) : 0;
      m = Math.min(m, Math.hypot(q.x - p.x - ex * t, q.y - p.y - ey * t));
    }
    return m;
  };
  let best: [number, number] | null = null;
  for (let i = 0; i + 1 < ss.length; i++) {
    const s0 = ss[i]!, s1 = ss[i + 1]!;
    if ((s1 - s0) * L < SPLIT_MIN_M || !inside(at((s0 + s1) / 2), poly)) continue;
    const onRim = (s: number) => (s > 0 && s < 1) || segDist(at(s)) <= SPLIT_REACH_M;
    if (onRim(s0) && onRim(s1) && (!best || s1 - s0 > best[1] - best[0])) best = [s0, s1];
  }
  if (!best) return null;
  // Halbebene links der Geraden (Sutherland–Hodgman)
  const side = (q: { x: number; y: number }) => dx * (q.y - A.y) - dy * (q.x - A.x);
  const clip = (sgn: 1 | -1) => {
    const out: { x: number; y: number }[] = [];
    for (let i = 0; i < poly.length; i++) {
      const p = poly[i]!, q = poly[(i + 1) % poly.length]!;
      const sp = sgn * side(p), sq = sgn * side(q);
      if (sp >= 0) out.push(p);
      if (sp >= 0 !== sq >= 0) { const k = sp / (sp - sq); out.push({ x: p.x + (q.x - p.x) * k, y: p.y + (q.y - p.y) * k }); }
    }
    return out;
  };
  const area = (r: { x: number; y: number }[]) => Math.abs(r.reduce((t, p, i) => t + p.x * r[(i + 1) % r.length]!.y - r[(i + 1) % r.length]!.x * p.y, 0)) / 2;
  const l = area(clip(1)), r = area(clip(-1));
  if (!(l + r > 0)) return null;
  const a = l / (l + r);
  return [Math.round(Math.min(a, 1 - a) * 1000) / 1000, Math.round(Math.max(a, 1 - a) * 1000) / 1000];
}

const round = (v: number, step: number) => Math.round(v / step) * step;
const r2 = (v: number) => Math.round(v * 100) / 100;

/** Seitenlängen des kleinsten umschließenden Rechtecks (kurz, lang), gerundet auf 5 cm – Feldmaße ohne Lage */
function rectDims(poly: { x: number; y: number }[]): [number, number] | null {
  if (poly.length < 3) return null;
  let best: [number, number] | null = null;
  let bestA = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (len < 1e-6) continue;
    const ux = (b.x - a.x) / len;
    const uy = (b.y - a.y) / len;
    let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
    for (const p of poly) {
      const u = p.x * ux + p.y * uy;
      const v = -p.x * uy + p.y * ux;
      u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v);
    }
    const area = (u1 - u0) * (v1 - v0);
    if (area < bestA) {
      bestA = area;
      const d = [u1 - u0, v1 - v0].sort((x, y) => x - y);
      best = [r2(round(d[0]!, 0.05)), r2(round(d[1]!, 0.05))];
    }
  }
  return best;
}

const wallLength = (w: MWall) => {
  const a = xy(w.a);
  const b = xy(w.b);
  return Math.hypot(b.x - a.x, b.y - a.y);
};

/** Räume, die Teil einer Wohnung sind (Erschließung und Kern zählen nicht) */
const UNIT_ROOM = (t: string | undefined): t is string => !!t && !['GALLERY', 'LANDING', 'CORRIDOR', 'CORE', 'STAIR', 'LIFT', 'SCHACHT'].includes(t);

/* ---------------- Netto-Wirkung der Operationen ---------------- */

/** Netto-Wirkung je Bauteil: Wände als Summe der Versätze, sonst der letzte Stand */
function netEffect(ops: PlanOp[]): Map<string, unknown> {
  const m = new Map<string, unknown>();
  for (const o of ops) {
    switch (o.op) {
      case 'wall.move':
        m.set(`wall:${o.id}`, ((m.get(`wall:${o.id}`) as number | undefined) ?? 0) + o.delta);
        break;
      case 'furniture.remove':
        m.set(`furniture.remove:${o.id}`, true);
        break;
      case 'furniture.move':
        m.set(`furniture.move:${o.id}`, { t: o.t, offset: o.offset, rotation: o.rotation, refWallId: o.refWallId ?? null });
        break;
      case 'door.flip':
        m.set(`door.flip:${o.id}`, { hinge: o.hinge ?? null, swingInto: o.swingInto ?? null });
        break;
      case 'door.move':
        m.set(`door.move:${o.id}`, o.t);
        break;
      case 'room.rename':
      case 'room.set': {
        const prev = (m.get(`room:${o.id}`) as { label?: string; type?: string } | undefined) ?? {};
        m.set(`room:${o.id}`, { ...prev, ...(o.label !== undefined ? { label: o.label } : {}), ...(o.type !== undefined ? { type: o.type } : {}) });
        break;
      }
      // Editor E2b/E2c und Möbelkatalog (Autonomlauf 17.11.2026)
      case 'wall.remove':
        m.set(`wall.remove:${o.id}`, true);
        break;
      case 'wall.add':
        m.set(`wall.add:${o.id}`, { roomId: o.roomId, type: o.type ?? null, door: o.door ?? null });
        break;
      case 'door.add':
        m.set(`door.add:${o.id}`, { wallId: o.wallId });
        break;
      case 'door.remove':
        m.set(`door.remove:${o.id}`, true);
        break;
      case 'furniture.add':
        m.set(`furniture.add:${o.id}`, { type: o.type, w: o.w });
        break;
      case 'furniture.swap':
        m.set(`furniture.swap:${o.id}`, { type: o.type, w: o.w });
        break;
      // Fenster und Türen (nur Protokoll, kein Beitrag zu Präferenzen)
      case 'window.move':
        m.set(`window.move:${o.id}`, o.t);
        break;
      case 'window.resize':
        m.set(`window.resize:${o.id}`, { width: o.width });
        break;
      case 'window.add':
        m.set(`window.add:${o.id}`, { wallId: o.wallId, width: o.width, frenchDoor: o.frenchDoor ?? false });
        break;
      case 'window.remove':
        m.set(`window.remove:${o.id}`, true);
        break;
      case 'window.set': {
        const prev = (m.get(`window.set:${o.id}`) as Record<string, unknown> | undefined) ?? {};
        m.set(`window.set:${o.id}`, { ...prev, ...(o.frenchDoor !== undefined ? { frenchDoor: o.frenchDoor } : {}), ...(o.sill !== undefined ? { sill: o.sill } : {}) });
        break;
      }
      case 'door.set': {
        const prev = (m.get(`door.set:${o.id}`) as Record<string, unknown> | undefined) ?? {};
        m.set(`door.set:${o.id}`, { ...prev, ...(o.width !== undefined ? { width: o.width } : {}), ...(o.swing !== undefined ? { swing: o.swing } : {}) });
        break;
      }
      case 'door.rehost':
        m.set(`door.rehost:${o.id}`, { wallId: o.wallId });
        break;
      // Wandgraph (Dok. 57 E2): gezeichnete Wand (teilt sie einen Raum, gilt sie wie „Wand einfügen“), Wandende, Teilung
      case 'wall.draw':
        m.set(`wall.draw:${o.id}`, { a: o.a, b: o.b, type: o.type ?? null, door: o.door ?? null });
        break;
      case 'node.move': {
        const prev = m.get(`node.move:${o.id}`) as { p: [number, number]; to: [number, number] } | undefined;
        m.set(`node.move:${o.id}`, { p: prev?.p ?? o.p, to: o.to });
        break;
      }
      case 'wall.split':
        m.set(`wall.split:${o.id}`, { t: o.t });
        break;
      case 'wall.trim':
        m.set(`wall.trim:${o.id}`, { end: o.end, len: o.len });
        break;
    }
  }
  return m;
}

/* ---------------- Signale ---------------- */

export interface FeedbackSignal {
  op: string;
  signal: 'room.area' | 'room.retype' | 'room.rename' | 'furniture.remove' | 'furniture.move' | 'door.flip' | 'door.move' | 'wall.move'
    | 'room.merge' | 'room.split' | 'door.add' | 'door.remove' | 'furniture.add' | 'furniture.swap'
    | 'window.move' | 'window.resize' | 'window.add' | 'window.remove' | 'window.set' | 'door.set' | 'door.rehost'
    | 'node.move' | 'wall.split' | 'wall.trim' | 'unit.retype'
    // Dok. 131 Stufe 5: Wohnung aus einem Bibliotheksmuster (otherType = Kennung) unverändert behalten, stark bearbeitet bzw. leicht
    | 'pattern.kept' | 'pattern.edited' | 'pattern.minor';
  elementId: string;
  roomType: string | null;
  otherType: string | null;
  value: number | null;
  valueM: number | null;
  dir: -1 | 0 | 1;
  label_de: string;
  detail: Record<string, unknown>;
  context: Record<string, unknown>;
}

/** Ab dieser relativen Flächenänderung zählt eine Wandverschiebung als gerichtetes Signal für den Raumtyp */
export const AREA_SIGNAL_MIN = 0.05;
/** Unter diesem Versatz (m) ist eine Wandverschiebung nur Rauschen */
const WALL_MIN_M = 0.01;

const de = (v: number, d = 2) => v.toLocaleString('de-DE', { minimumFractionDigits: d, maximumFractionDigits: d });
const signed = (v: number, d = 2) => `${v > 0 ? '+' : v < 0 ? '−' : '±'}${de(Math.abs(v), d)}`;
const pct = (v: number) => `${v > 0 ? '+' : v < 0 ? '−' : '±'}${Math.round(Math.abs(v) * 100)} %`;

/**
 * Übersetzt die Änderung von `prevOps` zu `nextOps` in Signale (rein, ohne Datenbank). Wandversatz: Fläche der Räume beiderseits
 * ≈ Versatz × Wandlänge (die Kette kann länger sein – Näherung); positive Verschiebung längs der linken Normalen a→b verkleinert den
 * linken Raum. Kontext ohne Ortsbezug.
 */
export function deriveSignals(base: unknown, prevOps: PlanOp[], nextOps: PlanOp[], extraContext: Record<string, unknown> = {}, plans?: { prev: PlanState; next: PlanState }): FeedbackSignal[] {
  const idx = indexBase(base);
  const before = netEffect(prevOps);
  const after = netEffect(nextOps);
  const dims = rectDims(idx.outline);
  const ctxBase: Record<string, unknown> = {
    ...(dims ? { buildingDepthM: dims[0] } : {}),
    ...(idx.access ? { access: idx.access } : {}),
    units: idx.unitCount,
    ...extraContext,
  };
  const unitCtx = (unitId: string | null | undefined): Record<string, unknown> => {
    const u = unitId ? idx.units.get(unitId) : undefined;
    if (!u) return {};
    const d = rectDims(u.polygon ?? []);
    return { ...(u.unitType ? { unitType: u.unitType } : {}), ...(typeof u.persons === 'number' ? { persons: u.persons } : {}), ...(d ? { fieldM: d } : {}) };
  };
  /** aktueller Typ eines Raums (Umbenennung der vorigen Fassung berücksichtigt) */
  const typeOf = (roomId: string | null | undefined, net: Map<string, unknown>): string | null => {
    if (!roomId) return null;
    const ren = net.get(`room:${roomId}`) as { type?: string } | undefined;
    return ren?.type ?? idx.rooms.get(roomId)?.type ?? null;
  };
  const out: FeedbackSignal[] = [];
  const keys = [...new Set([...before.keys(), ...after.keys()])].sort();
  const changed = keys.filter((k) => JSON.stringify(before.get(k)) !== JSON.stringify(after.get(k)));
  const cmp = plans ? compared(idx, plans, changed, after, ctxBase, unitCtx) : null;
  if (cmp) out.push(...cmp.signals);
  for (const key of changed) {
    const a = before.get(key);
    const b = after.get(key);
    const sep = key.indexOf(':');
    const kind = key.slice(0, sep);
    const id = key.slice(sep + 1);
    if (cmp) {
      // Raumvergleich: Flächen, Teilen, Verbinden und Raumart kommen aus cmp; Möbel nur mit tatsächlicher Wirkung
      if (kind === 'wall' || kind === 'wall.remove' || kind === 'wall.add') continue;
      // gezeichnete Wand ohne Wirkung (nicht im Ergebnis) bzw. schon als Teilung oder Flächenänderung gemeldet: nichts weiter
      if (kind === 'wall.draw' && (cmp.used.has(key) || !b || !(plans!.next.parts ?? []).some((p) => p.walls.some((w) => w.id === id || w.id.startsWith(`${id}.`))))) continue;
      if (kind === 'room' && ((b as { type?: string } | undefined)?.type ?? idx.rooms.get(id)?.type ?? null) !== typeOf(id, before)) continue;
      const fx = cmp.diff.furniture;
      if (kind === 'furniture.move' && !fx.moved.some((m) => m.before.id === id)) continue;
      if (kind === 'furniture.remove' && !(b ? fx.removed.some((f) => f.id === id) : fx.added.some((f) => f.id === id))) continue;
      if (kind === 'furniture.add' && !fx.added.some((f) => f.id === id)) continue;
      if (kind === 'furniture.swap' && !fx.swapped.some((m) => m.before.id === id) && !fx.added.some((f) => f.id === id)) continue;
    }
    if (kind === 'wall.draw' && cmp) {
      // gezeichnete Wand ohne Teilung (frei endend bzw. ohne neuen Raum): Protokoll am Raum ihrer Mitte
      const spec = b as { a: [number, number]; b: [number, number]; type: string | null; door: boolean | null };
      const len = Math.hypot(spec.b[0] - spec.a[0], spec.b[1] - spec.a[1]);
      const deg = ((Math.atan2(spec.b[1] - spec.a[1], spec.b[0] - spec.a[0]) * 180) / Math.PI + 360) % 180;
      const room = idx.roomAt([(spec.a[0] + spec.b[0]) / 2, (spec.a[1] + spec.b[1]) / 2]);
      const t0 = room ? typeOf(room.id, before) : null;
      out.push({ op: 'wall.draw', signal: 'room.split', elementId: id, roomType: t0, otherType: spec.type, value: null, valueM: r2(len), dir: 0, label_de: `Wand gezeichnet in ${t0 ?? 'Raum'} (${de(len)} m, ohne Teilung)`, detail: { door: spec.door, lengthM: r2(len), angleDeg: Math.round(deg * 10) / 10, freeEnd: true, compared: true }, context: { ...ctxBase, ...unitCtx(room?.unitId), ...(room?.areaM2 ? { roomAreaM2: r2(round(room.areaM2, 0.05)) } : {}) } });
      continue;
    }
    if (kind === 'wall') {
      const d0 = (a as number | undefined) ?? 0;
      const dd = ((b as number | undefined) ?? 0) - d0;
      if (Math.abs(dd) < WALL_MIN_M) continue;
      const w = idx.walls.get(id);
      if (!w) {
        out.push({ op: 'wall.move', signal: 'wall.move', elementId: id, roomType: null, otherType: null, value: null, valueM: r2(dd), dir: 0, label_de: `Wand ${id} um ${signed(dd)} m verschoben`, detail: {}, context: { ...ctxBase } });
        continue;
      }
      const len = wallLength(w);
      const left = w.roomLeft ? idx.rooms.get(w.roomLeft) : undefined;
      const right = w.roomRight ? idx.rooms.get(w.roomRight) : undefined;
      const lt = typeOf(w.roomLeft, before);
      const rt = typeOf(w.roomRight, before);
      const sides = [
        { room: left, type: lt, other: rt, sign: -1 },
        { room: right, type: rt, other: lt, sign: 1 },
      ].filter((s) => s.room && UNIT_ROOM(s.type ?? undefined));
      if (!sides.length) {
        out.push({ op: 'wall.move', signal: 'wall.move', elementId: id, roomType: null, otherType: null, value: null, valueM: r2(dd), dir: 0, label_de: `Wand ${id} (${w.kind ?? 'Wand'}) um ${signed(dd)} m verschoben`, detail: { wallKind: w.kind ?? null, lengthM: r2(len) }, context: { ...ctxBase } });
        continue;
      }
      const between = `Wand zwischen ${lt ?? 'außen'} und ${rt ?? 'außen'}`;
      for (const s of sides) {
        const area0 = (s.room!.areaM2 ?? 0) + s.sign * d0 * len;
        const dA = s.sign * dd * len;
        const rel = area0 > 0.5 ? dA / area0 : 0;
        const depth = s.sign * dd;
        const dir: -1 | 0 | 1 = Math.abs(rel) >= AREA_SIGNAL_MIN ? (rel > 0 ? 1 : -1) : 0;
        out.push({
          op: 'wall.move', signal: 'room.area', elementId: id, roomType: s.type!, otherType: s.other, value: Math.round(rel * 1e4) / 1e4, valueM: r2(depth), dir,
          label_de: `${between}: ${s.type} ${signed(depth)} m ${depth > 0 ? 'tiefer' : 'flacher'} (${signed(dA)} m², ${pct(rel)})`,
          detail: { wallKind: w.kind ?? null, lengthM: r2(len), areaBeforeM2: r2(area0), areaAfterM2: r2(area0 + dA) },
          context: { ...ctxBase, ...unitCtx(s.room!.unitId ?? w.unitId), roomAreaM2: r2(round(area0, 0.05)) },
        });
      }
    } else if (kind === 'room') {
      const room = idx.rooms.get(id);
      const t0 = typeOf(id, before);
      const nb = (b as { label?: string; type?: string } | undefined) ?? {};
      const na = (a as { label?: string; type?: string } | undefined) ?? {};
      const t1 = nb.type ?? room?.type ?? null;
      const c = { ...ctxBase, ...unitCtx(room?.unitId) };
      if (t1 !== t0 && t0 && t1) {
        out.push({ op: 'room.rename', signal: 'room.retype', elementId: id, roomType: t0, otherType: t1, value: null, valueM: null, dir: 0, label_de: `Raumtyp ${t0} → ${t1}`, detail: { from: t0, to: t1 }, context: { ...c, ...(room?.areaM2 ? { roomAreaM2: r2(round(room.areaM2, 0.05)) } : {}) } });
      } else if (nb.label !== na.label) {
        // nur der Name: Text bleibt im Büro-Datensatz (detail), nicht im Kontext
        out.push({ op: 'room.rename', signal: 'room.rename', elementId: id, roomType: t1, otherType: null, value: null, valueM: null, dir: 0, label_de: `Raum ${t1 ?? id} umbenannt`, detail: { label: (nb.label ?? '').slice(0, 80) }, context: c });
      }
    } else if (kind === 'furniture.remove' || kind === 'furniture.move') {
      if (kind === 'furniture.move' && after.has(`furniture.remove:${id}`)) continue;
      const f = idx.furniture.get(id);
      // Raumvergleich: der Raum, in dem das Möbel nach der Bearbeitung steht (verschoben) bzw. vorher stand (entfernt)
      const resRoom = cmp ? cmp.furnitureRoom(id, kind === 'furniture.remove' ? 'prev' : 'next') : null;
      const rtp = resRoom?.type ?? typeOf(f?.roomId, after);
      const room = f?.roomId ? idx.rooms.get(f.roomId) : undefined;
      const removed = kind === 'furniture.remove';
      if (removed && !b) {
        out.push({ op: 'furniture.remove', signal: 'furniture.remove', elementId: id, roomType: rtp, otherType: null, value: null, valueM: null, dir: 0, label_de: `Möbel ${f?.type ?? id} wiederhergestellt in ${rtp ?? 'Raum'}`, detail: { furniture: f?.type ?? null, restored: true }, context: { ...ctxBase, ...unitCtx(room?.unitId) } });
        continue;
      }
      out.push({
        op: kind, signal: kind, elementId: id, roomType: rtp, otherType: null, value: null, valueM: null, dir: 0,
        label_de: `Möbel ${f?.type ?? id} ${removed ? 'entfernt' : 'verschoben'} in ${rtp ?? 'Raum'}`,
        // Glied einer Gruppe (E0: Stühle einzeln greifbar): Art des Hauptmöbels, damit das Lernen Stuhl am Tisch von freiem Stuhl trennt
        detail: { furniture: f?.type ?? null, ...(f?.group && f.group !== f.id ? { memberOf: idx.furniture.get(f.group)?.type ?? null } : {}), ...(removed ? {} : { rotation: (b as { rotation?: number } | undefined)?.rotation ?? null }) },
        context: { ...ctxBase, ...unitCtx(room?.unitId) },
      });
    } else if (kind === 'wall.remove') {
      // Räume zusammengelegt: der kleinere Raum geht im größeren auf (gerichtetes Signal „kleiner“ für seinen Typ)
      if (!b) continue;
      const w = idx.walls.get(id);
      const rooms = [w?.roomLeft, w?.roomRight].map((r) => (r ? idx.rooms.get(r) : undefined)).filter((r): r is NonNullable<typeof r> => !!r && UNIT_ROOM(r.type));
      if (rooms.length < 2) continue;
      rooms.sort((x, y) => (x.areaM2 ?? 0) - (y.areaM2 ?? 0));
      const [small, big] = rooms as [typeof rooms[number], typeof rooms[number]];
      const ts = typeOf(small.id, before), tb = typeOf(big.id, before);
      out.push({ op: 'wall.remove', signal: 'room.merge', elementId: id, roomType: ts, otherType: tb, value: -1, valueM: null, dir: -1, label_de: `Wand zwischen ${ts} und ${tb} entfernt – Räume zusammengelegt`, detail: { smallAreaM2: r2(small.areaM2 ?? 0), bigAreaM2: r2(big.areaM2 ?? 0) }, context: { ...ctxBase, ...unitCtx(small.unitId), roomAreaM2: r2(round(small.areaM2 ?? 0, 0.05)) } });
    } else if (kind === 'wall.add') {
      if (!b) continue;
      const spec = b as { roomId: string; type: string | null; door: boolean | null };
      const room = idx.rooms.get(spec.roomId);
      const t0 = typeOf(spec.roomId, before);
      out.push({ op: 'wall.add', signal: 'room.split', elementId: id, roomType: t0, otherType: spec.type, value: null, valueM: null, dir: 0, label_de: `Raum ${t0 ?? '?'} geteilt${spec.type ? ` (neu: ${spec.type})` : ''}`, detail: { door: spec.door }, context: { ...ctxBase, ...unitCtx(room?.unitId), ...(room?.areaM2 ? { roomAreaM2: r2(round(room.areaM2, 0.05)) } : {}) } });
    } else if (kind === 'wall.draw') {
      // Raumvergleich (Vorstufe E4, ohne Wandgraph auf dem Server): Räume, die die Wand ganz durchquert (beide Enden am Raumrand), gelten
      // als geteilt – je Raum ein Signal mit den Flächenanteilen beiderseits (kleiner/größer). Endet die Wand frei im Raum, bleibt es
      // ein ungerichtetes Signal am Raum der Wandmitte. dir 0: noch ohne Beitrag zu den Präferenzen
      if (!b) continue;
      const spec = b as { a: [number, number]; b: [number, number]; type: string | null; door: boolean | null };
      const len = Math.hypot(spec.b[0] - spec.a[0], spec.b[1] - spec.a[1]);
      const deg = ((Math.atan2(spec.b[1] - spec.a[1], spec.b[0] - spec.a[0]) * 180) / Math.PI + 360) % 180;
      const splits = idx.splitBy(spec.a, spec.b);
      const detail0 = { door: spec.door, lengthM: r2(len), angleDeg: Math.round(deg * 10) / 10 };
      if (splits.length) {
        for (const sp of splits) {
          const t0 = typeOf(sp.room.id, before);
          out.push({ op: 'wall.draw', signal: 'room.split', elementId: id, roomType: t0, otherType: spec.type, value: sp.shares[0], valueM: r2(len), dir: 0, label_de: `Raum ${t0 ?? '?'} geteilt (${Math.round(sp.shares[0] * 100)} % / ${Math.round(sp.shares[1] * 100)} %)${spec.type ? `, neu: ${spec.type}` : ''}`, detail: { ...detail0, shares: sp.shares, splitRooms: splits.length }, context: { ...ctxBase, ...unitCtx(sp.room.unitId), ...(sp.room.areaM2 ? { roomAreaM2: r2(round(sp.room.areaM2, 0.05)) } : {}) } });
        }
        continue;
      }
      const room = idx.roomAt([(spec.a[0] + spec.b[0]) / 2, (spec.a[1] + spec.b[1]) / 2]);
      const t0 = room ? typeOf(room.id, before) : null;
      out.push({ op: 'wall.draw', signal: 'room.split', elementId: id, roomType: t0, otherType: spec.type, value: null, valueM: r2(len), dir: 0, label_de: `Wand gezeichnet in ${t0 ?? 'Raum'} (${de(len)} m, frei endend)${spec.type ? `, neu: ${spec.type}` : ''}`, detail: { ...detail0, freeEnd: true }, context: { ...ctxBase, ...unitCtx(room?.unitId), ...(room?.areaM2 ? { roomAreaM2: r2(round(room.areaM2, 0.05)) } : {}) } });
    } else if (kind === 'node.move' || kind === 'wall.split' || kind === 'wall.trim') {
      // nur Protokoll (ohne Lage)
      if (!b) continue;
      const w = idx.walls.get(id);
      const types = [w?.roomLeft, w?.roomRight].map((r) => typeOf(r, before) ?? '?');
      const room = [w?.roomLeft, w?.roomRight].map((r) => (r ? idx.rooms.get(r) : undefined)).find((r) => r?.unitId);
      const v = b as { p?: [number, number]; to?: [number, number] };
      const dist = v.p && v.to ? Math.hypot(v.to[0] - v.p[0], v.to[1] - v.p[1]) : null;
      out.push({ op: kind, signal: kind, elementId: id, roomType: types[0] ?? null, otherType: types[1] ?? null, value: null, valueM: dist === null ? null : r2(dist), dir: 0, label_de: kind === 'node.move' ? `Wandende um ${de(dist ?? 0)} m verschoben (${types.join('/')})` : kind === 'wall.trim' ? `Wand auf ${de((b as { len?: number }).len ?? 0)} m gekürzt bzw. verlängert (${types.join('/')})` : `Wand geteilt (${types.join('/')})`, detail: { wallKind: w?.kind ?? null }, context: { ...ctxBase, ...unitCtx(room?.unitId) } });
    } else if (kind === 'door.add' || kind === 'door.remove') {
      if (!b) continue;
      const wallId = kind === 'door.add' ? (b as { wallId: string }).wallId : idx.doors.get(id)?.wallId;
      const w = wallId ? idx.walls.get(wallId) : undefined;
      const d = idx.doors.get(id);
      const ids = kind === 'door.add' ? [w?.roomLeft, w?.roomRight] : (d?.rooms ?? []);
      const types = ids.map((r) => typeOf(r, after) ?? '?');
      const room = ids.map((r) => (r ? idx.rooms.get(r) : undefined)).find((r) => r?.unitId);
      out.push({ op: kind, signal: kind, elementId: id, roomType: types[0] ?? null, otherType: types[1] ?? null, value: null, valueM: null, dir: 0, label_de: `Tür ${kind === 'door.add' ? 'eingesetzt' : 'entfernt'}${types.length ? ` (${types.join('/')})` : ''}`, detail: {}, context: { ...ctxBase, ...unitCtx(room?.unitId) } });
    } else if (kind === 'furniture.add' || kind === 'furniture.swap') {
      if (!b) continue;
      const nf = b as { type: string; w: number };
      const f = idx.furniture.get(id);
      const resRoom = cmp ? cmp.furnitureRoom(id, 'next') : null;
      const rtp = resRoom?.type ?? typeOf(f?.roomId, after);
      const room = f?.roomId ? idx.rooms.get(f.roomId) : undefined;
      out.push({ op: kind, signal: kind, elementId: id, roomType: rtp, otherType: null, value: null, valueM: r2(nf.w), dir: 0, label_de: kind === 'furniture.add' ? `Möbel ${nf.type} hinzugefügt` : `Möbel ${f?.type ?? id} getauscht gegen ${nf.type} (${de(nf.w * 100, 0)} cm)`, detail: { furniture: nf.type, from: f?.type ?? null, widthM: r2(nf.w) }, context: { ...ctxBase, ...unitCtx(room?.unitId) } });
    } else if (kind.startsWith('window.')) {
      // Fenster: nur Protokoll (Raumtyp und Maße, ohne Lage)
      if (!b) continue;
      const f = idx.windows.get(id);
      const rtp = typeOf(f?.roomId, after);
      const room = f?.roomId ? idx.rooms.get(f.roomId) : undefined;
      const v = b as { width?: number; frenchDoor?: boolean; sill?: number };
      const what: Record<string, string> = {
        'window.move': 'verschoben',
        'window.resize': `auf ${de((v.width ?? 0) * 100, 0)} cm geändert`,
        'window.add': `eingesetzt (${de((v.width ?? 0) * 100, 0)} cm${v.frenchDoor ? ', Fenstertür' : ''})`,
        'window.remove': 'entfernt',
        'window.set': v.frenchDoor === true ? 'zur Fenstertür' : v.frenchDoor === false ? 'zum Fenster mit Brüstung' : `Brüstung ${de(v.sill ?? 0)} m`,
      };
      out.push({
        op: kind, signal: kind as FeedbackSignal['signal'], elementId: id, roomType: rtp, otherType: null, value: null, valueM: typeof v.width === 'number' ? r2(v.width) : null, dir: 0,
        label_de: `Fenster ${what[kind] ?? 'geändert'}${rtp ? ` in ${rtp}` : ''}`,
        detail: { ...(typeof v.width === 'number' ? { widthM: r2(v.width) } : {}), ...(typeof v.frenchDoor === 'boolean' ? { frenchDoor: v.frenchDoor } : {}), ...(typeof v.sill === 'number' ? { sillM: r2(v.sill) } : {}) },
        context: { ...ctxBase, ...unitCtx(room?.unitId) },
      });
    } else if (kind === 'door.set' || kind === 'door.rehost') {
      if (!b) continue;
      const d = idx.doors.get(id);
      const v = b as { width?: number; swing?: string; wallId?: string };
      const w = kind === 'door.rehost' && v.wallId ? idx.walls.get(v.wallId) : undefined;
      const ids = w ? [w.roomLeft, w.roomRight] : (d?.rooms ?? []);
      const types = ids.map((r) => typeOf(r, after) ?? '?');
      const room = ids.map((r) => (r ? idx.rooms.get(r) : undefined)).find((r) => r?.unitId);
      const what = kind === 'door.rehost' ? 'auf andere Wand gesetzt' : [v.width !== undefined ? `${de(v.width * 100, Number.isInteger(Math.round(v.width * 1000) / 10) ? 0 : 1)} cm` : '', v.swing === 'sliding' ? 'Schiebetür' : v.swing ? 'Drehtür' : ''].filter(Boolean).join(', ');
      out.push({
        op: kind, signal: kind, elementId: id, roomType: types[0] ?? null, otherType: types[1] ?? null, value: null, valueM: typeof v.width === 'number' ? r2(v.width) : null, dir: 0,
        label_de: `Tür ${what}${types.length ? ` (${types.join('/')})` : ''}`,
        detail: { doorKind: d?.kind ?? null, ...(typeof v.width === 'number' ? { widthM: v.width } : {}), ...(v.swing ? { swing: v.swing } : {}) },
        context: { ...ctxBase, ...unitCtx(room?.unitId) },
      });
    } else if (kind === 'door.flip' || kind === 'door.move') {
      const d = idx.doors.get(id);
      const types = (d?.rooms ?? []).map((r) => typeOf(r, after) ?? '?');
      const room = (d?.rooms ?? []).map((r) => idx.rooms.get(r)).find((r) => r?.unitId);
      const flip = kind === 'door.flip';
      const nf = b as { hinge?: string | null; swingInto?: string | null } | undefined;
      const what = !flip ? 'verschoben' : nf?.swingInto !== undefined && nf?.swingInto !== null && nf.swingInto !== d?.swingInto ? 'Aufschlag gewechselt' : 'Anschlag gewechselt';
      out.push({
        op: kind, signal: kind, elementId: id, roomType: types[0] ?? null, otherType: types[1] ?? null, value: null, valueM: null, dir: 0,
        label_de: `Tür ${what}${types.length ? ` (${types.join('/')})` : ''}`,
        detail: { doorKind: d?.kind ?? null, ...(flip ? { hinge: nf?.hinge ?? null, swingIntoType: nf?.swingInto ? typeOf(nf.swingInto, after) : null } : {}) },
        context: { ...ctxBase, ...unitCtx(room?.unitId) },
      });
    }
  }
  return out;
}

/* ---------------- Raumvergleich (Dok. 57 E4) ---------------- */

/** Operationen, die Wände ändern (Schlüssel aus netEffect) – ihnen werden Raumänderungen zugeordnet */
const WALL_KINDS = new Set(['wall', 'wall.remove', 'wall.add', 'wall.draw', 'node.move', 'wall.split', 'wall.trim']);

/**
 * Signale aus dem Vergleich der Server-Ergebnisse vor und nach der Änderung. `changed`: geänderte Schlüssel der Netto-Wirkung (für die
 * Zuordnung zu einer Operation: Kennung und Art im Signal wie bisher). Gerichtete Signale wie bisher: room.area mit relativer
 * Flächenänderung ab AREA_SIGNAL_MIN, room.merge für den kleineren der zusammengelegten Räume.
 */
function compared(
  idx: BaseIndex,
  plans: { prev: PlanState; next: PlanState },
  changed: string[],
  after: Map<string, unknown>,
  ctxBase: Record<string, unknown>,
  unitCtx: (unitId: string | null | undefined) => Record<string, unknown>,
): { signals: FeedbackSignal[]; used: Set<string>; diff: PlanRoomDiff; furnitureRoom: (id: string, from: 'prev' | 'next') => RoomRef | null } {
  const diff = diffPlanRooms(plans.prev, plans.next);
  const used = new Set<string>();
  const signals: FeedbackSignal[] = [];
  const wallKeys = changed.filter((k) => WALL_KINDS.has(k.slice(0, k.indexOf(':'))));
  const split = (k: string): [string, string] => [k.slice(0, k.indexOf(':')), k.slice(k.indexOf(':') + 1)];
  const opName = (kind: string) => (kind === 'wall' ? 'wall.move' : kind);
  const roomsOf = (s: PlanState) => new Map((s.parts ?? []).flatMap((p, part) => p.rooms.map((r) => [r.id, { id: r.id, type: r.type, unitId: r.unitId, areaM2: r.areaM2, part }] as const)));
  const P = roomsOf(plans.prev), N = roomsOf(plans.next);
  /** Wand-Operation, die einen Raum berührt: Wand der Ausgangsfassung mit diesem Raum auf einer Seite, sonst die erste Wand-Operation */
  const wallFor = (roomId: string): { key: string; kind: string; id: string } | null => {
    const hit = wallKeys.find((k) => { const w = idx.walls.get(split(k)[1]); return !!w && (w.roomLeft === roomId || w.roomRight === roomId); }) ?? wallKeys[0];
    return hit ? { key: hit, kind: split(hit)[0], id: split(hit)[1] } : null;
  };
  const ctxRoom = (r: RoomRef) => ({ ...ctxBase, ...unitCtx(r.unitId), roomAreaM2: r2(round(r.areaM2, 0.05)) });
  // Flächen
  for (const z of diff.resized) {
    if (!UNIT_ROOM(z.before.type)) continue;
    const dA = z.dA, rel = z.rel;
    const dir: -1 | 0 | 1 = Math.abs(rel) >= AREA_SIGNAL_MIN ? (rel > 0 ? 1 : -1) : 0;
    const wk = wallFor(z.before.id);
    if (wk) used.add(wk.key);
    const w0 = wk ? idx.walls.get(wk.id) : undefined;
    // die Wand gehört nur dann zum Raum, wenn er auf einer ihrer Seiten liegt (sonst ohne Nachbarn und Tiefe)
    const w = w0 && (w0.roomLeft === z.before.id || w0.roomRight === z.before.id) ? w0 : undefined;
    const other = w ? (w.roomLeft === z.before.id ? w.roomRight : w.roomLeft) : undefined;
    const otherType = other ? (N.get(other)?.type ?? P.get(other)?.type ?? null) : null;
    const len = w ? wallLength(w) : 0;
    const depth = wk?.kind === 'wall' && len > 0 ? dA / len : null;
    const t = z.before.type;
    const label = depth !== null
      ? `Wand zwischen ${w!.roomLeft === z.before.id ? t : otherType ?? 'außen'} und ${w!.roomLeft === z.before.id ? otherType ?? 'außen' : t}: ${t} ${signed(depth)} m ${depth > 0 ? 'tiefer' : 'flacher'} (${signed(dA)} m², ${pct(rel)})`
      : `Raum ${t} ${dA > 0 ? 'größer' : 'kleiner'}: ${signed(dA)} m² (${pct(rel)})`;
    signals.push({
      op: wk ? opName(wk.kind) : 'compare', signal: 'room.area', elementId: wk?.id ?? z.before.id, roomType: t, otherType, value: Math.round(rel * 1e4) / 1e4, valueM: depth === null ? null : r2(depth), dir,
      label_de: label,
      detail: { compared: true, roomId: z.before.id, ...(w ? { wallKind: w.kind ?? null, lengthM: r2(len) } : {}), areaBeforeM2: r2(z.before.areaM2), areaAfterM2: r2(z.after.areaM2) },
      context: ctxRoom(z.before),
    });
  }
  // geteilt
  for (const sp of diff.split) {
    if (!UNIT_ROOM(sp.parent.type)) continue;
    const key = changed.find((k) => k === `wall.add:${sp.created[0]!.id.replace(/\.r$/, '')}` || k === `wall.draw:${sp.created[0]!.id.replace(/\.r$/, '')}`)
      ?? changed.find((k) => split(k)[0] === 'wall.add' && (after.get(k) as { roomId?: string } | undefined)?.roomId === sp.parent.id)
      ?? wallKeys.find((k) => split(k)[0] === 'wall.draw') ?? wallKeys[0];
    if (key) used.add(key);
    const areas = [sp.parentAfter?.areaM2 ?? 0, ...sp.created.map((r) => r.areaM2)];
    const total = areas.reduce((x, y) => x + y, 0);
    const shares = total > 0 ? areas.map((a) => Math.round((a / total) * 1000) / 1000).sort((x, y) => x - y) : [];
    const spec = key ? (after.get(key) as { a?: [number, number]; b?: [number, number]; door?: boolean | null; type?: string | null } | undefined) : undefined;
    const len = spec?.a && spec.b ? Math.hypot(spec.b[0] - spec.a[0], spec.b[1] - spec.a[1]) : null;
    const newTypes = sp.created.map((r) => r.type);
    signals.push({
      op: key ? opName(split(key)[0]) : 'compare', signal: 'room.split', elementId: key ? split(key)[1] : sp.parent.id, roomType: sp.parent.type, otherType: newTypes[0] ?? null,
      value: shares.length ? shares[0]! : null, valueM: len === null ? null : r2(len), dir: 0,
      label_de: `Raum ${sp.parent.type} geteilt (${shares.map((x) => `${Math.round(x * 100)} %`).join(' / ')}), neu: ${newTypes.join(', ')}`,
      detail: { compared: true, shares, created: newTypes, areaBeforeM2: r2(sp.parent.areaM2), ...(spec?.door !== undefined ? { door: spec.door } : {}) },
      context: ctxRoom(sp.parent),
    });
  }
  // verbunden: der kleinere der beiden Räume geht im größeren auf
  for (const m of diff.merged) {
    if (!UNIT_ROOM(m.gone.type)) continue;
    const intoBefore = m.into ? P.get(m.into.id) ?? null : null;
    const pair = intoBefore && UNIT_ROOM(intoBefore.type) ? [m.gone, intoBefore].sort((x, y) => x.areaM2 - y.areaM2) : [m.gone];
    const small = pair[0]!, big = pair[1] ?? null;
    const wk = wallFor(m.gone.id) ?? (m.into ? wallFor(m.into.id) : null);
    if (wk) used.add(wk.key);
    signals.push({
      op: wk ? opName(wk.kind) : 'compare', signal: 'room.merge', elementId: wk?.id ?? m.gone.id, roomType: small.type, otherType: big?.type ?? null, value: -1, valueM: null, dir: -1,
      label_de: `Räume ${small.type} und ${big?.type ?? '?'} zusammengelegt`,
      detail: { compared: true, smallAreaM2: r2(small.areaM2), ...(big ? { bigAreaM2: r2(big.areaM2) } : {}) },
      context: ctxRoom(small),
    });
  }
  // Raumart
  for (const t of diff.retyped) {
    const key = changed.find((k) => k === `room:${t.before.id}`);
    signals.push({
      op: key ? 'room.rename' : 'compare', signal: 'room.retype', elementId: t.before.id, roomType: t.before.type, otherType: t.after.type, value: null, valueM: null, dir: 0,
      label_de: `Raumtyp ${t.before.type} → ${t.after.type}`, detail: { from: t.before.type, to: t.after.type, compared: true }, context: ctxRoom(t.before),
    });
  }
  // Wohnungstyp (Zimmerzahl): nur Protokoll
  for (const u of diff.unitRetyped) {
    signals.push({
      op: 'compare', signal: 'unit.retype', elementId: `u${u.index}`, roomType: u.from, otherType: u.to, value: null, valueM: null, dir: 0,
      label_de: `Wohnungstyp ${u.from} → ${u.to}`, detail: { from: u.from, to: u.to, compared: true }, context: { ...ctxBase, ...unitCtx(`u${u.index}`) },
    });
  }
  const furnitureRoom = (id: string, from: 'prev' | 'next'): RoomRef | null => {
    const s = from === 'prev' ? plans.prev : plans.next;
    const f = (s.parts ?? []).flatMap((p) => p.furniture).find((x) => x.id === id);
    return f ? ((from === 'prev' ? P : N).get(f.roomId) ?? null) : null;
  };
  return { signals, used, diff, furnitureRoom };
}

/* ---------------- Protokoll (L-a) ---------------- */

/** Zusätzliche Kontextmerkmale, die die App mitsenden darf (alle ohne Ortsbezug); Unbekanntes wird verworfen */
const clientContextSchema = z
  .object({
    state: z.string().max(8).optional(),
    funding: z.string().max(16).optional(),
    buildingType: z.string().max(40).optional(),
    pattern: z.string().max(80).optional(),
    facades: z
      .array(
        z
          .object({
            side: z.enum(['street', 'courtyard', 'left', 'right', 'start', 'end']).optional(),
            orientation: z.enum(['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW']).optional(),
            noiseDay: z.number().min(0).max(120).optional(),
            noiseNight: z.number().min(0).max(120).optional(),
            sunHours: z.number().min(0).max(24).optional(),
          })
          .strict(),
      )
      .max(8)
      .optional(),
  })
  .strict();

export function parseLearningContext(v: unknown): Record<string, unknown> {
  if (v === undefined || v === null) return {};
  const r = clientContextSchema.safeParse(v);
  return r.success ? (r.data as Record<string, unknown>) : {};
}

export interface PlanEditKeyLike {
  projectId: string;
  scenarioId: string;
  buildingId: string;
  blockIndex: number;
}

/**
 * Protokolliert die Signale einer gespeicherten Bearbeitung (nach dem Speichern, nie blockierend: Fehler werden nur geloggt).
 * Liefert die Zahl der Signale. Ohne Einwilligung (learning = 'off') nichts.
 */
export function recordPlanFeedback(ctx: Ctx, user: UserRow, key: PlanEditKeyLike, prevOpsJson: string, nextOpsJson: string, clientContext?: unknown, plans?: { prev: PlanState; next: PlanState }, patterns?: PatternStates): number {
  try {
    const mode = learningModeOf(user);
    if (mode === 'off') return 0;
    const row = ctx.db
      .prepare('SELECT base, generator_version FROM floorplan_edits WHERE project_id = ? AND scenario_id = ? AND building_id = ? AND block_index = ?')
      .get(key.projectId, key.scenarioId, key.buildingId, key.blockIndex) as { base: string; generator_version: string | null } | undefined;
    if (!row) return 0;
    const signals = deriveSignals(fromJson(row.base, {}), fromJson<PlanOp[]>(prevOpsJson, []), fromJson<PlanOp[]>(nextOpsJson, []), parseLearningContext(clientContext), plans);
    // Dok. 131 Stufe 5: Urteil je Wohnung aus einem Bibliotheksmuster (behalten / leicht / stark bearbeitet)
    if (patterns) {
      for (const x of patternSignals(patterns.base.variant.units, patterns.base, patterns.prev, patterns.next)) {
        signals.push({ op: 'pattern', signal: x.signal, elementId: `u${x.unitIndex}`, roomType: x.unitType, otherType: x.pattern, value: x.value, valueM: null, dir: x.value, label_de: x.label_de, detail: { share: x.share, ...(x.changes.length ? { changes: x.changes } : {}) }, context: {} });
      }
    }
    if (!signals.length) return 0;
    const office = officeOf(user);
    const now = nowIso();
    const ins = ctx.db.prepare(
      `INSERT INTO plan_feedback (created_at, office_key, project_id, scenario_id, building_id, block_index, user_id, global, office_hash, project_hash,
         op, signal, element_id, room_type, other_type, value, value_m, dir, label_de, detail, context, generator_version)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const officeHash = anon(ctx, 'office', office.key);
    const projectHash = anon(ctx, 'project', key.projectId);
    ctx.db.transaction(() => {
      for (const s of signals) {
        ins.run(now, office.key, key.projectId, key.scenarioId, key.buildingId, key.blockIndex, user.id, mode === 'on' ? 1 : 0, officeHash, projectHash,
          s.op, s.signal, s.elementId, s.roomType, s.otherType, s.value, s.valueM, s.dir, s.label_de, toJson(s.detail), toJson(s.context), row.generator_version);
      }
    })();
    scheduleLearning(ctx);
    return signals.length;
  } catch (err) {
    console.error('[learning] Protokoll fehlgeschlagen:', err instanceof Error ? err.message : err);
    return 0;
  }
}

/* ---------------- Präferenzen (L-b) ---------------- */

/** Schwellen und Grenzen (Dok. 52 §3/§4.4: Mindestzahl verschiedener Büros/Projekte, begrenzte Änderung) */
export const LEARNING_RULES = {
  /** Wirkung je Stufe (±10 %) und höchstens drei Stufen */
  step: 0.1,
  maxSteps: 3,
  /** Anteil der Projekte mit gleicher Richtung */
  agreement: 0.75,
  office: { minProjects: 2, minSignals: 3 },
  global: { minOffices: 3, minProjects: 5, minSignals: 5 },
} as const;

export interface LearnedPrefs {
  roomScale?: Record<string, number>;
  weightScale?: Record<string, number>;
  /** Dok. 131 Stufe 5: Gewicht je Bibliotheksmuster (> 1 bevorzugt, < 1 zurückgestellt); wirkt auf `prior` (lib/unitPatterns.ts) */
  patternScale?: Record<string, number>;
}

export interface SignalRow {
  id: number;
  office_key: string;
  project_id: string | null;
  office_hash: string;
  project_hash: string;
  signal: string;
  room_type: string | null;
  other_type: string | null;
  value: number | null;
  dir: number;
}

const PATTERN_SIGNALS: ReadonlySet<string> = new Set(['pattern.kept', 'pattern.edited', 'pattern.minor']);
/** Muster, die global gelernt werden: nur allgemeine (PLOTRA-); Büromuster gelten nur im Büro */
const GLOBAL_PATTERN = /^pattern:PLOTRA-/;

/** Signal → Beiträge zu Präferenzen (Schlüssel, Wert mit Vorzeichen: Flächenanteil bzw. ±1) */
function contributions(s: SignalRow): [string, number][] {
  const out: [string, number][] = [];
  if (s.signal === 'room.area' && s.dir !== 0 && s.room_type && typeof s.value === 'number') {
    out.push([`room:${s.room_type}`, s.value]);
    if (s.room_type === 'DIELE' || s.room_type === 'FLUR') out.push(['weight:s_circ', -Math.sign(s.value)]);
  }
  // zusammengelegt: der aufgegangene Raumtyp war zu groß bzw. überflüssig – wie eine deutliche Verkleinerung
  if (s.signal === 'room.merge' && s.room_type) out.push([`room:${s.room_type}`, -0.25]);
  if (s.signal === 'room.retype' && s.room_type !== s.other_type) {
    if (s.room_type === 'ABSTELL') out.push(['weight:s_storage', -1]);
    if (s.other_type === 'ABSTELL') out.push(['weight:s_storage', 1]);
  }
  // Dok. 131 Stufe 5: Stimme des Projekts für das Muster (+1 behalten, −1 stark bearbeitet, 0 leicht bearbeitet)
  if (PATTERN_SIGNALS.has(s.signal) && s.other_type && typeof s.value === 'number') out.push([`pattern:${s.other_type}`, s.value]);
  return out;
}

export interface Evidence {
  projects: number;
  offices: number;
  signals: number;
  agreement: number;
  dir: -1 | 0 | 1;
  median: number;
  target: number;
  /** genug einige Belege für eine Richtung; sonst keine Aussage (die wirksame Präferenz bleibt, sie fällt nicht auf den Standard zurück) */
  decided?: boolean;
}

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const n = s.length;
  return n ? (n % 2 ? s[(n - 1) / 2]! : (s[n / 2 - 1]! + s[n / 2]!) / 2) : 0;
};
const r3 = (v: number) => Math.round(v * 1000) / 1000;

/**
 * Verdichtet Signale einer Ebene zu Zielfaktoren je Präferenz (rein). Jedes Projekt zählt einmal (Mittel seiner Beiträge). Ohne
 * genug Belege oder Einigkeit ist das Ziel 1 (Standard).
 */
export function aggregate(rows: SignalRow[], scope: 'global' | 'office'): Map<string, Evidence> {
  const by = new Map<string, Map<string, { office: string; values: number[] }>>();
  for (const s of rows) {
    const project = scope === 'global' ? s.project_hash : (s.project_id ?? s.project_hash);
    const office = scope === 'global' ? s.office_hash : s.office_key;
    for (const [k, v] of contributions(s)) {
      if (scope === 'global' && k.startsWith('pattern:') && !GLOBAL_PATTERN.test(k)) continue;
      const m = by.get(k) ?? new Map();
      const p = m.get(project) ?? { office, values: [] };
      // Muster: es zählt der letzte Stand des Projekts (behalten → später stark bearbeitet = bearbeitet), nicht das Mittel
      if (k.startsWith('pattern:')) p.values.length = 0;
      p.values.push(v);
      m.set(project, p);
      by.set(k, m);
    }
  }
  const rules = LEARNING_RULES;
  const out = new Map<string, Evidence>();
  for (const [k, projects] of by) {
    const votes = [...projects.values()].map((p) => ({ office: p.office, v: p.values.reduce((a, b) => a + b, 0) / p.values.length, n: p.values.length }));
    const n = votes.length;
    const signals = votes.reduce((a, b) => a + b.n, 0);
    const pos = votes.filter((x) => x.v > 0);
    const neg = votes.filter((x) => x.v < 0);
    const major = pos.length >= neg.length ? pos : neg;
    const dir: -1 | 0 | 1 = major.length === 0 ? 0 : major === pos ? 1 : -1;
    const agreement = n ? major.length / n : 0;
    const offices = new Set(major.map((x) => x.office)).size;
    const minProjects = scope === 'global' ? rules.global.minProjects : rules.office.minProjects;
    const enough = scope === 'global'
      ? offices >= rules.global.minOffices && major.length >= rules.global.minProjects && signals >= rules.global.minSignals
      : major.length >= rules.office.minProjects && signals >= rules.office.minSignals;
    const med = median(major.map((x) => Math.abs(x.v)));
    let target = 1;
    const decided = enough && dir !== 0 && agreement >= rules.agreement;
    if (decided) {
      const steps = Math.min(rules.maxSteps, Math.floor(major.length / minProjects));
      const mag = k.startsWith('room:') ? Math.min(steps * rules.step, med) : steps * rules.step;
      target = r3(1 + dir * Math.floor(mag * 100) / 100);
    }
    out.set(k, { projects: n, offices, signals, agreement: r3(agreement), dir, median: r3(med), target, decided });
  }
  return out;
}

/** Faktor aus der Präferenz (1 = Standard) */
const factorOf = (p: LearnedPrefs, k: string): number => {
  const [kind, name] = k.split(':') as ['room' | 'weight' | 'pattern', string];
  const v = kind === 'room' ? p.roomScale?.[name] : kind === 'pattern' ? p.patternScale?.[name] : p.weightScale?.[name];
  return typeof v === 'number' && Number.isFinite(v) ? v : 1;
};

function prefsFrom(factors: Map<string, number>): LearnedPrefs {
  const p: LearnedPrefs = {};
  for (const k of [...factors.keys()].sort()) {
    const f = factors.get(k)!;
    if (Math.abs(f - 1) < 1e-9) continue;
    const [kind, name] = k.split(':') as ['room' | 'weight' | 'pattern', string];
    if (kind === 'room') (p.roomScale ??= {})[name] = f;
    else if (kind === 'pattern') (p.patternScale ??= {})[name] = f;
    else (p.weightScale ??= {})[name] = f;
  }
  return p;
}

const prefKeys = (p: LearnedPrefs) => [
  ...Object.keys(p.roomScale ?? {}).map((k) => `room:${k}`),
  ...Object.keys(p.weightScale ?? {}).map((k) => `weight:${k}`),
  ...Object.keys(p.patternScale ?? {}).map((k) => `pattern:${k}`),
];

export const ROOM_DE: Record<string, string> = {
  BAD: 'Bad', WC: 'WC', WOHNEN: 'Wohnen', WOHNKUECHE: 'Wohnküche', ESSEN: 'Essen', KUECHE: 'Küche', SCHLAFEN: 'Schlafen', ZIMMER: 'Zimmer',
  DIELE: 'Diele', FLUR: 'Flur', ABSTELL: 'Abstellraum', HWR: 'HWR',
};
const WEIGHT_DE: Record<string, string> = { s_circ: 'Gewicht kompakte Erschließung', s_storage: 'Gewicht Stauraum' };

export function prefLabelDe(k: string): string {
  const [kind, name] = k.split(':') as [string, string];
  return kind === 'room' ? ROOM_DE[name] ?? name : kind === 'pattern' ? `Muster ${name}` : WEIGHT_DE[name] ?? name;
}

/** „Bad +10 %, Diele −10 %“ (leer: „Standard“) */
export function summaryDe(p: LearnedPrefs): string {
  const items = prefKeys(p).map((k) => `${prefLabelDe(k)} ${pct(r3(factorOf(p, k) - 1))}`);
  return items.length ? items.join(', ') : 'Standard (keine gelernten Abweichungen)';
}

export interface PrefVersionRow {
  id: number;
  scope: 'global' | 'office';
  scope_key: string;
  version: number;
  prefs: string;
  evidence: string;
  summary_de: string;
  reason: 'auto' | 'rollback';
  based_on: number | null;
  since_signal: number;
  last_signal: number;
  created_at: string;
  created_by: string | null;
  /** Benchmark-Gate globaler Anpassungen: none (ohne Gate) | pending | passed | failed; wirksam sind none und passed */
  gate?: 'none' | 'pending' | 'passed' | 'failed';
  gate_detail?: string;
}

/** jüngste Version einer Ebene; `active`: nur wirksame (Gate bestanden bzw. ohne Gate) */
export function latestVersion(ctx: Ctx, scope: 'global' | 'office', key: string, active = false): PrefVersionRow | undefined {
  return ctx.db
    .prepare(`SELECT * FROM learned_preferences WHERE scope = ? AND scope_key = ?${active ? " AND gate IN ('none','passed')" : ''} ORDER BY version DESC LIMIT 1`)
    .get(scope, key) as PrefVersionRow | undefined;
}

function insertVersion(ctx: Ctx, v: Omit<PrefVersionRow, 'id' | 'version' | 'created_at'>): PrefVersionRow {
  const prev = latestVersion(ctx, v.scope, v.scope_key);
  const version = (prev?.version ?? 0) + 1;
  ctx.db
    .prepare(
      `INSERT INTO learned_preferences (scope, scope_key, version, prefs, evidence, summary_de, reason, based_on, since_signal, last_signal, created_at, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(v.scope, v.scope_key, version, v.prefs, v.evidence, v.summary_de, v.reason, v.based_on, v.since_signal, v.last_signal, nowIso(), v.created_by);
  return latestVersion(ctx, v.scope, v.scope_key)!;
}

/** Neue Präferenzen aus den Belegen: je Präferenz höchstens eine Stufe Bewegung gegenüber der aktiven Version, Grenzen 0,7…1,3 */
function nextPrefs(prev: LearnedPrefs, ev: Map<string, Evidence>): LearnedPrefs {
  const step = LEARNING_RULES.step;
  const lim = LEARNING_RULES.maxSteps * step;
  const factors = new Map<string, number>();
  for (const k of new Set([...prefKeys(prev), ...ev.keys()])) {
    const cur = factorOf(prev, k);
    // ohne entschiedene Belege bleibt der aktuelle Wert (Review 17.11.: nach Rücknahme bzw. verworfenem Gate fiel die wirksame
    // Präferenz beim nächsten beliebigen Signal eine Stufe Richtung Standard)
    const e = ev.get(k);
    const target = e?.decided ? e.target : cur;
    const moved = cur + Math.max(-step, Math.min(step, target - cur));
    factors.set(k, r3(Math.max(1 - lim, Math.min(1 + lim, moved))));
  }
  return prefsFrom(factors);
}

const samePrefs = (a: LearnedPrefs, b: LearnedPrefs) => JSON.stringify(a) === JSON.stringify(b);

/** Wertet eine Ebene aus; legt bei geänderten Präferenzen eine neue Version an (sonst nichts). */
function runScope(ctx: Ctx, scope: 'global' | 'office', key: string): { version: PrefVersionRow; previous: LearnedPrefs; next: LearnedPrefs } | null {
  const prev = latestVersion(ctx, scope, key);
  // läuft gerade ein Gate, wartet die Ebene; Ausgangspunkt der nächsten Stufe ist die wirksame Version
  if (prev?.gate === 'pending') return null;
  const active = latestVersion(ctx, scope, key, true);
  const since = prev?.since_signal ?? 0;
  const rows = (scope === 'global'
    ? ctx.db.prepare('SELECT id, office_key, project_id, office_hash, project_hash, signal, room_type, other_type, value, dir FROM plan_feedback WHERE global = 1 AND id > ? ORDER BY id').all(since)
    : ctx.db.prepare('SELECT id, office_key, project_id, office_hash, project_hash, signal, room_type, other_type, value, dir FROM plan_feedback WHERE office_key = ? AND id > ? ORDER BY id').all(key, since)) as SignalRow[];
  const last = rows.length ? rows[rows.length - 1]!.id : since;
  if (prev && last <= prev.last_signal) return null;
  const ev = aggregate(rows, scope);
  const previous = fromJson<LearnedPrefs>(active?.prefs, {});
  const next = nextPrefs(previous, ev);
  if (samePrefs(previous, next)) return null;
  const evidence = Object.fromEntries([...ev].filter(([k]) => factorOf(next, k) !== 1 || factorOf(previous, k) !== 1));
  const version = insertVersion(ctx, { scope, scope_key: key, prefs: toJson(next), evidence: toJson(evidence), summary_de: summaryDe(next), reason: 'auto', based_on: null, since_signal: since, last_signal: last, created_by: null });
  return { version, previous, next };
}

function notifyAdmins(ctx: Ctx, kind: 'global-adjust' | 'rollback' | 'gate-failed', v: PrefVersionRow, text: string[], detail: Record<string, unknown>) {
  ctx.db
    .prepare('INSERT INTO learning_notices (created_at, kind, scope, scope_key, version, summary_de, detail) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(nowIso(), kind, v.scope, v.scope_key, v.version, text[0]!, toJson(detail));
  for (const to of ctx.cfg.adminEmails) {
    sendMail(ctx, {
      to,
      subject: kind === 'global-adjust' ? `Plotra: Standard des Grundrissgenerators still nachjustiert (Version ${v.version})` : kind === 'gate-failed' ? `Plotra: Anpassung des Standards verworfen – Probelauf zeigte Verschlechterung (Version ${v.version})` : `Plotra: gelernte Präferenzen zurückgenommen (Version ${v.version})`,
      paragraphs: text,
      action: { label: 'Meldungen ansehen', url: `${ctx.cfg.publicBaseUrl}/settings/learning-admin` },
      internal: true,
    });
  }
}

/**
 * Auswertung aller Ebenen mit neuen Signalen: Büros (still, ohne Meldung) und global (still, mit Meldung an die Admins).
 * Synchron und klein (SQL über die Signale seit der letzten Version); läuft entprellt im Hintergrund (scheduleLearning).
 */
export function runLearning(ctx: Ctx): { global: PrefVersionRow | null; offices: PrefVersionRow[] } {
  const offices: PrefVersionRow[] = [];
  const keys = ctx.db.prepare('SELECT DISTINCT office_key AS k FROM plan_feedback').all() as { k: string }[];
  for (const { k } of keys) {
    const r = runScope(ctx, 'office', k);
    if (r) offices.push(r.version);
  }
  const g = runScope(ctx, 'global', '');
  if (g && ctx.cfg.learningGate && ctx.floorplans) {
    // erst nach bestandenem Benchmark-Gate wirksam (Nutzerentscheid 16.11.2026: Absicherung durch Benchmark ohne Verschlechterung)
    ctx.db.prepare("UPDATE learned_preferences SET gate = 'pending' WHERE id = ?").run(g.version.id);
    void gateGlobal(ctx, { ...g, version: { ...g.version, gate: 'pending' } });
  } else if (g) {
    notifyGlobal(ctx, g, null);
  }
  return { global: g?.version ?? null, offices };
}

function notifyGlobal(ctx: Ctx, g: { version: PrefVersionRow; previous: LearnedPrefs; next: LearnedPrefs }, gate: GateResult | null): void {
  {
    const ev = fromJson<Record<string, Evidence>>(g.version.evidence, {});
    const lines = Object.entries(ev).map(([k, e]) => `${prefLabelDe(k)}: ${pct(r3(factorOf(g.next, k) - 1))} (vorher ${pct(r3(factorOf(g.previous, k) - 1))}; ${e.offices} Büros, ${e.projects} Projekte, ${e.signals} Signale, ${Math.round(e.agreement * 100)} % gleiche Richtung, mittlere Änderung ${pct(e.median * (e.dir || 1))})`);
    notifyAdmins(ctx, 'global-adjust', g.version, [
      `Der globale Standard des Grundrissgenerators wurde still nachjustiert: ${g.version.summary_de} (Version ${g.version.version}).`,
      ...lines,
      ...(gate ? [`Benchmark-Gate bestanden: ${gate.summary_de}`] : []),
      'Bestehende und bearbeitete Pläne bleiben unverändert; die Werte wirken auf neue Berechnungen. Rücknahme in den Einstellungen unter „Lernen (Admin)“.',
    ], { previous: g.previous, next: g.next, evidence: ev, ...(gate ? { gate } : {}) });
  }
}

/* ---------------- Benchmark-Gate ---------------- */

/** Referenzblöcke: kleine, schnell gerechnete Zeilen (2-Zi bzw. Mix 2/3-Zi), Sachsen */
const GATE_BLOCKS: { name: string; block: unknown; settings: Record<string, unknown> }[] = [
  { name: 'Zeile 20 × 12 m, 2-Zi', block: { centerline: [{ x: 0, y: 0 }, { x: 20, y: 0 }], width: 12, numberOfFloors: 4, firstFloorHeight: 3, floorHeight: 3 }, settings: { state: 'SN', effort: 'fast', nVariants: 5, mix: { '2Zi': 1 } } },
  { name: 'Zeile 30 × 13 m, 2/3-Zi', block: { centerline: [{ x: 0, y: 0 }, { x: 30, y: 0 }], width: 13, numberOfFloors: 4, firstFloorHeight: 3, floorHeight: 3 }, settings: { state: 'SN', effort: 'fast', nVariants: 5, mix: { '2Zi': 0.5, '3Zi': 0.5 } } },
];
const GRADE_RANK: Record<string, number> = { A: 3, B: 2, C: 1 };

export interface GateResult { ok: boolean; summary_de: string; blocks: { name: string; before: GateMetrics | null; after: GateMetrics | null; ok: boolean; why?: string }[] }
interface GateMetrics { variants: number; grade: string | null; conform: boolean; findings: number }

const metricsOf = (dto: { variants: { grade?: string; conform?: boolean; findings?: unknown[] }[] } | null): GateMetrics | null => {
  const best = dto?.variants[0];
  return dto ? { variants: dto.variants.length, grade: best?.grade ?? null, conform: best?.conform ?? false, findings: best?.findings?.length ?? 0 } : null;
};

/** keine Verschlechterung: Varianten vorhanden, Note der besten nicht schlechter, konform bleibt konform, nicht mehr als ein Befund mehr */
export function compareGate(before: GateMetrics | null, after: GateMetrics | null): { ok: boolean; why?: string } {
  if (!before) return { ok: true };
  if (!after || (before.variants > 0 && after.variants === 0)) return { ok: false, why: 'keine Variante mehr' };
  if ((GRADE_RANK[after.grade ?? ''] ?? 0) < (GRADE_RANK[before.grade ?? ''] ?? 0)) return { ok: false, why: `Note ${before.grade} → ${after.grade}` };
  if (before.conform && !after.conform) return { ok: false, why: 'nicht mehr regelkonform' };
  if (after.findings > before.findings + 1) return { ok: false, why: `Befunde ${before.findings} → ${after.findings}` };
  return { ok: true };
}

async function gateGlobal(ctx: Ctx, g: { version: PrefVersionRow; previous: LearnedPrefs; next: LearnedPrefs }): Promise<void> {
  let res: GateResult;
  try {
    const blocks: GateResult['blocks'] = [];
    for (const b of GATE_BLOCKS) {
      const before = metricsOf(await ctx.floorplans!.runInternal(b.block, { ...b.settings, ...(prefKeys(g.previous).length ? { learned: g.previous } : {}) }));
      const after = metricsOf(await ctx.floorplans!.runInternal(b.block, { ...b.settings, learned: g.next }));
      blocks.push({ name: b.name, before, after, ...compareGate(before, after) });
    }
    const ok = blocks.every((b) => b.ok);
    res = { ok, blocks, summary_de: blocks.map((b) => `${b.name}: ${b.ok ? `ohne Verschlechterung (Note ${b.before?.grade ?? '–'} → ${b.after?.grade ?? '–'}, Befunde ${b.before?.findings ?? 0} → ${b.after?.findings ?? 0})` : b.why}`).join('; ') };
  } catch (err) {
    res = { ok: false, blocks: [], summary_de: `Probelauf fehlgeschlagen: ${err instanceof Error ? err.message : String(err)}` };
  }
  const row = ctx.db.prepare('SELECT * FROM learned_preferences WHERE id = ?').get(g.version.id) as PrefVersionRow | undefined;
  if (!row || row.gate !== 'pending') return; // inzwischen zurückgenommen o. Ä.
  if (res.ok) {
    ctx.db.prepare("UPDATE learned_preferences SET gate = 'passed', gate_detail = ? WHERE id = ?").run(toJson(res), row.id);
    notifyGlobal(ctx, { ...g, version: { ...row, gate: 'passed' } }, res);
  } else {
    // Belege verbraucht: dieselben Signale lösen nicht gleich wieder dieselbe Anpassung aus
    ctx.db.prepare("UPDATE learned_preferences SET gate = 'failed', gate_detail = ?, since_signal = last_signal WHERE id = ?").run(toJson(res), row.id);
    notifyAdmins(ctx, 'gate-failed', { ...row, gate: 'failed' }, [
      `Eine stille Anpassung des globalen Standards wurde verworfen, weil der Probelauf eine Verschlechterung zeigte: ${row.summary_de} (Version ${row.version}).`,
      res.summary_de,
      'Der bisherige Standard gilt weiter. Neue Korrekturen werden erneut ausgewertet.',
    ], { previous: g.previous, next: g.next, gate: res });
  }
}

/**
 * Beim Start: Gates, die ein Neustart unterbrochen hat, gelten als verworfen (sonst wartete die globale Ebene für immer, Review 17.11.);
 * die Belege bleiben, die nächste Auswertung schlägt die Anpassung erneut vor.
 */
export function recoverLearningGates(ctx: Ctx): number {
  return ctx.db.prepare(`UPDATE learned_preferences SET gate = 'failed', gate_detail = ? WHERE gate = 'pending'`).run(toJson({ ok: false, summary_de: 'Probelauf durch Neustart unterbrochen', blocks: [] })).changes;
}

const pending = new WeakSet<Ctx>();

/** Entprellte Auswertung nach protokollierten Signalen (nicht blockierend) */
export function scheduleLearning(ctx: Ctx): void {
  if (pending.has(ctx)) return;
  pending.add(ctx);
  later(ctx, ctx.cfg.learningDebounceMs, () => {
    pending.delete(ctx);
    runLearning(ctx);
  });
}

/** Rücknahme: neue Version mit den Werten der Version `toVersion` (0 = Standard); Belege bis jetzt gelten als verworfen. */
export function rollbackPreferences(ctx: Ctx, scope: 'global' | 'office', key: string, toVersion: number, by: string): PrefVersionRow {
  const target = toVersion === 0 ? null : (ctx.db.prepare('SELECT * FROM learned_preferences WHERE scope = ? AND scope_key = ? AND version = ?').get(scope, key, toVersion) as PrefVersionRow | undefined);
  if (toVersion !== 0 && !target) throw new Error('version not found');
  const prev = latestVersion(ctx, scope, key);
  const prefs = fromJson<LearnedPrefs>(target?.prefs, {});
  const maxId = (ctx.db.prepare('SELECT COALESCE(MAX(id), 0) AS m FROM plan_feedback').get() as { m: number }).m;
  // ein laufendes Gate ist überholt: sein Ergebnis darf die Rücknahme nicht überschreiben bzw. eine überholte Meldung schicken (Review 17.11.)
  ctx.db.prepare(`UPDATE learned_preferences SET gate = 'failed', gate_detail = ? WHERE scope = ? AND scope_key = ? AND gate = 'pending'`).run(toJson({ ok: false, summary_de: 'durch Rücknahme überholt', blocks: [] }), scope, key);
  const v = insertVersion(ctx, { scope, scope_key: key, prefs: toJson(prefs), evidence: '{}', summary_de: summaryDe(prefs), reason: 'rollback', based_on: toVersion, since_signal: maxId, last_signal: maxId, created_by: by });
  notifyAdmins(ctx, 'rollback', v, [
    `${scope === 'global' ? 'Globaler Standard' : `Büro ${key}`}: Version ${prev?.version ?? 0} zurückgenommen, es gilt wieder der Stand von Version ${toVersion}${toVersion === 0 ? ' (Standard)' : ''}: ${v.summary_de} (neu Version ${v.version}).`,
    'Die bis jetzt gesammelten Belege gelten als verworfen; neue Anpassungen entstehen erst aus neuen Korrekturen.',
  ], { from: prev?.version ?? 0, to: toVersion, by });
  return v;
}

/* ---------------- Wirksame Präferenzen einer Anfrage ---------------- */

export interface LearnedItem {
  key: string;
  factor: number;
  scope: 'office' | 'global';
}

/** Angabe im Auftrag (Job-View `settings.learned`): womit gelernt gerechnet wurde */
export interface LearnedInfo {
  /** z. B. „B2+G3“ (Büro-Version 2, globale Version 3) */
  version: string;
  scope: 'office' | 'global' | 'office+global';
  globalVersion: number | null;
  officeVersion: number | null;
  items: LearnedItem[];
  summary_de: string;
}

/**
 * Wirksame Präferenzen für den Nutzer: global + Büro, Büro gewinnt je Präferenz. null bei Einstellung 'off' oder ohne Abweichung
 * vom Standard (dann ist die Generator-Eingabe unverändert).
 */
export function effectiveLearned(ctx: Ctx, user: UserRow): { settings: LearnedPrefs; info: LearnedInfo } | null {
  if (learningModeOf(user) === 'off') return null;
  const g = latestVersion(ctx, 'global', '', true);
  const o = latestVersion(ctx, 'office', officeOf(user).key, true);
  const gp = fromJson<LearnedPrefs>(g?.prefs, {});
  const op = fromJson<LearnedPrefs>(o?.prefs, {});
  const items = new Map<string, LearnedItem>();
  for (const k of prefKeys(gp)) items.set(k, { key: k, factor: factorOf(gp, k), scope: 'global' });
  for (const k of prefKeys(op)) items.set(k, { key: k, factor: factorOf(op, k), scope: 'office' });
  const list = [...items.values()].filter((i) => i.factor !== 1).sort((a, b) => a.key.localeCompare(b.key));
  if (!list.length) return null;
  const settings = prefsFrom(new Map(list.map((i) => [i.key, i.factor])));
  const usesO = list.some((i) => i.scope === 'office');
  const usesG = list.some((i) => i.scope === 'global');
  const part = (s: 'office' | 'global') => list.filter((i) => i.scope === s).map((i) => `${prefLabelDe(i.key)} ${pct(r3(i.factor - 1))}`).join(', ');
  return {
    settings,
    info: {
      version: [usesO && o ? `B${o.version}` : null, usesG && g ? `G${g.version}` : null].filter(Boolean).join('+'),
      scope: usesO && usesG ? 'office+global' : usesO ? 'office' : 'global',
      globalVersion: usesG && g ? g.version : null,
      officeVersion: usesO && o ? o.version : null,
      items: list,
      summary_de: [usesO ? `Gelernt (Büro): ${part('office')}` : null, usesG ? `Gelernt (global): ${part('global')}` : null].filter(Boolean).join(' · '),
    },
  };
}

/* ---------------- Bericht „häufigste Korrekturen“ ---------------- */

export function feedbackReport(ctx: Ctx, limit = 30) {
  return ctx.db
    .prepare(
      `SELECT signal, room_type AS roomType, other_type AS otherType, dir, COUNT(*) AS signals, COUNT(DISTINCT project_hash) AS projects,
              COUNT(DISTINCT office_hash) AS offices, ROUND(AVG(value), 3) AS meanValue
         FROM plan_feedback WHERE global = 1 GROUP BY signal, room_type, other_type, dir ORDER BY signals DESC, projects DESC LIMIT ?`,
    )
    .all(limit);
}

/**
 * Einstellung geändert: „nur Büro“ nimmt auch frühere Beiträge aus dem globalen Lernen, „aus“ löscht die eigenen Signale
 * (Review 17.11.: der Opt-out wirkte sonst nur für künftige Korrekturen).
 */
export function applyLearningMode(db: import('better-sqlite3').Database, userId: string, mode: LearningMode): void {
  if (mode === 'on') return;
  db.prepare('UPDATE plan_feedback SET global = 0 WHERE user_id = ?').run(userId);
  if (mode === 'off') db.prepare('DELETE FROM plan_feedback WHERE user_id = ?').run(userId);
}

/* ---------------- Löschen (DSGVO Art. 17) ---------------- */

/**
 * Lernprotokolle eines Nutzers bzw. Projekts vergessen: Signale nur fürs Büro werden gelöscht; Beiträge zum globalen Lernen
 * bleiben, aber ohne Personen- und Projektbezug (Nutzer, Projekt, Variante, Gebäude, Büro-Schlüssel, Freitext entfernt – es
 * bleiben Signal, Raumtypen, Kontext ohne Ortsbezug und die gehashten Zähler). Anzahl gelöschter und anonymisierter Zeilen.
 */
export function forgetFeedback(db: import('better-sqlite3').Database, by: { userId?: string; projectId?: string }): { deleted: number; anonymised: number } {
  const col = by.userId ? 'user_id' : 'project_id';
  const val = by.userId ?? by.projectId;
  if (!val) return { deleted: 0, anonymised: 0 };
  const deleted = db.prepare(`DELETE FROM plan_feedback WHERE ${col} = ? AND global = 0`).run(val).changes;
  const anonymised = db
    .prepare(`UPDATE plan_feedback SET user_id = NULL, project_id = NULL, scenario_id = NULL, building_id = NULL, element_id = NULL, office_key = 'gelöscht', detail = '{}' WHERE ${col} = ?`)
    .run(val).changes;
  return { deleted, anonymised };
}
