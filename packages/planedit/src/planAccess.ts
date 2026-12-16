// Barrierefreiheit nach der Bearbeitung (Dok. 121 §15.Ω, 16.12.2026): der Generator legt je Geschoss ≥ 10 % barrierefreie
// Hotel- bzw. Wohnheimzimmer an (MBeVO § 12, DIN 18040-2) und je Bürokern ein barrierefreies WC (DIN 18040-1, 5.3.3: licht
// 2,20 × 2,15 m mit 1,50 × 1,50 m Bewegungsfläche). Von Hand verkleinerte Bäder oder umgewidmete Zimmer fielen bisher nicht auf –
// diese Prüfung meldet sie je Abschnitt.
//   – Hotel/Wohnheim: Zimmer = Einheit mit GASTZIMMER bzw. nur ZIMMER + BAD; barrierefrei, wenn das Bad ≥ 2,20 m licht breit ist.
//     Ab 8 Zimmern im Abschnitt (Abschnitte haben meist 8–12 Zimmer): kein barrierefreies Zimmer = Fehler, unter 10 % = Hinweis (die Quote gilt je Geschoss, ein
//     Nachbarabschnitt kann sie ausgleichen).
//   – Büro: Abschnitt mit WC-Räumen, aber keines ≥ 2,15 m licht breit und ≥ 4,5 m² = Fehler. Abschnitte ohne WC (Kern im
//     Nachbarabschnitt) bleiben ohne Befund.
import { fpModelToBuilding, type PtM } from './floorPlanDto.js';
import type { PlanEditResult, PlanIssue } from './planEdit.js';
import type { PlanOp } from './planEditTypes.js';

export type AccessIssueCode = 'BF-ZIMMER' | 'BF-WC' | 'ASR-FLAECHE';

/** Anteil barrierefreier Zimmer je Geschoss (MBeVO § 12) */
export const BF_ROOM_SHARE = 0.1;
/** ab dieser Zimmerzahl im Abschnitt wird die Quote geprüft */
export const BF_ROOM_MIN_COUNT = 8;
/** lichte Mindestbreite eines barrierefreien Bads im Zimmer (Bewegungsfläche 1,50 m + WC/Waschtisch, DIN 18040-2) */
export const BF_BATH_WIDTH = 2.2;
/** barrierefreies WC (DIN 18040-1): lichte Breite und Fläche */
export const BF_WC_WIDTH = 2.15;
export const BF_WC_AREA = 4.5;

const ASR_FIRST_M2 = 8, ASR_NEXT_M2 = 6;
const OFFICE_TYPES: ReadonlySet<string> = new Set(['BUERO', 'KOMBIZONE', 'BESPRECHUNG', 'TEEKUECHE', 'COPY']);

function inRing(p: PtM, ring: readonly PtM[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i]!, b = ring[j]!;
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/** kleinste Breite eines Vielecks (Ausdehnung quer zu jeder Kante, Minimum) – für Rechtecke die kürzere Seite */
export function minWidth(poly: readonly PtM[]): number {
  let best = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!, b = poly[(i + 1) % poly.length]!;
    const L = Math.hypot(b.x - a.x, b.y - a.y);
    if (L < 0.3) continue;
    const n = { x: -(b.y - a.y) / L, y: (b.x - a.x) / L };
    const ds = poly.map((p) => (p.x - a.x) * n.x + (p.y - a.y) * n.y);
    best = Math.min(best, Math.max(...ds) - Math.min(...ds));
  }
  return best === Infinity ? 0 : best;
}

const areaOf = (r: readonly PtM[]) => Math.abs(r.reduce((s, p, i) => { const q = r[(i + 1) % r.length]!; return s + p.x * q.y - q.x * p.y; }, 0) / 2);

/** Bearbeitungen, die Räume ändern (Wände, Knoten, Kerne, Raumart): nur dann wird geprüft – der berechnete Plan erfüllt die Quote je Geschoss */
const ROOM_OPS = (o: PlanOp) => o.op.startsWith('wall.') || o.op === 'node.move' || o.op === 'nodes.move' || o.op === 'core.move' || o.op === 'room.set';

export function checkAccessibility(res: PlanEditResult, ops: readonly PlanOp[]): PlanIssue[] {
  const parts = res.parts;
  const roomOps = ops.some(ROOM_OPS), furnOps = ops.some((o) => o.op.startsWith('furniture.'));
  if (!parts || (!roomOps && !furnOps)) return [];
  const polys = res.variant.units.flatMap((u) => u.rooms).filter((r) => r.polygon.length >= 3);
  const out: PlanIssue[] = [];
  for (const part of parts) {
    /** Raum des Modells → Vieleck der Variante (über den Raumpunkt) */
    const polyOf = (r: (typeof part.rooms)[number]) => {
      const c = fpModelToBuilding(part.frame, r.at);
      return polys.find((x) => x.type === r.type && inRing(c, x.polygon))?.polygon ?? null;
    };
    // Büro: Grundfläche je Arbeitsplatz (ASR A1.2: 8 m² für den ersten, 6 m² für jeden weiteren Arbeitsplatz im Raum)
    for (const r of part.rooms) {
      if (r.type !== 'BUERO') continue;
      const n = part.furniture.filter((f) => f.roomId === r.id && f.type === 'schreibtisch').length;
      const need = n > 0 ? ASR_FIRST_M2 + (n - 1) * ASR_NEXT_M2 : 0;
      if (n > 0 && r.areaM2 < need - 0.05) {
        const params = { n, a: Math.round(r.areaM2 * 10) / 10, need };
        out.push({ id: r.id, code: 'ASR-FLAECHE', severity: 'hint', message_de: `${params.a} m² für ${n} Arbeitsplätze – nach ASR A1.2 sind ${need} m² nötig (8 m² + 6 m² je weiteren Platz).`, text: '{a} m² for {n} workplaces – ASR A1.2 needs {need} m² (8 m² plus 6 m² for each further workplace).', params });
      }
    }
    if (!roomOps) continue;
    // Hotel und Wohnheim
    const byUnit = new Map<string, (typeof part.rooms)[number][]>();
    for (const r of part.rooms) if (r.unitId) byUnit.set(r.unitId, [...(byUnit.get(r.unitId) ?? []), r]);
    const lodging = [...byUnit.values()].filter((rs) => rs.some((r) => r.type === 'BAD') && (rs.some((r) => r.type === 'GASTZIMMER') || (rs.some((r) => r.type === 'ZIMMER') && rs.every((r) => r.type === 'ZIMMER' || r.type === 'BAD'))));
    if (lodging.length >= BF_ROOM_MIN_COUNT) {
      const bf = lodging.filter((rs) => rs.some((r) => { const p = r.type === 'BAD' ? polyOf(r) : null; return !!p && minWidth(p) >= BF_BATH_WIDTH - 0.02; })).length;
      const first = lodging[0]!.find((r) => r.type !== 'BAD')!;
      const params = { n: bf, total: lodging.length, p: Math.round((bf / lodging.length) * 100) };
      if (bf === 0) out.push({ id: first.id, code: 'BF-ZIMMER', message_de: `Kein barrierefreies Zimmer im Abschnitt (${lodging.length} Zimmer, mindestens 10 % mit Bad ≥ 2,20 m, MBeVO § 12).`, text: 'No barrier-free room in this section ({total} rooms; at least 10 % need a bathroom ≥ 2.20 m wide).', params });
      else if (bf / lodging.length < BF_ROOM_SHARE - 1e-9) out.push({ id: first.id, code: 'BF-ZIMMER', severity: 'hint', message_de: `Nur ${params.p} % barrierefreie Zimmer im Abschnitt (mindestens 10 % je Geschoss).`, text: 'Only {p} % barrier-free rooms in this section (at least 10 % per floor).', params });
    }
    // Büro: barrierefreies WC je Kern
    if (part.rooms.some((r) => OFFICE_TYPES.has(r.type))) {
      const wcs = part.rooms.filter((r) => r.type === 'WC');
      if (wcs.length && !wcs.some((r) => { const p = polyOf(r); return !!p && minWidth(p) >= BF_WC_WIDTH - 0.02 && areaOf(p) >= BF_WC_AREA - 0.05; }))
        out.push({ id: wcs[0]!.id, code: 'BF-WC', message_de: 'Kein barrierefreies WC im Abschnitt (licht mindestens 2,15 m breit, 1,50 × 1,50 m Bewegungsfläche, DIN 18040-1).', text: 'No barrier-free WC in this section (at least 2.15 m clear width, 1.50 × 1.50 m turning space).', params: {} });
    }
  }
  return out;
}
